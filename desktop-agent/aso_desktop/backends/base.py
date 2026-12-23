"""What a platform must provide. Everything here acts on the real computer."""

from __future__ import annotations

import subprocess
import threading
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Callable, List, Optional

import numpy as np

from ..geometry import Rect
from ..text import normalize, similarity


class BackendError(RuntimeError):
    """The operating system refused or could not do what was asked."""


@dataclass(frozen=True)
class Screen:
    index: int
    rect: Rect
    primary: bool = False


@dataclass(frozen=True)
class WindowInfo:
    id: int
    title: str
    app: str
    pid: int
    rect: Rect
    active: bool = False
    minimized: bool = False
    maximized: bool = False
    dialog: bool = False
    responding: bool = True
    title_bar: int = 0  # height of the frame's own title bar


@dataclass
class Element:
    """One thing on the screen. `source` says where the knowledge comes from:
    dom, a11y (accessibility), ocr (text) or cv (shape)."""

    kind: str
    text: str
    rect: Rect
    source: str
    id: int = 0
    value: str = ""
    color: str = ""
    states: tuple = ()
    password: bool = False
    confidence: float = 1.0
    window: int = 0
    suspicious: bool = False

    @property
    def name(self) -> str:
        return self.text or self.value


@dataclass(frozen=True)
class AppEntry:
    name: str
    command: object
    keywords: tuple = ()


@dataclass
class Launch:
    app: str
    pid: int = 0
    process: Optional[subprocess.Popen] = field(default=None, repr=False)


# Everyday names, in both languages, to the names programs really have.
APP_ALIASES = {
    "chrome": ("google chrome", "chrome", "chromium", "كروم", "جوجل كروم"),
    "edge": ("microsoft edge", "edge", "ايدج"),
    "firefox": ("firefox", "فايرفوكس"),
    "browser": ("google chrome", "microsoft edge", "firefox", "chromium", "browser", "المتصفح", "متصفح"),
    "notepad": ("notepad", "text editor", "gedit", "gnome-text-editor", "mousepad", "kate", "xed", "المفكره", "مفكره", "محرر النصوص"),
    "calculator": ("calculator", "gnome-calculator", "kcalc", "الاله الحاسبه", "اله حاسبه", "الحاسبه", "حاسبه"),
    "files": ("file explorer", "explorer", "files", "nautilus", "dolphin", "thunar", "nemo", "الملفات", "مستكشف الملفات", "مدير الملفات"),
    "settings": ("settings", "gnome-control-center", "systemsettings", "الاعدادات", "اعدادات"),
    "word": ("word", "microsoft word", "وورد"),
    "excel": ("excel", "microsoft excel", "اكسل", "اكسيل"),
    "powerpoint": ("powerpoint", "microsoft powerpoint", "باوربوينت"),
    "outlook": ("outlook", "outlook (classic)", "اوتلوك"),
    "vscode": ("visual studio code", "code", "vs code", "vscode", "في اس كود"),
    "terminal": ("terminal", "windows terminal", "gnome-terminal", "konsole", "xterm", "الطرفيه", "سطر الاوامر"),
    "paint": ("paint", "الرسام"),
    "whatsapp": ("whatsapp", "واتساب", "واتس"),
    "telegram": ("telegram desktop", "telegram", "تيليجرام", "تلجرام"),
    "spotify": ("spotify", "سبوتيفاي"),
    "vlc": ("vlc media player", "vlc"),
}


def alias_names(wanted: str) -> List[str]:
    """Every name worth trying for what the user said, most exact first."""
    target = normalize(wanted)
    names = [target]
    for group in APP_ALIASES.values():
        spellings = [normalize(name) for name in group]
        if target in spellings:
            names.extend(name for name in spellings if name not in names)
    return names


def match_app(wanted: str, apps: List[AppEntry]) -> Optional[AppEntry]:
    """Exact name, then whole-word match, then a close spelling. A weak match is no match."""
    for name in alias_names(wanted):
        for app in apps:
            if normalize(app.name) == name or name in (normalize(k) for k in app.keywords):
                return app
    for name in alias_names(wanted):
        if len(name) < 3:
            continue
        inside = [app for app in apps if f" {name} " in f" {normalize(app.name)} "]
        if inside:
            return min(inside, key=lambda app: len(app.name))
    best = max(apps, key=lambda app: similarity(app.name, wanted), default=None)
    return best if best and similarity(best.name, wanted) >= 0.84 else None


class DesktopBackend(ABC):
    name = "base"

    # ---- Seeing -------------------------------------------------------------
    @abstractmethod
    def screens(self) -> List[Screen]: ...

    def bounds(self) -> Rect:
        rects = [screen.rect for screen in self.screens()]
        total = rects[0]
        for rect in rects[1:]:
            total = total.union(rect)
        return total

    def grab(self, rect: Optional[Rect] = None) -> np.ndarray:
        """Real pixels as BGR. mss keeps one connection per thread."""
        import mss

        if not hasattr(self, "_mss"):
            self._mss = threading.local()
        area = (rect or self.bounds()).intersection(self.bounds())
        if area.area == 0:
            raise BackendError("That area is outside every screen.")
        for attempt in range(2):
            try:
                if getattr(self._mss, "handle", None) is None:
                    self._mss.handle = mss.MSS() if hasattr(mss, "MSS") else mss.mss()
                shot = self._mss.handle.grab({"left": area.x, "top": area.y, "width": area.w, "height": area.h})
                return np.frombuffer(shot.bgra, np.uint8).reshape(shot.height, shot.width, 4)[:, :, :3].copy()
            except mss.exception.ScreenShotError as error:
                self._mss.handle = None
                if attempt:
                    raise BackendError(f"The screen could not be captured: {error}") from error
        raise BackendError("The screen could not be captured.")

    @abstractmethod
    def windows(self) -> List[WindowInfo]:
        """Visible top-level windows, front to back."""

    def active_window(self) -> Optional[WindowInfo]:
        return next((window for window in self.windows() if window.active), None)

    def elements(self, window: WindowInfo, limit: int = 400) -> List[Element]:
        """Accessibility elements of a window, or nothing when it exposes none."""
        return []

    # ---- Mouse and keyboard -------------------------------------------------
    @abstractmethod
    def cursor(self) -> tuple[int, int]: ...

    @abstractmethod
    def move(self, x: int, y: int) -> None: ...

    @abstractmethod
    def button(self, name: str, down: bool) -> None: ...

    @abstractmethod
    def scroll(self, dx: int, dy: int) -> None: ...

    @abstractmethod
    def key(self, name: str, down: bool) -> None: ...

    @abstractmethod
    def type_chunk(self, text: str) -> None: ...

    @abstractmethod
    def release_all(self) -> None:
        """Let go of every key and button. Safe to call from any thread at any time."""

    def clipboard_text(self) -> Optional[str]:
        return None

    def double_click_seconds(self) -> float:
        return 0.08

    # ---- Windows and applications --------------------------------------------
    @abstractmethod
    def focus(self, window: WindowInfo) -> None: ...

    @abstractmethod
    def minimize(self, window: WindowInfo) -> None: ...

    @abstractmethod
    def maximize(self, window: WindowInfo) -> None: ...

    @abstractmethod
    def restore(self, window: WindowInfo) -> None: ...

    @abstractmethod
    def resize(self, window: WindowInfo, rect: Rect) -> None: ...

    @abstractmethod
    def close(self, window: WindowInfo) -> None: ...

    @abstractmethod
    def apps(self) -> List[AppEntry]: ...

    @abstractmethod
    def launch(self, entry: AppEntry) -> Launch: ...

    @abstractmethod
    def open_path(self, path: str) -> None: ...

    @abstractmethod
    def open_url(self, url: str) -> None: ...

    stop_hotkey: Callable[[], None] = staticmethod(lambda: None)  # gives the shortcut back; set by on_hotkey

    def on_hotkey(self, combo: str, callback: Callable[[], None]) -> bool:
        """Call back on a global shortcut. Returns False when the system refuses it."""
        return False

    # ---- Helpers --------------------------------------------------------------
    def wait_until(self, check: Callable[[], bool], seconds: float, every: float = 0.05) -> bool:
        deadline = time.monotonic() + seconds
        while True:
            if check():
                return True
            if time.monotonic() >= deadline:
                return False
            time.sleep(every)

    def checks(self) -> List[tuple[str, bool, str]]:
        """(name, ok, detail) lines for `aso-desktop doctor`."""
        return []

    def shutdown(self) -> None:
        self.stop_hotkey()
        self.release_all()
