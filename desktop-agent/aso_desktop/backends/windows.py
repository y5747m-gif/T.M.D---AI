"""Windows 10 and 11: SendInput, the window manager and UI Automation. Nothing here needs administrator rights."""

from __future__ import annotations

import ctypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from ctypes import wintypes
from pathlib import Path
from typing import Callable, Dict, List, Optional

import numpy as np

from ..geometry import Rect
from .base import AppEntry, BackendError, DesktopBackend, Element, Launch, Screen, WindowInfo

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
dwmapi = ctypes.WinDLL("dwmapi")

# Real pixels on every monitor, whatever its scaling is. This must run before any other call that returns coordinates.
try:
    user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
    user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except AttributeError:
    user32.SetProcessDPIAware()

LRESULT = ctypes.c_ssize_t
ENUM_WINDOWS = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
ENUM_MONITORS = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)

for name, result, arguments in (
    ("EnumWindows", wintypes.BOOL, [ENUM_WINDOWS, wintypes.LPARAM]),
    ("EnumChildWindows", wintypes.BOOL, [wintypes.HWND, ENUM_WINDOWS, wintypes.LPARAM]),
    ("EnumDisplayMonitors", wintypes.BOOL, [wintypes.HDC, ctypes.POINTER(wintypes.RECT), ENUM_MONITORS, wintypes.LPARAM]),
    ("GetMonitorInfoW", wintypes.BOOL, [wintypes.HMONITOR, ctypes.c_void_p]),
    ("IsWindow", wintypes.BOOL, [wintypes.HWND]),
    ("IsWindowVisible", wintypes.BOOL, [wintypes.HWND]),
    ("IsIconic", wintypes.BOOL, [wintypes.HWND]),
    ("IsZoomed", wintypes.BOOL, [wintypes.HWND]),
    ("IsHungAppWindow", wintypes.BOOL, [wintypes.HWND]),
    ("GetWindowTextLengthW", ctypes.c_int, [wintypes.HWND]),
    ("GetWindowTextW", ctypes.c_int, [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]),
    ("GetClassNameW", ctypes.c_int, [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]),
    ("GetWindow", wintypes.HWND, [wintypes.HWND, wintypes.UINT]),
    ("GetWindowRect", wintypes.BOOL, [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]),
    ("ClientToScreen", wintypes.BOOL, [wintypes.HWND, ctypes.POINTER(wintypes.POINT)]),
    ("GetWindowLongW", ctypes.c_long, [wintypes.HWND, ctypes.c_int]),
    ("GetWindowThreadProcessId", wintypes.DWORD, [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]),
    ("GetForegroundWindow", wintypes.HWND, []),
    ("SetForegroundWindow", wintypes.BOOL, [wintypes.HWND]),
    ("BringWindowToTop", wintypes.BOOL, [wintypes.HWND]),
    ("AttachThreadInput", wintypes.BOOL, [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]),
    ("ShowWindowAsync", wintypes.BOOL, [wintypes.HWND, ctypes.c_int]),
    ("SetWindowPos", wintypes.BOOL, [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT]),
    ("PostMessageW", wintypes.BOOL, [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]),
    ("GetCursorPos", wintypes.BOOL, [ctypes.POINTER(wintypes.POINT)]),
    ("SetCursorPos", wintypes.BOOL, [ctypes.c_int, ctypes.c_int]),
    ("GetSystemMetrics", ctypes.c_int, [ctypes.c_int]),
    ("VkKeyScanW", ctypes.c_short, [wintypes.WCHAR]),
    ("MapVirtualKeyW", wintypes.UINT, [wintypes.UINT, wintypes.UINT]),
    ("OpenClipboard", wintypes.BOOL, [wintypes.HWND]),
    ("CloseClipboard", wintypes.BOOL, []),
    ("GetClipboardData", wintypes.HANDLE, [wintypes.UINT]),
    ("RegisterHotKey", wintypes.BOOL, [wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT]),
    ("GetMessageW", ctypes.c_int, [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]),
    ("OpenInputDesktop", wintypes.HANDLE, [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]),
    ("CloseDesktop", wintypes.BOOL, [wintypes.HANDLE]),
):
    function = getattr(user32, name)
    function.restype, function.argtypes = result, arguments
for name, result, arguments in (
    ("OpenProcess", wintypes.HANDLE, [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]),
    ("CloseHandle", wintypes.BOOL, [wintypes.HANDLE]),
    ("QueryFullProcessImageNameW", wintypes.BOOL, [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]),
    ("GlobalLock", ctypes.c_void_p, [wintypes.HANDLE]),
    ("GlobalUnlock", wintypes.BOOL, [wintypes.HANDLE]),
    ("GlobalSize", ctypes.c_size_t, [wintypes.HANDLE]),
    ("GetCurrentThreadId", wintypes.DWORD, []),
):
    function = getattr(kernel32, name)
    function.restype, function.argtypes = result, arguments
dwmapi.DwmGetWindowAttribute.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]


class _MonitorInfo(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("monitor", wintypes.RECT), ("work", wintypes.RECT), ("flags", wintypes.DWORD)]


class _Mouse(ctypes.Structure):
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("data", wintypes.DWORD), ("flags", wintypes.DWORD), ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]


class _Key(ctypes.Structure):
    _fields_ = [("vk", wintypes.WORD), ("scan", wintypes.WORD), ("flags", wintypes.DWORD), ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]


class _Either(ctypes.Union):
    _fields_ = [("mouse", _Mouse), ("key", _Key)]


class _Input(ctypes.Structure):
    _anonymous_ = ("either",)
    _fields_ = [("kind", wintypes.DWORD), ("either", _Either)]


user32.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(_Input), ctypes.c_int]
user32.SendInput.restype = wintypes.UINT

MOUSE, KEYBOARD = 0, 1
MOVE, ABSOLUTE, VIRTUAL_DESK, WHEEL, HWHEEL = 0x0001, 0x8000, 0x4000, 0x0800, 0x1000
BUTTON_FLAGS = {"left": (0x0002, 0x0004), "right": (0x0008, 0x0010), "middle": (0x0020, 0x0040)}
EXTENDED, KEY_UP, UNICODE = 0x0001, 0x0002, 0x0004
VIRTUAL_KEYS = {
    "ctrl": 0x11, "alt": 0x12, "shift": 0x10, "win": 0x5B, "enter": 0x0D, "esc": 0x1B, "tab": 0x09, "space": 0x20, "backspace": 0x08,
    "delete": 0x2E, "insert": 0x2D, "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22, "up": 0x26, "down": 0x28, "left": 0x25,
    "right": 0x27, "printscreen": 0x2C, "menu": 0x5D, **{f"f{n}": 0x6F + n for n in range(1, 13)},
}
EXTENDED_KEYS = {0x5B, 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27, 0x2C, 0x5D}
SHIFT = 0x10
SHELL_CLASSES = {"Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "NotifyIconOverflowWindow", "Windows.UI.Core.CoreWindow", "ForegroundStaging", "XamlExplorerHostIslandWindow"}
REFUSED = "Windows did not accept the input. The window in front may belong to a program that runs as administrator, or the screen may be locked."

# UI Automation control types.
UIA_KINDS = {
    50000: "button", 50002: "checkbox", 50003: "select", 50004: "field", 50005: "link", 50007: "item", 50011: "menuitem", 50013: "radio", 50015: "slider",
    50016: "field", 50019: "tab", 50020: "text", 50024: "item", 50029: "item", 50030: "area", 50031: "button", 50035: "item",
}
P_RECT, P_TYPE, P_NAME, P_FOCUS, P_ENABLED, P_PASSWORD, P_OFFSCREEN = 30001, 30003, 30005, 30008, 30010, 30019, 30022
P_VALUE, P_READ_ONLY, P_SELECTED, P_TOGGLE = 30045, 30046, 30079, 30086
TEXT_PATTERN = 10014
TREE_DESCENDANTS = 4
UIA_TIMEOUT_MS = 1800


def _text(handle: int) -> str:
    length = user32.GetWindowTextLengthW(handle)
    buffer = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(handle, buffer, length + 1)
    return buffer.value


def _class(handle: int) -> str:
    buffer = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(handle, buffer, 256)
    return buffer.value


def _pid(handle: int) -> int:
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(handle, ctypes.byref(pid))
    return pid.value


def _dwm_rect(handle: int) -> Optional[Rect]:
    """The frame the user sees. GetWindowRect adds invisible borders."""
    box = wintypes.RECT()
    if dwmapi.DwmGetWindowAttribute(handle, 9, ctypes.byref(box), ctypes.sizeof(box)) == 0 and box.right > box.left:
        return Rect(box.left, box.top, box.right - box.left, box.bottom - box.top)
    return None


def _full_rect(handle: int) -> Rect:
    box = wintypes.RECT()
    user32.GetWindowRect(handle, ctypes.byref(box))
    return Rect(box.left, box.top, box.right - box.left, box.bottom - box.top)


class _Automation:
    """UI Automation for one thread. COM objects may not travel between threads."""

    def __init__(self) -> None:
        sys.coinit_flags = 0  # type: ignore[attr-defined]  # read by comtypes on import: multithreaded
        import comtypes
        import comtypes.client

        try:
            comtypes.CoInitializeEx(0)
        except OSError:
            pass  # this thread already has COM
        comtypes.client.GetModule("UIAutomationCore.dll")
        from comtypes.gen import UIAutomationClient as uia

        self.uia = uia
        try:
            self.api = comtypes.client.CreateObject(uia.CUIAutomation8, interface=uia.IUIAutomation2)
            self.api.ConnectionTimeout = self.api.TransactionTimeout = UIA_TIMEOUT_MS  # a hung app must not hang the agent
        except (OSError, comtypes.COMError):
            self.api = comtypes.client.CreateObject(uia.CUIAutomation, interface=uia.IUIAutomation)
        self.cache = self.api.CreateCacheRequest()
        for number in (P_RECT, P_TYPE, P_NAME, P_FOCUS, P_ENABLED, P_PASSWORD, P_OFFSCREEN, P_VALUE, P_READ_ONLY, P_SELECTED, P_TOGGLE):
            self.cache.AddProperty(number)
        self.shown = self.api.CreateAndCondition(self.api.ControlViewCondition, self.api.CreatePropertyCondition(P_OFFSCREEN, False))

    def elements(self, window: WindowInfo, limit: int) -> List[Element]:
        root = self.api.ElementFromHandle(window.id)
        found = root.FindAllBuildCache(TREE_DESCENDANTS, self.shown, self.cache)
        result: List[Element] = []
        for index in range(found.Length):
            if len(result) >= limit:
                break
            node = found.GetElement(index)
            kind = UIA_KINDS.get(node.CachedControlType)
            if not kind:
                continue
            box = node.CachedBoundingRectangle
            rect = Rect(box.left, box.top, box.right - box.left, box.bottom - box.top)
            if rect.w < 3 or rect.h < 3 or not window.rect.contains(*rect.center):
                continue
            password = bool(node.CachedIsPassword)
            value = ""
            if kind in ("field", "area", "select") and not password:
                value = str(self._cached(node, P_VALUE) or "")
                if kind == "area":
                    if self._cached(node, P_READ_ONLY) is True and not node.CachedHasKeyboardFocus:
                        continue  # a web page or a document that is only read; its parts are listed on their own
                    value = value or self._document(node)
                elif kind == "field" and rect.h > 70:
                    kind = "area"
                value = value if len(value) <= 700 else f"{value[:350]} … {value[-350:]}"
            states = tuple(name for name, on in (
                ("focused", node.CachedHasKeyboardFocus), ("checked", self._cached(node, P_TOGGLE) == 1), ("selected", self._cached(node, P_SELECTED) is True),
                ("disabled", not node.CachedIsEnabled)) if on)
            if kind == "radio" and "selected" in states:
                states += ("checked",)
            label = re.sub(r"\s+", " ", node.CachedName or "").strip()
            if label or kind != "text":
                result.append(Element(kind, label[:300], rect, "a11y", value=value, states=states, password=password, window=window.id))
        return result

    @staticmethod
    def _cached(node, number: int):
        value = node.GetCachedPropertyValueEx(number, True)
        return value if isinstance(value, (str, bool, int)) else None  # "not supported" is a COM object

    def _document(self, node) -> str:
        try:
            pattern = node.GetCurrentPattern(TEXT_PATTERN)
            if not pattern:
                return ""
            text = pattern.QueryInterface(self.uia.IUIAutomationTextPattern).DocumentRange.GetText(20000) or ""
            return text.replace("\r", "\n")
        except Exception:  # the control does not offer its text
            return ""


class WindowsBackend(DesktopBackend):
    name = "windows"

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._local = threading.local()
        self._held: set = set()
        self._names: Dict[int, str] = {}
        self._apps: Optional[List[AppEntry]] = None

    # ---- Seeing -------------------------------------------------------------
    def grab(self, rect: Optional[Rect] = None) -> np.ndarray:
        desktop = user32.OpenInputDesktop(0, False, 0x0001)
        if not desktop:
            raise BackendError("The screen is locked or shows a Windows security prompt. Only you can answer it.")
        user32.CloseDesktop(desktop)
        return super().grab(rect)

    def screens(self) -> List[Screen]:
        found = []

        def add(monitor, _dc, _rect, _data) -> bool:
            info = _MonitorInfo(size=ctypes.sizeof(_MonitorInfo))
            if user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
                box = info.monitor
                found.append((Rect(box.left, box.top, box.right - box.left, box.bottom - box.top), bool(info.flags & 1)))
            return True

        user32.EnumDisplayMonitors(None, None, ENUM_MONITORS(add), 0)
        if not found:
            raise BackendError("Windows reports no screen.")
        found.sort(key=lambda item: (item[0].x, item[0].y))
        return [Screen(index, rect, primary) for index, (rect, primary) in enumerate(found)]

    def windows(self) -> List[WindowInfo]:
        handles: List[int] = []

        def add(handle, _data) -> bool:
            handles.append(handle)
            return True

        user32.EnumWindows(ENUM_WINDOWS(add), 0)  # front to back
        front = user32.GetForegroundWindow()
        return [info for info in (self._describe(handle, front) for handle in handles) if info]

    def _describe(self, handle: int, front: int) -> Optional[WindowInfo]:
        if not user32.IsWindowVisible(handle):
            return None
        name = _class(handle)
        if name in SHELL_CLASSES and not (name == "Windows.UI.Core.CoreWindow" and handle == front):
            return None
        hidden = wintypes.DWORD()
        dwmapi.DwmGetWindowAttribute(handle, 14, ctypes.byref(hidden), 4)
        if hidden.value:  # a suspended store app, or a window on another virtual desktop
            return None
        style, extended = user32.GetWindowLongW(handle, -16), user32.GetWindowLongW(handle, -20)
        owner = user32.GetWindow(handle, 4)
        title = _text(handle)
        popup = name == "#32768"  # an open menu
        if not title and not popup and not owner:
            return None
        if extended & 0x80 and not extended & 0x40000 and not popup and not (owner and title):  # tool windows such as tooltips
            return None
        minimized = bool(user32.IsIconic(handle))
        rect = (None if minimized else _dwm_rect(handle)) or _full_rect(handle)
        if not minimized and (rect.w < 8 or rect.h < 8):
            return None
        origin = wintypes.POINT(0, 0)
        user32.ClientToScreen(handle, ctypes.byref(origin))
        bar = origin.y - rect.y if style & 0x00C00000 == 0x00C00000 and not minimized else 0
        pid = _pid(handle)
        return WindowInfo(
            id=int(handle), title=title, app=self._app_name(handle, pid), pid=pid, rect=rect, active=handle == front, minimized=minimized,
            maximized=bool(user32.IsZoomed(handle)), dialog=bool(owner) or name == "#32770", responding=not user32.IsHungAppWindow(handle),
            title_bar=bar if 8 <= bar <= 90 else 0)

    def _app_name(self, handle: int, pid: int) -> str:
        name = self._process_name(pid)
        if name.lower() == "applicationframehost":  # the frame around a store app: the app is a child window
            inner: List[int] = []

            def add(child, _data) -> bool:
                other = _pid(child)
                if other != pid:
                    inner.append(other)
                return not inner

            user32.EnumChildWindows(handle, ENUM_WINDOWS(add), 0)
            if inner:
                return self._process_name(inner[0])
        return name

    def _process_name(self, pid: int) -> str:
        known = self._names.get(pid)
        if known is not None:
            return known
        name = ""
        process = kernel32.OpenProcess(0x1000, False, pid)
        if process:
            size = wintypes.DWORD(1024)
            buffer = ctypes.create_unicode_buffer(size.value)
            if kernel32.QueryFullProcessImageNameW(process, 0, buffer, ctypes.byref(size)):
                name = Path(buffer.value).stem
            kernel32.CloseHandle(process)
        if len(self._names) > 400:  # process numbers are used again
            self._names.clear()
        self._names[pid] = name
        return name

    def _automation(self) -> _Automation:
        if getattr(self._local, "automation", None) is None:
            self._local.automation = _Automation()
        return self._local.automation

    def elements(self, window: WindowInfo, limit: int = 400) -> List[Element]:
        try:
            return self._automation().elements(window, limit)
        except Exception as error:  # an app can close or hang while it is read; OCR and vision still see it
            raise BackendError(f"UI Automation could not read the window: {error}") from error

    # ---- Mouse --------------------------------------------------------------
    def _send(self, *events: _Input) -> None:
        if not events:
            return
        block = (_Input * len(events))(*events)
        if user32.SendInput(len(events), block, ctypes.sizeof(_Input)) != len(events):
            raise BackendError(REFUSED)

    @staticmethod
    def _mouse(flags: int, dx: int = 0, dy: int = 0, data: int = 0) -> _Input:
        return _Input(kind=MOUSE, mouse=_Mouse(dx, dy, data & 0xFFFFFFFF, flags, 0, 0))

    def cursor(self) -> tuple[int, int]:
        point = wintypes.POINT()
        if not user32.GetCursorPos(ctypes.byref(point)):
            raise BackendError("The pointer position is not available: the screen may be locked.")
        return point.x, point.y

    def move(self, x: int, y: int) -> None:
        left, top, width, height = (user32.GetSystemMetrics(number) for number in (76, 77, 78, 79))
        with self._lock:
            self._send(self._mouse(MOVE | ABSOLUTE | VIRTUAL_DESK, round((x - left) * 65535 / max(1, width - 1)), round((y - top) * 65535 / max(1, height - 1))))
            if self.cursor() != (x, y):  # the 0-65535 scale can miss by a pixel
                user32.SetCursorPos(int(x), int(y))

    def button(self, name: str, down: bool) -> None:
        if user32.GetSystemMetrics(23):  # the user swapped the buttons
            name = {"left": "right", "right": "left"}.get(name, name)
        with self._lock:
            self._send(self._mouse(BUTTON_FLAGS[name][0 if down else 1]))
            (self._held.add if down else self._held.discard)(("button", name))

    def scroll(self, dx: int, dy: int) -> None:
        with self._lock:
            for amount, flag, sign in ((dy, WHEEL, -1), (dx, HWHEEL, 1)):
                for _ in range(abs(amount)):
                    self._send(self._mouse(flag, data=120 * sign * (1 if amount > 0 else -1)))
                    time.sleep(0.012)

    # ---- Keyboard -----------------------------------------------------------
    @staticmethod
    def _key(vk: int = 0, scan: int = 0, flags: int = 0) -> _Input:
        return _Input(kind=KEYBOARD, key=_Key(vk, scan, flags, 0, 0))

    def _press(self, vk: int, down: bool) -> None:
        self._send(self._key(vk, user32.MapVirtualKeyW(vk, 0), (EXTENDED if vk in EXTENDED_KEYS else 0) | (0 if down else KEY_UP)))
        (self._held.add if down else self._held.discard)(("key", vk))

    def key(self, name: str, down: bool) -> None:
        with self._lock:
            vk, shifted = VIRTUAL_KEYS.get(name, 0), False
            if not vk and len(name) == 1 and name.isascii() and name.isalnum():
                vk = ord(name.upper())  # ctrl+c is the same key under an Arabic layout
            elif not vk:
                found = user32.VkKeyScanW(name)
                if found == -1:
                    if down:
                        self.type_chunk(name)
                    return
                vk, shifted = found & 0xFF, bool(found & 0x100)
            if shifted and down:
                self._press(SHIFT, True)
            self._press(vk, down)
            if shifted and not down:
                self._press(SHIFT, False)

    def type_chunk(self, text: str) -> None:
        """Characters, not keys: the active keyboard layout does not matter."""
        with self._lock:
            for char in text.replace("\r\n", "\n"):
                if char in "\n\t":
                    vk = VIRTUAL_KEYS["enter" if char == "\n" else "tab"]
                    self._press(vk, True)
                    self._press(vk, False)
                else:
                    raw = char.encode("utf-16-le")
                    units = [int.from_bytes(raw[i : i + 2], "little") for i in range(0, len(raw), 2)]
                    self._send(*(self._key(scan=unit, flags=UNICODE | up) for unit in units for up in (0, KEY_UP)))
                time.sleep(0.002)

    def release_all(self) -> None:
        # No lock: this must work while another thread is in the middle of typing.
        events = []
        for kind, code in list(self._held):
            events.append(self._mouse(BUTTON_FLAGS[code][1]) if kind == "button" else self._key(code, user32.MapVirtualKeyW(code, 0), KEY_UP | (EXTENDED if code in EXTENDED_KEYS else 0)))
        self._held.clear()
        if events:
            block = (_Input * len(events))(*events)
            user32.SendInput(len(events), block, ctypes.sizeof(_Input))

    def clipboard_text(self) -> Optional[str]:
        for _ in range(10):  # another program may have it open
            if user32.OpenClipboard(None):
                break
            time.sleep(0.03)
        else:
            return None
        try:
            handle = user32.GetClipboardData(13)
            pointer = kernel32.GlobalLock(handle) if handle else None
            if not pointer:
                return None
            try:
                return ctypes.wstring_at(pointer, kernel32.GlobalSize(handle) // 2).split("\0", 1)[0]
            finally:
                kernel32.GlobalUnlock(handle)
        finally:
            user32.CloseClipboard()

    # ---- Windows ------------------------------------------------------------
    def focus(self, window: WindowInfo) -> None:
        with self._lock:
            if user32.IsIconic(window.id):
                user32.ShowWindowAsync(window.id, 9)
                self.wait_until(lambda: not user32.IsIconic(window.id), 1.0)
            # Windows gives the foreground only to the process that made the last input. An empty mouse event is that input.
            self._send(self._mouse(0))
            user32.SetForegroundWindow(window.id)
            if self.wait_until(lambda: user32.GetForegroundWindow() == window.id, 0.3):
                return
            mine, theirs = kernel32.GetCurrentThreadId(), user32.GetWindowThreadProcessId(user32.GetForegroundWindow() or window.id, None)
            attached = mine != theirs and user32.AttachThreadInput(mine, theirs, True)
            try:
                user32.BringWindowToTop(window.id)
                user32.SetForegroundWindow(window.id)
            finally:
                if attached:
                    user32.AttachThreadInput(mine, theirs, False)

    def minimize(self, window: WindowInfo) -> None:
        user32.ShowWindowAsync(window.id, 6)

    def maximize(self, window: WindowInfo) -> None:
        user32.ShowWindowAsync(window.id, 3)

    def restore(self, window: WindowInfo) -> None:
        user32.ShowWindowAsync(window.id, 9)

    def resize(self, window: WindowInfo, rect: Rect) -> None:
        if user32.IsZoomed(window.id):
            user32.ShowWindowAsync(window.id, 9)
            self.wait_until(lambda: not user32.IsZoomed(window.id), 1.0)
        outer, seen = _full_rect(window.id), _dwm_rect(window.id) or _full_rect(window.id)
        left, top = seen.x - outer.x, seen.y - outer.y
        if not user32.SetWindowPos(window.id, None, rect.x - left, rect.y - top, rect.w + outer.w - seen.w, rect.h + outer.h - seen.h, 0x0004 | 0x0010 | 0x4000):
            raise BackendError("Windows did not let this window be moved or resized.")

    def close(self, window: WindowInfo) -> None:
        user32.PostMessageW(window.id, 0x0010, 0, 0)

    # ---- Applications ---------------------------------------------------------
    def apps(self) -> List[AppEntry]:
        if self._apps is None:
            self._apps = self._start_menu()
        return self._apps

    def _start_menu(self) -> List[AppEntry]:
        """Everything the Start menu lists, store apps included."""
        found: Dict[str, AppEntry] = {}
        try:
            self._automation()  # prepares COM on this thread
            import comtypes.client

            folder = comtypes.client.CreateObject("Shell.Application", dynamic=True).NameSpace("shell:AppsFolder")
            items = folder.Items()
            for index in range(items.Count):
                item = items.Item(index)
                name, path = str(item.Name), str(item.Path)
                if name and not re.match(r"https?://", path) and not re.search(r"\b(uninstall|readme|website|release notes|documentation)\b|إلغاء التثبيت", name, re.IGNORECASE):
                    found.setdefault(name.lower(), AppEntry(name, path, ()))
        except Exception:  # shell policies can hide the folder; the well-known programs below still work
            pass
        for name, program in (("Notepad", "notepad.exe"), ("Calculator", "calc.exe"), ("Paint", "mspaint.exe"), ("File Explorer", "explorer.exe")):
            path = shutil.which(program)
            if path and name.lower() not in found:
                found[name.lower()] = AppEntry(name, (path,), (Path(program).stem,))
        return list(found.values())

    def launch(self, entry: AppEntry) -> Launch:
        try:
            if isinstance(entry.command, str):
                os.startfile(f"shell:AppsFolder\\{entry.command}")  # type: ignore[attr-defined]
                return Launch(entry.name)
            process = subprocess.Popen(list(entry.command), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=str(Path.home()))
        except OSError as problem:
            raise BackendError(f"{entry.name} could not start: {problem}") from problem
        return Launch(entry.name, process.pid, process)

    def open_path(self, path: str) -> None:
        try:
            os.startfile(path)  # type: ignore[attr-defined]
        except OSError as problem:
            raise BackendError(f"Windows could not open it: {problem}") from problem

    def open_url(self, url: str) -> None:
        self.open_path(url)

    def on_hotkey(self, combo: str, callback: Callable[[], None]) -> bool:
        *mods, key = combo.split("+")
        flags = sum({"alt": 1, "ctrl": 2, "shift": 4, "win": 8}[mod] for mod in mods) | 0x4000
        vk = VIRTUAL_KEYS.get(key) or ord(key.upper())
        ready, accepted, thread = threading.Event(), [], []

        def listen() -> None:  # the shortcut belongs to the thread that registered it
            thread.append(kernel32.GetCurrentThreadId())
            accepted.append(bool(user32.RegisterHotKey(None, 1, flags, vk)))
            ready.set()
            message = wintypes.MSG()
            while accepted[0] and user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
                if message.message == 0x0312:
                    callback()

        threading.Thread(target=listen, name="aso-hotkey", daemon=True).start()
        ready.wait(2)
        self.stop_hotkey = lambda: thread and user32.PostThreadMessageW(thread[0], 0x0012, 0, 0)  # WM_QUIT; the shortcut ends with its thread
        return bool(accepted and accepted[0])

    def checks(self) -> List[tuple[str, bool, str]]:
        try:
            self._automation()
            reads, detail = True, "UI Automation"
        except Exception as error:
            reads, detail = False, f"UI Automation is not available: {error}"
        return [("accessibility", reads, detail)]
