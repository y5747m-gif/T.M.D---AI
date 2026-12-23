"""What the agent is doing, as a stream the control panel can follow live."""

from __future__ import annotations

import queue
import threading
import time
from collections import deque
from typing import Any, Deque, Dict, List


class EventBus:
    def __init__(self, keep: int = 400) -> None:
        self._lock = threading.Lock()
        self._listeners: List[queue.Queue] = []
        self._history: Deque[dict] = deque(maxlen=keep)
        self._next = 1

    def emit(self, kind: str, **data: Any) -> dict:
        with self._lock:
            event: Dict[str, Any] = {"n": self._next, "t": round(time.time(), 3), "kind": kind, **data}
            self._next += 1
            if kind not in ("mouse", "frame"):  # these are only interesting live
                self._history.append(event)
            for listener in self._listeners:
                try:
                    listener.put_nowait(event)
                except queue.Full:
                    pass  # a slow window misses mouse moves; it reloads the state when it reconnects
        return event

    def history(self, after: int = 0) -> List[dict]:
        with self._lock:
            return [event for event in self._history if event["n"] > after]

    def listen(self) -> queue.Queue:
        listener: queue.Queue = queue.Queue(maxsize=1000)
        with self._lock:
            self._listeners.append(listener)
        return listener

    def forget(self, listener: queue.Queue) -> None:
        with self._lock:
            if listener in self._listeners:
                self._listeners.remove(listener)
