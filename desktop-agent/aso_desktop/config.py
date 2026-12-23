"""Settings, kept as one JSON file in the user's data folder. No API keys live here:
the model keys stay on the ASO AI server, exactly like the website and the phone app."""

from __future__ import annotations

import json
import os
import sys
import tempfile
from dataclasses import asdict, dataclass, fields
from pathlib import Path

DEFAULT_SERVER = "https://t-m-d-ai.vercel.app"
MODES = ("fast", "verified")
LANGUAGES = ("ar", "en")


def data_dir() -> Path:
    override = os.environ.get("ASO_DESKTOP_HOME")
    if override:
        base = Path(override)
    elif sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "AsoAI" / "Desktop"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "aso-ai-desktop"
    base.mkdir(parents=True, exist_ok=True)
    return base


def documents_dir() -> Path:
    """Where reports go: a folder the user can find, never a system path."""
    override = os.environ.get("ASO_DESKTOP_REPORTS")
    if override:
        return Path(override)
    from .runtime.files import place

    documents = place("documents")  # often inside OneDrive on Windows
    return (documents if documents.is_dir() else Path.home()) / "ASO AI"


@dataclass
class Settings:
    server_url: str = DEFAULT_SERVER
    text_model: str = "openai/gpt-oss-120b"
    mode: str = "verified"
    language: str = "ar"
    max_steps: int = 40
    speak: bool = True
    pause_on_user_input: bool = True
    browser_dom: bool = True

    def update(self, values: dict) -> None:
        """Apply only known fields with the right type; anything else is ignored."""
        for item in fields(self):
            if item.name not in values:
                continue
            value = values[item.name]
            if item.name == "mode" and value not in MODES:
                continue
            if item.name == "language" and value not in LANGUAGES:
                continue
            if item.name == "server_url":
                value = str(value).strip().rstrip("/")
                if not is_safe_server(value):
                    continue
            elif isinstance(getattr(self, item.name), bool):
                if not isinstance(value, bool):
                    continue
            elif isinstance(getattr(self, item.name), int):
                if isinstance(value, bool) or not isinstance(value, int):
                    continue
                value = max(5, min(100, value))
            elif not isinstance(value, str):
                continue
            setattr(self, item.name, value)

    def to_dict(self) -> dict:
        return asdict(self)


def is_safe_server(url: str) -> bool:
    """Screen content travels to this address, so plain http is for this computer only."""
    from urllib.parse import urlsplit

    try:
        parts = urlsplit(url)
    except ValueError:
        return False
    if parts.scheme == "https" and parts.hostname:
        return True
    return parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost", "::1")


def write_json(path: Path, data: object) -> None:
    """Replace the file in one move, so an interruption never leaves half a file behind."""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=str(path.parent), prefix=path.name, suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            json.dump(data, stream, ensure_ascii=False, indent=2)
        os.replace(temporary, path)
    except BaseException:
        if os.path.exists(temporary):
            os.unlink(temporary)
        raise


def read_json(path: Path, fallback: object) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return fallback


def load_settings() -> Settings:
    settings = Settings()
    stored = read_json(data_dir() / "settings.json", {})
    if isinstance(stored, dict):
        settings.update(stored)
    if os.environ.get("ASO_SERVER"):
        settings.update({"server_url": os.environ["ASO_SERVER"]})
    return settings


def save_settings(settings: Settings) -> None:
    write_json(data_dir() / "settings.json", settings.to_dict())
