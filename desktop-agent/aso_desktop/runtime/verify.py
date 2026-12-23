"""Decides whether a step worked, from fresh evidence only: new pixels, accessibility, window state, the DOM
and the disk. Sending the input is never evidence."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import List, Optional, Tuple
from urllib.parse import unquote

import numpy as np

from ..actions import Action
from ..backends.base import DesktopBackend, Element
from ..geometry import Rect
from ..perception.scene import Scene, hidden_by, is_own
from ..perception.vision import change_ratio, changed_regions
from ..text import clip, contains_text, has_arabic, normalize, one_line, same_words, squash
from . import files
from .hands import Gate
from .operator import Outcome

VERIFIED, UNCLEAR, FAILED = "verified", "unclear", "failed"
SLOW = {"open_app": 15.0, "browse": 15.0, "search_web": 15.0, "open_path": 12.0}


@dataclass
class Verdict:
    status: str
    evidence: str

    @property
    def ok(self) -> bool:
        return self.status == VERIFIED


class Verifier:
    def __init__(self, backend: DesktopBackend, gate: Gate) -> None:
        self.backend, self.gate = backend, gate

    # ---- Waiting for the screen to answer -------------------------------------------
    def settle(self, action: Action, before: Scene, outcome: Outcome, quick: bool = False) -> None:
        """Wait until the effect shows and the picture stops moving, with a limit for each kind of action."""
        if action.kind in ("note", "look", "wait", "write_file", "create_folder", "read_page"):
            return
        started = time.monotonic()
        if action.kind in SLOW and outcome.window is None:
            known = {w.id: w.title for w in before.windows}

            def arrived() -> bool:
                self.gate.check()
                current = self.backend.active_window()
                if current is None or is_own(current):
                    return False
                return current.id not in known or known[current.id] != current.title
            self.backend.wait_until(arrived, SLOW[action.kind], 0.12)
        elif action.kind in ("close_window", "minimize", "maximize", "restore", "resize") and outcome.window:
            old = outcome.window

            def moved() -> bool:
                self.gate.check()
                current = next((w for w in self.backend.windows() if w.id == old.id), None)
                return current is None or (current.minimized, current.maximized, current.rect) != (old.minimized, old.maximized, old.rect)
            self.backend.wait_until(moved, 3.0, 0.06)

        area = before.active.rect.intersection(before.bounds) if before.active and action.kind in ("scroll", "type", "click", "move") and not quick else before.bounds
        if area.area == 0:
            area = before.bounds
        original = before.crop(area)
        patience = 0.5 if quick else 1.1
        limit = 2.0 if quick else 4.0
        last: Optional[np.ndarray] = None
        reacted = False
        while True:
            self.gate.check()
            frame = self.backend.grab(area)
            reacted = reacted or change_ratio(original, frame) > 0.00002
            still = last is not None and change_ratio(last, frame) < 0.0004
            passed = time.monotonic() - started
            if still and (reacted or passed > patience) and passed > 0.14:
                return
            if passed > limit + (SLOW.get(action.kind, 0)):
                return
            last = frame
            time.sleep(0.07)

    # ---- What the model said would be true -------------------------------------------
    def expectations(self, expect: dict, scene: Scene, before: Optional[Scene] = None, field_: Optional[Element] = None) -> List[Tuple[bool, str]]:
        results: List[Tuple[bool, str]] = []
        for name, wanted in expect.items():
            short = clip(wanted, 80)
            if name == "text":
                seen = scene.has_text(wanted) or bool(scene.active and contains_text(scene.active.title, wanted))
                stale = seen and before is not None and before.has_text(wanted)
                results.append((seen, f'"{short}" is visible' + (" (it was before, too)" if stale else "") if seen else f'"{short}" is not visible'))
            elif name == "gone":
                seen = scene.has_text(wanted)
                results.append((not seen, f'"{short}" is still visible' if seen else f'"{short}" is no longer visible'))
            elif name in ("window", "app"):
                found = scene.find_window(wanted)
                results.append((found is not None, f'the window "{clip(found.title, 80)}" is open' if found else f'no window matches "{short}"'))
            elif name == "window_gone":
                found = scene.find_window(wanted)
                results.append((found is None, f'the window "{short}" is still open' if found else f'the window "{short}" is closed'))
            elif name == "value":
                holder = self._again(field_, scene) if field_ else None
                values = [holder.value or holder.text] if holder else [e.value for e in scene.elements if e.kind in ("field", "select")]
                seen = any(contains_text(value, wanted) for value in values if value)
                results.append((seen, f'the field contains "{short}"' if seen else f'no field contains "{short}"'))
            elif name in ("file", "folder"):
                try:
                    path = files.resolve(wanted, writing=False)
                    good = path.is_file() and path.stat().st_size > 0 if name == "file" else path.is_dir()
                except (files.PathError, OSError):
                    path, good = wanted, False
                results.append((good, f"{path} exists" if good else f"{path} does not exist"))
            elif name == "url":
                address = scene.page.url if scene.page else ""
                seen = bool(address) and squash(unquote(wanted)) in squash(unquote(address))
                results.append((seen, f"the page is {clip(address, 120)}" if address else "the page address could not be read"))
        return results

    @staticmethod
    def _again(element: Optional[Element], scene: Scene) -> Optional[Element]:
        """The same element on the new screen."""
        if element is None:
            return None
        same = [e for e in scene.elements if e.kind == element.kind and e.window == element.window]
        named = [e for e in same if element.text and normalize(e.text) == normalize(element.text)]
        pool = named if len(named) == 1 else same
        best = max(pool, key=lambda e: e.rect.iou(element.rect), default=None)
        return best if best and (len(named) == 1 or best.rect.iou(element.rect) > 0.4) else None

    # ---- The verdict --------------------------------------------------------------------
    def judge(self, action: Action, before: Scene, after: Scene, outcome: Outcome, target: Optional[Element] = None) -> Verdict:
        if outcome.error:
            return Verdict(FAILED, outcome.error)
        own = self._intrinsic(action, before, after, outcome, target)
        if not action.expect:
            return own
        checks = self.expectations(action.expect, after, before, target)
        missing = [text for good, text in checks if not good]
        if not missing:
            evidence = "; ".join(text for _, text in checks)
            stale = all("(it was before, too)" in text for _, text in checks)
            by_state = action.kind in ("minimize", "maximize", "restore", "resize", "close_window", "switch_window", "write_file", "create_folder", "open_app")
            if own.status != VERIFIED and (stale or by_state):  # true, but not because of this step
                return Verdict(own.status, f"{evidence}; {own.evidence}")
            return Verdict(VERIFIED, evidence)
        if own.status == VERIFIED and action.kind not in ("click", "double_click", "right_click", "key", "drag"):
            # The action itself is proven (a file on disk, a window on top). The rest of the prediction was wrong.
            return Verdict(VERIFIED, f"{own.evidence}, but {'; '.join(missing)}")
        return Verdict(FAILED if own.status == FAILED else UNCLEAR, f"{'; '.join(missing)}; {own.evidence}")

    def _changes(self, before: Scene, after: Scene, inside: Optional[Rect] = None) -> Tuple[bool, str]:
        old, new = {w.id: w for w in before.windows}, {w.id: w for w in after.windows}
        opened = [w for w in after.windows if w.id not in old and not is_own(w)]
        closed = [w for w in before.windows if w.id not in new and not is_own(w)]
        if opened:
            return True, f'a new window opened: "{clip(opened[0].title, 80)}"'
        if closed:
            return True, f'the window "{clip(closed[0].title, 80)}" closed'
        if before.active and after.active and before.active.id != after.active.id:
            return True, f'"{clip(after.active.title, 80)}" is in front now'
        if before.active and after.active and before.active.title != after.active.title:
            return True, f'the window is now "{clip(after.active.title, 80)}"'
        if before.page and after.page and before.page.url != after.page.url:
            return True, f"the page is now {clip(after.page.url, 120)}"
        if before.signature() != after.signature():
            was = {normalize(e.name) for e in before.elements}
            now = [e.name for e in after.elements if e.name and normalize(e.name) not in was]
            return True, f'new on the screen: "{clip(one_line(now[0]), 80)}"' if now else "the elements on the screen changed"
        regions = changed_regions(before.image, after.image)
        cover = [r.shift(after.bounds.x, after.bounds.y) for r in regions]
        cover = [r for r in cover if (inside is None or r.intersects(inside)) and hidden_by(r, after.own_rects) <= 0.8]
        if cover:
            return True, "part of the picture changed"
        return False, "nothing on the screen changed"

    def _intrinsic(self, action: Action, before: Scene, after: Scene, outcome: Outcome, target: Optional[Element]) -> Verdict:
        kind = action.kind
        if kind == "write_file" and outcome.path:
            written = squash(files.read_back(outcome.path))
            wanted = squash(action.get("content"))
            sample = [wanted[i : i + 24] for i in range(0, max(1, len(wanted) - 24), max(1, len(wanted) // 12))]
            hits = sum(part in written for part in sample)
            good = outcome.path.is_file() and hits >= 0.7 * len(sample)
            return Verdict(VERIFIED if good else FAILED, f"{outcome.path} is on the disk ({outcome.path.stat().st_size} bytes) and its text was read back" if good else "the file does not contain the text")
        if kind == "create_folder" and outcome.path:
            good = outcome.path.is_dir()
            return Verdict(VERIFIED if good else FAILED, f"the folder {outcome.path} exists" if good else "the folder is not there")
        if kind in ("wait", "look", "note"):
            return Verdict(VERIFIED, "")
        if kind == "read_page":
            return Verdict(VERIFIED, f"read {len(outcome.page_text)} characters")

        new = {w.id: w for w in after.windows}
        window = outcome.window
        if kind == "open_app":
            if window is not None:
                front = after.active is not None and after.active.id == window.id
                return Verdict(VERIFIED if front else UNCLEAR, f'"{clip(window.title, 80)}" was already open and is in front' if front else f'"{clip(window.title, 80)}" is open but not in front')
            old = {w.id for w in before.windows}
            opened = [w for w in after.windows if w.id not in old and not is_own(w)]
            if opened:
                return Verdict(VERIFIED, f'its window "{clip(opened[0].title, 80)}" opened')
            found = after.find_window(outcome.app.name) if outcome.app else None
            return Verdict(VERIFIED, f'"{clip(found.title, 80)}" is open') if found else Verdict(FAILED, "no window appeared")
        if kind == "switch_window" and window:
            front = after.active is not None and after.active.id == window.id
            return Verdict(VERIFIED if front else FAILED, f'"{clip(window.title, 80)}" is in front' if front else "another window is in front")
        if kind in ("minimize", "maximize", "restore", "resize", "close_window") and window:
            now = new.get(window.id)
            if kind == "close_window":
                if now is None:
                    return Verdict(VERIFIED, f'the window "{clip(window.title, 80)}" is closed')
                dialogs = [w for w in after.windows if w.id not in {b.id for b in before.windows}]
                return Verdict(UNCLEAR if dialogs else FAILED, f'the app asks something first: "{clip(dialogs[0].title, 80)}"' if dialogs else "the window is still open")
            if now is None:
                return Verdict(FAILED, "the window is gone")
            if kind == "resize":
                close = abs(now.rect.w - action.get("width")) <= 24 and abs(now.rect.h - action.get("height")) <= 24
                return Verdict(VERIFIED if close else UNCLEAR if now.rect != window.rect else FAILED, f"the window is {now.rect.w}x{now.rect.h}")
            good = {"minimize": now.minimized, "maximize": now.maximized, "restore": not now.minimized and not now.maximized}[kind]
            state = "minimized" if now.minimized else "maximized" if now.maximized else "at its normal size"
            return Verdict(VERIFIED if good else FAILED, f"the window is {state}")
        if kind == "type":
            return self._typed(action, before, after, target)
        if kind == "move":
            x, y = self.backend.cursor()
            return Verdict(VERIFIED, f"the pointer is at {x},{y}")
        changed, evidence = self._changes(before, after, before.active.rect if before.active else None)
        if kind == "scroll":
            return Verdict(VERIFIED if changed else FAILED, "the content moved" if changed else "nothing moved; this may be the end")
        if kind == "key" and action.get("keys") == "ctrl+c":
            copied = self.backend.clipboard_text()
            return Verdict(VERIFIED if copied else UNCLEAR, f'the clipboard has "{clip(one_line(copied), 60)}"' if copied else "the clipboard has no text")
        if kind == "click" and target is not None and target.kind in ("checkbox", "radio"):
            again = self._again(target, after)
            if again and ("checked" in again.states) != ("checked" in target.states):
                return Verdict(VERIFIED, "it is now " + ("on" if "checked" in again.states else "off"))
        if kind == "click" and target is not None and target.kind in ("field", "area") and not changed:
            return Verdict(UNCLEAR, "the field shows no visible change")
        if kind in ("mouse_down", "mouse_up", "right_click", "drag", "select_text", "click", "double_click", "browse", "search_web", "open_path"):
            return Verdict(VERIFIED if changed else FAILED, evidence)
        return Verdict(VERIFIED if changed else UNCLEAR, evidence)

    def _typed(self, action: Action, before: Scene, after: Scene, target: Optional[Element]) -> Verdict:
        text = action.get("text")
        changed, evidence = self._changes(before, after)
        if action.get("enter") and changed and (before.active and after.active and (before.active.id != after.active.id or before.active.title != after.active.title)):
            return Verdict(VERIFIED, evidence)
        # The end of the text is what stays visible in a short field.
        lines = [line for line in text.splitlines() if line.strip()] or [text]
        tail = one_line(lines[-1])[-60:]
        head = one_line(text)[:40]
        mixed = has_arabic(tail) and any("a" <= ch <= "z" for ch in normalize(tail))

        def reads(value: str) -> bool:
            return contains_text(value, tail, 0.8) or contains_text(value, head, 0.8) or mixed and same_words(value, tail)
        holder = self._again(target, after)
        if holder is not None and holder.value and reads(holder.value):
            return Verdict(VERIFIED, f'the field reads "{clip(one_line(holder.value), 80)}"')
        written = [value for e in after.elements for value in (e.text, e.value) if value]
        if not before.has_text(tail) and any(contains_text(value, tail, 0.8) or mixed and same_words(value, tail) for value in written):
            return Verdict(VERIFIED, "the text is on the screen")
        if len(squash(tail)) >= 12 and contains_text(after.text(), tail, 0.8):
            return Verdict(VERIFIED, "the text is on the screen")
        if changed:
            return Verdict(UNCLEAR, f"{evidence}, but the text could not be read back")
        return Verdict(FAILED, "the text did not appear")


__all__ = ["Verifier", "Verdict", "VERIFIED", "UNCLEAR", "FAILED"]
