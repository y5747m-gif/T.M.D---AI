"""A web task in the real Chrome or Edge of this computer: the page is read through DevTools, the mouse and keys are real."""

import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from conftest import desktop, finish, ref

from aso_desktop.perception.dom import find_browser

pytestmark = [desktop, pytest.mark.skipif(find_browser() is None, reason="needs Chrome or Edge")]

LOOKUP = """<!doctype html><meta charset="utf-8"><title>Orders desk</title><body style="font:17px sans-serif;margin:40px">
<h1>Order lookup</h1><p><label>Order number <input name="order"></label>
<button onclick="out.textContent = 'Order ' + document.querySelector('input').value + ' ships on 4 January'">Show</button></p>
<p id="out">Nothing yet</p><div style="height:1600px"></div><p><a href="/report">Full report</a></p>"""
REPORT = """<!doctype html><meta charset="utf-8"><title>Yearly report</title><body style="font:17px sans-serif;margin:40px">
<h1>Yearly report</h1><article><p>إجمالي المبيعات 1,250 دولارًا في ديسمبر.</p>""" + "<p>Every order of the year was delivered on time.</p>" * 40 + "<p>The last line says: code 7731.</p></article>"


@pytest.fixture
def site():
    asked = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append(self.path)
            data = (REPORT if self.path.startswith("/report") else LOOKUP).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", asked
    server.shutdown()


def test_a_web_task_from_address_to_report(home, model, site):
    from aso_desktop.config import Settings
    from aso_desktop.runtime.session import Session

    address, asked = site
    session = Session(settings=Settings(server_url=model.url, language="en"))
    model.replies = [
        {"action": "browse", "url": f"{address}/"},
        lambda prompt: {"action": "type", "id": ref(prompt, 'field "Order number"'), "text": "A-17"},
        lambda prompt: {"action": "click", "id": ref(prompt, 'button "Show"'), "expect": {"text": "Order A-17 ships on 4 January"}},
        {"action": "scroll", "direction": "down", "amount": 30},
        lambda prompt: {"action": "click", "id": ref(prompt, 'link "Full report"'), "expect": {"window": "Yearly report"}},
        {"action": "read_page"},
        {"action": "done", "message": "Read.", "expect": {"window": "Yearly report"}},
    ]
    try:
        session.command(f"Open {address} , look up order A-17, then read the full report and explain it")
        record = finish(session, 90)
        assert record.status == "done", f"{record}\n{model.prompts[-1]}"
        assert "/report" in asked and "code 7731" in model.prompts[-1] and "إجمالي المبيعات 1,250" in model.prompts[-1]
        assert [s["verdict"] for s in record.steps[:3]] == ["verified"] * 3, record.steps
    finally:
        session.dom.close()
        time.sleep(1)
        session.close()
