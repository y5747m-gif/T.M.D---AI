"""Typed actions. Every tool call from the model is validated here before anything else sees it.

A reply that does not match a schema never reaches the mouse or the keyboard.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, Dict, Optional
from urllib.parse import urlsplit

from .text import clip, one_line


class ActionError(ValueError):
    """The model's reply is not a valid action. The message goes back to the model."""


MODIFIERS = {"ctrl", "alt", "shift", "win"}
KEY_ALIASES = {
    "control": "ctrl", "cmd": "win", "command": "win", "super": "win", "meta": "win", "windows": "win",
    "option": "alt", "return": "enter", "escape": "esc", "del": "delete", "ins": "insert",
    "pgup": "pageup", "pgdn": "pagedown", "page_up": "pageup", "page_down": "pagedown", "spacebar": "space",
    "arrowup": "up", "arrowdown": "down", "arrowleft": "left", "arrowright": "right", "plus": "+", "minus": "-",
}
NAMED_KEYS = {
    "enter", "esc", "tab", "space", "backspace", "delete", "insert", "home", "end", "pageup", "pagedown",
    "up", "down", "left", "right", "printscreen", "menu", *(f"f{n}" for n in range(1, 13)),
}

# kind -> (type, required, limits). Targets (id or x,y) are handled separately.
TARGETED = {"click", "double_click", "right_click", "move", "mouse_down", "mouse_up"}
SCHEMAS: Dict[str, Dict[str, tuple]] = {
    "click": {},
    "double_click": {},
    "right_click": {},
    "move": {},
    "mouse_down": {},
    "mouse_up": {},
    "drag": {"to_id": ("int", False, (1, 9999)), "to_x": ("num", False, (0, 1000)), "to_y": ("num", False, (0, 1000))},
    "scroll": {"direction": ("enum", True, ("down", "up", "left", "right")), "amount": ("int", False, (1, 30))},
    "type": {"text": ("text", True, 4000), "clear": ("bool", False, None), "enter": ("bool", False, None)},
    "key": {"keys": ("keys", True, None), "times": ("int", False, (1, 30))},
    "select_text": {"text": ("text", True, 400)},
    "open_app": {"app": ("line", True, 120)},
    "switch_window": {"window": ("line", True, 200)},
    "minimize": {"window": ("line", False, 200)},
    "maximize": {"window": ("line", False, 200)},
    "restore": {"window": ("line", False, 200)},
    "resize": {
        "window": ("line", False, 200), "x": ("int", False, (-20000, 20000)), "y": ("int", False, (-20000, 20000)),
        "width": ("int", True, (120, 16000)), "height": ("int", True, (80, 16000)),
    },
    "close_window": {"window": ("line", False, 200)},
    "browse": {"url": ("url", True, 2000)},
    "search_web": {"query": ("line", True, 300)},
    "read_page": {},
    "create_folder": {"path": ("line", True, 400)},
    "write_file": {"path": ("line", True, 400), "content": ("text", True, 20000)},
    "open_path": {"path": ("line", True, 400)},
    "note": {"text": ("text", True, 1500)},
    "look": {},
    "wait": {"seconds": ("num", False, (0.2, 15))},
    "ask": {"question": ("text", True, 700)},
    "answer": {"message": ("text", True, 4000)},
    "done": {"message": ("text", True, 4000)},
    "fail": {"message": ("text", True, 1500)},
}

EXPECT_KEYS = ("text", "gone", "window", "window_gone", "value", "app", "file", "folder", "url")

# Repeating these after an unclear result cannot do the thing twice.
RETRY_SAFE = {"move", "scroll", "open_app", "switch_window", "minimize", "maximize", "restore", "resize", "look", "wait"}
FINAL = {"answer", "done", "fail"}
# Actions that touch no app: they are finished the moment they are recorded.
INTERNAL = {"note", "look", "wait", "ask", *FINAL}


@dataclass
class Action:
    kind: str
    args: Dict[str, Any] = field(default_factory=dict)
    id: Optional[int] = None
    x: Optional[float] = None
    y: Optional[float] = None
    label: str = ""
    say: str = ""
    confirm: str = ""
    expect: Dict[str, str] = field(default_factory=dict)
    plan: Optional[list] = None
    at: Optional[int] = None

    def get(self, name: str, fallback: Any = None) -> Any:
        return self.args.get(name, fallback)

    @property
    def has_point(self) -> bool:
        return self.x is not None and self.y is not None


def parse_keys(value: Any) -> str:
    """'Ctrl + Shift+T' -> 'ctrl+shift+t'. Unknown keys are refused."""
    if isinstance(value, list):
        parts = value
    else:
        text = re.sub(r"\s*\+\s*", "+", str(value).strip())
        # "ctrl++" is ctrl and the plus key.
        parts = [*text[:-1].rstrip("+").split("+"), "+"] if text.endswith("+") else text.split("+")
    keys = []
    for part in parts:
        key = str(part).strip().lower()
        if not key:
            continue
        keys.append(KEY_ALIASES.get(key, key))
    if not keys:
        raise ActionError('"keys" is empty.')
    *mods, last = keys
    for mod in mods:
        if mod not in MODIFIERS:
            raise ActionError(f'"{clip(mod, 20)}" is not a modifier. Use ctrl, alt, shift or win, then one key.')
    if last not in NAMED_KEYS and last not in MODIFIERS and len(last) != 1:
        raise ActionError(f'"{clip(last, 20)}" is not a known key.')
    ordered = [mod for mod in ("ctrl", "alt", "shift", "win") if mod in mods]
    return "+".join([*ordered, last])


def _check(kind: str, name: str, rule: tuple, value: Any) -> Any:
    kind_of, _, limit = rule
    where = f'{kind} "{name}"'
    if kind_of == "int":
        try:
            number = float(value)
        except (TypeError, ValueError):
            raise ActionError(f"{where} must be a whole number.") from None
        if isinstance(value, bool) or number != int(number) or not limit[0] <= number <= limit[1]:
            raise ActionError(f"{where} must be a whole number from {limit[0]} to {limit[1]}.")
        return int(number)
    if kind_of == "num":
        try:
            number = float(value)
        except (TypeError, ValueError):
            raise ActionError(f"{where} must be a number.") from None
        if isinstance(value, bool) or not limit[0] <= number <= limit[1]:
            raise ActionError(f"{where} must be from {limit[0]} to {limit[1]}.")
        return number
    if kind_of == "bool":
        if not isinstance(value, bool):
            raise ActionError(f"{where} must be true or false.")
        return value
    if kind_of == "enum":
        choice = str(value).strip().lower()
        if choice not in limit:
            raise ActionError(f"{where} must be one of: {', '.join(limit)}.")
        return choice
    if kind_of == "keys":
        return parse_keys(value)
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        raise ActionError(f"{where} must be text.")
    text = str(value)
    if kind_of == "line":
        text = one_line(text)
    if not text.strip():
        raise ActionError(f"{where} is empty.")
    if len(text) > limit:
        raise ActionError(f"{where} is longer than {limit} characters.")
    if kind_of == "url":
        text = text.strip()
        if "://" not in text:
            text = "https://" + text
        try:
            parts = urlsplit(text)
            _ = parts.port  # "javascript:alert(1)" is no address either
        except ValueError:
            raise ActionError(f"{where} is not a valid address.") from None
        if parts.scheme.lower() not in ("http", "https") or not parts.hostname or re.search(r"\s", text):
            raise ActionError(f"{where} must be a full http or https address.")
        if parts.username or parts.password:
            raise ActionError(f"{where} must not contain a user name or a password.")
    return text


def parse_action(raw: Any) -> Action:
    if not isinstance(raw, dict):
        raise ActionError("the reply was not one JSON object.")
    kind = str(raw.get("action") or "").strip().lower()
    if not kind:
        raise ActionError('"action" is missing.')
    schema = SCHEMAS.get(kind)
    if schema is None:
        raise ActionError(f'"{clip(kind, 30)}" is not one of the actions.')

    action = Action(kind=kind, say=clip(one_line(raw.get("say")), 120))
    for name, rule in schema.items():
        value = raw.get(name)
        if value is None:
            if rule[1]:
                raise ActionError(f'{kind} needs "{name}".')
            continue
        action.args[name] = _check(kind, name, rule, value)

    takes_target = kind in TARGETED or kind in ("drag", "scroll", "type")
    if takes_target:
        reference = raw.get("id")
        if reference is not None:
            if isinstance(reference, bool):
                raise ActionError(f'{kind} "id" must be the number in brackets.')
            if isinstance(reference, (int, float)) or str(reference).strip().strip("[]").isdigit():
                action.id = int(float(str(reference).strip().strip("[]")))
            else:
                action.label = clip(one_line(reference), 160)
        elif raw.get("x") is not None and raw.get("y") is not None:
            action.x = _check(kind, "x", ("num", True, (0, 1000)), raw["x"])
            action.y = _check(kind, "y", ("num", True, (0, 1000)), raw["y"])
        elif kind in TARGETED or kind == "drag":
            raise ActionError(f'{kind} needs "id": the number in brackets before the element.')
    if kind == "drag" and action.get("to_id") is None and (action.get("to_x") is None or action.get("to_y") is None):
        raise ActionError('drag needs "to_id", or "to_x" and "to_y".')

    confirm = raw.get("confirm")
    if confirm:
        action.confirm = "yes" if confirm is True else clip(confirm, 900)
    expect = raw.get("expect")
    if isinstance(expect, str) and expect.strip():
        expect = {"text": expect}
    if isinstance(expect, dict):
        for name in EXPECT_KEYS:
            value = expect.get(name)
            if isinstance(value, (str, int, float)) and not isinstance(value, bool) and str(value).strip():
                action.expect[name] = clip(one_line(value), 300)
    plan = raw.get("plan")
    if isinstance(plan, list):
        action.plan = [clip(one_line(item), 160) for item in plan if isinstance(item, (str, int, float)) and one_line(item)][:12]
    at = raw.get("at")
    if isinstance(at, int) and not isinstance(at, bool) and 1 <= at <= 12:
        action.at = at
    return action


def extract_json(reply: str) -> Optional[dict]:
    """The first valid JSON object in the reply, even inside prose or a ``` block."""
    source = str(reply or "")
    decoder = json.JSONDecoder(strict=False)
    start = source.find("{")
    while start >= 0:
        try:
            value, _ = decoder.raw_decode(source, start)
            if isinstance(value, dict):
                return value
        except ValueError:
            pass
        start = source.find("{", start + 1)
    return None


def parse_reply(reply: str) -> Action:
    found = extract_json(reply)
    if found is None:
        raise ActionError("the reply was not one JSON object.")
    if "action" not in found:
        # Short form some models use: {"click": 9} or {"done": "message"}.
        main = {"done": "message", "answer": "message", "fail": "message", "ask": "question", "note": "text",
                "open_app": "app", "key": "keys", "browse": "url", "search_web": "query"}
        name = next((key for key in found if key in SCHEMAS), None)
        if name:
            value = found[name]
            extra = value if isinstance(value, dict) else {main.get(name, "id"): value}
            found = {**found, **extra, "action": name}
    return parse_action(found)
