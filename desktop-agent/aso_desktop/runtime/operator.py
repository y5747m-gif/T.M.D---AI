"""Carries out one approved action on the real computer. It reports what it did, never that it worked:
that is for the verifier, which looks at the screen afterwards."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional, Tuple
from urllib.parse import quote_plus

from ..actions import Action
from ..backends.base import AppEntry, BackendError, DesktopBackend, Element, WindowInfo, match_app
from ..config import Settings
from ..geometry import Rect
from ..perception.dom import BrowserDom, DomError
from ..perception.scene import Scene, is_own
from ..text import clip, has_arabic, normalize, one_line, similarity
from . import files
from .hands import Gate, Hands
from .injection import sanitize


@dataclass
class Outcome:
    detail: str  # one line for the log
    error: str = ""  # why it could not even be tried
    window: Optional[WindowInfo] = None
    path: Optional[Path] = None
    page_text: str = ""
    injections: List[str] = field(default_factory=list)
    app: Optional[AppEntry] = None


SEARCH_URL = "https://www.google.com/search?q="


class Operator:
    def __init__(self, backend: DesktopBackend, hands: Hands, gate: Gate, settings: Settings, dom: Optional[BrowserDom]) -> None:
        self.backend, self.hands, self.gate, self.settings, self.dom = backend, hands, gate, settings, dom

    # ---- Finding the target ---------------------------------------------------------
    def locate(self, action: Action, scene: Scene) -> Tuple[Optional[Element], Optional[Tuple[int, int]], str]:
        """The element and the exact pixel for an action, or why it could not be found."""
        if action.id is not None:
            element = scene.element(action.id)
            if element is None:
                return None, None, f"there is no element [{action.id}] on the current screen"
            return element, element.rect.center, ""
        if action.label:
            found = [e for e in scene.find(action.label) if not action.kind == "type" or e.kind in ("field", "area")]
            if not found:
                return None, None, f'"{action.label}" is not on the screen'
            controls = [e for e in found if e.kind != "text"] or found
            names = {normalize(e.name) for e in controls}
            if len(controls) > 1 and (len(names) > 1 or action.kind != "move"):
                return None, None, f'"{action.label}" matches more than one element: ' + ", ".join(f"[{e.id}] {e.kind} \"{clip(e.name, 40)}\"" for e in controls[:5])
            return controls[0], controls[0].rect.center, ""
        if action.has_point:
            view = scene.bounds if scene.active is None else self.view_rect(scene)
            point = (round(view.x + action.x / 1000 * (view.w - 1)), round(view.y + action.y / 1000 * (view.h - 1)))
            return scene.element_at(*point), point, ""
        return None, None, ""

    @staticmethod
    def view_rect(scene: Scene) -> Rect:
        """The monitor that holds the active window: the area the vision picture shows."""
        if scene.active:
            best = max(scene.screens, key=lambda s: s.rect.intersection(scene.active.rect).area)
            if best.rect.intersects(scene.active.rect):
                return best.rect
        return next((s.rect for s in scene.screens if s.primary), scene.bounds)

    def window_for(self, action: Action, scene: Scene) -> Tuple[Optional[WindowInfo], str]:
        name = action.get("window")
        if not name:
            return scene.active, "" if scene.active else "no window is open"
        window = scene.find_window(name)
        titles = ", ".join(f'"{clip(w.title, 40)}"' for w in scene.windows[:8] if not is_own(w))
        return window, "" if window else f'no open window matches "{name}". Open windows: {titles or "none"}'

    def focus(self, window: Optional[WindowInfo]) -> bool:
        """Bring the window to the front and make sure the system agrees before anything is typed."""
        if window is None:
            return False
        current = self.backend.active_window()
        if current and current.id == window.id and not current.minimized:
            return True
        for _ in range(3):
            self.gate.check()
            self.backend.focus(window)
            if self.backend.wait_until(lambda: (lambda w: w is not None and w.id == window.id)(self.backend.active_window()), 0.9):
                self.gate.sleep(0.08)
                return True
        return False

    # ---- Doing it -------------------------------------------------------------------
    def perform(self, action: Action, scene: Scene, target: Optional[Element], point: Optional[Tuple[int, int]], window: Optional[WindowInfo]) -> Outcome:
        self.gate.check()
        self.hands.begin()
        outcome = Outcome(self.describe(action, target), window=window)
        try:
            getattr(self, f"_do_{action.kind}")(action, scene, target, point, window, outcome)
        except (BackendError, DomError, files.PathError, OSError) as error:
            outcome.error = clip(one_line(error), 300)
        return outcome

    @staticmethod
    def describe(action: Action, target: Optional[Element]) -> str:
        parts = [action.kind]
        if target is not None:
            parts.append(f'{target.kind} "{clip(one_line(target.text or target.value) or "no name", 60)}"')
        elif action.label:
            parts.append(f'"{action.label}"')
        elif action.has_point:
            parts.append(f"at {action.x:.0f},{action.y:.0f}")
        for name in ("app", "window", "url", "query", "path", "keys", "direction", "text", "question"):
            value = action.get(name)
            if value is not None:
                parts.append(str(value) if name in ("keys", "direction") else f'"{clip(one_line(value), 140)}"')
        if action.get("enter"):
            parts.append("and enter")
        return " ".join(parts)

    def _point(self, scene: Scene, point, window) -> Tuple[int, int]:
        if point is None:
            raise BackendError("There is nothing to point at.")
        if window is not None and not self.focus(window):
            raise BackendError(f"The window \"{clip(window.title, 60)}\" could not be brought to the front.")
        current = next((w for w in self.backend.windows() if not w.minimized and w.rect.contains(*point)), None)
        if is_own(current):
            raise BackendError("ASO's own window covers this place.")
        if window is not None and current is not None and current.id != window.id:
            raise BackendError(f"Another window (\"{clip(current.title, 60)}\") covers this place now.")
        return point

    def _do_click(self, action, scene, target, point, window, outcome) -> None:
        self.hands.click(*self._point(scene, point, window))

    def _do_double_click(self, action, scene, target, point, window, outcome) -> None:
        self.hands.click(*self._point(scene, point, window), count=2)

    def _do_right_click(self, action, scene, target, point, window, outcome) -> None:
        self.hands.click(*self._point(scene, point, window), button="right")

    def _do_move(self, action, scene, target, point, window, outcome) -> None:
        self.hands.move(*self._point(scene, point, window))

    def _do_mouse_down(self, action, scene, target, point, window, outcome) -> None:
        self.hands.move(*self._point(scene, point, window))
        self.hands.press()

    def _do_mouse_up(self, action, scene, target, point, window, outcome) -> None:
        self.hands.move(*point)
        self.hands.release()

    def _do_drag(self, action, scene, target, point, window, outcome) -> None:
        end = scene.element(action.get("to_id"))
        if end is not None:
            goal = end.rect.center
        elif action.get("to_x") is not None:
            view = self.view_rect(scene)
            goal = (round(view.x + action.get("to_x") / 1000 * (view.w - 1)), round(view.y + action.get("to_y") / 1000 * (view.h - 1)))
        else:
            raise BackendError(f"There is no element [{action.get('to_id')}] on the current screen.")
        if any(rect.contains(*goal) for rect in scene.own_rects) and is_own(scene.window_at(*goal)):
            raise BackendError("ASO's own window covers this place.")
        self.hands.drag(self._point(scene, point, window), goal)

    def _do_scroll(self, action, scene, target, point, window, outcome) -> None:
        if point is None:
            if window is None:
                raise BackendError("No window is open.")
            point = window.rect.intersection(scene.bounds).center
        self.hands.scroll(*self._point(scene, point, window), action.get("direction"), action.get("amount") or 5)

    def _do_type(self, action, scene, target, point, window, outcome) -> None:
        if target is not None or point is not None:
            place = self._point(scene, point, window)
            if target is None or "focused" not in target.states or action.get("clear"):
                self.hands.click(*place)
                self.gate.sleep(0.12)
        elif not self.focus(window):
            raise BackendError("There is no window to type in.")
        current = self.backend.active_window()
        if current is None or is_own(current) or window is not None and current.id != window.id and current.pid != window.pid:
            raise BackendError("The window to type in is not in front.")
        if action.get("clear"):
            self.hands.keys("ctrl+a")
            self.gate.sleep(0.05)
        self.hands.type(action.get("text"))
        if action.get("enter"):
            self.gate.sleep(0.12)
            self.hands.keys("enter")

    def _do_key(self, action, scene, target, point, window, outcome) -> None:
        if window is not None and not action.get("keys").startswith(("win", "alt+tab")) and not self.focus(window):
            raise BackendError("The window for this shortcut is not in front.")
        if is_own(self.backend.active_window()):
            raise BackendError("ASO's own window is in front.")
        self.hands.keys(action.get("keys"), action.get("times") or 1)

    def _do_select_text(self, action, scene, target, point, window, outcome) -> None:
        phrase = action.get("text")
        found = scene.find(phrase)
        holder = found[0] if found else next((e for e in scene.elements if normalize(phrase) in normalize(e.name)), None)
        if holder is None:
            raise BackendError(f'"{clip(phrase, 60)}" is not on the screen.')
        rect, whole, part = holder.rect, normalize(holder.name), normalize(phrase)
        start = max(0, whole.find(part)) / max(1, len(whole))
        end = start + min(1.0, len(part) / max(1, len(whole)))
        y = rect.center[1]
        if has_arabic(phrase):
            first, last = rect.right - start * rect.w + 1, rect.right - end * rect.w - 1
        else:
            first, last = rect.x + start * rect.w - 1, rect.x + end * rect.w + 1
        self._point(scene, holder.rect.center, scene.window_at(*holder.rect.center))
        self.hands.drag((round(first), y), (round(last), y))

    # ---- Apps and windows -------------------------------------------------------------
    def _do_open_app(self, action, scene, target, point, window, outcome) -> None:
        name = action.get("app")
        entry = match_app(name, self.backend.apps())
        existing = scene.find_window(name) or (scene.find_window(entry.name) if entry else None)
        if existing is not None:
            outcome.window = existing
            self.focus(existing)
            return
        if entry is None:
            close = sorted(self.backend.apps(), key=lambda app: -similarity(app.name, name))[:5]
            raise BackendError(f'No installed app is named "{name}". Closest names: {", ".join(app.name for app in close) or "none"}')
        outcome.app, outcome.window = entry, None
        self.backend.launch(entry)

    def _do_switch_window(self, action, scene, target, point, window, outcome) -> None:
        if not self.focus(window):
            raise BackendError("The system did not bring this window to the front.")

    def _do_minimize(self, action, scene, target, point, window, outcome) -> None:
        self.backend.minimize(window)

    def _do_maximize(self, action, scene, target, point, window, outcome) -> None:
        self.backend.maximize(window)

    def _do_restore(self, action, scene, target, point, window, outcome) -> None:
        self.backend.restore(window)

    def _do_resize(self, action, scene, target, point, window, outcome) -> None:
        x = action.get("x") if action.get("x") is not None else window.rect.x
        y = action.get("y") if action.get("y") is not None else window.rect.y
        self.backend.resize(window, Rect(x, y, action.get("width"), action.get("height")))

    def _do_close_window(self, action, scene, target, point, window, outcome) -> None:
        self.backend.close(window)

    # ---- Web --------------------------------------------------------------------------
    def _open_address(self, url: str) -> None:
        if self.dom is not None and self.settings.browser_dom:
            try:
                self.dom.open(url)
                return
            except DomError:
                pass  # no Chromium browser here: the user's default browser does it
        self.backend.open_url(url)

    def _do_browse(self, action, scene, target, point, window, outcome) -> None:
        self._open_address(action.get("url"))

    def _do_search_web(self, action, scene, target, point, window, outcome) -> None:
        self._open_address(SEARCH_URL + quote_plus(action.get("query")))

    def _do_read_page(self, action, scene, target, point, window, outcome) -> None:
        text, address = "", scene.page.url if scene.page else ""
        if self.dom is not None and scene.page is not None:
            text = self.dom.text(window)["text"]
        else:
            text = scene.text(window.id if window else None)
        if len(text.strip()) < 40:
            raise BackendError("The page has no readable text yet.")
        text, outcome.injections = sanitize(text)
        outcome.page_text = (f"Address: {address}\n" if address else "") + clip(text, 5000)
        outcome.detail = f'read_page "{clip(address or (window.title if window else ""), 160)}"'

    # ---- Files --------------------------------------------------------------------------
    def _do_create_folder(self, action, scene, target, point, window, outcome) -> None:
        outcome.path, _ = files.create_folder(action.get("path"))

    def _do_write_file(self, action, scene, target, point, window, outcome) -> None:
        outcome.path = files.write_file(action.get("path"), action.get("content"))
        outcome.detail = f'write_file "{outcome.path}"'

    def _do_open_path(self, action, scene, target, point, window, outcome) -> None:
        path = files.resolve(action.get("path"), writing=False)
        if not path.exists():
            raise files.PathError(f"{path} does not exist.")
        outcome.path = path
        self.backend.open_path(str(path))
        outcome.detail = f'open_path "{path}"'

    def _do_wait(self, action, scene, target, point, window, outcome) -> None:
        self.gate.sleep(action.get("seconds") or 2)

    def _do_look(self, *_) -> None:
        return

    def _do_note(self, *_) -> None:
        return


