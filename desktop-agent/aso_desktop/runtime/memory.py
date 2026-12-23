"""Task memory on disk: what was asked, planned, done, seen, approved and verified.

It is written after every step, so a task survives a crash or a restart. It never restores what was on
the screen: a resumed task always looks again first, and old approvals are never reused.
"""

from __future__ import annotations

import os
import re
import time
import uuid
from dataclasses import asdict, dataclass, field, fields
from pathlib import Path
from typing import List, Optional

from ..config import data_dir, read_json, write_json
from ..text import clip

KEEP_TASKS = 50
UNFINISHED = {"running", "paused", "waiting", "interrupted"}


@dataclass
class TaskRecord:
    task: str
    language: str = "ar"
    mode: str = "verified"
    id: str = field(default_factory=lambda: time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6])
    created: float = field(default_factory=time.time)
    updated: float = field(default_factory=time.time)
    status: str = "running"  # running, paused, waiting, done, failed, stopped, interrupted
    plan: List[str] = field(default_factory=list)
    plan_at: int = 0
    app: str = ""
    steps: List[dict] = field(default_factory=list)  # {action, detail, verdict, evidence, seconds}
    messages: List[dict] = field(default_factory=list)  # follow-ups and answers from the user
    notes: List[str] = field(default_factory=list)  # findings the agent saved for itself
    observations: List[str] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)
    approvals: List[dict] = field(default_factory=list)
    result: str = ""
    proof: str = ""

    def log(self) -> List[str]:
        """One line per step, for the model."""
        return [f"{step['detail']} -> {step['verdict']}{': ' + step['evidence'] if step.get('evidence') else ''}" for step in self.steps]


class Memory:
    def __init__(self, folder: Optional[Path] = None) -> None:
        self.folder = folder or data_dir() / "tasks"
        self.folder.mkdir(parents=True, exist_ok=True)

    def _path(self, task_id: str) -> Path:
        if not re.fullmatch(r"[\w-]{1,60}", task_id):
            raise ValueError("Not a task id.")
        return self.folder / f"{task_id}.json"

    def save(self, record: TaskRecord) -> None:
        record.updated = time.time()
        record.observations = record.observations[-30:]
        record.errors = record.errors[-30:]
        path = self._path(record.id)
        write_json(path, asdict(record))
        if os.name != "nt":
            path.chmod(0o600)

    def load(self, task_id: str) -> Optional[TaskRecord]:
        data = read_json(self._path(task_id), None)
        if not isinstance(data, dict) or not isinstance(data.get("task"), str):
            return None
        known = {item.name for item in fields(TaskRecord)}
        return TaskRecord(**{key: value for key, value in data.items() if key in known})

    def recent(self, limit: int = 20) -> List[dict]:
        files = sorted(self.folder.glob("*.json"), key=lambda path: path.name, reverse=True)
        for old in files[KEEP_TASKS:]:
            old.unlink(missing_ok=True)
        found = []
        for path in files[:limit]:
            record = self.load(path.stem)
            if record:
                found.append({"id": record.id, "task": clip(record.task, 200), "status": record.status, "updated": record.updated,
                              "steps": len(record.steps), "result": clip(record.result, 300)})
        return found

    def mark_interrupted(self) -> Optional[dict]:
        """At start-up: whatever still says it is running was cut off by a crash or a shutdown."""
        latest = None
        for item in self.recent():
            if item["status"] in UNFINISHED:
                record = self.load(item["id"])
                if record and record.status != "interrupted":
                    record.status = "interrupted"
                    self.save(record)
                latest = latest or {**item, "status": "interrupted"}
        return latest

    def forget_all(self) -> int:
        files = list(self.folder.glob("*.json"))
        for path in files:
            path.unlink(missing_ok=True)
        return len(files)
