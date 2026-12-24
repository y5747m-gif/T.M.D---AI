"""Arabic + English OCR with Tesseract, one text region at a time.

Reading regions instead of the whole screen is both more accurate (white text on a red button
is read like black text on paper) and far cheaper: a region that did not change is not read again.
"""

from __future__ import annotations

import hashlib
import os
import re
import threading
import time
import urllib.request
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Iterable, List, Optional, Tuple

import cv2
import numpy as np

from ..config import data_dir
from ..geometry import Rect
from ..text import has_arabic

os.environ.setdefault("OMP_THREAD_LIMIT", "1")  # the pool below is the parallelism

COMMIT = "87416418657359cb625c412a48b6e1d6d41c29bd"
LANGUAGE_FILES = {
    "ara.traineddata": "e3206d3dc87fd50c24a0fb9f01838615911d25168f4e64415244b67d2bb3e729",
    "eng.traineddata": "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
}
SOURCES = (
    ("https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/{commit}/{name}", {}),
    ("https://api.github.com/repos/tesseract-ocr/tessdata_fast/contents/{name}?ref={commit}", {"Accept": "application/vnd.github.raw"}),
)
CACHE_SIZE = 3000
GOOD = 90
PAD = 4
READABLE = 38


class OcrError(RuntimeError):
    pass


def _digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def tessdata_dir() -> Path:
    return Path(os.environ.get("ASO_TESSDATA") or data_dir() / "tessdata")


def language_files_ready(folder: Optional[Path] = None) -> bool:
    folder = folder or tessdata_dir()
    return all((folder / name).is_file() for name in LANGUAGE_FILES)


def ensure_language_files(report=lambda message: None) -> Path:
    """Fetch the two language files once, from a pinned commit, and check their fingerprints."""
    folder = tessdata_dir()
    folder.mkdir(parents=True, exist_ok=True)
    for name, digest in LANGUAGE_FILES.items():
        target = folder / name
        if target.is_file() and _digest(target) == digest:
            continue
        report(f"Downloading {name}")
        problem: Exception = OcrError("no source answered")
        for url, headers in SOURCES:
            try:
                import ssl

                import certifi

                request = urllib.request.Request(url.format(commit=COMMIT, name=name), headers={"User-Agent": "aso-desktop", **headers})
                with urllib.request.urlopen(request, timeout=60, context=ssl.create_default_context(cafile=certifi.where())) as reply:
                    data = reply.read(30_000_000)
                if hashlib.sha256(data).hexdigest() != digest:
                    raise OcrError("the file does not match its fingerprint")
                temporary = target.with_suffix(".part")
                temporary.write_bytes(data)
                os.replace(temporary, target)
                break
            except Exception as error:  # try the next source, then report the last problem
                problem = error
        else:
            raise OcrError(f"The language file {name} could not be downloaded: {problem}")
    return folder


_MARKS = re.compile("[\u200e\u200f\u202a-\u202e\u2066-\u2069]")
_EDGE_NOISE = re.compile(r"^[\s|\[\]{}_~`'\"«»‘’“”\\.,:;—–-]+(?=\w)|(?<=\w)[\s|\[\]{}_~`'\"«‘“\\—–-]+$")


def clean(text: str) -> str:
    text = re.sub(r"\s+", " ", _MARKS.sub("", text)).strip()
    text = _EDGE_NOISE.sub("", text)
    return text if re.search(r"\w", text) else ""


def oddity(text: str, width: int = 0, height: int = 1) -> float:
    """How unlike a real caption a reading is: symbols inside words, letters alone, or too few letters for the width."""
    words = text.split()
    strange = sum(1 for word in words if re.search(r"[<>{}\[\]|~^=\\_]", word) or re.fullmatch(r"[^\W\d]", word))
    missing = 25.0 if len(re.findall(r"\w", text)) < width / (1.9 * height) else 0.0
    return 30.0 * strange / max(1, len(words)) + missing


class OcrReader:
    def __init__(self, folder: Optional[Path] = None) -> None:
        self._folder = str(folder or tessdata_dir())
        self._local = threading.local()
        self._cache: "OrderedDict[bytes, Tuple[str, float]]" = OrderedDict()
        self._lock = threading.Lock()
        self._pool = ThreadPoolExecutor(max(1, min(4, (os.cpu_count() or 2))), thread_name_prefix="aso-ocr")
        self.last_read = 0  # regions really read in the last call, for the performance panel
        self.last_seconds = 0.0

    def _engine(self, languages: str = "ara+eng"):
        engines = self._local.__dict__.setdefault("engines", {})
        api = engines.get(languages)
        if api is None:
            import tesserocr

            try:
                api = tesserocr.PyTessBaseAPI(path=self._folder, lang=languages, oem=tesserocr.OEM.LSTM_ONLY, psm=tesserocr.PSM.SINGLE_LINE)
            except RuntimeError as error:
                raise OcrError(f"The OCR language files are missing in {self._folder}. Run: aso-desktop setup") from error
            engines[languages] = api
        return api

    def _recognise(self, tile: np.ndarray, scale: float, languages: str = "ara+eng") -> Tuple[str, float]:
        from PIL import Image

        big = cv2.resize(tile, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
        if scale > 1.2:  # softened steps read better than sharp enlarged pixels
            big = cv2.GaussianBlur(big, (0, 0), 0.33 * scale ** 1.2)
        big = cv2.copyMakeBorder(big, 12, 12, 12, 12, cv2.BORDER_CONSTANT, value=255)
        api = self._engine(languages)
        api.SetImage(Image.fromarray(big))
        api.SetSourceResolution(300)
        text = clean(api.GetUTF8Text())
        return text, float(api.MeanTextConf()) if text else 0.0

    def _read(self, tile: np.ndarray) -> Tuple[str, float]:
        key = hashlib.blake2b(tile.tobytes(), digest_size=16, salt=tile.shape[1].to_bytes(8, "little")).digest()
        with self._lock:
            hit = self._cache.get(key)
            if hit is not None:
                self._cache.move_to_end(key)
                return hit
            self.last_read += 1
        # Measured on 175 short captions in two languages and five colour schemes: letters 20 px high read best,
        # and the few that fail there are read at 26 or 31.
        height = max(5, tile.shape[0] - 2 * PAD)
        width = max(1, tile.shape[1] - 2 * PAD)
        best, top = ("", 0.0), 0.0
        for letters, languages in ((20, "ara+eng"), (26, "ara+eng"), (31, "ara+eng"), (24, "ara")):
            if languages == "ara" and not has_arabic(best[0]) and best[0]:
                break
            text, confidence = self._recognise(tile, min(5.0, letters / height), languages)
            score = confidence - oddity(text, width, height)
            if text and score > top:
                best, top = (text, max(0.0, score)), score
            if top >= GOOD:
                break
        if best[1] < READABLE:
            best = ("", best[1])
        with self._lock:
            self._cache[key] = best
            while len(self._cache) > CACHE_SIZE:
                self._cache.popitem(last=False)
        return best

    def read(self, image: np.ndarray, regions: Iterable[Rect], exact: Iterable[Rect] = ()) -> List[Tuple[str, float]]:
        """The text of each region, in order. Unreadable regions come back as ''.
        `exact` regions lie inside a control: nothing around them is part of the text."""
        started = time.monotonic()
        self.last_read = 0
        tiles = [ink(image, region) for region in regions] + [ink(image, region, 0) for region in exact]
        result = list(self._pool.map(self._read, tiles))
        self.last_seconds = time.monotonic() - started
        return result

    def close(self) -> None:
        self._pool.shutdown(wait=False, cancel_futures=True)


def ink(image: np.ndarray, region: Rect, margin: int = 1) -> np.ndarray:
    """Dark letters on white, whatever the colours are: the distance from the region's own background.
    Beyond `margin` everything is blank: a border next to the text would be read as a letter."""
    height, width = image.shape[:2]
    area = region.pad(PAD).intersection(Rect(0, 0, width, height))
    tile = image[area.y : area.bottom, area.x : area.right].astype(np.float32)
    background = np.median(tile.reshape(-1, tile.shape[2]), axis=0)
    distance = np.sqrt(((tile - background) ** 2).sum(axis=2))
    if margin < PAD:
        inside = np.zeros(distance.shape, bool)
        region = region.pad(margin).intersection(area)
        inside[region.y - area.y : region.bottom - area.y, region.x - area.x : region.right - area.x] = True
        distance[~inside] = 0
    top = np.percentile(distance, 99.5)
    return 255 - np.clip(distance / max(40.0, top) * 255, 0, 255).astype(np.uint8)


__all__ = ["OcrReader", "OcrError", "ensure_language_files", "language_files_ready", "has_arabic", "clean", "ink"]
