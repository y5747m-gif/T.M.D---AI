"""Talks to the ASO AI server: the same /api/chat, models and providers as the website and the phone app."""

from __future__ import annotations

import base64
import json
import re
import ssl
import threading
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Callable, Optional

from .. import __version__
from ..config import Settings
from ..runtime.hands import Gate
from ..text import clip


class BrainError(RuntimeError):
    """The model could not be reached. The message is meant for the user."""


@dataclass
class _Answer:
    status: int
    body: dict
    retry_after: float = 0.0


def _context() -> ssl.SSLContext:
    import certifi

    context = ssl.create_default_context()  # the system store first: company proxies add their own certificate there
    context.load_verify_locations(cafile=certifi.where())
    return context


class Brain:
    MAX_WAITS = 8
    MAX_WAIT_SECONDS = 65

    def __init__(self, settings: Settings, gate: Gate, on_wait: Callable[[int], None] = lambda seconds: None) -> None:
        self.settings, self.gate, self.on_wait = settings, gate, on_wait
        self.requests = 0
        self.last_model = ""
        self._ssl: Optional[ssl.SSLContext] = None

    def _post(self, payload: dict) -> _Answer:
        url = f"{self.settings.server_url}/api/chat"
        request = urllib.request.Request(url, data=json.dumps(payload, ensure_ascii=False).encode(), method="POST",
                                         headers={"Content-Type": "application/json", "User-Agent": f"aso-desktop/{__version__}"})
        if url.startswith("https") and self._ssl is None:
            self._ssl = _context()
        try:
            with urllib.request.urlopen(request, timeout=65, context=self._ssl if url.startswith("https") else None) as reply:
                return _Answer(reply.status, _json(reply.read(4_000_000)))
        except urllib.error.HTTPError as error:
            body = _json(error.read(400_000))
            try:
                wait = float(error.headers.get("Retry-After") or 0)
            except ValueError:
                wait = 0.0
            return _Answer(error.code, body, wait)
        except (urllib.error.URLError, OSError, ValueError) as error:
            raise BrainError(clip(getattr(error, "reason", None) or error, 200)) from error

    def _post_until_stopped(self, payload: dict) -> _Answer:
        """The request runs on the side, so Stop never waits for the network."""
        box: dict = {}

        def run() -> None:
            try:
                box["answer"] = self._post(payload)
            except BaseException as error:
                box["error"] = error

        worker = threading.Thread(target=run, name="aso-brain", daemon=True)
        worker.start()
        while worker.is_alive():
            self.gate.check()
            worker.join(0.08)
        self.gate.check()
        if "error" in box:
            raise box["error"] if isinstance(box["error"], BrainError) else BrainError(str(box["error"]))
        return box["answer"]

    def ask(self, prompt: str, picture: Optional[bytes] = None) -> str:
        content: object = prompt
        if picture:
            content = [{"type": "text", "text": prompt},
                       {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(picture).decode()}}]
        payload = {"mode": "desktop", "model": self.settings.text_model, "messages": [{"role": "user", "content": content}]}
        network_failures = 0
        for attempt in range(self.MAX_WAITS + 1):
            self.requests += 1
            try:
                answer = self._post_until_stopped(payload)
            except BrainError:
                network_failures += 1
                if network_failures > 2:
                    raise
                self.gate.sleep(1.5 * network_failures)
                continue
            reply = answer.body.get("reply")
            if answer.status == 200 and isinstance(reply, str) and reply.strip():
                self.last_model = str(answer.body.get("model") or "")
                return reply
            message = str(answer.body.get("error") or f"HTTP {answer.status}")
            wait = answer.body.get("retryAfterSeconds") or answer.retry_after
            if answer.status == 429 and answer.body.get("code") != "RATE_LIMITED" and attempt < self.MAX_WAITS:
                seconds = min(self.MAX_WAIT_SECONDS, max(2, int(float(wait or 12)) + 1))
                self.on_wait(seconds)
                self.gate.sleep(seconds)
                continue
            if answer.status in (500, 502, 503, 504) and attempt < 2:
                self.gate.sleep(2 + 2 * attempt)
                continue
            raise BrainError(clip(message, 300))
        raise BrainError("The service stayed busy.")


def _json(data: bytes) -> dict:
    try:
        value = json.loads(data)
    except ValueError:
        text = re.sub(rb"<[^>]+>", b" ", data[:600]).decode("utf-8", "replace")
        return {"error": clip(re.sub(r"\s+", " ", text), 160)}
    return value if isinstance(value, dict) else {}
