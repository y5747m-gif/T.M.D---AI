"""aso-desktop            start and open the control panel
aso-desktop do "..."   run one task in this terminal
aso-desktop doctor     check that this computer is ready
aso-desktop setup      download the Arabic and English reading files"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser

from . import __version__
from .config import data_dir, load_settings, read_json, write_json

PORT = 8765


def _say(text: str) -> None:
    print(text, flush=True)


def _prepare() -> bool:
    from .perception.ocr import OcrError, ensure_language_files

    try:
        ensure_language_files(lambda message: _say(f"{message} ..."))
        return True
    except OcrError as error:
        _say(f"{error}\nCheck the internet connection, then run: aso-desktop setup")
        return False


def _show(url: str) -> None:
    """The panel in a window of its own when Chrome or Edge is installed, else in the default browser."""
    from .perception.dom import find_browser

    browser = find_browser()
    if browser:
        try:
            subprocess.Popen([browser, f"--app={url}", "--window-size=1180,820"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        except OSError:
            pass
    if not webbrowser.open(url):
        _say(f"Open this address: {url}")


def _running_already() -> bool:
    """A second start shows the window of the first one instead of putting two agents on one mouse."""
    found = read_json(data_dir() / "running.json", None)
    if not isinstance(found, dict):
        return False
    try:
        request = urllib.request.Request(f"http://127.0.0.1:{int(found['port'])}/api/open", data=b"{}", method="POST",
                                         headers={"Content-Type": "application/json", "X-Aso-Secret": str(found["secret"])})
        with urllib.request.urlopen(request, timeout=3) as reply:
            return reply.status == 200
    except (KeyError, ValueError, OSError):
        return False


def run(args: argparse.Namespace) -> int:
    from .backends import BackendError
    from .runtime.session import Session
    from .server import PanelServer

    if _running_already():
        _say("ASO AI Desktop is already running. Its window is open now.")
        return 0
    if not _prepare():
        return 1
    try:
        session = Session()
    except BackendError as error:
        _say(str(error))
        return 1
    try:
        server = PanelServer(session, args.port)
    except OSError:  # another program has the port
        server = PanelServer(session, 0)
    finished = threading.Event()
    server.on_open = lambda: _show(server.launch_url())
    server.on_quit = finished.set
    server.start()
    note = data_dir() / "running.json"
    write_json(note, {"port": server.port, "secret": server.secret, "pid": os.getpid()})
    url = server.launch_url()
    _say(f"ASO AI Desktop {__version__}\nControl panel: {url}\nEmergency stop: {session.state()['hotkey'] or 'use the panel'}\nPress Ctrl+C here to quit.")
    if not args.no_window:
        _show(url)
    try:
        while not finished.wait(0.5):
            pass
    except KeyboardInterrupt:
        pass
    finally:
        note.unlink(missing_ok=True)
        session.close()
        server.close()
    return 0


def do(args: argparse.Namespace) -> int:
    """One task without the panel. Approvals are asked here."""
    from .backends import BackendError
    from .runtime.session import Session

    if not _prepare():
        return 1
    settings = load_settings()
    if args.mode:
        settings.update({"mode": args.mode})
    try:
        session = Session(settings=settings)
    except BackendError as error:
        _say(str(error))
        return 1
    events = session.events.listen()

    def ask(card: dict) -> None:
        if card["kind"] == "approval":
            _say(f"\n!! {card['title']}\n   {card['step']}")
            for fact in card["facts"]:
                _say(f"   {fact['label']}: {fact['value']}")
        else:
            _say(f"\n?? {card['question']}")
        try:
            answer = input("   yes / no > " if card["kind"] == "approval" else "   > ")
        except EOFError:
            answer = "no" if card["kind"] == "approval" else ""
        if card["kind"] == "approval":
            session.command("yes" if answer.strip().lower() in ("yes", "y", "نعم") else "no")
        else:
            session.command(answer or "I have no answer. Stop here.")

    session.command(args.task)
    try:
        while True:
            event = events.get()
            if event["kind"] == "step" and event["state"] == "started":
                _say(f"-> {event['text']}")
            elif event["kind"] == "step":
                _say(f"   {event['state']}: {event['evidence']}")
            elif event["kind"] == "activity" and event["level"] == "warn":
                _say(f"!  {event['text']}")
            elif event["kind"] == "request":
                threading.Thread(target=ask, args=(event["request"],), daemon=True).start()
            elif event["kind"] == "chat" and event["role"] == "assistant":
                _say(f"\n{event['text']}")
                return 0 if event["status"] == "done" else 1
    except KeyboardInterrupt:
        session.emergency_stop()
        return 130
    finally:
        session.close()


def doctor(_args: argparse.Namespace) -> int:
    """Every line is a real check of this computer, not a description of what should work."""
    from .backends import BackendError, create_backend
    from .perception.dom import find_browser
    from .perception.ocr import OcrReader, language_files_ready

    lines = []
    try:
        backend = create_backend()
        started = time.monotonic()
        image = backend.grab()
        screens = ", ".join(f"{s.rect.w}x{s.rect.h}" for s in backend.screens())
        seconds, count = time.monotonic() - started, len(backend.windows())
        blank = image.max() == image.min() and count > 0  # with nothing open, one plain colour is a normal desktop
        lines.append(("screen", not blank, "the picture is blank although windows are open" if blank else f"{screens}, captured in {seconds * 1000:.0f} ms"))
        lines.append(("windows", True, f"{count} open"))
        x, y = backend.cursor()
        backend.move(x + (3 if x < 50 else -3), y)
        moved = backend.cursor() != (x, y)
        backend.move(x, y)
        lines.append(("mouse", moved, "moves" if moved else "the system ignored the move"))
        lines.extend(backend.checks())
    except BackendError as error:
        lines.append(("desktop", False, str(error)))
    if language_files_ready():
        import numpy as np

        from .geometry import Rect

        reader = OcrReader()
        import cv2

        page = np.full((60, 300, 3), 255, np.uint8)
        cv2.putText(page, "Hello 2026", (12, 40), cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 0, 0), 2)
        text = reader.read(page, [Rect(8, 14, 220, 34)])[0][0]
        lines.append(("reading (OCR)", "2026" in text, "Arabic and English" if "2026" in text else f"read {text!r}"))
    else:
        lines.append(("reading (OCR)", False, "language files are missing; run: aso-desktop setup"))
    browser = find_browser()
    lines.append(("browser", bool(browser), browser or "no Chrome or Edge found; web pages will open in the default browser and be read by OCR"))
    server = load_settings().server_url
    try:
        with urllib.request.urlopen(f"{server}/api/health", timeout=10) as reply:
            health = json.loads(reply.read(20_000))
        lines.append(("ASO AI server", True, f"{server} ({'model ready' if health.get('groq') else 'answered'})"))
    except (OSError, ValueError, urllib.error.URLError) as error:
        lines.append(("ASO AI server", False, f"{server}: {error}"))
    for name, good, detail in lines:
        _say(f"{'OK  ' if good else 'FAIL'} {name}: {detail}")
    return 0 if all(good for name, good, _ in lines if name not in ("accessibility", "browser")) else 1


class _Unseen:
    """Started from the shortcut there is no console: what would be printed goes to a log, and a failed start is shown."""

    def __init__(self) -> None:
        self.path = data_dir() / "aso.log"
        self.file = open(self.path, "w", encoding="utf-8", buffering=1)
        self.last: list = []

    def write(self, text: str) -> int:
        self.last = [*self.last, text][-12:]
        return self.file.write(text)

    def flush(self) -> None:
        self.file.flush()

    def show(self) -> None:
        message = "".join(self.last).strip()[-900:] or "ASO AI Desktop could not start."
        if sys.platform == "win32":
            import ctypes

            ctypes.windll.user32.MessageBoxW(None, f"{message}\n\n{self.path}", "ASO AI", 0x10)


def main(argv: list | None = None) -> int:
    if sys.stdout is not None:
        return _main(argv)
    unseen = _Unseen()
    sys.stdout = sys.stderr = unseen
    code = 1
    try:
        code = _main(argv)
    except Exception:
        import traceback

        traceback.print_exc()
    if code:
        unseen.show()
    return code


def _main(argv: list | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")  # Arabic on a Windows console
    parser = argparse.ArgumentParser(prog="aso-desktop", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", action="version", version=__version__)
    parser.add_argument("--port", type=int, default=PORT, help=f"port of the control panel (default {PORT})")
    parser.add_argument("--no-window", action="store_true", help="do not open the control panel")
    parser.set_defaults(action=run)
    commands = parser.add_subparsers()
    task = commands.add_parser("do", help="run one task in this terminal")
    task.add_argument("task")
    task.add_argument("--mode", choices=("fast", "verified"))
    task.set_defaults(action=do)
    commands.add_parser("doctor", help="check this computer").set_defaults(action=doctor)
    commands.add_parser("setup", help="download the reading files").set_defaults(action=lambda _: 0 if _prepare() else 1)
    args = parser.parse_args(argv)
    return args.action(args)


if __name__ == "__main__":
    raise SystemExit(main())
