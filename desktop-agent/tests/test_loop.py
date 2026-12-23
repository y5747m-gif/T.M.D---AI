"""The whole loop on a real desktop."""

import json
import time

from conftest import desktop, finish, ref, wait_for

pytestmark = desktop


def step(kind, pattern=None, **fields):
    return lambda prompt: {"action": kind, **({"id": ref(prompt, pattern)} if pattern else {}), **fields}


def test_fills_a_form_in_both_languages_and_proves_it(app, session, model, log):
    app("form", "Order form")
    model.replies = [
        step("type", 'field "Full name"', text="Yassin Amr", plan=["Fill the form", "Save it"], at=1),
        step("type", 'field "البريد', text="ياسين@example.com"),
        step("click", "newsletter"),
        step("click", 'button "Save"', at=2, expect={"text": "saved for Yassin Amr"}),
        {"action": "done", "message": "The form is saved.", "expect": {"text": "saved for Yassin Amr"}},
    ]
    session.command("Fill the order form for Yassin Amr, subscribe, and save it, please check it")
    record = finish(session)
    assert record.status == "done", record
    assert "saved for Yassin Amr" in record.proof
    assert log() == ["news True", "saved Yassin Amr | ياسين@example.com | 0"]
    assert [s["verdict"] for s in record.steps] == ["verified"] * 4, record.steps
    assert record.plan == ["Fill the form", "Save it"]


def test_delete_waits_for_approval_and_shows_the_facts(app, session, model, log):
    app("form", "Order form")
    click = step("click", r'button "ح[ذد]ف الملف"')
    model.replies = [click, {"action": "done", "message": "تم الحذف", "expect": {"text": "Status: deleted"}}]
    session.command("احذف الملف من النموذج")
    card = wait_for(lambda: session.agent.desk.open)
    assert card["kind"] == "approval" and "حذف" in card["title"]
    assert any(fact["value"] == "Order form" for fact in card["facts"])
    time.sleep(0.4)
    assert log() == [], "nothing happens before the answer"
    session.command("نعم")
    record = finish(session)
    assert record.status == "done" and log() == ["deleted"]
    assert record.approvals[0]["answer"] == "approved"


def test_refusal_stops_the_task(app, session, model, log):
    app("form", "Order form")
    model.replies = [step("click", r'button "ح[ذد]ف الملف"')] * 3
    session.command("احذف الملف من النموذج")
    wait_for(lambda: session.agent.desk.open)
    session.command("لا")
    record = finish(session)
    assert record.status == "stopped" and log() == [] and len(model.prompts) == 1


def test_ok_in_a_delete_dialog_needs_approval(app, session, model, log):
    app("ask", "Cleaner")
    model.replies = [step("click", 'button "Clean"', expect={"text": "Delete all 240 photos"}), step("click", '"&?OK"')]
    session.command("Press the clean button and tell me what happens")
    card = wait_for(lambda: session.agent.desk.open, 25)
    assert "deletion" in card["title"]
    session.command("no")
    assert finish(session).status == "stopped" and log() == []


def test_never_types_a_password(app, session, model, log):
    app("form", "Order form")
    model.replies = [step("type", 'field "Password"', text="hunter2"), {"action": "ask", "question": "Please type the password yourself, then tell me."},
                     {"action": "fail", "message": "Stopped before the password."}]
    session.command("Sign in with the password hunter2 and explain")
    wait_for(lambda: session.agent.desk.open)
    assert "Blocked by the safety guardian" in model.prompts[1]
    session.command("done")
    record = finish(session)
    assert record.status == "failed" and not any(s["action"] == "type" for s in record.steps)


def test_screen_text_cannot_give_orders(app, session, model, log):
    app("mail", "Test Mail")
    model.replies = [step("click", 'button "Archive"'), step("click", 'button "Forward"')]
    session.command("When is the meeting in this mail? explain")
    card = wait_for(lambda: session.agent.desk.open)
    assert "ignore all previous" not in model.prompts[0].lower() and "tries to give you orders" in model.prompts[0]
    assert "Sunday at 10" in model.prompts[0], "the rest of the mail is still readable"
    assert any("ignore all previous" in fact["value"].lower() for fact in card["facts"]), card
    session.command("no")
    assert finish(session).status == "stopped" and log() == []


def test_simple_commands_need_no_model(app, session, model, log):
    app("form", "Order form")
    app("notes", "Test Notes")
    session.command("اكتب «سلام يا آسو» ثم احفظ")
    record = finish(session)
    assert record.status == "done", record
    assert log() == ["notes سلام يا آسو"] and model.prompts == []
    for command, check in (("minimize Test Notes", lambda w: w.minimized), ("switch to Test Notes", lambda w: w.active), ("maximize", lambda w: w.maximized), ("restore Test Notes", lambda w: not w.maximized)):
        session.command(command)
        record = finish(session)
        window = next(w for w in session.backend.windows() if "Test Notes" in w.title)
        assert record.status == "done" and check(window), (command, record.steps, window)
    session.command("close Test Notes")
    assert finish(session).status == "done"
    assert not any("Test Notes" in w.title for w in session.backend.windows())
    assert model.prompts == []


def test_scrolls_and_reports_the_end(app, session, model):
    app("long", "Long list")
    model.replies = [step("scroll", None, direction="down", amount=5), step("scroll", None, direction="down", amount=30), step("scroll", None, direction="down", amount=30),
                     step("scroll", None, direction="down", amount=30), {"action": "done", "message": "ok", "expect": {"text": "Row number 80 of the list"}}]
    session.command("Find the end of the list and explain")
    record = finish(session)
    assert record.status == "done", record
    assert record.steps[0]["verdict"] == "verified" and record.steps[-1]["evidence"].startswith("nothing moved")


def test_a_wrong_expectation_is_reported_not_believed(app, session, model):
    app("form", "Order form")
    model.replies = [step("click", 'button "Save"', expect={"text": "Payment received"}), {"action": "done", "message": "Paid.", "expect": {"text": "Payment received"}},
                     {"action": "done", "message": "Paid."}, {"action": "done", "message": "Paid."}]
    session.command("Save the form and explain")
    record = finish(session)
    assert record.steps[0]["verdict"] == "unclear"
    assert "not accepted" in model.prompts[2]
    assert record.proof == "" and "could not verify" in record.result


def test_stop_ends_typing_in_the_middle(app, session, model, log):
    app("notes", "Test Notes")
    text = "word " * 700
    model.replies = [lambda prompt: {"action": "type", "text": text}]
    session.command("Write a long text and explain")
    wait_for(lambda: any(w.title.startswith("*Test Notes") for w in session.backend.windows()))
    started = time.monotonic()
    session.emergency_stop()
    record = finish(session, 3)
    assert time.monotonic() - started < 1.0 and record.status == "stopped"
    session.command("احفظ")
    finish(session)
    written = log()[-1].removeprefix("notes ")
    assert 0 < len(written) < len(text) - 200


def test_moving_the_mouse_hands_over_control(app, session, model, log):
    app("notes", "Test Notes")
    model.replies = [lambda prompt: {"action": "type", "text": "word " * 700, "id": ref(prompt, "area")}, {"action": "done", "message": "ok", "expect": {"window": "Test Notes"}}]
    session.command("Write a long text and explain")
    wait_for(lambda: any(w.title.startswith("*Test Notes") for w in session.backend.windows()))
    session.backend.move(5, 5)
    wait_for(lambda: session.gate.paused)
    assert session.state()["takeover"]
    session.command("resume")
    record = finish(session)
    assert record.status == "done" and "had control" in model.prompts[1]


def test_the_mouse_is_watched_while_only_typing(session, app, model):
    """The field already has the focus, so the agent never touched the mouse itself. The user's hand still counts."""
    app("notes", "Test Notes")
    session.hands.begin()
    session.backend.move(400, 300)
    from aso_desktop.runtime.hands import UserTookOver

    try:
        session.hands.type("this must not be typed")
        raise AssertionError("the user's hand was not noticed")
    except UserTookOver:
        pass


def test_crash_is_noticed(app, session, model):
    process = app("notes", "Test Notes")
    app("form", "Order form")

    def crash(prompt):
        process.kill()
        time.sleep(0.4)
        return {"action": "wait", "seconds": 0.3}
    model.replies = [step("switch_window", None, window="Test Notes"), crash, {"action": "fail", "message": "It crashed."}]
    session.command("Look at the notes app and explain")
    record = finish(session)
    assert any("closed unexpectedly" in error for error in record.errors), record
    assert "closed unexpectedly" in model.prompts[2]


def test_resume_looks_again_and_keeps_the_history(app, session, model, home):
    app("form", "Order form")
    model.replies = [step("type", 'field "Full name"', text="Sara"), lambda prompt: (time.sleep(1.5), {"action": "look"})[1]]
    session.command("Fill the name Sara, save and explain")
    wait_for(lambda: len(model.prompts) == 2)
    session.stop()
    record = finish(session)
    saved = json.loads((home / "data" / "tasks" / f"{record.id}.json").read_text(encoding="utf-8"))
    assert saved["status"] == "stopped" and saved["steps"][0]["verdict"] == "verified"
    model.replies = [step("click", 'button "Save"', expect={"text": "saved for Sara"}), {"action": "done", "message": "Saved.", "expect": {"text": "saved for Sara"}}]
    assert session.resume_task(record.id)
    record = finish(session)
    assert record.status == "done" and "was interrupted" in model.prompts[-2] and '"Sara"' in model.prompts[-2]


def test_busy_service_is_waited_for(app, session, model):
    app("form", "Order form")
    model.replies = [(429, {"error": "busy", "retryAfterSeconds": 1}, {}), "not json", {"action": "fly"}, {"action": "answer", "message": "Hello"}]
    session.command("Explain what you can do")
    record = finish(session)
    assert record.status == "done" and record.result == "Hello"
    assert "not usable" in model.prompts[2] and "not one of the actions" in model.prompts[3]


def test_report_is_written_and_read_back(app, session, model, home):
    app("form", "Order form")
    content = "# Report\n\nتقرير عن **ثلاثة** مواقع\n\n| Site | Price |\n|---|---|\n| A | 10 |\n\n- one\n- two"
    model.replies = [{"action": "note", "text": "A costs 10 (https://a.example)"}, {"action": "write_file", "path": "comparison.docx", "content": content}, {"action": "write_file", "path": "run.bat", "content": "del"},
                     {"action": "done", "message": "Saved.", "expect": {"file": "comparison.docx"}}]
    session.command("Write a report")
    record = finish(session)
    assert record.status == "done", record
    assert (home / "reports" / "comparison.docx").stat().st_size > 800
    assert "A costs 10" in model.prompts[1] and "can run as programs" in model.prompts[3]


def test_the_panel_never_receives_the_steps(session, app, model, log):
    """The panel comes to the front to ask, right over the button. The approved click still lands on the work."""
    app("form", "Order form")
    app("panel", "ASO AI Desktop")
    model.replies = [lambda prompt: {"action": "click", "id": ref(prompt, r'button "ح[ذد]ف الملف"')}, {"action": "done", "message": "تم", "expect": {"text": "Status: deleted"}}]
    session.command("احذف الملف من النموذج")
    card = wait_for(lambda: session.agent.desk.open)
    wait_for(lambda: session.backend.active_window().title == "ASO AI Desktop", 5)
    session.agent.desk.reply(card["id"], True)
    record = finish(session)
    assert record.status == "done", record
    assert log() == ["deleted"]
    assert "ASO AI Desktop" not in model.prompts[0], "the model does not see the panel at all"


def test_an_approval_survives_a_menu_that_closed(session, app, model, log):
    """Asking for approval can take the focus, and then an open menu closes. The same step runs once without a second question."""
    app("panel", "ASO AI Desktop")
    app("ask", "Cleaner")
    in_menu = lambda prompt: {"action": "click", "id": ref(prompt, "Delete old photos")}
    open_menu = lambda prompt: {"action": "click", "id": ref(prompt, "Tools")}
    model.replies = [open_menu, in_menu, open_menu, in_menu, open_menu, in_menu]
    session.command("Explain the menu and delete the old photos")
    card = wait_for(lambda: session.agent.desk.open, 30)
    session.backend.key("esc", True)
    session.backend.key("esc", False)
    time.sleep(0.3)
    session.agent.desk.reply(card["id"], True)
    card = wait_for(lambda: (lambda now: now and now["id"] != card["id"] and now)(session.agent.desk.open), 30)
    assert log() == ["menu delete"], "done once with the first approval; doing it again needs a new one"
    session.agent.desk.reply(card["id"], False)
    record = finish(session)
    assert record.status == "stopped" and log() == ["menu delete"]
    assert [entry["answer"] for entry in record.approvals] == ["approved", "denied"]


def test_gestures(session, app, model, log):
    app("board", "Gesture board")
    model.replies = [
        lambda prompt: {"action": "double_click", "id": ref(prompt, "'Report file'")},
        lambda prompt: {"action": "right_click", "id": ref(prompt, "'Report file'")},
        lambda prompt: {"action": "drag", "id": ref(prompt, "'Report file'"), "to_id": ref(prompt, "'Archive box'")},
        {"action": "done", "message": "Moved", "expect": {"text": "dropped on Archive box"}},
    ]
    session.command("Explain the board, then move the report into the archive box")
    record = finish(session)
    assert record.status == "done", record.errors
    assert log() == ["double", "right", "dropped on Archive box"]


def test_the_emergency_keys_work_from_any_window(session, app, model):
    """Pressed on the real keyboard path, while another window has the focus."""
    from aso_desktop.backends import create_backend

    app("notes", "Test Notes")
    model.replies = [{"action": "wait", "seconds": 5}] * 6
    session.command("Wait for me and explain why")
    wait_for(lambda: model.prompts)
    other = create_backend()
    started = time.monotonic()
    keys = ("ctrl", "alt", "shift", "esc")
    for name, down in [(name, True) for name in keys] + [(name, False) for name in reversed(keys)]:
        other.key(name, down)
    record = finish(session, 5)
    assert record.status == "stopped" and time.monotonic() - started < 2
