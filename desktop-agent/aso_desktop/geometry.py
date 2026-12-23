"""Rectangles in physical desktop pixels (the virtual desktop spans all monitors)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable, List


@dataclass(frozen=True)
class Rect:
    x: int
    y: int
    w: int
    h: int

    @property
    def right(self) -> int:
        return self.x + self.w

    @property
    def bottom(self) -> int:
        return self.y + self.h

    @property
    def area(self) -> int:
        return max(0, self.w) * max(0, self.h)

    @property
    def center(self) -> tuple[int, int]:
        return self.x + self.w // 2, self.y + self.h // 2

    def contains(self, x: float, y: float) -> bool:
        return self.x <= x < self.right and self.y <= y < self.bottom

    def intersection(self, other: "Rect") -> "Rect":
        x, y = max(self.x, other.x), max(self.y, other.y)
        r, b = min(self.right, other.right), min(self.bottom, other.bottom)
        return Rect(x, y, max(0, r - x), max(0, b - y))

    def intersects(self, other: "Rect") -> bool:
        return self.intersection(other).area > 0

    def minus(self, other: "Rect") -> "List[Rect]":
        """What is left of this area, as up to four pieces, when the other one is cut out of it."""
        cut = self.intersection(other)
        if cut.area == 0:
            return [self]
        pieces = [Rect(self.x, self.y, self.w, cut.y - self.y), Rect(self.x, cut.bottom, self.w, self.bottom - cut.bottom),
                  Rect(self.x, cut.y, cut.x - self.x, cut.h), Rect(cut.right, cut.y, self.right - cut.right, cut.h)]
        return [piece for piece in pieces if piece.w > 0 and piece.h > 0]

    def union(self, other: "Rect") -> "Rect":
        x, y = min(self.x, other.x), min(self.y, other.y)
        return Rect(x, y, max(self.right, other.right) - x, max(self.bottom, other.bottom) - y)

    def pad(self, by: int) -> "Rect":
        return Rect(self.x - by, self.y - by, self.w + 2 * by, self.h + 2 * by)

    def iou(self, other: "Rect") -> float:
        shared = self.intersection(other).area
        total = self.area + other.area - shared
        return shared / total if total else 0.0

    def covered_by(self, other: "Rect") -> float:
        """Share of this rectangle that lies inside the other one."""
        return self.intersection(other).area / self.area if self.area else 0.0

    def shift(self, dx: int, dy: int) -> "Rect":
        return Rect(self.x + dx, self.y + dy, self.w, self.h)

    def as_list(self) -> list[int]:
        return [self.x, self.y, self.w, self.h]


def merge_rects(rects: Iterable[Rect], gap: int = 0) -> List[Rect]:
    """Merge rectangles that touch, or lie closer than `gap`, into bounding boxes."""
    merged: List[Rect] = []
    for rect in rects:
        current = rect
        changed = True
        while changed:
            changed = False
            for other in merged:
                if current.pad(gap).intersects(other):
                    merged.remove(other)
                    current = current.union(other)
                    changed = True
                    break
        merged.append(current)
    return merged
