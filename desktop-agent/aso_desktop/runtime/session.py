"""One running ASO AI Desktop: it owns the backend, the eyes and the agent, and takes the user's commands."""

from __future__ import annotations

import re
import threading
import time
from typing import List, Optional, Tuple

from .. import __version__
from ..backends import create_backend
from ..backends.base import BackendError, DesktopBackend
from ..brain.client import Brain
from ..config import Settings, load_settings, save_settings
from ..i18n import tr
from ..perception.dom import BrowserDom, find_browser
from ..perception.ocr import OcrReader
from ..perception.scene import Eyes, is_own
from ..perception.vision import encode_jpeg
from ..text import clip, normalize
from .agent import Agent, new_record
from .events import EventBus
from .hands import Gate, Hands
from .memory import UNFINISHED, Memory, TaskRecord

HOTKEY = "ctrl+alt+shift+esc"
# Said or typed, these never wait for a model.
_CONTROL = (
    ("emergency", r"emergency( stop)?|طوارئ|توقف طارئ|ايقاف طارئ"),
    ("stop", r"stop|stop it|stop now|cancel( the)?( task)?|abort|توقف|وقف|اوقف|اوقف المهمه|الغ|الغ المهمه|الغاء|كفايه|خلاص"),
    ("pause", r"pause|wait|hold on|انتظر|استني|لحظه|ايقاف مؤقت|توقف مؤقتا"),
    ("resume", r"resume|continue|go on|carry on|كمل|اكمل|استمر|استانف|تابع"),
    ("takeover", r"take control|let me|i('| wi)ll do it|اعطني التحكم|انا ساكمل|سيبني|التحكم لي"),
)
_YES = re.compile(r"^(yes|yeah|yep|approve|approved|ok|okay|go ahead|do it|نعم|ايوه|اي|موافق|اوافق|وافق|نفذ|تمام)$")
_NO = re.compile(r"^(no|nope|don'?t|deny|reject|لا|لا تنفذ|ارفض|رفض|مرفوض)$")


class Session:
    def __init__(self, backend: Optional[DesktopBackend] = None, settings: Optional[Settings] = None, events: Optional[EventBus] = None) -> None:
        self.settings = settings or load_settings()
        self.events = events or EventBus()
        self.backend = backend or create_backend()
        self.gate = Gate()
        self.memory = Memory()
        self.dom = BrowserDom()
        self.ocr = OcrReader()
        self.eyes = Eyes(self.backend, self.ocr, self.dom)
        self.hands = Hands(self.backend, self.gate, self.events.emit)
        self.brain = Brain(self.settings, self.gate, lambda seconds: self.events.emit("activity", level="info", text=tr(self.language, "rate_wait", seconds=seconds)))
        self.agent = Agent(self.backend, self.eyes, self.brain, self.memory, self.events, self.settings, self.gate, self.hands, self.dom)
        self.agent.on_attention = self.show_panel
        self._thread: Optional[threading.Thread] = None
        self._lock = threading.RLock()
        self._talk: List[dict] = []  # the last exchanges, so "now close it" makes sense after "open the report"
        self._frame: tuple = (0.0, b"", None)
        self._frame_lock = threading.Lock()
        self.interrupted = self.memory.mark_interrupted()
        self.hotkey = self.backend.on_hotkey(HOTKEY, self.emergency_stop)

    @property
    def language(self) -> str:
        return self.agent.record.language if self.busy and self.agent.record else self.settings.language

    @property
    def busy(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    # ---- Commands ----------------------------------------------------------------------------
    def command(self, text: str) -> dict:
        """Everything the user says or types comes here, whether a task is running or not."""
        text = str(text or "").strip()[:4000]
        if not text:
            return {"ok": False, "error": "empty"}
        plain = normalize(text).rstrip(".!؟?، ")
        with self._lock:
            if self.busy:
                pending = self.agent.desk.open
                if pending and pending["kind"] == "approval":
                    if _YES.match(plain) or _NO.match(plain):
                        return {"ok": self.agent.desk.reply(pending["id"], bool(_YES.match(plain))), "did": "answered"}
                for name, pattern in _CONTROL:
                    if re.fullmatch(pattern, plain):
                        getattr(self, {"emergency": "emergency_stop"}.get(name, name))()
                        return {"ok": True, "did": name}
                self.events.emit("chat", role="user", text=text)
                if pending and pending["kind"] == "question":
                    return {"ok": self.agent.desk.reply(pending["id"], text), "did": "answered"}
                if pending:  # new instructions while an approval is open: that is not a yes
                    self.agent.desk.reply(pending["id"], False)
                    return {"ok": True, "did": "denied"}
                self.agent.tell(text)
                if self.gate.paused:
                    self.resume()
                return {"ok": True, "did": "told"}
            self.events.emit("chat", role="user", text=text)
            self._start(new_record(text, self.settings))
        return {"ok": True, "did": "started", "id": self.agent.record.id if self.agent.record else ""}

    def _start(self, record: TaskRecord, resumed: bool = False) -> None:
        self.gate.reset()
        self.hands.forget()
        self.interrupted = None
        self.agent.context = [*self._talk]
        self.agent.record = record
        self._thread = threading.Thread(target=self._run, args=(record, resumed), name="aso-agent", daemon=True)
        self._thread.start()

    def _run(self, record: TaskRecord, resumed: bool) -> None:
        self._step_aside()
        done = self.agent.run(record, resumed)
        self._talk = [*self._talk, {"role": "user", "content": clip(record.task, 600)}, {"role": "assistant", "content": clip(done.result, 600)}][-4:]
        self.events.emit("chat", role="assistant", text=done.result, status=done.status, proof=done.proof)
        if not self.gate.emergency:
            self.show_panel()

    def resume_task(self, task_id: str) -> bool:
        with self._lock:
            if self.busy:
                return False
            record = self.memory.load(task_id)
            if record is None or record.status not in UNFINISHED | {"stopped", "failed"}:
                return False
            record.result = record.proof = ""
            self._start(record, resumed=True)
            return True

    # ---- Control ------------------------------------------------------------------------------
    def pause(self) -> None:
        if self.busy:
            self.gate.pause()

    def takeover(self) -> None:
        if self.busy:
            self.gate.pause(takeover=True)
            self.events.emit("activity", level="info", text=tr(self.language, "takeover"))

    def resume(self) -> None:
        if self.busy:
            self._step_aside()
            self.gate.resume()

    def stop(self) -> None:
        if self.busy:
            self.gate.stop()

    def emergency_stop(self) -> None:
        """Works from the hotkey, the panel and by voice. It must not wait for anything."""
        self.gate.stop(emergency=True)
        self.backend.release_all()
        self.events.emit("activity", level="warn", text=tr(self.language, "emergency"))

    # ---- The control panel's own window ----------------------------------------------------------
    def _panel(self):
        return next((w for w in self.backend.windows() if is_own(w)), None)

    def show_panel(self) -> None:
        try:
            panel = self._panel()
            if panel:
                self.backend.focus(panel)
        except (BackendError, OSError):
            pass

    def _step_aside(self) -> None:
        """Put the user's window back in front, so the panel does not cover what the task is about."""
        try:
            windows = self.backend.windows()
            if windows and is_own(windows[0]):
                work = next((w for w in windows if not is_own(w) and not w.minimized), None)
                if work:
                    self.backend.focus(work)
                    time.sleep(0.15)
        except (BackendError, OSError):
            pass

    # ---- What the panel shows ----------------------------------------------------------------------
    def preview(self, max_side: int = 1280) -> Tuple[bytes, Optional[List[int]]]:
        """A real picture of the desktop, at most four per second however many pages ask, and where the panel
        itself covers it. The panel's own area is blanked: a picture of the picture helps nobody."""
        with self._frame_lock:
            taken, data, own = self._frame
            if time.monotonic() - taken < 0.24 and data:
                return data, own
            bounds = self.backend.bounds()
            image = self.backend.grab(bounds)
            front = next((w for w in self.backend.windows() if not w.minimized), None)
            own = None
            if is_own(front):
                r = front.rect.intersection(bounds).shift(-bounds.x, -bounds.y)
                image[r.y : r.bottom, r.x : r.right] = 20
                own = r.as_list()
            data = encode_jpeg(image, max_side=max_side, quality=66)
            self._frame = (time.monotonic(), data, own)
            return data, own

    def state(self) -> dict:
        record = self.agent.record
        bounds = self.backend.bounds()
        return {
            "version": __version__,
            "busy": self.busy,
            "paused": self.gate.paused and self.busy,
            "takeover": self.gate.takeover and self.busy,
            "task": {"id": record.id, "task": record.task, "status": record.status, "plan": record.plan, "at": record.plan_at, "result": record.result,
                     "proof": record.proof, "steps": record.steps[-60:], "mode": record.mode, "app": record.app} if record else None,
            "request": self.agent.desk.open,
            "interrupted": self.interrupted,
            "settings": self.settings.to_dict(),
            "screen": {"x": bounds.x, "y": bounds.y, "w": bounds.w, "h": bounds.h, "count": len(self.backend.screens())},
            "platform": self.backend.name,
            "hotkey": HOTKEY if self.hotkey else "",
            "browser": bool(find_browser()),
            "usage": {"requests": self.brain.requests, "model": self.brain.last_model},
        }

    def change_settings(self, values: dict) -> dict:
        self.settings.update(values)
        save_settings(self.settings)
        if self.busy and self.agent.record and values.get("mode") in ("fast", "verified"):
            self.agent.record.mode = self.settings.mode
            self.hands.quick = self.settings.mode == "fast"
        self.hands.watch_user = self.settings.pause_on_user_input
        return self.settings.to_dict()

    def close(self) -> None:
        self.gate.stop()
        if self._thread:
            self._thread.join(3)
        self.backend.shutdown()
        self.eyes.close()
        self.ocr.close()
