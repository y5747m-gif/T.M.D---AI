"""One look at the desktop: pixels, windows and every element that was recognised, with its source."""

from __future__ import annotations

import re
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np

from ..backends.base import BackendError, DesktopBackend, Element, Screen, WindowInfo
from ..geometry import Rect
from ..runtime.injection import find_injections
from ..text import contains_text, normalize, one_line, similarity
from .dom import BrowserDom, DomError, PageView
from .ocr import OcrReader
from .vision import Shape, dominant_color, find_shapes, text_regions, without_carets

OWN_TITLE = "ASO AI Desktop"
INTERACTIVE = {"button", "link", "field", "checkbox", "radio", "select", "menu", "menuitem", "tab", "item", "slider", "icon", "area"}


def is_own(window: Optional[WindowInfo]) -> bool:
    return window is not None and OWN_TITLE in window.title


def own_parts(windows: List[WindowInfo]) -> List[Rect]:
    """The parts of ASO's own window that can be seen. Windows come with the front one first, so what stands before it hides it."""
    seen: List[Rect] = []
    above: List[Rect] = []
    for window in windows:
        if window.minimized:
            continue
        if is_own(window):
            parts = [window.rect]
            for cover in above:
                parts = [piece for part in parts for piece in part.minus(cover)]
            seen.extend(parts)
        above.append(window.rect)
    return seen


def hidden_by(rect: Rect, parts: List[Rect]) -> float:
    return sum(rect.intersection(part).area for part in parts) / max(1, rect.area)


@dataclass
class Scene:
    image: np.ndarray
    bounds: Rect
    screens: List[Screen]
    windows: List[WindowInfo]
    active: Optional[WindowInfo]
    elements: List[Element]
    page: Optional[PageView] = None
    injections: List[str] = field(default_factory=list)
    taken: float = field(default_factory=time.time)
    seconds: float = 0.0
    timings: Dict[str, float] = field(default_factory=dict)

    @property
    def own_rects(self) -> List[Rect]:
        return own_parts(self.windows)

    @property
    def tainted(self) -> bool:
        return bool(self.injections)

    def element(self, number: Optional[int]) -> Optional[Element]:
        return next((e for e in self.elements if e.id == number), None) if number is not None else None

    def window_at(self, x: float, y: float) -> Optional[WindowInfo]:
        return next((w for w in self.windows if not w.minimized and w.rect.contains(x, y)), None)

    def element_at(self, x: float, y: float) -> Optional[Element]:
        inside = [e for e in self.elements if e.rect.contains(x, y)]
        return min(inside, key=lambda e: (e.kind == "text", e.rect.area), default=None)

    def crop(self, rect: Rect) -> np.ndarray:
        area = rect.intersection(self.bounds).shift(-self.bounds.x, -self.bounds.y)
        return self.image[area.y : area.bottom, area.x : area.right]

    def text(self, window: Optional[int] = None) -> str:
        parts = []
        for element in self.elements:
            if window is None or element.window == window:
                parts.extend(part for part in (element.text, element.value) if part)
        return "\n".join(parts)

    def has_text(self, wanted: str) -> bool:
        """Element by element first, then across elements for text that wraps."""
        if any(contains_text(value, wanted) for e in self.elements for value in (e.text, e.value) if value):
            return True
        return len(normalize(wanted)) >= 12 and contains_text(self.text(), wanted)

    def find(self, wanted: str, kinds: Optional[set] = None) -> List[Element]:
        """Elements whose name matches, best first."""
        target = normalize(wanted)
        scored: List[Tuple[float, Element]] = []
        for element in self.elements:
            if kinds and element.kind not in kinds or not element.name:
                continue
            name = normalize(element.name)
            if name == target:
                score = 1.0
            elif target and re.search(rf"(?<!\w){re.escape(target)}(?!\w)", name):
                score = 0.75 + 0.2 * len(target) / len(name)
            else:
                close = similarity(element.name, wanted)
                score = close * 0.9 if close >= 0.8 else 0.0
            if score:
                scored.append((score + (0.03 if element.kind in INTERACTIVE else 0), element))
        scored.sort(key=lambda item: -item[0])
        top = scored[0][0] if scored else 0
        return [element for score, element in scored if score >= top - 0.12]

    def find_window(self, wanted: str) -> Optional[WindowInfo]:
        """An open window by title or app name, in either language."""
        from ..backends.base import alias_names

        open_windows = [w for w in self.windows if not is_own(w)]
        for name in alias_names(wanted):
            for window in open_windows:
                if name in (normalize(window.title), normalize(window.app)):
                    return window
            if len(name) >= 2:
                for window in open_windows:
                    if re.search(rf"(?<!\w){re.escape(name)}(?!\w)", f"{normalize(window.title)} | {normalize(window.app)}"):
                        return window
        best = max(open_windows, key=lambda w: max(similarity(w.title, wanted), similarity(w.app, wanted)), default=None)
        return best if best and max(similarity(best.title, wanted), similarity(best.app, wanted)) >= 0.8 else None

    def signature(self) -> str:
        """Changes when what is on the screen changes; a blinking cursor or a clock does not count."""
        active = f"{self.active.id}:{self.active.title}:{self.active.rect.as_list()}" if self.active else "-"
        items = [f"{e.kind}|{normalize(e.text)[:60]}|{normalize(e.value)[-80:]}|{','.join(s for s in e.states if s != 'focused')}|{e.rect.y // 12}"
                 for e in self.elements if self.active is None or e.window == self.active.id]
        return "\n".join([active, *(f"{w.id}{w.minimized}" for w in self.windows), *items])


class Eyes:
    """Builds scenes. Keeps caches so that an unchanged screen costs almost nothing."""

    def __init__(self, backend: DesktopBackend, ocr: OcrReader, dom: Optional[BrowserDom] = None) -> None:
        self.backend, self.ocr, self.dom = backend, ocr, dom
        self._pool = ThreadPoolExecutor(3, thread_name_prefix="aso-eyes")
        self._parts: Dict[tuple, tuple] = {}

    def look(self) -> Scene:
        started = time.monotonic()
        bounds = self.backend.bounds()
        image = self.backend.grab(bounds)
        windows = self.backend.windows()
        active = next((w for w in windows if w.active and not is_own(w)), None)
        if active is None:  # the control panel is in front: the work is in the window behind it
            active = next((w for w in windows if not w.minimized and not is_own(w)), None)
        timings = {"capture": time.monotonic() - started}
        scene = Scene(image, bounds, self.backend.screens(), windows, active, [])

        structured: Dict[int, List[Element]] = {}
        jobs = {}
        # Dialogs and menus of the active app can be separate windows, so its whole family is read.
        family = [w for w in windows if active and not w.minimized and not is_own(w) and (w.id == active.id or w.pid and w.pid == active.pid)][:4]
        for window in family:
            jobs[window.id] = self._pool.submit(self._accessible, window)
        page_job = self._pool.submit(self._page, active, image, bounds) if active and self.dom else None

        visual = self._visual(image, bounds, windows)
        timings["vision"] = time.monotonic() - started - timings["capture"]
        for window_id, job in jobs.items():
            structured[window_id] = job.result()
        if page_job:
            scene.page = page_job.result()
            if scene.page and scene.page.elements and active:
                area = scene.page.elements[0].rect
                for element in scene.page.elements[1:]:
                    area = area.union(element.rect)
                inherited = [e for e in structured.get(active.id, []) if e.rect.covered_by(area) < 0.7]
                structured[active.id] = [*inherited, *scene.page.elements]

        elements = self._fuse(scene, structured, visual)
        order = {w.id: index for index, w in enumerate(windows)}
        rank = {active.id: -1} if active else {}
        elements.sort(key=lambda e: (rank.get(e.window, order.get(e.window, 99)), e.rect.center[1] // 14, e.rect.x))
        scene.injections = find_injections(part for e in elements for part in (e.text, e.value) if part)
        for number, element in enumerate(elements, 1):
            element.id = number
            element.suspicious = any(one_line(part) in scene.injections for part in (element.text, element.value) if part)
        scene.elements = elements
        scene.seconds = time.monotonic() - started
        scene.timings = {**timings, "ocr": self.ocr.last_seconds, "ocr_regions": float(self.ocr.last_read)}
        return scene

    def _accessible(self, window: WindowInfo) -> List[Element]:
        try:
            return self.backend.elements(window)
        except BackendError:
            return []

    def _page(self, window: WindowInfo, image: np.ndarray, bounds: Rect) -> Optional[PageView]:
        try:
            return self.dom.view(window, image, (bounds.x, bounds.y))
        except (DomError, OSError, ValueError, KeyError):
            return None

    @staticmethod
    def _is_bar(shape: Shape, bounds: Rect, windows: List[WindowInfo]) -> bool:
        """A menu bar or tool bar has the outline of a text field but the width of its window. Its words are read one by one."""
        if shape.kind != "field":
            return False
        x, y = shape.rect.shift(bounds.x, bounds.y).center
        window = next((w for w in windows if not w.minimized and w.rect.contains(x, y)), None)
        return window is not None and shape.rect.w > 0.96 * window.rect.w

    def _visual(self, image: np.ndarray, bounds: Rect, windows: List[WindowInfo]) -> List[Element]:
        """Shapes and text for the whole desktop, from the picture alone."""
        shapes = [shape for shape in find_shapes(image) if not self._is_bar(shape, bounds, windows)]
        regions = text_regions(image, tuple(shapes))
        own = [part.shift(-bounds.x, -bounds.y) for part in own_parts(windows)]
        regions = [r for r in regions if hidden_by(r, own) <= 0.5]
        captions = [index for index, shape in enumerate(shapes) if shape.content and hidden_by(shape.rect, own) <= 0.5]
        fields = [index for index in captions if shapes[index].kind == "field"]
        clean, boxes = without_carets(image, [*regions, *(shapes[index].rect.pad(-3) for index in fields)])
        typing = {index: box for index, box in boxes.items() if index < len(regions)}
        plain = [index for index in range(len(regions)) if index not in typing]
        found = self.ocr.read(clean, [regions[index] for index in plain], [*typing.values(), *(shapes[index].content for index in captions)])
        order = [*plain, *typing]
        readings = [("", 0.0)] * len(regions)
        for index, reading in zip(order, found):
            readings[index] = reading
        inner = {index: found[len(regions) + n] for n, index in enumerate(captions)}
        items: List[Element] = []
        used = set()
        for number, shape in enumerate(shapes):
            if hidden_by(shape.rect, own) > 0.5:
                continue
            inside: List[int] = []
            caption, confidence = inner.get(number, ("", 0.0))
            element = Element(shape.kind, "", shape.rect, "cv", color=shape.color, confidence=confidence / 100)
            if shape.kind == "field":
                element.value = caption
            elif shape.kind == "button":
                element.text = caption
            elif shape.kind == "checkbox":
                element.states = ("checked",) if shape.checked else ()
                beside = [i for i, r in enumerate(regions) if i not in used and readings[i][0] and abs(r.center[1] - shape.rect.center[1]) <= 10]
                near = [i for i in beside if 0 <= regions[i].x - shape.rect.right <= 24 or 0 <= shape.rect.x - regions[i].right <= 24]
                if near:
                    pick = min(near, key=lambda i: min(abs(regions[i].x - shape.rect.right), abs(shape.rect.x - regions[i].right)))
                    element.text, element.confidence = readings[pick][0], readings[pick][1] / 100
                    inside = [pick]
            used.update(inside)
            items.append(element)
        for index, (region, (text, confidence)) in enumerate(zip(regions, readings)):
            if index in used:
                continue
            if text:
                items.append(Element("text", text, region, "ocr", color=dominant_color(image, region), confidence=confidence / 100))
            elif 12 <= region.h <= 64 and 0.5 <= region.w / region.h <= 2.0:
                items.append(Element("icon", "", region, "cv", color=dominant_color(image, region), confidence=0.3))
        # A field is named by the text before it on its line (either side, for Arabic forms) or above it.
        bars = [Rect(w.rect.x, w.rect.y, w.rect.w, w.title_bar).shift(-bounds.x, -bounds.y) for w in windows if w.title_bar and not w.minimized]
        texts = [e for e in items if e.kind == "text" and not any(bar.contains(*e.rect.center) for bar in bars)]
        for element in items:
            if element.kind != "field":
                continue
            best, nearest = "", 1e9
            for text in texts:
                same_line = abs(text.rect.center[1] - element.rect.center[1]) <= max(10, element.rect.h // 2)
                side = min((d for d in (element.rect.x - text.rect.right, text.rect.x - element.rect.right) if d >= -4), default=None)
                if same_line and side is not None and side <= 90:
                    distance = float(side)
                elif 0 <= element.rect.y - text.rect.bottom <= 18 and text.rect.x < element.rect.right and text.rect.right > element.rect.x:
                    distance = 95.0 + element.rect.y - text.rect.bottom
                else:
                    continue
                if distance < nearest:
                    best, nearest = text.text.rstrip(" :*："), distance
            element.text = best
            if re.search(r"password|passcode|كلمه المرور|كلمه السر|الرقم السري|رمز الدخول", normalize(best)):
                element.password, element.value = True, ""
        return [replace(e, rect=e.rect.shift(bounds.x, bounds.y)) for e in items] if (bounds.x or bounds.y) else items

    def _fuse(self, scene: Scene, structured: Dict[int, List[Element]], visual: List[Element]) -> List[Element]:
        result: List[Element] = []
        for elements in structured.values():
            for element in elements:
                if element.source == "a11y" and any(o.source == "dom" and o.rect.iou(element.rect) > 0.7 for o in elements):
                    continue
                result.append(element)
        known = list(result)
        for element in visual:
            x, y = element.rect.center
            window = scene.window_at(x, y)
            if window is None or is_own(window):
                if window is None and element.text and scene.active is None:
                    result.append(element)
                continue
            element.window = window.id
            if window.title_bar and y < window.rect.y + window.title_bar:
                continue  # the frame's own buttons: window actions cover them
            if element.source == "cv":
                if element.rect.covered_by(window.rect) < 0.9 or element.kind == "area" and (element.rect.y < window.rect.y + max(4, window.title_bar - 3) or element.rect.iou(window.rect) > 0.95):
                    continue
            twin = self._twin(element, known)
            if twin is None:
                result.append(element)
            elif not twin.name and element.name:
                twin.text, twin.confidence = element.name, element.confidence
            if twin is not None and not twin.color:
                twin.color = element.color
        # Hidden parts of a window belong to whatever covers them.
        visible = []
        for element in result:
            top = scene.window_at(*element.rect.center)
            if element.window and top is not None and top.id != element.window and element.source != "ocr":
                continue
            visible.append(element)
        return visible

    @staticmethod
    def _twin(element: Element, known: List[Element]) -> Optional[Element]:
        best, score = None, 0.0
        for other in known:
            shared = element.rect.covered_by(other.rect)
            if shared < 0.6 or other.rect.area > 60 * max(1, element.rect.area) and other.kind not in ("field", "button"):
                continue
            closeness = shared * min(1.0, element.rect.area / max(1, other.rect.area)) ** 0.2
            if closeness > score:
                best, score = other, closeness
        return best

    def close(self) -> None:
        self._pool.shutdown(wait=False, cancel_futures=True)


def mark(scene: Scene, rect: Rect) -> np.ndarray:
    """The picture for the vision model: numbered boxes that match the element list, own windows covered."""
    image = scene.image.copy()
    dx, dy = scene.bounds.x, scene.bounds.y
    for own in scene.own_rects:
        r = own.shift(-dx, -dy)
        cv2.rectangle(image, (r.x, r.y), (r.right, r.bottom), (40, 40, 40), -1)
    for element in scene.elements:
        if element.kind not in INTERACTIVE or not element.rect.intersects(rect):
            continue
        r = element.rect.shift(-dx, -dy)
        cv2.rectangle(image, (r.x, r.y), (r.right, r.bottom), (200, 40, 230), 1)
        label = str(element.id)
        width = 8 * len(label) + 4
        cv2.rectangle(image, (r.x, max(0, r.y - 13)), (r.x + width, max(13, r.y)), (200, 40, 230), -1)
        cv2.putText(image, label, (r.x + 2, max(11, r.y - 2)), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (255, 255, 255), 1, cv2.LINE_AA)
    r = rect.intersection(scene.bounds).shift(-dx, -dy)
    return image[r.y : r.bottom, r.x : r.right]
