"""Linux with X11: XTEST input, EWMH windows, and AT-SPI accessibility when it is installed."""

from __future__ import annotations

import ctypes
import os
import shlex
import select
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import numpy as np
from Xlib import X, XK, Xutil, display, error
from Xlib.ext import randr, xtest
from Xlib.protocol import event

from ..geometry import Rect
from .base import APP_ALIASES, AppEntry, BackendError, DesktopBackend, Element, Launch, Screen, WindowInfo

KEYSYMS = {
    "ctrl": "Control_L", "alt": "Alt_L", "shift": "Shift_L", "win": "Super_L", "enter": "Return", "esc": "Escape",
    "tab": "Tab", "space": "space", "backspace": "BackSpace", "delete": "Delete", "insert": "Insert", "home": "Home",
    "end": "End", "pageup": "Page_Up", "pagedown": "Page_Down", "up": "Up", "down": "Down", "left": "Left",
    "right": "Right", "printscreen": "Print", "menu": "Menu", **{f"f{n}": f"F{n}" for n in range(1, 13)},
}
BUTTONS = {"left": 1, "middle": 2, "right": 3}


class _XkbState(ctypes.Structure):
    _fields_ = [(name, kind) for name, kind in (
        ("group", ctypes.c_ubyte), ("locked_group", ctypes.c_ubyte), ("base_group", ctypes.c_ushort),
        ("latched_group", ctypes.c_ushort), ("mods", ctypes.c_ubyte), ("base_mods", ctypes.c_ubyte),
        ("latched_mods", ctypes.c_ubyte), ("locked_mods", ctypes.c_ubyte), ("compat_state", ctypes.c_ubyte),
        ("grab_mods", ctypes.c_ubyte), ("compat_grab_mods", ctypes.c_ubyte), ("lookup_mods", ctypes.c_ubyte),
        ("compat_lookup_mods", ctypes.c_ubyte), ("ptr_buttons", ctypes.c_ushort))]


class _Layout:
    """Which keyboard layout is active. Typing must not depend on it, so it is switched and put back."""

    def __init__(self) -> None:
        self._x11 = self._handle = None
        try:
            self._x11 = ctypes.CDLL("libX11.so.6")
            self._x11.XOpenDisplay.restype = ctypes.c_void_p
            self._x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
            self._x11.XkbGetState.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.POINTER(_XkbState)]
            self._x11.XkbLockGroup.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint]
            self._x11.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
            self._handle = self._x11.XOpenDisplay(None)
        except (OSError, AttributeError):
            self._handle = None

    def group(self) -> int:
        if not self._handle:
            return 0
        state = _XkbState()
        self._x11.XkbGetState(self._handle, 0x100, ctypes.byref(state))
        return state.group

    def lock(self, group: int) -> None:
        if self._handle:
            self._x11.XkbLockGroup(self._handle, 0x100, group)
            self._x11.XSync(self._handle, 0)


class X11Backend(DesktopBackend):
    name = "x11"

    def __init__(self) -> None:
        self._lock = threading.RLock()
        try:
            self._display = display.Display()
        except (error.DisplayError, OSError) as problem:
            raise BackendError(f"Cannot connect to the desktop: {problem}") from problem
        for extension in ("XTEST", "RANDR"):
            if not self._display.has_extension(extension):
                raise BackendError(f"The X server has no {extension} extension, which mouse and keyboard control needs.")
        self._root = self._display.screen().root
        self._layout = _Layout()
        self._held: set = set()
        self._spare: Dict[str, int] = {}
        self._keymap: Dict[int, tuple] = {}
        self._apps: Optional[List[AppEntry]] = None
        self._atspi = None
        self._shared_memory = True
        self._read_keymap()
        # Windows can vanish between two requests; that is normal, not an error to print.
        self._display.set_error_handler(lambda *_: None)

    # ---- Seeing -------------------------------------------------------------
    def grab(self, rect: Optional[Rect] = None) -> np.ndarray:
        if self._shared_memory:
            try:
                return super().grab(rect)
            except (BackendError, OSError):
                if (rect or self.bounds()).intersection(self.bounds()).area == 0:
                    raise
                self._shared_memory = False  # mss lacks a library here; the plain X request always works
        with self._lock:
            area = (rect or self.bounds()).intersection(self.bounds())
            rows = []
            for top in range(area.y, area.bottom, 256):  # one X reply has a size limit
                height = min(256, area.bottom - top)
                reply = self._root.get_image(area.x, top, area.w, height, X.ZPixmap, 0xFFFFFFFF)
                rows.append(np.frombuffer(reply.data, np.uint8).reshape(height, area.w, 4)[:, :, :3])
            return np.concatenate(rows)

    def screens(self) -> List[Screen]:
        with self._lock:
            found = []
            try:
                resources = randr.get_screen_resources_current(self._root)
                primary = randr.get_output_primary(self._root).output
                for output in resources.outputs:
                    info = randr.get_output_info(self._root, output, resources.config_timestamp)
                    if not info.crtc:
                        continue
                    crtc = randr.get_crtc_info(self._root, info.crtc, resources.config_timestamp)
                    if crtc.width and crtc.height:
                        found.append((Rect(crtc.x, crtc.y, crtc.width, crtc.height), output == primary))
            except (error.XError, AttributeError):
                found = []
            if not found:
                size = self._root.get_geometry()
                found = [(Rect(0, 0, size.width, size.height), True)]
        found.sort(key=lambda item: (item[0].x, item[0].y))
        if not any(primary for _, primary in found):
            found[0] = (found[0][0], True)
        return [Screen(index, rect, primary) for index, (rect, primary) in enumerate(found)]

    def _atom(self, name: str) -> int:
        return self._display.intern_atom(name)

    def _property(self, window, name: str, kind: int = X.AnyPropertyType):
        try:
            found = window.get_full_property(self._atom(name), kind)
        except error.XError:
            return None
        return found.value if found is not None else None

    def _title(self, window) -> str:
        value = self._property(window, "_NET_WM_NAME")
        if value is None:
            value = self._property(window, "WM_NAME") or b""
        return value.decode("utf-8", "replace") if isinstance(value, bytes) else str(value)

    def windows(self) -> List[WindowInfo]:
        with self._lock:
            stacking = self._property(self._root, "_NET_CLIENT_LIST_STACKING")
            ids = list(stacking if stacking is not None else self._property(self._root, "_NET_CLIENT_LIST") or [])
            active = self._property(self._root, "_NET_ACTIVE_WINDOW")
            active_id = int(active[0]) if active is not None and len(active) else 0
            names = {self._atom(name): name for name in (
                "_NET_WM_STATE_HIDDEN", "_NET_WM_STATE_MAXIMIZED_VERT", "_NET_WM_STATE_MAXIMIZED_HORZ",
                "_NET_WM_STATE_MODAL", "_NET_WM_WINDOW_TYPE_DOCK", "_NET_WM_WINDOW_TYPE_DESKTOP",
                "_NET_WM_WINDOW_TYPE_DIALOG", "_NET_WM_WINDOW_TYPE_NOTIFICATION")}
            found = []
            for window_id in self._top_first(ids):
                info = self._describe(int(window_id), active_id, names)
                if info:
                    found.append(info)
            return found

    def _top_first(self, ids: List[int]) -> List[int]:
        """The real order, from the server's own window tree. Some window managers publish a wrong list, with a dialog under its window."""
        try:
            level = {child.id: index for index, child in enumerate(self._root.query_tree().children)}
        except error.XError:
            return list(reversed(ids))
        listed = {int(window_id): index for index, window_id in enumerate(ids)}

        def height(window_id: int) -> Tuple[int, int]:
            current = window_id
            for _ in range(8):  # a client sits inside one or more frames
                if current in level:
                    return level[current], listed[window_id]
                try:
                    current = self._display.create_resource_object("window", current).query_tree().parent.id
                except (error.XError, AttributeError):
                    break
            return -1, listed[window_id]
        return sorted(listed, key=height, reverse=True)

    def _describe(self, window_id: int, active_id: int, names: Dict[int, str]) -> Optional[WindowInfo]:
        window = self._display.create_resource_object("window", window_id)
        try:
            size = window.get_geometry()
            position = window.translate_coords(self._root, 0, 0)
            # translate_coords answers "where the root's origin is", hence the signs.
            x, y = -position.x, -position.y
            kinds = {names.get(value, "") for value in self._property(window, "_NET_WM_WINDOW_TYPE") or []}
            if kinds & {"_NET_WM_WINDOW_TYPE_DOCK", "_NET_WM_WINDOW_TYPE_DESKTOP"}:
                return None
            states = {names.get(value, "") for value in self._property(window, "_NET_WM_STATE") or []}
            extents = self._property(window, "_NET_FRAME_EXTENTS")
            left, right, top, bottom = (int(v) for v in extents[:4]) if extents is not None and len(extents) >= 4 else (0, 0, 0, 0)
            pid_value = self._property(window, "_NET_WM_PID")
            pid = int(pid_value[0]) if pid_value is not None and len(pid_value) else 0
            wm_class = window.get_wm_class()
            transient = window.get_wm_transient_for()
        except (error.XError, AttributeError):
            return None
        return WindowInfo(
            id=window_id,
            title=self._title(window),
            app=(wm_class[1] if wm_class else "") or _process_name(pid),
            pid=pid,
            rect=Rect(x - left, y - top, size.width + left + right, size.height + top + bottom),
            active=window_id == active_id,
            minimized="_NET_WM_STATE_HIDDEN" in states,
            maximized={"_NET_WM_STATE_MAXIMIZED_VERT", "_NET_WM_STATE_MAXIMIZED_HORZ"} <= states,
            dialog=bool(transient) or "_NET_WM_WINDOW_TYPE_DIALOG" in kinds or "_NET_WM_STATE_MODAL" in states,
            responding=_process_state(pid) not in ("T", "Z"),
            title_bar=top,
        )

    def elements(self, window: WindowInfo, limit: int = 400) -> List[Element]:
        if self._atspi is None:
            from .atspi import AtspiReader

            self._atspi = AtspiReader()
        return self._atspi.elements(window, limit)

    # ---- Mouse --------------------------------------------------------------
    def cursor(self) -> tuple[int, int]:
        with self._lock:
            pointer = self._root.query_pointer()
            return pointer.root_x, pointer.root_y

    def _fake(self, kind: int, detail: int = 0, x: int = 0, y: int = 0) -> None:
        xtest.fake_input(self._display, kind, detail, x=x, y=y)
        self._display.sync()

    def move(self, x: int, y: int) -> None:
        with self._lock:
            self._fake(X.MotionNotify, 0, int(x), int(y))

    def button(self, name: str, down: bool) -> None:
        with self._lock:
            number = BUTTONS[name]
            self._fake(X.ButtonPress if down else X.ButtonRelease, number)
            (self._held.add if down else self._held.discard)(("button", number))

    def scroll(self, dx: int, dy: int) -> None:
        with self._lock:
            for amount, less, more in ((dy, 4, 5), (dx, 6, 7)):
                for _ in range(abs(amount)):
                    number = more if amount > 0 else less
                    self._fake(X.ButtonPress, number)
                    self._fake(X.ButtonRelease, number)
                    time.sleep(0.012)

    # ---- Keyboard -----------------------------------------------------------
    def _read_keymap(self) -> None:
        low, high = self._display.display.info.min_keycode, self._display.display.info.max_keycode
        rows = self._display.get_keyboard_mapping(low, high - low + 1)
        modifier_codes = {code for row in self._display.get_modifier_mapping() for code in row if code}
        self._keymap.clear()
        self._free = []
        for offset, row in enumerate(rows):
            code = low + offset
            if not any(row):
                if code not in modifier_codes:
                    self._free.append(code)
                continue
            for level in (0, 1):
                if level < len(row) and row[level]:
                    self._keymap.setdefault(row[level], (code, bool(level)))
        self._free.reverse()

    def key(self, name: str, down: bool) -> None:
        with self._lock:
            if name in KEYSYMS:
                symbol = XK.string_to_keysym(KEYSYMS[name])
            else:
                symbol = _char_keysym(name)
            entry = self._keymap.get(symbol)
            if entry is None:
                code = self._spare_code(name)
            else:
                code = entry[0]
                if entry[1] and down:  # a shifted symbol such as "+" in ctrl++
                    self._raw_key(self._keymap[XK.string_to_keysym("Shift_L")][0], True)
            self._raw_key(code, down)
            if entry and entry[1] and not down:
                self._raw_key(self._keymap[XK.string_to_keysym("Shift_L")][0], False)

    def _raw_key(self, code: int, down: bool) -> None:
        self._fake(X.KeyPress if down else X.KeyRelease, code)
        (self._held.add if down else self._held.discard)(("key", code))

    def _spare_code(self, char: str) -> int:
        """Lend an unused key to a character the layout does not have, such as Arabic letters."""
        if char in self._spare:
            return self._spare[char]
        if not self._free:
            if not self._spare:
                raise BackendError("The keyboard has no free key to type this character.")
            time.sleep(0.12)  # let apps read the old letters before their keys change
            self._free = list(self._spare.values())
            self._spare.clear()
        code = self._free.pop()
        symbol = _char_keysym(char)
        self._display.change_keyboard_mapping(code, [(symbol, symbol, symbol, symbol)])
        self._display.sync()
        self._spare[char] = code
        return code

    def type_chunk(self, text: str) -> None:
        with self._lock:
            group = self._layout.group()
            if group:
                self._layout.lock(0)
            caps = bool(self._root.query_pointer().mask & X.LockMask)
            shift = self._keymap[XK.string_to_keysym("Shift_L")][0]
            try:
                missing = [ch for ch in dict.fromkeys(text) if _char_keysym(ch) not in self._keymap and ch not in self._spare]
                for ch in missing:
                    self._spare_code(ch)
                if missing:
                    time.sleep(0.06)
                for ch in text:
                    entry = self._keymap.get(_char_keysym(ch))
                    code, shifted = entry if entry else (self._spare_code(ch), False)
                    if caps and ch.isalpha() and entry:
                        shifted = not shifted
                    if shifted:
                        self._raw_key(shift, True)
                    self._raw_key(code, True)
                    self._raw_key(code, False)
                    if shifted:
                        self._raw_key(shift, False)
                    time.sleep(0.004 if entry else 0.008)
            finally:
                if group:
                    time.sleep(0.05)
                    self._layout.lock(group)

    def release_all(self) -> None:
        # Its own connection: the emergency stop must never wait for the one in use.
        held = list(self._held)
        self._held.clear()
        try:
            connection = display.Display()
        except (error.DisplayError, OSError):
            return
        try:
            for kind, code in held:
                xtest.fake_input(connection, X.KeyRelease if kind == "key" else X.ButtonRelease, code)
            for code in [code for row in connection.get_modifier_mapping()[:1] for code in row if code]:
                if connection.query_keymap()[code // 8] & (1 << (code % 8)):
                    xtest.fake_input(connection, X.KeyRelease, code)
            connection.sync()
        finally:
            connection.close()

    def clipboard_text(self) -> Optional[str]:
        connection = display.Display()
        try:
            window = connection.screen().root.create_window(0, 0, 1, 1, 0, X.CopyFromParent)
            wanted, target = connection.intern_atom("UTF8_STRING"), connection.intern_atom("ASO_CLIPBOARD")
            window.convert_selection(connection.intern_atom("CLIPBOARD"), wanted, target, X.CurrentTime)
            connection.flush()
            deadline = time.monotonic() + 0.8
            while time.monotonic() < deadline:
                if not connection.pending_events():
                    time.sleep(0.01)
                    continue
                reply = connection.next_event()
                if reply.type == X.SelectionNotify:
                    if not reply.property:
                        return None
                    found = window.get_full_property(target, X.AnyPropertyType)
                    return found.value.decode("utf-8", "replace") if found and isinstance(found.value, bytes) else None
            return None
        finally:
            connection.close()

    # ---- Windows ------------------------------------------------------------
    def _message(self, window_id: int, name: str, data: list) -> None:
        window = self._display.create_resource_object("window", window_id)
        packet = event.ClientMessage(window=window, client_type=self._atom(name), data=(32, (data + [0] * 5)[:5]))
        self._root.send_event(packet, event_mask=X.SubstructureRedirectMask | X.SubstructureNotifyMask)
        self._display.sync()

    def focus(self, window: WindowInfo) -> None:
        with self._lock:
            self._message(window.id, "_NET_ACTIVE_WINDOW", [2, X.CurrentTime, 0])

    def minimize(self, window: WindowInfo) -> None:
        with self._lock:
            self._message(window.id, "WM_CHANGE_STATE", [Xutil.IconicState])

    def _maximized(self, window: WindowInfo, on: bool) -> None:
        self._message(window.id, "_NET_WM_STATE", [
            1 if on else 0, self._atom("_NET_WM_STATE_MAXIMIZED_VERT"), self._atom("_NET_WM_STATE_MAXIMIZED_HORZ"), 2])

    def maximize(self, window: WindowInfo) -> None:
        with self._lock:
            if window.minimized:
                self.focus(window)
            self._maximized(window, True)

    def restore(self, window: WindowInfo) -> None:
        with self._lock:
            if window.minimized:
                self.focus(window)
            elif window.maximized:
                self._maximized(window, False)

    def resize(self, window: WindowInfo, rect: Rect) -> None:
        with self._lock:
            if window.maximized:
                self._maximized(window, False)
            target = self._display.create_resource_object("window", window.id)
            extents = self._property(target, "_NET_FRAME_EXTENTS")
            left, right, top, bottom = (int(v) for v in extents[:4]) if extents is not None and len(extents) >= 4 else (0, 0, 0, 0)
            target.configure(x=rect.x, y=rect.y, width=max(1, rect.w - left - right), height=max(1, rect.h - top - bottom))
            self._display.sync()

    def close(self, window: WindowInfo) -> None:
        with self._lock:
            self._message(window.id, "_NET_CLOSE_WINDOW", [X.CurrentTime, 2])

    # ---- Applications ---------------------------------------------------------
    def apps(self) -> List[AppEntry]:
        if self._apps is None:
            self._apps = _desktop_entries()
        return self._apps

    def launch(self, entry: AppEntry) -> Launch:
        command = list(entry.command)
        try:
            process = subprocess.Popen(
                command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                start_new_session=True, cwd=str(Path.home()))
        except OSError as problem:
            raise BackendError(f"{entry.name} could not start: {problem}") from problem
        return Launch(entry.name, process.pid, process)

    def _xdg_open(self, target: str) -> None:
        opener = shutil.which("xdg-open") or shutil.which("gio")
        if not opener:
            raise BackendError("This desktop has no xdg-open, so files and links cannot be opened.")
        command = [opener, "open", target] if opener.endswith("gio") else [opener, target]
        subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)

    def open_path(self, path: str) -> None:
        self._xdg_open(path)

    def open_url(self, url: str) -> None:
        self._xdg_open(url)

    def on_hotkey(self, combo: str, callback: Callable[[], None]) -> bool:
        *mods, key = combo.split("+")
        masks = {"ctrl": X.ControlMask, "alt": X.Mod1Mask, "shift": X.ShiftMask, "win": X.Mod4Mask}
        mask = sum(masks[mod] for mod in mods)
        connection = display.Display()
        root = connection.screen().root
        code = connection.keysym_to_keycode(XK.string_to_keysym(KEYSYMS.get(key, key)))
        if not code:
            connection.close()
            return False
        refused = error.CatchError(error.BadAccess)
        for extra in (0, X.LockMask, X.Mod2Mask, X.LockMask | X.Mod2Mask):  # with Caps Lock or Num Lock on
            root.grab_key(code, mask | extra, True, X.GrabModeAsync, X.GrabModeAsync, onerror=refused)
        connection.sync()
        if refused.get_error():
            connection.close()
            return False

        stopped = threading.Event()

        def listen() -> None:
            while not stopped.is_set():
                try:
                    if connection.pending_events():
                        if connection.next_event().type == X.KeyPress:
                            callback()
                    else:
                        select.select([connection], [], [], 0.25)
                except (error.ConnectionClosedError, OSError):
                    return
            connection.close()  # the X server gives the shortcut back

        listener = threading.Thread(target=listen, name="aso-hotkey", daemon=True)
        listener.start()

        def stop() -> None:
            stopped.set()
            listener.join(1)

        self.stop_hotkey = stop
        return True

    def checks(self) -> List[tuple[str, bool, str]]:
        with self._lock:
            supported = {self._display.get_atom_name(atom) for atom in self._property(self._root, "_NET_SUPPORTED") or []}
        needed = {"_NET_ACTIVE_WINDOW", "_NET_CLIENT_LIST"}
        from .atspi import AtspiReader

        reader = AtspiReader()
        return [
            ("window manager", needed <= supported, "EWMH window control" if needed <= supported else "no EWMH window manager is running"),
            ("accessibility", reader.available, "AT-SPI" if reader.available else "AT-SPI is not installed; reading by OCR and computer vision"),
        ]

    def shutdown(self) -> None:
        super().shutdown()
        with self._lock:
            for code in self._spare.values():
                self._display.change_keyboard_mapping(code, [(0, 0, 0, 0)])
            self._spare.clear()
            self._display.sync()


def _char_keysym(char: str) -> int:
    if char == "\n":
        return XK.string_to_keysym("Return")
    if char == "\t":
        return XK.string_to_keysym("Tab")
    point = ord(char)
    return point if 0x20 <= point <= 0x7E or 0xA0 <= point <= 0xFF else 0x01000000 | point


def _process_name(pid: int) -> str:
    try:
        return Path(f"/proc/{pid}/comm").read_text().strip() if pid else ""
    except OSError:
        return ""


def _process_state(pid: int) -> str:
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0] if pid else ""
    except (OSError, IndexError):
        return ""


def _desktop_entries() -> List[AppEntry]:
    folders = [Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")]
    folders += [Path(part) for part in (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":") if part]
    found: Dict[str, AppEntry] = {}
    for folder in folders:
        for path in sorted((folder / "applications").glob("**/*.desktop")):
            if path.name in found:
                continue
            values: Dict[str, str] = {}
            section = ""
            try:
                lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
            except OSError:
                continue
            for line in lines:
                line = line.strip()
                if line.startswith("["):
                    section = line
                elif section == "[Desktop Entry]" and "=" in line and not line.startswith("#"):
                    key, _, value = line.partition("=")
                    values.setdefault(key.strip(), value.strip())
            if values.get("Type", "Application") != "Application" or values.get("NoDisplay") == "true" or not values.get("Exec"):
                continue
            try:
                command = [part for part in shlex.split(values["Exec"]) if not part.startswith("%")]
            except ValueError:
                continue
            if not command or not (shutil.which(command[0])):
                continue
            keywords = tuple(filter(None, (values.get("Name[ar]", ""), path.stem, Path(command[0]).name)))
            found[path.name] = AppEntry(values.get("Name", path.stem), tuple(command), keywords)
    # Known graphical programs that were installed without a menu entry. Only these names:
    # a program found by any other name in PATH is a command, not an application.
    commands = {Path(entry.command[0]).name for entry in found.values()}
    for spellings in APP_ALIASES.values():
        for name in spellings:
            if name.isascii() and " " not in name and name not in commands and shutil.which(name):
                found[f"path:{name}"] = AppEntry(name, (shutil.which(name),), ())
    return list(found.values())
