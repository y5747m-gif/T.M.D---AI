"""Arabic/English text helpers. `normalize` follows the same rules as command-engine.js."""

from __future__ import annotations

import re

_MARKS = re.compile("[\u064b-\u065f\u0670\u0640\u200e\u200f\u202a-\u202e\u2066-\u2069]")
_SPACES = re.compile(r"\s+")
_ARABIC = re.compile("[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]")
_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")


def one_line(value: object) -> str:
    return _SPACES.sub(" ", str(value if value is not None else "")).strip()


def clip(value: object, limit: int) -> str:
    text = str(value if value is not None else "").strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def has_arabic(value: str) -> bool:
    return bool(_ARABIC.search(value or ""))


def normalize(value: object) -> str:
    text = _MARKS.sub("", str(value if value is not None else "").lower()).translate(_DIGITS)
    text = re.sub("[أإآٱ]", "ا", text).replace("ة", "ه").replace("ى", "ي")
    return _SPACES.sub(" ", text).strip()


def squash(value: object) -> str:
    """Letters and digits only: OCR often drops spaces and punctuation."""
    return re.sub(r"[\W_]+", "", normalize(value), flags=re.UNICODE)


def similarity(a: str, b: str) -> float:
    from difflib import SequenceMatcher

    left, right = squash(a), squash(b)
    if not left or not right:
        return 0.0
    if left == right:
        return 1.0
    return SequenceMatcher(None, left, right, autojunk=False).ratio()


def contains_text(haystack: str, needle: str, tolerance: float = 0.88) -> bool:
    """True when `needle` is in `haystack`, allowing small OCR mistakes in longer texts."""
    hay, want = squash(haystack), squash(needle)
    if not want:
        return False
    if want in hay:
        return True
    if len(want) < 6 or len(hay) < len(want) - 2:
        return False
    from difflib import SequenceMatcher

    matcher = SequenceMatcher(None, autojunk=False)
    matcher.set_seq2(want)
    size = len(want)
    for start in range(0, max(1, len(hay) - size + 1)):
        matcher.set_seq1(hay[start : start + size])
        if matcher.real_quick_ratio() >= tolerance and matcher.quick_ratio() >= tolerance and matcher.ratio() >= tolerance:
            return True
    return False


def same_words(haystack: str, needle: str, tolerance: float = 0.75) -> bool:
    """For text that mixes Arabic and Latin, which OCR returns in another order: every word is there."""
    pieces = [piece for piece in re.findall("[\u0600-\u06ff]+|[^\\W_\u0600-\u06ff]+", normalize(needle)) if len(piece) > 1]
    return bool(pieces) and all(contains_text(haystack, piece, tolerance) or any(similarity(word, piece) >= tolerance for word in re.findall(r"\w+", normalize(haystack))) for piece in pieces)
