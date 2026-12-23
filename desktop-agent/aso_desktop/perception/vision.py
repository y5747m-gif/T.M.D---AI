"""Computer vision: where text is, where controls are, and what changed between two screens."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np

from ..geometry import Rect, merge_rects


@dataclass(frozen=True)
class Shape:
    kind: str  # button, field, area (many lines), checkbox
    rect: Rect
    color: str = ""
    checked: bool = False
    content: Optional[Rect] = None  # where the caption or the typed text is, inside the control


def _has_flag(marks: np.ndarray, column: int, top: int) -> bool:
    """Qt draws a tiny hollow arrow at the top of the cursor in right-to-left text. No letter has one."""
    for side in (-1, 1):
        one, two = column + side, column + 2 * side
        if 0 <= two < marks.shape[1] and marks[top + 1, one] and marks[top + 3, one] and marks[top + 2, two] and not marks[top + 2, one] and not marks[top + 4 : top + 7, [one, two]].any():
            return True
    return False


def _strip_caret(marks: np.ndarray) -> bool:
    """Remove the blinking cursor, which OCR reads as a letter. It is one solid line from above the capitals to below
    the baseline; a letter that is as tall as the line of text only occurs when nothing hangs below the baseline."""
    counts = marks.sum(axis=0)
    found = False
    for column in np.flatnonzero(counts >= 13):
        rows = np.flatnonzero(marks[:, column])
        if rows.size < 13 or rows[-1] - rows[0] + 1 != rows.size:  # already removed, or not solid
            continue
        near = slice(max(0, column - 1), column + 2)
        rest = marks.copy()
        rest[:, near] = False
        others = np.flatnonzero(rest.any(axis=1))
        if others.size:
            taller = rows.size - (int(others[-1]) - int(others[0]) + 1)
            density = rest.sum(axis=1)
            hanging = density[others[-1] - 1 : others[-1] + 1].max() < 0.3 * density.max()
            if taller < 2 and not (taller >= -1 and hanging) and not _has_flag(marks, column, int(rows[0])):
                continue
        marks[:, near] &= counts[near] < 13
        found = True
        top = int(rows[0])
        for side in (-1, 1):  # in right-to-left text the cursor carries a small flag at its top
            flag = slice(max(0, column - 3), column) if side < 0 else slice(column + 1, column + 4)
            if 0 <= column + side < marks.shape[1] and marks[top : top + 5, flag].any() and not marks[top + 5 : top + 9, flag].any() and marks[top : top + 5, column + side].any():
                marks[top : top + 5, flag] = False
    return found


def _box(marks: np.ndarray, x: int, y: int) -> Optional[Rect]:
    if marks.sum() < 4:
        return None
    rows, columns = np.flatnonzero(marks.any(axis=1)), np.flatnonzero(marks.any(axis=0))
    top, bottom, left, right = int(rows[0]), int(rows[-1]) + 1, int(columns[0]), int(columns[-1]) + 1
    return Rect(x + left, y + top, right - left, bottom - top) if bottom - top >= 4 and right - left >= 2 else None


def _tint(offset: np.ndarray, marks: np.ndarray) -> Tuple[float, float]:
    """The colour of a drawing as a whole, and how much of it is no mix of its paper and one ink. Black text: 0 and 0.

    As a whole, because smoothed letters have red and blue edges on many screens, which cancel each other out."""
    total = offset[cv2.dilate(marks.astype(np.uint8), np.ones((1, 5), np.uint8)).astype(bool)].sum(axis=0)
    drawn = offset[marks]
    strength = np.linalg.norm(drawn, axis=1)
    ink = np.median(drawn[strength >= np.quantile(strength, 0.75)], axis=0)
    ink /= max(1.0, float(np.linalg.norm(ink)))
    foreign = np.linalg.norm(drawn - (drawn @ ink)[:, None] * ink, axis=1) > 18
    return float((total.max() - total.min()) / max(1.0, float(np.abs(total).max()))), float(foreign.mean())


def _strip_icon(marks: np.ndarray, inner: np.ndarray) -> None:
    """Remove a small picture before or after the caption of a button. OCR reads it as letters."""
    filled = np.flatnonzero(marks.any(axis=0))
    runs = np.split(filled, np.flatnonzero(np.diff(filled) > 2) + 1)
    if len(runs) < 2:
        return
    offset = inner.astype(np.float32) - np.median(inner.reshape(-1, 3), axis=0).astype(np.float32)
    for run in (runs[0], runs[-1]):
        left, right = int(run[0]), int(run[-1]) + 1
        rows = np.flatnonzero(marks[:, left:right].any(axis=1))
        height = int(rows[-1]) - int(rows[0]) + 1 if rows.size else 0
        if right - left < 9 or height < 9 or not 0.5 <= (right - left) / height <= 2:
            continue
        picture, caption = marks.copy(), marks.copy()
        picture[:, :left] = picture[:, right:] = False
        caption[:, left:right] = False
        if caption.sum() < 12:
            continue
        (colour, foreign), (caption_colour, caption_foreign) = _tint(offset, picture), _tint(offset, caption)
        if colour > 0.12 and caption_colour < 0.55 * colour or foreign > 0.3 and caption_foreign < 0.4 * foreign:
            marks[:, left:right] = False


def _content(marks: np.ndarray, inner: np.ndarray, x: int, y: int, button: bool) -> Optional[Rect]:
    """The box around what is written inside a control."""
    marks = marks.copy()
    if color_name(np.median(inner.reshape(-1, 3), axis=0)) == "":
        _strip_icon(marks, inner)
    if not button:  # nobody types in a button, and the stem of a K looks like a caret
        _strip_caret(marks)
    return _box(marks, x, y)


def without_carets(image: np.ndarray, regions: List[Rect]) -> Tuple[np.ndarray, Dict[int, Rect]]:
    """The picture with the typing cursor painted over, and the new box of each region that held one."""
    result, boxes = image, {}
    for index, region in enumerate(regions):
        tile = image[region.y : region.bottom, region.x : region.right]
        if region.h < 13 or not tile.size:
            continue
        background = np.median(tile.reshape(-1, 3), axis=0)
        marks = np.abs(tile.astype(np.int16) - background.astype(np.int16)).max(axis=2) > 40
        before = marks.copy()
        if not _strip_caret(marks):
            continue
        box = _box(marks, region.x, region.y)
        if box is None:
            continue
        if result is image:
            result = image.copy()
        gone = cv2.dilate((before & ~marks).astype(np.uint8), np.ones((1, 3), np.uint8)).astype(bool) & ~marks
        result[region.y : region.bottom, region.x : region.right][gone] = background.astype(np.uint8)
        boxes[index] = box
    return result, boxes


def _gradient(image: np.ndarray) -> np.ndarray:
    # Per channel, then the strongest: white on light blue has little grey contrast.
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    return cv2.morphologyEx(image, cv2.MORPH_GRADIENT, kernel).max(axis=2)


def text_regions(image: np.ndarray, shapes: Tuple[Shape, ...] = ()) -> List[Rect]:
    """One rectangle per run of text on a line."""
    height, width = image.shape[:2]
    edges = (_gradient(image) > 38).astype(np.uint8)
    for shape in shapes:
        if shape.kind == "area":  # text can start two pixels from the border of a text box
            r = shape.rect
            top, left = max(0, r.y - 2), max(0, r.x - 2)
            edges[top : r.bottom + 2, left : r.x + 2] = edges[top : r.bottom + 2, r.right - 2 : r.right + 2] = 0
            edges[top : r.y + 2, left : r.right + 2] = edges[r.bottom - 2 : r.bottom + 2, left : r.right + 2] = 0
    # Letters are small pieces. Borders, panels and pictures are large ones, and are dropped whole.
    count, labels, stats, _ = cv2.connectedComponentsWithStats(edges, connectivity=8)
    w, h, area = stats[:, cv2.CC_STAT_WIDTH], stats[:, cv2.CC_STAT_HEIGHT], stats[:, cv2.CC_STAT_AREA]
    keep = (h >= 3) & (h <= 72) & (w <= 420) & (area >= 5)
    keep &= ~((h <= 4) & (w >= 28))  # rules and underlines
    keep &= ~((w <= 4) & (h >= 34))
    keep[0] = False
    letters = keep[labels].astype(np.uint8)
    for shape in shapes:
        if shape.kind == "checkbox":
            r = shape.rect.pad(2)
            letters[max(0, r.y) : r.bottom, max(0, r.x) : r.right] = 0
        elif shape.kind != "area":  # read on its own, so a border never sticks to the first letter
            r = shape.rect
            letters[max(0, r.y - 2) : r.bottom + 2, max(0, r.x - 2) : r.right + 2] = 0

    regions: List[Rect] = []
    closed = cv2.morphologyEx(letters, cv2.MORPH_CLOSE, np.ones((1, 15), np.uint8))
    count, _, stats, _ = cv2.connectedComponentsWithStats(closed, connectivity=8)
    boxes = [Rect(int(s[0]), int(s[1]), int(s[2]), int(s[3])) for s in stats[1:count] if s[4] >= 12]
    boxes.sort(key=lambda r: -r.area)
    lines: List[Rect] = []
    for box in boxes:  # dots and accents belong to the line they sit on
        if box.h < 7 or box.w < 5:
            for index, line in enumerate(lines):
                near = Rect(line.x - 3, line.y - 6, line.w + 6, line.h + 12)
                if box.covered_by(near) > 0.6:
                    lines[index] = line.union(box)
                    break
        else:
            lines.append(box)
    # Neighbours on one baseline are one phrase unless a real gap separates them.
    lines.sort(key=lambda r: (r.y + r.h // 2, r.x))
    joined: List[Rect] = []
    for line in sorted(lines, key=lambda r: r.x):
        for index, other in enumerate(joined):
            overlap = min(line.bottom, other.bottom) - max(line.y, other.y)
            gap = line.x - other.right
            if overlap > 0.6 * min(line.h, other.h) and max(line.h, other.h) < 1.9 * min(line.h, other.h) and -4 <= gap <= 0.75 * min(line.h, other.h):
                joined[index] = other.union(line)
                break
        else:
            joined.append(line)
    for line in joined:
        if 6 <= line.h <= 72 and line.w >= 5 and line.area >= 60 and line.right <= width and line.bottom <= height:
            regions.append(line)
    return sorted(regions, key=lambda r: (r.y, r.x))


COLOR_NAMES = (
    ("red", 0), ("orange", 14), ("yellow", 28), ("green", 60), ("cyan", 90), ("blue", 108), ("violet", 140), ("pink", 165), ("red", 180),
)


def color_name(bgr: np.ndarray) -> str:
    """A name only for clearly coloured controls; grey and white ones carry no meaning."""
    hue, saturation, value = cv2.cvtColor(np.uint8([[bgr]]), cv2.COLOR_BGR2HSV)[0, 0]
    if saturation < 90 or value < 70:
        return ""
    return min(COLOR_NAMES, key=lambda item: abs(item[1] - int(hue)))[0]


def _lines(marks: np.ndarray) -> int:
    """How many lines of text stand under each other. Dots and accents are too low to count as a line."""
    inked = np.flatnonzero(marks.sum(axis=1) >= 2)
    if not inked.size:
        return 0
    bands = np.split(inked, np.flatnonzero(np.diff(inked) > 3) + 1)
    return sum(band.size >= 6 for band in bands)


def find_shapes(image: np.ndarray) -> List[Shape]:
    """Rectangular controls: buttons, input fields and check boxes, for apps that expose no accessibility."""
    height, width = image.shape[:2]
    edges = (_gradient(image) > 14).astype(np.uint8) * 255
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    candidates: List[Shape] = []
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        if w < 11 or h < 11 or w > 0.92 * width or h > 0.8 * height:
            continue
        fill = cv2.contourArea(contour) / float(w * h)
        if fill < 0.86:
            continue
        rect = Rect(x, y, w, h)
        inner = image[y + 3 : y + h - 3, x + 3 : x + w - 3]
        if inner.size == 0:
            continue
        flat = inner.reshape(-1, 3)
        middle = np.median(flat, axis=0)
        same = float((np.abs(flat.astype(np.int16) - middle).max(axis=1) < 24).mean())
        if w <= 28 and h <= 28 and abs(w - h) <= 3:
            if same > 0.93 or (same > 0.3 and color_name(middle)):
                candidates.append(Shape("checkbox", rect, color_name(middle), checked=bool(color_name(middle)) or same < 0.8))
            continue
        if w < 36 or h < 18 or same < 0.55:
            continue
        if h > 90:
            if w >= 200 and middle.mean() > 240 and same > 0.8:
                candidates.append(Shape("area", rect))
            continue
        marks = np.abs(inner.astype(np.int16) - middle.astype(np.int16)).max(axis=2) > 40
        columns = np.flatnonzero(marks.any(axis=0))
        color = color_name(middle)
        light = middle.mean() > 225
        if columns.size:
            left, right = int(columns[0]), inner.shape[1] - int(columns[-1]) - 1
            centred = abs(left - right) <= max(10, 0.12 * w)
            filled_line = left < 12 and w > 120
            kind = "button" if centred and not (filled_line and light) else "field"
        else:
            kind = "field" if w >= 60 and light else ""
        if kind == "button" and w > 420:
            kind = ""
        if kind and light and _lines(marks) > 1:  # an open menu or a small text box: its lines are read one by one
            kind = "area" if w >= 200 and kind == "field" else ""
        if kind:
            candidates.append(Shape(kind, rect, color, content=_content(marks, inner, x + 3, y + 3, kind == "button")))
    # The inner and outer outline of one control are one control.
    result: List[Shape] = []
    for shape in sorted(candidates, key=lambda s: -s.rect.area):
        if not any(shape.rect.iou(other.rect) > (0.93 if shape.kind == other.kind == "area" else 0.62) or (other.kind == shape.kind != "area" and shape.rect.covered_by(other.rect) > 0.95) for other in result):
            result.append(shape)
    return result


def changed_regions(before: np.ndarray, after: np.ndarray, threshold: int = 18) -> List[Rect]:
    """Where two captures differ, as a few rectangles. A different size counts as fully changed."""
    if before.shape != after.shape:
        return [Rect(0, 0, after.shape[1], after.shape[0])]
    factor = 4
    small = cv2.absdiff(before, after).max(axis=2)
    small = (small > threshold).astype(np.uint8)
    rows, columns = small.shape[0] // factor, small.shape[1] // factor
    if not rows or not columns:
        return []
    blocks = cv2.dilate(small, np.ones((factor, factor), np.uint8))[::factor, ::factor]
    count, _, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(blocks, np.ones((3, 3), np.uint8)))
    rects = [Rect(int(s[0]) * factor, int(s[1]) * factor, int(s[2]) * factor, int(s[3]) * factor) for s in stats[1:count]]
    return merge_rects(rects, gap=12)


def change_ratio(before: np.ndarray, after: np.ndarray, threshold: int = 18) -> float:
    if before.shape != after.shape:
        return 1.0
    return float((cv2.absdiff(before, after).max(axis=2) > threshold).mean())


def dominant_color(image: np.ndarray, rect: Rect) -> str:
    height, width = image.shape[:2]
    area = rect.intersection(Rect(0, 0, width, height))
    if area.area == 0:
        return ""
    return color_name(np.median(image[area.y : area.bottom, area.x : area.right].reshape(-1, 3), axis=0))


def encode_jpeg(image: np.ndarray, max_side: int = 1600, quality: int = 72, max_bytes: Optional[int] = None) -> bytes:
    height, width = image.shape[:2]
    scale = min(1.0, max_side / max(height, width))
    if scale < 1:
        image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    while True:
        ok, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, quality])
        if not ok:
            raise ValueError("The screenshot could not be encoded.")
        if max_bytes is None or len(data) <= max_bytes or quality <= 35:
            return data.tobytes()
        quality -= 12
