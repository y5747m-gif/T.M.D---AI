"""The control loop.

PERCEPTION -> REASONING -> PLANNING -> SAFETY CHECK -> ACTION -> OBSERVATION -> VERIFICATION -> RECOVERY

The screen seen after one step is the screen the next step is planned on, so every decision rests on
fresh evidence and nothing is looked at twice.
"""

from __future__ import annotations

import threading
import time
import traceback
from typing import Callable, List, Optional, Tuple

from ..actions import FINAL, INTERNAL, RETRY_SAFE, Action, ActionError, parse_reply
from ..backends.base import DesktopBackend, Element, WindowInfo
from ..brain.client import Brain, BrainError
from ..brain.local import understand
from ..brain.prompt import build_prompt
from ..config import Settings, documents_dir
from ..i18n import explain, language_of, step_text, tr
from ..perception.dom import BrowserDom
from ..perception.scene import Eyes, Scene, mark
from ..perception.vision import encode_jpeg
from ..text import clip, one_line
from .events import EventBus
from .hands import Gate, Halted, Hands, UserTookOver
from .memory import Memory, TaskRecord
from .operator import Operator, Outcome
from .safety import ALLOW, BLOCK, SafetyContext, SafetyGuardian
from .verify import FAILED, VERIFIED, Verdict, Verifier

APPROVAL_SECONDS = 180
ANSWER_SECONDS = 900
MAX_BAD_REPLIES = 4
MAX_REPEATS = 5
MAX_BLOCKS = 4


class Finished(Exception):
    def __init__(self, status: str, message: str, proof: str = "") -> None:
        super().__init__(message)
        self.status, self.message, self.proof = status, message, proof


class Desk:
    """Questions from the agent to the user. One at a time; silence is a refusal."""

    def __init__(self, gate: Gate, events: EventBus) -> None:
        self.gate, self.events = gate, events
        self._lock = threading.Condition()
        self._number = 0
        self.open: Optional[dict] = None
        self._answer: Optional[object] = None
        self.on_closed: Callable[[], None] = lambda: None

    def request(self, kind: str, seconds: float, **card: object) -> Optional[object]:
        with self._lock:
            self._number += 1
            self._answer = None
            self.open = {"id": self._number, "kind": kind, "until": time.time() + seconds, **card}
            self.events.emit("request", request=self.open)
        deadline = time.monotonic() + seconds
        try:
            while True:
                self.gate.check()
                with self._lock:
                    if self._answer is not None:
                        return self._answer
                    if time.monotonic() >= deadline:
                        return None
                    self._lock.wait(0.1)
        finally:
            with self._lock:
                self.open = None
            self.events.emit("request_closed", id=self._number)
            self.on_closed()

    def reply(self, number: int, answer: object) -> bool:
        with self._lock:
            if self.open is None or self.open["id"] != number or self._answer is not None:
                return False
            self._answer = answer
            self._lock.notify_all()
            return True


class Agent:
    """Runs one task from the user's words to a verified result."""

    def __init__(self, backend: DesktopBackend, eyes: Eyes, brain: Brain, memory: Memory, events: EventBus, settings: Settings,
                 gate: Gate, hands: Hands, dom: Optional[BrowserDom], control_port: int = 0) -> None:
        self.backend, self.eyes, self.brain, self.memory = backend, eyes, brain, memory
        self.events, self.settings, self.gate, self.hands, self.dom = events, settings, gate, hands, dom
        self.operator = Operator(backend, hands, gate, settings, dom)
        self.verifier = Verifier(backend, gate)
        self.desk = Desk(gate, events)
        self.desk.on_closed = hands.forget
        self.control_port = control_port
        self.record: Optional[TaskRecord] = None
        self.scene: Optional[Scene] = None
        self.context: List[dict] = []
        self._granted: Optional[Tuple[str, float]] = None  # approved, but not done yet
        self.on_attention: Callable[[], None] = lambda: None  # show the control panel to the user
        self._inbox: List[str] = []
        self._inbox_lock = threading.Lock()

    # ---- Small helpers ------------------------------------------------------------------
    @property
    def language(self) -> str:
        return self.record.language if self.record else self.settings.language

    def _say(self, key: str, level: str = "info", **values: object) -> None:
        self.events.emit("activity", text=tr(self.language, key, **values), level=level)

    def _phase(self, name: str) -> None:
        self.events.emit("phase", name=name)

    def _save(self) -> None:
        self.memory.save(self.record)

    def tell(self, message: str) -> None:
        """Words from the user while the task runs: a correction, more detail, by voice or by text."""
        with self._inbox_lock:
            self._inbox.append(message)

    def _take_messages(self) -> bool:
        with self._inbox_lock:
            messages, self._inbox = self._inbox, []
        for message in messages:
            self.record.messages.append({"role": "user", "content": clip(message, 4000)})
        return bool(messages)

    def _see(self) -> Scene:
        self.gate.check()
        self._phase("perception")
        scene = self.eyes.look()
        if self.scene:
            for text in scene.injections:
                if text not in self.scene.injections:
                    self._say("injection", "warn", text=clip(text, 160))
        self.scene = scene
        self.record.app = scene.active.app if scene.active else ""
        self.events.emit("screen", app=self.record.app, window=clip(scene.active.title, 120) if scene.active else "", elements=len(scene.elements),
                         seconds=round(scene.seconds, 3), ocr_regions=int(scene.timings.get("ocr_regions", 0)))
        return scene

    @staticmethod
    def _named(action: Action, target: Optional[Element]) -> str:
        """What the step is about, in the fewest words."""
        if action.kind in ("type", "key"):
            return clip(one_line(action.get("text") or action.get("keys") or ""), 80)
        name = one_line(target.text or target.value) if target else action.label
        return clip(name or next((one_line(action.get(key)) for key in ("app", "window", "query", "url", "path") if action.get(key)), ""), 90)

    # ---- Running a task ---------------------------------------------------------------------
    def run(self, record: TaskRecord, resumed: bool = False) -> TaskRecord:
        self.record, self.scene = record, None
        self.safety = SafetyContext(task="\n".join([record.task, *(m["content"] for m in record.messages if m["role"] == "user")]),
                                    language=record.language, control_port=self.control_port)
        self.guardian = SafetyGuardian(self.safety)
        self._granted = None
        self.hands.quick = record.mode == "fast"
        self.hands.watch_user = self.settings.pause_on_user_input
        record.status = "running"
        self._save()
        self.events.emit("task", id=record.id, task=record.task, status="running", mode=record.mode, resumed=resumed)
        try:
            self._loop(resumed)
        except Finished as end:
            record.status, record.result, record.proof = end.status, end.message, explain(record.language, end.proof)
        except Halted:
            record.status, record.result = "stopped", tr(record.language, "emergency" if self.gate.emergency else "stopped")
        except BrainError as error:
            record.status, record.result = "failed", tr(record.language, "server_down", detail=error)
        except Exception as error:  # nothing may leave the keyboard held or the task undecided
            traceback.print_exc()
            record.status, record.result = "failed", tr(record.language, "crashed", detail=clip(f"{type(error).__name__}: {error}", 200))
            record.errors.append(clip(f"{type(error).__name__}: {error}", 300))
        finally:
            self.hands.let_go()
            self._save()
            self.events.emit("task", id=record.id, task=record.task, status=record.status, result=record.result, proof=record.proof, mode=record.mode)
        return record

    def _wait_while_paused(self) -> bool:
        """True after a pause: whatever was known about the screen is out of date."""
        if not self.gate.paused:
            return False
        self.record.status = "paused"
        self._save()
        self.hands.let_go()
        self.events.emit("task", id=self.record.id, task=self.record.task, status="paused", takeover=self.gate.takeover, mode=self.record.mode)
        with self.gate.changed:
            while self.gate.paused and not self.gate.stopped:
                self.gate.changed.wait(0.5)
        self.gate.check()
        self.hands.forget()
        self.record.status = "running"
        self._say("resumed")
        self.events.emit("task", id=self.record.id, task=self.record.task, status="running", mode=self.record.mode)
        return True

    def _loop(self, resumed: bool) -> None:
        record = self.record
        local = None if resumed or record.steps or record.messages else understand(record.task)
        if local:
            record.plan = [clip(step_text(record.language, action.kind, self._named(action, None)), 120) for action in local]
            self.events.emit("plan", steps=record.plan, at=1)
        note = "This task was interrupted. The screen may be different now. Check what is already finished before you continue." if resumed else ""
        page_text, bad, blocks, unproven, failures, want_picture = "", 0, 0, 0, 0, False
        tried: dict = {}
        scene = self._see()

        while len(record.steps) < self.settings.max_steps:
            if self._wait_while_paused():
                scene = self._see()
                note = "The user had control for a while. The screen may be different now."
                local = None
            if self._take_messages():
                local = None
                self.safety.task += "\n" + record.messages[-1]["content"]
            self.gate.check()

            # Planning: the next step of a simple command, or a decision by the model.
            from_local = bool(local)
            if from_local:
                action = local.pop(0)
                record.plan_at = len(record.plan) - len(local)
            else:
                self._phase("reasoning")
                self._say("thinking")
                picture = self._picture(scene) if want_picture or self._hard_to_read(scene) else None
                reply = self.brain.ask(build_prompt(record, scene, note, page_text, self.context, self._facts(), picture is not None), picture)
                note, want_picture = "", False
                try:
                    action = parse_reply(reply)
                    bad = 0
                except ActionError as error:
                    bad += 1
                    if bad >= MAX_BAD_REPLIES:
                        raise Finished("failed", tr(self.language, "bad_replies")) from error
                    note = f"Your last reply was not usable: {error} Reply with one JSON object that has \"action\"."
                    continue
                if action.plan:
                    record.plan = action.plan
                    self._phase("planning")
                    self._say("planned", count=len(action.plan))
                if action.at:
                    record.plan_at = min(action.at, len(record.plan))
                elif record.plan and not record.plan_at:
                    record.plan_at = 1
            self.events.emit("plan", steps=record.plan, at=record.plan_at)

            if action.kind in FINAL or action.kind == "ask":
                note = self._conclude(action, scene, unproven)
                unproven += 1 if action.kind == "done" else 0
                scene = self._see() if action.kind == "ask" else scene
                continue

            # Safety check, on the real element under the action.
            try:
                target, point, window, scene, note = self._prepare(action, scene)
            except UserTookOver:
                self._user_moved()
                continue
            if note:
                blocks += note.startswith("Blocked")
                if blocks >= MAX_BLOCKS:
                    raise Finished("failed", tr(self.language, "too_many_blocks"))
                bad += 1
                if bad >= MAX_BAD_REPLIES:
                    raise Finished("failed", tr(self.language, "bad_replies"))
                if from_local:
                    self._local_problem(action, note)
                    local = None
                continue
            bad = 0

            key = (action.kind, one_line(target.text) if target else action.label, str(sorted(action.args.items())), scene.signature() if action.kind != "wait" else "")
            if tried.get(key, 0) >= MAX_REPEATS:
                raise Finished("failed", tr(self.language, "stuck", step=clip(self.operator.describe(action, target), 100)))

            before = scene
            try:
                verdict, outcome, scene = self._act(action, before, target, point, window)
                if verdict.status == FAILED and not outcome.error and action.kind in RETRY_SAFE and action.kind not in INTERNAL and action.kind != "scroll":
                    self._phase("recovery")
                    self._say("retrying")
                    target, point, _ = self.operator.locate(action, scene)
                    verdict, outcome, scene = self._act(action, scene, target, point, window)
            except UserTookOver:
                self._user_moved()
                scene = self.scene
                continue

            # The same menu may be opened for several items, so a step that works may come back more often than one that does nothing.
            tried[key] = tried.get(key, 0) + (1 if verdict.status == VERIFIED else 2.5)
            page_text = outcome.page_text
            failures = 0 if verdict.status == VERIFIED else failures + 1
            want_picture = action.kind == "look" or failures >= 2
            note = self._after(action, before, scene, target, window, outcome, verdict)
            if from_local and verdict.status != VERIFIED:
                local = None
                note = note or "The simple route did not work. Find out why and finish the task."
            elif from_local and not local:
                raise Finished("done", self._summary(action, outcome), "; ".join(step["evidence"] for step in record.steps[-len(record.plan):] if step.get("evidence")))
        raise Finished("failed", tr(self.language, "max_steps", count=self.settings.max_steps))

    # ---- One step -------------------------------------------------------------------------------
    def _prepare(self, action: Action, scene: Scene) -> Tuple[Optional[Element], Optional[tuple], Optional[WindowInfo], Scene, str]:
        """Find the target, ask the guardian, ask the user when needed. The last value explains why not."""
        asked = self._granted[0] if self._granted and time.monotonic() - self._granted[1] < 120 else None
        for _ in range(4):
            target, point, problem = self.operator.locate(action, scene)
            window = scene.window_at(*point) if point else scene.active
            if not problem and action.kind in ("minimize", "maximize", "restore", "resize", "close_window", "switch_window"):
                window, problem = self.operator.window_for(action, scene)
            if problem:
                return None, None, None, scene, f"That step was not possible: {problem}."
            self._phase("safety")
            decision = self.guardian.check(action, scene, target, point, window)
            if decision.level == ALLOW or asked is not None and asked == decision.fingerprint:
                if decision.level != ALLOW:
                    self._granted = None  # one approval, one step
                return target, point, window, scene, ""
            card = decision.describe(self.language)
            if decision.level == BLOCK:
                reason = card["reasons"][0]
                self._say("blocked", "warn", reason=reason)
                self.record.errors.append(clip(f"blocked: {self.operator.describe(action, target)} ({reason})", 300))
                advice = "Use ask so the user does that part." if "b_password" in decision.reasons else "Find a safe way, or use fail."
                return None, None, None, scene, f"Blocked by the safety guardian: {tr('en', decision.reasons[0])}. {advice}"
            self._approve(action, target, card)
            asked = decision.fingerprint
            # The user may have needed a while, and the control panel came to the front to ask. The work comes back
            # to the front, and the step is checked again on the screen as it is now.
            self.operator.focus(window or scene.active)
            if target is not None:
                fresh = self._see()
                again = self.verifier._again(target, fresh)
                if again is None:  # often a menu that closed; the same step may be repeated once without asking again
                    self._granted = (asked, time.monotonic())
                    return None, None, None, fresh, "The screen changed while the user was deciding, and the element is gone. Nothing was done."
                scene, action.id, action.label = fresh, again.id, ""
            else:
                scene = self._see()
        return None, None, None, scene, "The screen kept changing while the user was deciding. Nothing was done."

    def _approve(self, action: Action, target: Optional[Element], card: dict) -> None:
        record = self.record
        question = action.confirm if action.confirm not in ("", "yes") else ""
        self._say("waiting_approval")
        record.status = "waiting"
        self._save()
        self.on_attention()
        started = time.time()
        answer = self.desk.request("approval", APPROVAL_SECONDS, title=card["reasons"][0], reasons=card["reasons"], facts=card["facts"],
                                   question=question or tr(self.language, "q_generic"), step=action.say or step_text(self.language, action.kind, self._named(action, target)))
        record.approvals.append({"at": started, "step": self.operator.describe(action, target), "reasons": card["reasons"], "answer": "expired" if answer is None else "approved" if answer is True else "denied"})
        record.status = "running"
        self._save()
        self.events.emit("task", id=record.id, task=record.task, status="running", mode=record.mode)
        if answer is None:
            raise Finished("stopped", tr(self.language, "approval_expired"))
        if answer is not True:
            raise Finished("stopped", tr(self.language, "denied"))

    def _act(self, action: Action, before: Scene, target: Optional[Element], point: Optional[tuple], window: Optional[WindowInfo]) -> Tuple[Verdict, Outcome, Scene]:
        started = time.monotonic()
        self._phase("action")
        detail = self.operator.describe(action, target)
        text = action.say or step_text(self.language, action.kind, self._named(action, target))
        self.events.emit("step", state="started", text=text, detail=detail, action=action.kind,
                         target=target.rect.as_list() if target else None)
        if action.kind == "note":
            self.record.notes.append(clip(action.get("text"), 1500))
        outcome = self.operator.perform(action, before, target, point, window)
        self._phase("observation")
        if not outcome.error:
            self.verifier.settle(action, before, outcome, quick=self.record.mode == "fast")
        if action.kind in ("note", "read_page", "write_file", "create_folder"):
            after = before  # these do not touch the screen
        else:
            after = self._see()
            for _ in range(4):  # a new window is there before its content is painted
                if outcome.error or after.active is None or before.active and before.active.id == after.active.id or sum(e.window == after.active.id for e in after.elements) > 1:
                    break
                self.gate.sleep(0.3)
                after = self._see()
        self._phase("verification")
        verdict = self.verifier.judge(action, before, after, outcome, target)
        # Pages and apps can need longer than usual. Before calling it unclear, look once more.
        # A blinking caret can spoil the reading of new text, so typing is looked at again half a blink later.
        typed = action.kind == "type"
        if verdict.status != VERIFIED and not outcome.error and (typed or self.record.mode != "fast" and action.kind not in INTERNAL | {"scroll", "note", "read_page", "write_file", "create_folder"}):
            self.gate.sleep(0.5 if typed else 0.9)
            after = self._see()
            verdict = self.verifier.judge(action, before, after, outcome, target)
        self.record.steps.append({"action": action.kind, "detail": clip(outcome.detail, 400), "say": action.say, "verdict": verdict.status,
                                  "evidence": clip(verdict.evidence, 300), "app": self.record.app, "seconds": round(time.monotonic() - started, 2)})
        self.events.emit("step", state=verdict.status, text=text, detail=outcome.detail, evidence=clip(explain(self.language, verdict.evidence), 300),
                         action=action.kind, seconds=self.record.steps[-1]["seconds"], number=len(self.record.steps))
        return verdict, outcome, after

    def _after(self, action: Action, before: Scene, after: Scene, target: Optional[Element], window: Optional[WindowInfo], outcome: Outcome, verdict: Verdict) -> str:
        """Memory and bookkeeping. Returns a note for the model when something needs its attention."""
        record = self.record
        if not outcome.error:
            self.guardian.after(action, target, window)
            if after.page:
                self.safety.visited.add((after.page.url.split("/")[2] if "://" in after.page.url else "").lower())
        if verdict.evidence:
            record.observations.append(clip(verdict.evidence, 300))
        notes = []
        for text in outcome.injections:
            self._say("injection", "warn", text=clip(text, 160))
            record.errors.append(clip(f"ignored text on a page: {text}", 300))
        if verdict.status != VERIFIED:
            record.errors.append(clip(f"{outcome.detail}: {verdict.evidence}", 300))
        # An app that vanished without being closed has crashed.
        if action.kind not in ("close_window", "key") and before.active and not any(w.id == before.active.id for w in after.windows):
            lost = before.active
            if lost.pid and not any(w.pid == lost.pid for w in after.windows) and not lost.dialog and action.kind not in ("click", "double_click"):
                message = f'The app "{lost.app or lost.title}" closed unexpectedly.'
                record.errors.append(message)
                self.events.emit("activity", text=explain(self.language, message), level="warn")
                notes.append(message + " Open it again if the task needs it, and check what was lost.")
        if after.active and not after.active.responding:
            notes.append(f'The window "{clip(after.active.title, 60)}" is not responding. Wait, or close it.')
        self._save()
        return " ".join(notes)

    def _user_moved(self) -> None:
        self.hands.let_go()
        if self.gate.paused:  # the Pause button, in the middle of a step
            return
        self.gate.pause(takeover=True)
        self._say("user_moved", "warn")
        self.on_attention()

    # ---- Endings and questions -------------------------------------------------------------------------
    def _conclude(self, action: Action, scene: Scene, unproven: int) -> str:
        record = self.record
        if action.kind == "ask":
            question = action.get("question")
            record.status = "waiting"
            record.messages.append({"role": "assistant", "content": question})
            self._save()
            self._say("waiting_answer")
            self.on_attention()
            answer = self.desk.request("question", ANSWER_SECONDS, question=question)
            if answer is None:
                raise Finished("stopped", tr(self.language, "stopped"))
            record.messages.append({"role": "user", "content": clip(answer, 4000)})
            self.safety.task += "\n" + clip(answer, 4000)
            record.status = "running"
            self._save()
            self.events.emit("task", id=record.id, task=record.task, status="running", mode=record.mode)
            return ""
        message = action.get("message")
        if action.kind == "answer":
            raise Finished("done", message)
        if action.kind == "fail":
            raise Finished("failed", message)

        self._phase("verification")
        self._say("checking")
        real = [step for step in record.steps if step["action"] not in INTERNAL]
        checks = self.verifier.expectations(action.expect, scene) if action.expect else []
        missing = [text for good, text in checks if not good]
        proof = "; ".join(text for good, text in checks if good)
        if checks and not missing:
            raise Finished("done", message, proof)
        last = real[-1] if real else None
        if not checks and last and last["verdict"] == VERIFIED and (record.mode == "fast" or unproven):
            raise Finished("done", message, last["evidence"])
        problem = "; ".join(missing) or (last and last["verdict"] != VERIFIED and f"the last step was {last['verdict']}: {last['evidence']}") or "nothing on the screen or the disk was named as proof"
        if unproven >= 2:
            raise Finished("done", tr(self.language, "done_unproven", message=message, evidence=explain(self.language, problem)), "")
        return f'"done" was not accepted, because {problem}. If the task is finished, send done again with an "expect" that is true on the current screen or a "file" that exists. If it is not finished, continue.'

    def _local_problem(self, action: Action, note: str) -> None:
        self.events.emit("activity", text=clip(note, 200), level="info")

    def _summary(self, action: Action, outcome: Outcome) -> str:
        if len(self.record.steps) == 1:
            if action.kind == "open_app":
                return tr(self.language, "app_opened", app=outcome.app.name if outcome.app else action.get("app"))
            if action.kind == "create_folder":
                return tr(self.language, "folder_created", path=outcome.path)
            if action.kind == "click":
                return tr(self.language, "clicked", target=action.label or "")
        return tr(self.language, "done_simple")

    # ---- What the model gets besides the element list -----------------------------------------------------
    def _facts(self) -> str:
        import platform

        screens = ", ".join(f"{s.rect.w}x{s.rect.h}{' (main)' if s.primary else ''}" for s in self.scene.screens)
        return f"{platform.system()} {platform.release().split('-')[0]}, screens: {screens}. Reports without a folder are saved in {documents_dir()}."

    def _hard_to_read(self, scene: Scene) -> bool:
        """Verified mode uses the vision model when the element list says almost nothing."""
        if self.record.mode == "fast" or scene.active is None:
            return False
        named = [e for e in scene.elements if e.window == scene.active.id and e.name]
        return len(named) < 3 and scene.active.rect.area > 60_000

    def _picture(self, scene: Scene) -> bytes:
        return encode_jpeg(mark(scene, self.operator.view_rect(scene)), max_side=1440, quality=74, max_bytes=1_500_000)


def new_record(task: str, settings: Settings) -> TaskRecord:
    return TaskRecord(task=task.strip(), language=language_of(task, settings.language), mode=settings.mode)

