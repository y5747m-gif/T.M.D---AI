"""Serves the control panel on 127.0.0.1.

Whoever can talk to this server can move the mouse, so it is guarded like a login:
- it listens on this computer only and answers only to its own address (no DNS rebinding)
- the browser gets a cookie in exchange for a key that works once
- every change must come from the panel's own page, as JSON
"""

from __future__ import annotations

import hmac
import json
import queue
import secrets
import threading
import time
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, Optional
from urllib.parse import parse_qs, urlsplit

from ..backends.base import BackendError
from ..runtime.session import Session

STATIC = Path(__file__).parent / "static"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2"}
FILES = {path.name: path for path in STATIC.iterdir() if path.suffix in TYPES} if STATIC.is_dir() else {}
MAX_BODY = 64_000
KEY_SECONDS = 120
CONTROLS = {"pause": "pause", "resume": "resume", "stop": "stop", "takeover": "takeover", "emergency": "emergency_stop"}
HEADERS = {
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'self'; manifest-src 'self'; "
                               "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
    "Cache-Control": "no-store",
}
LOCKED = ("<!doctype html><html lang='ar' dir='rtl'><meta charset='utf-8'><meta name='viewport' content='width=device-width'><title>آسو</title>"
          "<link rel='stylesheet' href='/panel.css'><main class='locked'><img src='/logo-mark.svg' alt='' width='72' height='72'>"
          "<h1>افتح لوحة التحكم من البرنامج</h1><p>هذا الرابط يعمل مرة واحدة فقط. شغّل <bdi><code>aso-desktop</code></bdi> من جديد لتفتح اللوحة.</p>"
          "<p lang='en' dir='ltr'>Open the panel from the program. Run <code>aso-desktop</code> again.</p></main></html>")


class PanelServer:
    def __init__(self, session: Session, port: int = 0) -> None:
        self.session = session
        self.secret = secrets.token_urlsafe(32)  # for the cookie, and for a second start of the program
        self._keys: Dict[str, float] = {}
        self._lock = threading.Lock()
        self.on_open = lambda: None  # a second start asks the first one to show its window
        self.on_quit = lambda: None
        panel = self

        class Handler(_Handler):
            server_panel = panel

        self._http = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self._http.daemon_threads = True
        self.port = self._http.server_address[1]
        self.hosts = {f"127.0.0.1:{self.port}", f"localhost:{self.port}"}
        self.cookie = f"aso_panel_{self.port}"  # cookies are shared between ports
        session.agent.control_port = self.port
        self._thread = threading.Thread(target=self._http.serve_forever, kwargs={"poll_interval": 0.2}, name="aso-panel", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def close(self) -> None:
        self._http.shutdown()
        self._http.server_close()

    def launch_url(self) -> str:
        """An address that opens the panel once."""
        key = secrets.token_urlsafe(24)
        with self._lock:
            now = time.monotonic()
            self._keys = {old: until for old, until in self._keys.items() if until > now}
            self._keys[key] = now + KEY_SECONDS
        return f"http://127.0.0.1:{self.port}/?key={key}"

    def take_key(self, key: str) -> bool:
        with self._lock:
            return self._keys.pop(key, 0.0) > time.monotonic()


class _Handler(BaseHTTPRequestHandler):
    server_panel: PanelServer
    protocol_version = "HTTP/1.1"
    timeout = 40

    def log_message(self, *args) -> None:
        pass

    # ---- Answers --------------------------------------------------------------
    def _send(self, status: int, kind: str, body: bytes, extra: Optional[dict] = None) -> None:
        self.send_response(status)
        for name, value in {**HEADERS, "Content-Type": kind, "Content-Length": str(len(body)), **(extra or {})}.items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, data: object, status: int = 200) -> None:
        self._send(status, "application/json; charset=utf-8", json.dumps(data, ensure_ascii=False).encode())

    # ---- Who is asking? ---------------------------------------------------------
    def _right_address(self) -> bool:
        return self.headers.get("Host", "").lower() in self.server_panel.hosts

    def _known(self) -> bool:
        try:
            jar = SimpleCookie(self.headers.get("Cookie", ""))
        except CookieError:
            return False
        found = jar.get(self.server_panel.cookie)
        return found is not None and hmac.compare_digest(found.value, self.server_panel.secret)

    def _own_page(self) -> bool:
        """A change must come from the panel itself, never from a site open in the same browser."""
        origin = self.headers.get("Origin", "")
        if self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin" or self.headers.get("X-Aso-Panel") != "1":
            return False
        return urlsplit(origin).netloc.lower() in self.server_panel.hosts and urlsplit(origin).scheme == "http"

    # ---- Requests -----------------------------------------------------------------
    def do_GET(self) -> None:
        if not self._right_address():
            return self._json({"error": "wrong address"}, 421)
        parts = urlsplit(self.path)
        name = parts.path.lstrip("/")
        panel = self.server_panel
        if parts.path == "/":
            key = parse_qs(parts.query).get("key", [""])[0]
            if key and panel.take_key(key):
                return self._send(303, "text/plain", b"", {"Location": "/", "Set-Cookie": f"{panel.cookie}={panel.secret}; Path=/; HttpOnly; SameSite=Strict"})
            if not self._known():
                return self._send(401, TYPES[".html"], LOCKED.encode())
            return self._send(200, TYPES[".html"], FILES["index.html"].read_bytes())
        if name in FILES and name != "index.html":  # nothing private: the panel's own style, script, logo and font
            path = FILES[name]
            return self._send(200, TYPES[path.suffix], path.read_bytes(), {"Cache-Control": "max-age=3600" if path.suffix == ".woff2" else "no-cache"})
        if not self._known():
            return self._json({"error": "not signed in"}, 401)
        try:
            if parts.path == "/api/state":
                return self._json(panel.session.state())
            if parts.path == "/api/tasks":
                return self._json({"tasks": panel.session.memory.recent(30)})
            if parts.path == "/api/task":
                record = panel.session.memory.load(parse_qs(parts.query).get("id", [""])[0])
                return self._json(vars(record)) if record else self._json({"error": "not found"}, 404)
            if parts.path == "/api/frame.jpg":
                picture, own = panel.session.preview()
                return self._send(200, "image/jpeg", picture, {"X-Aso-Own": json.dumps(own)})
            if parts.path == "/api/events":
                return self._events(int(parse_qs(parts.query).get("after", ["0"])[0] or 0))
        except BackendError as error:
            return self._json({"error": str(error)}, 503)
        except ValueError as error:
            return self._json({"error": str(error)}, 400)
        self._json({"error": "not found"}, 404)

    do_HEAD = do_GET

    def do_POST(self) -> None:
        self.close_connection = True  # an unread body must not be taken for the next request
        if not self._right_address():
            return self._json({"error": "wrong address"}, 421)
        panel = self.server_panel
        second_start = hmac.compare_digest(self.headers.get("X-Aso-Secret", "").encode(), panel.secret.encode())
        if not second_start and not (self._known() and self._own_page()):
            return self._json({"error": "not allowed"}, 403)
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if not self.headers.get("Content-Type", "").startswith("application/json") or not 0 <= length <= MAX_BODY:
                return self._json({"error": "send JSON, at most 64 KB"}, 413 if length > MAX_BODY else 415)
            data = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(data, dict):
                raise ValueError("send a JSON object")
            self._change(urlsplit(self.path).path, data)
        except ValueError as error:
            self._json({"error": f"not valid: {error}"}, 400)
        except BackendError as error:
            self._json({"error": str(error)}, 503)

    def _change(self, path: str, data: dict) -> None:
        session = self.server_panel.session
        if path == "/api/command":
            return self._json(session.command(data.get("text", "")))
        if path == "/api/control":
            method = CONTROLS.get(str(data.get("do")))
            if not method:
                return self._json({"error": "unknown control"}, 400)
            getattr(session, method)()
            return self._json({"ok": True})
        if path == "/api/answer":
            pending = session.agent.desk.open
            answer = data.get("answer")
            wanted = bool if pending and pending["kind"] == "approval" else str
            if not pending or pending["id"] != data.get("id") or not isinstance(answer, wanted) or answer == "":
                return self._json({"ok": False, "error": "that question is closed"}, 409)
            if wanted is str:
                session.events.emit("chat", role="user", text=answer[:4000])
            return self._json({"ok": session.agent.desk.reply(pending["id"], answer[:4000] if wanted is str else answer)})
        if path == "/api/resume_task":
            return self._json({"ok": session.resume_task(str(data.get("id", "")))})
        if path == "/api/settings":
            return self._json({"settings": session.change_settings(data)})
        if path == "/api/forget":
            if session.busy:
                return self._json({"ok": False, "error": "a task is running"}, 409)
            session.interrupted = None
            return self._json({"ok": True, "count": session.memory.forget_all()})
        if path == "/api/open":
            self._json({"ok": True})
            return self.server_panel.on_open()
        if path == "/api/quit":
            self._json({"ok": True})
            return self.server_panel.on_quit()
        self._json({"error": "not found"}, 404)

    def _events(self, after: int) -> None:
        """Live events. The first one carries everything a page that just opened needs."""
        session = self.server_panel.session
        listener = session.events.listen()
        try:
            self.send_response(200)
            for name, value in {**HEADERS, "Content-Type": "text/event-stream; charset=utf-8", "Connection": "close"}.items():
                self.send_header(name, value)
            self.end_headers()
            self.close_connection = True
            history = session.events.history(after)
            last = history[-1]["n"] if history else after
            self._event({"kind": "hello", "state": session.state(), "history": history})
            while True:
                try:
                    event = listener.get(timeout=10)
                except queue.Empty:
                    self.wfile.write(b": alive\n\n")
                    self.wfile.flush()
                    continue
                if event["n"] > last:
                    self._event(event)
        except (BrokenPipeError, ConnectionError, TimeoutError, OSError):
            pass  # the page was closed
        finally:
            session.events.forget(listener)

    def _event(self, event: dict) -> None:
        self.wfile.write(f"data: {json.dumps(event, ensure_ascii=False)}\n\n".encode())
        self.wfile.flush()
