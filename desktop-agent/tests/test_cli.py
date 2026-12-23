"""The program as the user starts it: its own process, real windows, real exit codes."""

import json
import os
import subprocess
import sys
import urllib.request

import pytest
from conftest import desktop, wait_for

from aso_desktop.config import data_dir, read_json, write_json

pytestmark = desktop


@pytest.fixture
def program(home, model, monkeypatch):
    monkeypatch.setenv("ASO_BROWSER", sys.executable)  # it leaves at once, so no window stays behind for the next test
    write_json(data_dir() / "settings.json", {"server_url": model.url, "language": "en"})
    running = []

    def start(*arguments, **options):
        process = subprocess.Popen([sys.executable, "-m", "aso_desktop", *arguments], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", **options)
        running.append(process)
        return process

    yield start
    for process in running:
        if process.poll() is None:
            process.kill()


def test_one_task_in_the_terminal(program, app, log):
    app("notes", "Test Notes")
    process = program("do", "Type: مرحبا من آسو", "--mode", "fast")
    output, _ = process.communicate(timeout=40)
    assert process.returncode == 0, output
    assert "أكتب «مرحبا من آسو»" in output and "verified" in output


def test_a_refusal_in_the_terminal_stops_the_task(program, app, log, model):
    from conftest import ref

    app("form", "Order form")
    model.replies = [lambda prompt: {"action": "click", "id": ref(prompt, r'button "ح[ذد]ف الملف"')}]
    process = program("do", "Explain the form and delete the file")
    output, _ = process.communicate("no\n", timeout=40)
    assert process.returncode == 1 and "!!" in output and log() == [], output


def test_a_second_start_joins_the_first(program, home):
    first = program("--no-window")
    note = data_dir() / "running.json"
    details = wait_for(lambda: read_json(note, None), 25)
    second = program("--no-window")
    output, _ = second.communicate(timeout=20)
    assert second.returncode == 0 and "already running" in output
    request = urllib.request.Request(f"http://127.0.0.1:{details['port']}/api/quit", data=b"{}", headers={"Content-Type": "application/json", "X-Aso-Secret": details["secret"]})
    with urllib.request.urlopen(request, timeout=5) as reply:
        assert json.load(reply)["ok"]
    assert first.wait(10) == 0 and not note.exists()


def test_doctor_checks_this_computer(program):
    process = program("doctor", env={**os.environ, "ASO_BROWSER": "/nonexistent"})
    output, _ = process.communicate(timeout=40)
    for line in ("OK   screen", "OK   mouse", "OK   reading (OCR)", "OK   accessibility" if sys.platform == "win32" else "OK   window manager"):
        assert line in output, output
    assert "FAIL browser" in output  # the one it was told to use does not exist


def test_a_start_without_a_console_leaves_a_log(home):
    """The desktop shortcut runs the program with no console at all."""
    code = "import sys; sys.stdout = sys.stderr = None; import aso_desktop.__main__ as m; m._Unseen.show = lambda self: None; m._main = lambda argv: m._say('it broke') or 1 / 0; raise SystemExit(m.main([]))"
    assert subprocess.run([sys.executable, "-c", code], timeout=30).returncode == 1
    text = (data_dir() / "aso.log").read_text(encoding="utf-8")
    assert "it broke" in text and "ZeroDivisionError" in text
