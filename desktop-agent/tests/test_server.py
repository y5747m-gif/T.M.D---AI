"""The control panel's server: who may use it, and that every control reaches the real session."""

import http.client
import json
import threading
import time

import pytest
from conftest import desktop, finish, ref, wait_for

pytestmark = desktop


@pytest.fixture
def panel(session):
    from aso_desktop.server import PanelServer

    server = PanelServer(session)
    server.start()
    yield server
    server.close()


def call(server, method, path, body=None, **headers):
    connection = http.client.HTTPConnection("127.0.0.1", server.port, timeout=10)
    connection.request(method, path, body=json.dumps(body) if body is not None else None, headers={name.replace("_", "-"): value for name, value in headers.items()})
    reply = connection.getresponse()
    return reply, reply.read()


def own(server):
    """The headers the panel's own page sends."""
    return {"Cookie": f"{server.cookie}={server.secret}", "Origin": f"http://127.0.0.1:{server.port}", "X_Aso_Panel": "1", "Content_Type": "application/json"}


def test_only_the_panel_itself_may_control_the_computer(panel, session):
    good = own(panel)
    assert call(panel, "POST", "/api/control", {"do": "stop"}, **good)[0].status == 200
    refused = (
        {**good, "Cookie": ""},  # not signed in
        {**good, "Cookie": f"{panel.cookie}=guess"},
        {**good, "Origin": "https://evil.example"},  # a site open in the same browser
        {**good, "Origin": "null"},
        {**good, "Sec_Fetch_Site": "cross-site"},
        {name: value for name, value in good.items() if name != "X_Aso_Panel"},  # a plain form post
    )
    for headers in refused:
        assert call(panel, "POST", "/api/command", {"text": "احذف كل شيء"}, **headers)[0].status == 403, headers
    assert call(panel, "GET", "/api/state", Cookie=good["Cookie"], Host="evil.example:80")[0].status == 421, "DNS rebinding"
    for path in ("/api/state", "/api/frame.jpg", "/api/tasks", "/api/events"):
        assert call(panel, "GET", path)[0].status == 401, path
    assert call(panel, "GET", "/api/task?id=../settings", Cookie=good["Cookie"])[0].status == 400
    assert call(panel, "GET", "/../app.py", Cookie=good["Cookie"])[0].status == 404
    assert call(panel, "POST", "/api/command", {"text": "x"}, **{**good, "Content_Type": "text/plain"})[0].status == 415
    assert not session.busy and session.agent.record is None
    assert panel._http.server_address[0] == "127.0.0.1" and session.agent.control_port == panel.port


def test_the_launch_address_works_once(panel):
    path = panel.launch_url().split(str(panel.port), 1)[1]
    first, _ = call(panel, "GET", path)
    cookie = first.headers["Set-Cookie"]
    assert first.status == 303 and "HttpOnly" in cookie and "SameSite=Strict" in cookie
    second, page = call(panel, "GET", path)
    assert second.status == 401 and "aso-desktop".encode() in page
    page, body = call(panel, "GET", "/", Cookie=cookie.split(";")[0])
    assert page.status == 200 and b"<title>ASO AI Desktop</title>" in body
    assert "frame-ancestors 'none'" in page.headers["Content-Security-Policy"]


def test_a_task_from_the_panel(panel, session, app, model, log):
    """Command, live events, picture, approval and result: the whole way a page goes."""
    app("form", "Order form")
    good = own(panel)
    events = []

    def follow():
        connection = http.client.HTTPConnection("127.0.0.1", panel.port, timeout=30)
        connection.request("GET", "/api/events", headers={"Cookie": good["Cookie"]})
        stream = connection.getresponse()
        while line := stream.readline():
            if line.startswith(b"data: "):
                events.append(json.loads(line[6:]))
    threading.Thread(target=follow, daemon=True).start()
    wait_for(lambda: events)
    assert events[0]["kind"] == "hello" and events[0]["state"]["busy"] is False

    model.replies = [lambda prompt: {"action": "click", "id": ref(prompt, r'button "ح[ذد]ف الملف"'), "say": "أضغط زر الحذف", "plan": ["حذف الملف"]},
                     {"action": "done", "message": "تم الحذف", "expect": {"text": "Status: deleted"}}]
    reply, body = call(panel, "POST", "/api/command", {"text": "احذف الملف من النموذج"}, **good)
    assert reply.status == 200 and json.loads(body)["did"] == "started"
    card = wait_for(lambda: next((e["request"] for e in events if e["kind"] == "request"), None))
    picture, data = call(panel, "GET", "/api/frame.jpg", Cookie=good["Cookie"])
    assert picture.status == 200 and data[:2] == b"\xff\xd8" and len(data) > 8000
    assert call(panel, "POST", "/api/answer", {"id": card["id"] + 1, "answer": True}, **good)[0].status == 409, "an old card cannot approve a new step"
    assert call(panel, "POST", "/api/answer", {"id": card["id"], "answer": "yes"}, **good)[0].status == 409, "only a real yes counts"
    assert log() == []
    assert call(panel, "POST", "/api/answer", {"id": card["id"], "answer": True}, **good)[0].status == 200
    assert finish(session).status == "done" and log() == ["deleted"]
    result = wait_for(lambda: next((e for e in events if e["kind"] == "chat" and e["role"] == "assistant"), None))
    assert result["text"] == "تم الحذف" and result["proof"] == "«Status: deleted» ظاهر على الشاشة"
    kinds = {event["kind"] for event in events}
    assert {"plan", "phase", "screen", "step", "mouse", "input", "task", "request_closed"} <= kinds
    tasks = json.loads(call(panel, "GET", "/api/tasks", Cookie=good["Cookie"])[1])["tasks"]
    assert tasks[0]["status"] == "done"


def test_pause_resume_and_settings(panel, session, app, model):
    app("form", "Order form")
    good = own(panel)
    model.replies = [{"action": "wait", "seconds": 1}, {"action": "wait", "seconds": 1}, {"action": "answer", "message": "ok"}]
    call(panel, "POST", "/api/command", {"text": "Wait a little and explain"}, **good)
    call(panel, "POST", "/api/control", {"do": "pause"}, **good)
    wait_for(lambda: session.agent.record and session.agent.record.status == "paused")
    seen = len(model.prompts)
    time.sleep(1.2)
    assert len(model.prompts) == seen, "a paused task asks nothing and does nothing"
    call(panel, "POST", "/api/control", {"do": "resume"}, **good)
    assert finish(session).status == "done"
    changed = json.loads(call(panel, "POST", "/api/settings", {"mode": "fast", "max_steps": 9000, "server_url": "http://evil.example", "unknown": 1}, **good)[1])["settings"]
    assert changed["mode"] == "fast" and changed["max_steps"] == 100 and changed["server_url"] == model.url
