"""Linux accessibility tree through AT-SPI (the gir1.2-atspi-2.0 and python3-gi system packages)."""

from __future__ import annotations

import time
from typing import List

from ..geometry import Rect
from .base import Element, WindowInfo

KINDS = {
    "push button": "button", "button": "button", "toggle button": "button", "check box": "checkbox", "radio button": "radio",
    "entry": "field", "password text": "field", "text": "field", "combo box": "select", "menu": "menu",
    "menu item": "menuitem", "check menu item": "menuitem", "link": "link", "page tab": "tab", "list item": "item",
    "table cell": "item", "tree item": "item", "slider": "slider", "label": "text", "heading": "text", "icon": "icon",
    "paragraph": "text", "spin button": "field",
}
BUDGET_SECONDS = 1.2


class AtspiReader:
    def __init__(self) -> None:
        self._api = None
        try:
            import gi

            gi.require_version("Atspi", "2.0")
            from gi.repository import Atspi

            if Atspi.init() in (0, 1) and Atspi.get_desktop(0) is not None:
                self._api = Atspi
        except Exception:  # the package, the bus or the registry may be missing; OCR covers it
            self._api = None

    @property
    def available(self) -> bool:
        return self._api is not None

    def elements(self, window: WindowInfo, limit: int) -> List[Element]:
        if self._api is None:
            return []
        try:
            frame = self._frame(window)
            return self._walk(frame, window, limit) if frame is not None else []
        except Exception:  # an app can close or hang while its tree is read
            return []

    def _frame(self, window: WindowInfo):
        desktop = self._api.get_desktop(0)
        candidates = []
        for index in range(desktop.get_child_count()):
            app = desktop.get_child_at_index(index)
            if app is None or (window.pid and app.get_process_id() != window.pid):
                continue
            for child_index in range(app.get_child_count()):
                child = app.get_child_at_index(child_index)
                if child is not None:
                    candidates.append(child)
        named = [frame for frame in candidates if (frame.get_name() or "") == window.title]
        return (named or candidates or [None])[0]

    def _walk(self, frame, window: WindowInfo, limit: int) -> List[Element]:
        states = self._api.StateType
        deadline = time.monotonic() + BUDGET_SECONDS
        # GTK 4 and Wayland-minded toolkits answer with window coordinates only.
        origin = frame.get_extents(self._api.CoordType.SCREEN)
        found: List[Element] = []
        queue = [frame]
        while queue and len(found) < limit and time.monotonic() < deadline:
            node = queue.pop(0)
            for index in range(min(node.get_child_count(), 300)):
                child = node.get_child_at_index(index)
                if child is None:
                    continue
                state = child.get_state_set()
                if not state.contains(states.SHOWING):
                    continue
                queue.append(child)
                role = child.get_role_name()
                kind = KINDS.get(role)
                if not kind:
                    continue
                box = child.get_extents(self._api.CoordType.SCREEN)
                rect = Rect(box.x, box.y, box.width, box.height)
                if origin.x == 0 and origin.y == 0 and not window.rect.contains(*rect.center):
                    rect = rect.shift(window.rect.x, window.rect.y)
                if rect.w < 3 or rect.h < 3 or not window.rect.contains(*rect.center):
                    continue
                password = role == "password text"
                value = ""
                text = child.get_text_iface()
                if kind == "field" and text is not None and not password:
                    value = self._api.Text.get_text(text, 0, min(self._api.Text.get_character_count(text), 400))
                flags = tuple(name for name, flag in (
                    ("focused", states.FOCUSED), ("checked", states.CHECKED), ("selected", states.SELECTED)) if state.contains(flag))
                if not state.contains(states.ENABLED) and not state.contains(states.SENSITIVE):
                    flags += ("disabled",)
                name = child.get_name() or ""
                if name or kind != "text":
                    found.append(Element(kind, name, rect, "a11y", value=value, states=flags, password=password, window=window.id))
        return found
