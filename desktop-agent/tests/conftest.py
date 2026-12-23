"""Tests run against a real desktop: real windows, a real pointer and real keys. Only the model's
replies are scripted, by a small server that speaks the same /api/chat contract."""

import json
import os
import re
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))

desktop = pytest.mark.skipif(sys.platform != "win32" and not os.environ.get("DISPLAY"), reason="needs a desktop")


class Model:
    """Plays the model. Each reply is a dict, or a function that gets the prompt and returns one."""

    def __init__(self) -> None:
        self.replies, self.prompts, self.requests = [], [], []
        model = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                content = body["messages"][-1]["content"]
                prompt = content if isinstance(content, str) else content[0]["text"]
                model.requests.append(body)
                model.prompts.append(prompt)
                reply = model.replies.pop(0) if model.replies else {"action": "fail", "message": "the script is over"}
                if callable(reply):
                    reply = reply(prompt)
                status, headers = 200, {}
                if isinstance(reply, tuple):
                    status, payload, headers = reply
                else:
                    payload = {"ok": True, "reply": reply if isinstance(reply, str) else json.dumps(reply, ensure_ascii=False), "model": "scripted"}
                data = json.dumps(payload, ensure_ascii=False).encode()
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"


def ref(prompt: str, pattern: str) -> int:
    """The id of an element in the prompt, by the text that describes it."""
    found = re.search(rf"^\[(\d+)\] .*{pattern}", prompt, re.M | re.I)
    assert found, f"{pattern!r} is not in:\n{prompt[prompt.find('# Screen now'):]}"
    return int(found.group(1))


@pytest.fixture
def model():
    script = Model()
    yield script
    script.server.shutdown()


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("ASO_DESKTOP_HOME", str(tmp_path / "data"))
    monkeypatch.setenv("ASO_DESKTOP_REPORTS", str(tmp_path / "reports"))
    monkeypatch.setenv("ASO_TEST_LOG", str(tmp_path / "apps.log"))
    if not os.environ.get("ASO_TESSDATA"):
        cache = Path(os.environ.get("ASO_TEST_TESSDATA", Path.home() / ".cache" / "aso-tessdata"))
        monkeypatch.setenv("ASO_TESSDATA", str(cache))
        from aso_desktop.perception.ocr import ensure_language_files

        ensure_language_files()
    return tmp_path


@pytest.fixture
def app(home):
    """Open test windows; they are closed at the end, whatever happened."""
    running = []

    def start(name: str, title: str):
        environment = dict(os.environ)
        extra = environment.get("ASO_TEST_QT_LIBS")
        if extra:
            environment["LD_LIBRARY_PATH"] = extra
        process = subprocess.Popen([sys.executable, str(HERE / "apps.py"), name], env=environment)
        running.append(process)
        from aso_desktop.backends import create_backend

        backend = create_backend()
        assert backend.wait_until(lambda: any(title in w.title for w in backend.windows()), 25, 0.1), f"{title} did not open"
        window = next(w for w in backend.windows() if title in w.title)
        backend.focus(window)
        time.sleep(0.5)
        return process

    yield start
    for process in running:
        process.terminate()
    for process in running:
        try:
            process.wait(5)
        except subprocess.TimeoutExpired:
            process.kill()
    time.sleep(0.2)


@pytest.fixture
def log(home):
    path = home / "apps.log"
    return lambda: path.read_text(encoding="utf-8").splitlines() if path.exists() else []


@pytest.fixture
def session(home, model):
    from aso_desktop.config import Settings
    from aso_desktop.runtime.session import Session

    made = Session(settings=Settings(server_url=model.url, language="en", browser_dom=False))
    yield made
    made.close()


def finish(session, seconds: float = 60):
    """Wait for the task to end and return its record."""
    session._thread.join(seconds)
    assert not session.busy, f"the task is still running: {session.agent.record}"
    return session.agent.record


def wait_for(check, seconds: float = 15):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.05)
    raise AssertionError("it did not happen in time")
