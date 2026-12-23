"""The only way to the mouse and keyboard. Every single press passes the gate first, so Stop and
Emergency Stop take effect between two letters, not between two steps."""

from __future__ import annotations

import math
import threading
import time
from typing import Callable, Optional, Tuple

from ..backends.base import DesktopBackend
from ..text import clip


class Halted(Exception):
    """The user stopped the task."""


class UserTookOver(Exception):
    """The user moved the mouse while the agent was working."""


class Gate:
    def __init__(self) -> None:
        self._stop = threading.Event()
        self.emergency = False
        self.changed = threading.Condition()
        self.paused = False
        self.takeover = False

    @property
    def stopped(self) -> bool:
        return self._stop.is_set()

    def check(self) -> None:
        if self._stop.is_set():
            raise Halted()

    def stop(self, emergency: bool = False) -> None:
        self.emergency = self.emergency or emergency
        self._stop.set()
        with self.changed:
            self.changed.notify_all()

    def pause(self, takeover: bool = False) -> None:
        with self.changed:
            self.paused, self.takeover = True, takeover
            self.changed.notify_all()

    def resume(self) -> None:
        with self.changed:
            self.paused = self.takeover = False
            self.changed.notify_all()

    def reset(self) -> None:
        self._stop.clear()
        self.emergency = self.paused = self.takeover = False

    def sleep(self, seconds: float) -> None:
        if self._stop.wait(seconds):
            raise Halted()


class Hands:
    def __init__(self, backend: DesktopBackend, gate: Gate, report: Callable[..., None] = lambda kind, **data: None) -> None:
        self.backend, self.gate, self._report = backend, gate, report
        self.quick = False
        self.watch_user = True
        self._last: Optional[Tuple[int, int]] = None
        self._button_down = ""

    def _ready(self) -> None:
        self.gate.check()
        if self.gate.paused:  # paused in the middle of a step: the step is dropped and planned again after a new look
            raise UserTookOver()
        if self.watch_user and self._last is not None:
            x, y = self.backend.cursor()
            if math.hypot(x - self._last[0], y - self._last[1]) > 14:
                self._last = None
                raise UserTookOver()

    def begin(self) -> None:
        """A new step starts. If the user moved the mouse since the last one, it does not."""
        self._ready()
        if self._last is None:  # a step that only types must notice the user's hand too
            self._last = self.backend.cursor()

    def forget(self) -> None:
        """The user was expected to move the mouse: they answered a question or had control."""
        self._last = None

    # ---- Mouse ------------------------------------------------------------------
    def move(self, x: int, y: int) -> None:
        """A short smooth path: menus and hover effects need to see the pointer arrive."""
        self._ready()
        start_x, start_y = self.backend.cursor()
        distance = math.hypot(x - start_x, y - start_y)
        steps = max(1, min(6 if self.quick else 16, int(distance / 40)))
        for index in range(1, steps + 1):
            part = index / steps
            eased = part * part * (3 - 2 * part)
            spot = (round(start_x + (x - start_x) * eased), round(start_y + (y - start_y) * eased))
            self._ready()
            self.backend.move(*spot)
            self._last = spot
            self._report("mouse", x=spot[0], y=spot[1])
            if index < steps:
                time.sleep(0.008)
        self.gate.sleep(0.02 if self.quick else 0.05)

    def press(self, button: str = "left") -> None:
        self._ready()
        self.backend.button(button, True)
        self._button_down = button

    def release(self, button: str = "left") -> None:
        self.backend.button(button, False)
        self._button_down = ""

    def click(self, x: int, y: int, button: str = "left", count: int = 1) -> None:
        self.move(x, y)
        for index in range(count):
            self.press(button)
            try:
                time.sleep(0.03)
            finally:
                self.release(button)
            if index + 1 < count:
                time.sleep(self.backend.double_click_seconds())
        self._report("input", what="click", x=x, y=y, button=button, count=count)

    def drag(self, start: Tuple[int, int], end: Tuple[int, int]) -> None:
        self.move(*start)
        self.press()
        try:
            self.gate.sleep(0.12)
            # Most toolkits start a drag only after a small first move.
            nudge = (start[0] + (6 if end[0] >= start[0] else -6), start[1] + (6 if end[1] >= start[1] else -6))
            self.backend.move(*nudge)
            self._last = nudge
            self.gate.sleep(0.05)
            self.move(*end)
            self.gate.sleep(0.12)
        finally:
            self.release()
        self._report("input", what="drag", x=end[0], y=end[1], from_x=start[0], from_y=start[1])

    def scroll(self, x: int, y: int, direction: str, amount: int = 5) -> None:
        self.move(x, y)
        dx, dy = {"down": (0, 1), "up": (0, -1), "right": (1, 0), "left": (-1, 0)}[direction]
        for _ in range(amount):
            self._ready()
            self.backend.scroll(dx, dy)
            time.sleep(0.01)
        self._report("input", what="scroll", x=x, y=y, direction=direction, amount=amount)

    # ---- Keyboard ---------------------------------------------------------------
    def keys(self, combo: str, times: int = 1) -> None:
        parts = combo[:-2].split("+") + ["+"] if combo.endswith("++") else combo.split("+") if combo != "+" else ["+"]
        for _ in range(times):
            self._ready()
            pressed = []
            try:
                for name in parts:
                    self.backend.key(name, True)
                    pressed.append(name)
                    time.sleep(0.012)
            finally:
                for name in reversed(pressed):
                    self.backend.key(name, False)
            time.sleep(0.02)
        self._report("input", what="keys", keys=combo, times=times)

    def type(self, text: str) -> None:
        shown = clip(text, 80)
        self._report("input", what="type", text=shown, length=len(text))
        size = 24 if self.quick else 12
        for start in range(0, len(text), size):
            self._ready()
            self.backend.type_chunk(text[start : start + size])

    def let_go(self) -> None:
        self._button_down = ""
        self.backend.release_all()
