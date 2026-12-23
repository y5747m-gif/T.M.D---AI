"""Reads the page open in ASO's browser window through the Chrome DevTools Protocol.

The browser is the Chrome or Edge already on the computer, with its own ASO profile: Chrome refuses
DevTools on the user's normal profile, and this keeps the user's own sessions out of the agent's reach.
Clicking and typing still go through the real mouse and keyboard. The DOM only says what is where.
"""

from __future__ import annotations

import base64
import http.client
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional
from urllib.parse import urlsplit

import cv2
import numpy as np

from ..backends.base import Element, WindowInfo
from ..config import data_dir
from ..geometry import Rect

SNAPSHOT_JS = r"""
(() => {
  const vw = innerWidth, vh = innerHeight, out = [], seen = new Set();
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const roles = {button:"button", link:"link", checkbox:"checkbox", radio:"radio", tab:"tab", menuitem:"menuitem",
                 option:"item", textbox:"field", searchbox:"field", combobox:"select", switch:"checkbox"};
  const kindOf = (el) => {
    const role = roles[el.getAttribute("role")], tag = el.tagName;
    if (tag === "INPUT") {
      const t = el.type;
      if (t === "hidden") return "";
      if (t === "checkbox" || t === "radio") return t;
      return ["submit", "button", "reset", "image", "file"].includes(t) ? "button" : "field";
    }
    if (tag === "TEXTAREA" || el.isContentEditable && !el.parentElement?.isContentEditable) return "field";
    if (tag === "SELECT") return "select";
    if (role) return role;
    if (tag === "BUTTON" || tag === "SUMMARY") return "button";
    if (tag === "A" && el.href) return "link";
    if (/^H[1-3]$/.test(tag)) return "heading";
    return "";
  };
  const label = (el) => {
    const by = el.getAttribute("aria-labelledby");
    const named = by && by.split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" ");
    return clean(named || el.getAttribute("aria-label") || el.labels?.[0]?.innerText || (el.tagName === "INPUT" && ["submit", "button", "reset"].includes(el.type) ? el.value : "")
      || (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) ? el.placeholder || el.name : el.innerText) || el.title || el.querySelector?.("img[alt]")?.alt || "").slice(0, 160);
  };
  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) walk(el.shadowRoot);
      const kind = kindOf(el);
      if (!kind || out.length >= 220) continue;
      let r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.opacity === "0" || style.pointerEvents === "none" && kind !== "heading") continue;
      if (kind === "link") for (const part of el.getClientRects()) if (part.width > 4) { r = part; break; }
      const x = Math.max(0, r.left), y = Math.max(0, r.top), w = Math.min(vw, r.right) - x, h = Math.min(vh, r.bottom) - y;
      const top = document.elementFromPoint(x + w / 2, y + h / 2);
      if (top && !(el === top || el.contains(top) || top.contains(el) || el.getRootNode() !== document)) continue;
      const text = label(el), key = kind + "|" + text + "|" + Math.round(x) + "," + Math.round(y);
      if (seen.has(key)) continue;
      seen.add(key);
      const secret = el.type === "password";
      out.push({kind, text, x, y, w, h, password: secret, value: secret ? "" : clean(kind === "field" ? (el.value ?? el.innerText) : kind === "select" ? el.selectedOptions?.[0]?.text : "").slice(0, 300),
        checked: !!el.checked || el.getAttribute("aria-checked") === "true", disabled: !!el.disabled, focused: document.activeElement === el,
        href: kind === "link" ? el.href.slice(0, 300) : "", form: secret || !!el.form?.querySelector?.("input[type=password]")});
    }
  };
  walk(document);
  return JSON.stringify({url: location.href, title: document.title, ready: document.readyState, dpr: devicePixelRatio, vw, vh,
    sx: screenX, sy: screenY, ow: outerWidth, oh: outerHeight, scroll: scrollY, height: document.documentElement.scrollHeight, items: out});
})()
"""
TEXT_JS = r"""
(() => {
  const pick = document.querySelector("article, main, [role=main]");
  const body = document.body?.innerText || "", main = pick?.innerText || "";
  return JSON.stringify({url: location.href, title: document.title, text: (main.length > 600 ? main : body).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 60000)});
})()
"""


class DomError(RuntimeError):
    pass


class _Socket:
    """The small part of WebSocket (RFC 6455) that DevTools needs."""

    def __init__(self, url: str, timeout: float = 4.0) -> None:
        parts = urlsplit(url)
        self._sock = socket.create_connection((parts.hostname, parts.port), timeout=timeout)
        self._sock.settimeout(timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        self._sock.sendall((f"GET {parts.path} HTTP/1.1\r\nHost: {parts.hostname}:{parts.port}\r\nUpgrade: websocket\r\n"
                            f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        self._buffer = b""
        while b"\r\n\r\n" not in self._buffer:
            self._fill()
        head, self._buffer = self._buffer.split(b"\r\n\r\n", 1)
        if b" 101 " not in head.split(b"\r\n", 1)[0]:
            raise DomError("The browser refused the connection.")

    def _fill(self) -> None:
        data = self._sock.recv(65536)
        if not data:
            raise DomError("The browser closed the connection.")
        self._buffer += data

    def _take(self, count: int) -> bytes:
        while len(self._buffer) < count:
            self._fill()
        data, self._buffer = self._buffer[:count], self._buffer[count:]
        return data

    def _frame(self, opcode: int, data: bytes) -> None:
        size = len(data)
        head = bytes([0x80 | opcode])
        head += bytes([0x80 | size]) if size < 126 else bytes([0xFE]) + struct.pack(">H", size) if size < 65536 else bytes([0xFF]) + struct.pack(">Q", size)
        mask = os.urandom(4)
        masked = (np.frombuffer(data, np.uint8) ^ np.resize(np.frombuffer(mask, np.uint8), size)).tobytes() if size else b""
        self._sock.sendall(head + mask + masked)

    def send(self, text: str) -> None:
        self._frame(1, text.encode())

    def receive(self) -> str:
        message = b""
        while True:
            first, second = self._take(2)
            size = second & 0x7F
            if size == 126:
                size = struct.unpack(">H", self._take(2))[0]
            elif size == 127:
                size = struct.unpack(">Q", self._take(8))[0]
            data = self._take(size)
            opcode = first & 0x0F
            if opcode == 8:
                raise DomError("The browser closed the connection.")
            if opcode == 9:
                self._frame(10, data)
            elif opcode in (0, 1, 2):
                message += data
                if first & 0x80:
                    return message.decode("utf-8", "replace")

    def close(self) -> None:
        try:
            self._sock.close()
        except OSError:
            pass


@dataclass
class PageView:
    url: str
    title: str
    ready: bool
    elements: List[Element] = field(default_factory=list)
    more_below: bool = False
    aligned: bool = False


def find_browser() -> Optional[str]:
    override = os.environ.get("ASO_BROWSER")
    if override:
        return override if Path(override).is_file() else None
    if sys.platform == "win32":
        roots = [os.environ.get(name) for name in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA")]
        for tail in (r"Google\Chrome\Application\chrome.exe", r"Microsoft\Edge\Application\msedge.exe", r"BraveSoftware\Brave-Browser\Application\brave.exe"):
            for root in roots:
                if root and (Path(root) / tail).is_file():
                    return str(Path(root) / tail)
        return None
    for name in ("google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "microsoft-edge-stable", "microsoft-edge", "brave-browser"):
        found = shutil.which(name)
        if found:
            return found
    return None


class BrowserDom:
    def __init__(self, profile: Optional[Path] = None) -> None:
        self.profile = profile or data_dir() / "browser"
        self._offsets: dict = {}
        self._process: Optional[subprocess.Popen] = None

    # ---- The browser window ---------------------------------------------------
    def _port(self) -> Optional[int]:
        try:
            return int((self.profile / "DevToolsActivePort").read_text().split()[0])
        except (OSError, ValueError, IndexError):
            return None

    def _http(self, path: str, method: str = "GET") -> object:
        port = self._port()
        if port is None:
            raise DomError("ASO's browser is not open.")
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2.5)
        try:
            connection.request(method, path)
            return json.loads(connection.getresponse().read())
        except (OSError, ValueError, http.client.HTTPException) as error:
            raise DomError("ASO's browser is not open.") from error
        finally:
            connection.close()

    @property
    def running(self) -> bool:
        try:
            return bool(self._http("/json/version"))
        except DomError:
            return False

    def open(self, url: str) -> None:
        """Open an address in ASO's browser, starting it when needed."""
        program = find_browser()
        if program is None:
            raise DomError("Neither Chrome, Edge nor Chromium was found.")
        self.profile.mkdir(parents=True, exist_ok=True)
        fresh = not self.running
        if fresh:
            (self.profile / "DevToolsActivePort").unlink(missing_ok=True)
        command = [program, f"--user-data-dir={self.profile}", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check",
                   "--disable-session-crashed-bubble", "--hide-crash-restore-bubble", "--force-renderer-accessibility",
                   *os.environ.get("ASO_BROWSER_ARGS", "").split(), url]
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        if fresh:
            self._process = process
            deadline = time.monotonic() + 20
            while not self.running:
                if time.monotonic() > deadline:
                    raise DomError("The browser did not open.")
                time.sleep(0.15)

    def close(self) -> None:
        if self.running:
            try:
                info = self._http("/json/version")
                sock = _Socket(info["webSocketDebuggerUrl"])
                sock.send(json.dumps({"id": 1, "method": "Browser.close"}))
                sock.close()
            except (DomError, OSError, KeyError):
                pass

    # ---- Reading --------------------------------------------------------------
    def _target(self, window: Optional[WindowInfo]) -> dict:
        pages = [t for t in self._http("/json/list") if t.get("type") == "page" and t.get("webSocketDebuggerUrl") and not t.get("url", "").startswith("devtools://")]
        if not pages:
            raise DomError("ASO's browser has no page open.")
        if window is None:
            return pages[0]
        for page in pages:  # the list is newest first; the window title starts with the page title
            if page.get("title") and window.title.startswith(page["title"][:60]):
                return page
        raise DomError("This window is not ASO's browser.")

    def _evaluate(self, target: dict, script: str, shot: bool = False) -> tuple[dict, Optional[np.ndarray]]:
        sock = _Socket(target["webSocketDebuggerUrl"])
        try:
            sock.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": script, "returnByValue": True, "timeout": 3000}}))
            answer = self._reply(sock, 1)
            value = answer.get("result", {}).get("value")
            if not isinstance(value, str):
                raise DomError("The page could not be read.")
            image = None
            if shot:
                sock.send(json.dumps({"id": 2, "method": "Page.captureScreenshot", "params": {"format": "png", "optimizeForSpeed": True}}))
                data = base64.b64decode(self._reply(sock, 2).get("data", ""))
                image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR) if data else None
            return json.loads(value), image
        except (OSError, socket.timeout, ValueError) as error:
            raise DomError("The page did not answer.") from error
        finally:
            sock.close()

    @staticmethod
    def _reply(sock: _Socket, wanted: int) -> dict:
        while True:
            message = json.loads(sock.receive())
            if message.get("id") == wanted:
                if "error" in message:
                    raise DomError(str(message["error"].get("message", "The page could not be read.")))
                return message.get("result", {})

    def view(self, window: WindowInfo, desktop: np.ndarray, origin: tuple[int, int] = (0, 0)) -> PageView:
        """The page in this window. Element positions are used only when the page's own pixels
        are found at that place on the real screen."""
        target = self._target(window)
        data, _ = self._evaluate(target, SNAPSHOT_JS)
        scale = float(data["dpr"]) or 1.0
        key = (window.id, window.rect, data["vw"], data["vh"], data["ow"], data["oh"], scale)
        offset = self._offsets.get(key)
        if offset is None:
            _, shot = self._evaluate(target, "'{}'", shot=True)
            offset = locate_page(shot, desktop, window.rect.shift(-origin[0], -origin[1])) if shot is not None else None
            if offset is not None:
                offset = (offset[0] + origin[0], offset[1] + origin[1])
                self._offsets = {key: offset}
        page = PageView(data["url"], data["title"], data["ready"] == "complete",
                        more_below=data["scroll"] + data["vh"] < data["height"] - 8, aligned=offset is not None)
        if offset is None:
            return page
        for item in data["items"]:
            rect = Rect(round(offset[0] + item["x"] * scale), round(offset[1] + item["y"] * scale), max(1, round(item["w"] * scale)), max(1, round(item["h"] * scale)))
            states = tuple(name for name in ("checked", "disabled", "focused") if item[name])
            kind = "text" if item["kind"] == "heading" else item["kind"]
            page.elements.append(Element(kind, item["text"], rect, "dom", value=item["value"], states=states, password=item["password"], window=window.id))
        return page

    def text(self, window: Optional[WindowInfo] = None) -> dict:
        return self._evaluate(self._target(window), TEXT_JS)[0]


def locate_page(shot: np.ndarray, desktop: np.ndarray, window: Rect) -> Optional[tuple[int, int]]:
    """Find the page's own screenshot inside the window on the real screen."""
    height, width = desktop.shape[:2]
    area = window.intersection(Rect(0, 0, width, height))
    if area.area == 0 or shot.shape[0] < 40 or shot.shape[1] < 40:
        return None
    screen = cv2.cvtColor(desktop[area.y : area.bottom, area.x : area.right], cv2.COLOR_BGR2GRAY)
    page = cv2.cvtColor(shot, cv2.COLOR_BGR2GRAY)
    # The liveliest patch of the page: a blank one would match anywhere.
    best, patch = 0.0, None
    size_y, size_x = min(120, page.shape[0] - 1), min(360, page.shape[1] - 1)
    for y in range(0, max(1, min(page.shape[0], screen.shape[0]) - size_y), 60):
        for x in range(0, max(1, page.shape[1] - size_x), 180):
            spread = float(page[y : y + size_y, x : x + size_x].std())
            if spread > best:
                best, patch = spread, (x, y)
    if patch is None or best < 6 or screen.shape[0] <= size_y or screen.shape[1] <= size_x:
        return None
    x, y = patch
    scores = cv2.matchTemplate(screen, page[y : y + size_y, x : x + size_x], cv2.TM_CCOEFF_NORMED)
    _, score, _, (found_x, found_y) = cv2.minMaxLoc(scores)
    return (area.x + found_x - x, area.y + found_y - y) if score > 0.86 else None
