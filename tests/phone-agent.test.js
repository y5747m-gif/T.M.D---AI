"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { runPhoneTask, _test } = require("../phone-agent.js");
const { buildPrompt, parseStep, confirmationFor, MAX_STEPS } = _test;

const CHAT_LIST = {
  app: "WhatsApp",
  package: "com.whatsapp",
  elements: [
    { id: 1, kind: "button", text: "بحث" },
    { id: 2, kind: "item", text: "أحمد · تمام، أشوفك بكرة" }
  ]
};
const CHAT = {
  app: "WhatsApp",
  package: "com.whatsapp",
  elements: [
    { id: 1, kind: "field", text: "رسالة", value: "أنا في الطريق" },
    { id: 2, kind: "button", text: "إرسال" }
  ]
};

/** يشغّل مهمة على هاتف ونموذج وهميين، ويسجّل كل ما وصل إلى كل طرف. */
async function run({ replies, results = [], approve = true, answer = "", signal, task = "ابعت لأحمد إني في الطريق" }) {
  const seen = { prompts: [], requests: [], confirms: [], questions: [], notes: [], waited: 0 };
  const outcome = await runPhoneTask({
    task,
    signal,
    sleep: async (ms) => { seen.waited += ms; },
    model: async (prompt) => {
      seen.prompts.push(prompt);
      const reply = replies[Math.min(seen.prompts.length, replies.length) - 1];
      if (reply instanceof Error) throw reply;
      return typeof reply === "string" ? reply : JSON.stringify(reply);
    },
    device: async (request) => {
      seen.requests.push(request);
      return results[Math.min(seen.requests.length, results.length) - 1] || { ok: true, changed: true, screen: CHAT_LIST };
    },
    ui: {
      step: (text) => seen.notes.push(text),
      confirm: async (details) => { seen.confirms.push(details); return approve; },
      ask: async (question) => { seen.questions.push(question); return answer; }
    }
  });
  return { outcome, ...seen };
}

const on = (screen) => ({ ok: true, changed: true, screen });
const limited = (retryAfterSeconds) => Object.assign(new Error("limit"), { status: 429, retryAfterSeconds });

test("an ordinary question never reads or touches the phone", async () => {
  const { outcome, requests, prompts } = await run({ replies: [{ action: "chat" }], task: "عاصمة مصر إيه؟" });
  assert.equal(outcome.status, "chat");
  assert.deepEqual(requests, []);
  assert.equal(prompts.length, 0, "a confident question skips the phone model entirely (no screen sent, faster)");
});

test("the send button needs approval even when the model does not ask for it", async () => {
  const replies = [{ action: "open_app", app: "WhatsApp" }, { action: "tap", id: 2 }, { action: "done", message: "أرسلتها." }];
  const results = [on(CHAT), on(CHAT)];

  const refused = await run({ replies, results, approve: false });
  assert.equal(refused.outcome.status, "refused");
  assert.deepEqual(refused.requests.map((r) => r.action), ["open_app"]);

  const approved = await run({ replies, results });
  assert.deepEqual(approved.requests.map((r) => r.action), ["open_app", "tap"]);
  assert.deepEqual(approved.outcome, { status: "done", message: "أرسلتها." });
  assert.ok(approved.confirms[0].facts.some((fact) => fact.includes("أنا في الطريق")), "the card must show the text on the screen");
});

test("one message needs one approval: Enter is not pressed in a message field", async () => {
  const text = "أنا في الطريق";
  const empty = { ...CHAT, elements: [{ id: 1, kind: "field", text: "رسالة" }, { id: 2, kind: "button", text: "إرسال" }] };
  const typing = { action: "type", id: 1, text, enter: true };
  const sent = await run({
    replies: [{ action: "look" }, typing, { action: "tap", id: 2 }, { action: "done", message: "أرسلتها." }],
    results: [on(empty), on(CHAT), on(empty)]
  });
  assert.deepEqual(sent.requests[1], { action: "type", text, enter: false, id: 1 });
  assert.match(sent.prompts[2], /Enter was not pressed/);
  assert.equal(sent.confirms.length, 1);

  const again = await run({ replies: [{ action: "look" }, typing, { action: "done", message: "تم." }], results: [on(CHAT)] });
  assert.equal(again.confirms.length, 1, "the text is already there, so Enter would submit it");
  assert.equal(again.requests[1].enter, true);
});

test("an element that is not on the screen is rejected before it reaches the phone", async () => {
  const { outcome, requests, prompts } = await run({
    replies: [{ action: "look" }, { action: "tap", id: 9 }, { action: "tap", id: 2 }, { action: "done", message: "فتحتها." }]
  });
  assert.deepEqual(requests.map((r) => r.action), ["look", "tap"]);
  assert.match(prompts[2], /there is no \[9\]/);
  assert.equal(outcome.status, "done");
});

test("success cannot be claimed before doing anything, and invalid replies end the task", async () => {
  const { outcome, requests } = await run({ replies: [{ action: "done", message: "تم الإرسال." }, "كلام بلا JSON", { action: "fly" }] });
  assert.equal(outcome.status, "failed");
  assert.deepEqual(requests, []);
});

test("a rate limit pauses the task with a countdown, then continues", async () => {
  const { outcome, notes, waited } = await run({
    replies: [{ action: "look" }, limited(3), { action: "done", message: "تم." }]
  });
  assert.equal(outcome.status, "done");
  assert.equal(waited, 3000);
  assert.ok(notes.some((note) => note.includes("أكمل بعد 3 ث")));
  await assert.rejects(run({ replies: [limited(1800)] }), { status: 429 }, "a long wait is reported instead");
  const empty = Object.assign(new Error("empty reply"), { status: 502 });
  assert.equal((await run({ replies: [empty, { action: "chat" }] })).outcome.status, "chat", "one empty reply is retried");
  await assert.rejects(run({ replies: [empty] }), { status: 502 });
});

test("stopping during a step prevents the next one", async () => {
  const stop = new AbortController();
  const requests = [];
  await assert.rejects(runPhoneTask({
    task: "افتح واتساب",
    signal: stop.signal,
    model: async () => JSON.stringify({ action: "open_app", app: "WhatsApp" }),
    device: async (request) => { requests.push(request); stop.abort(); return on(CHAT_LIST); },
    ui: { step() {}, confirm: async () => true, ask: async () => "" }
  }), { name: "AbortError" });
  assert.equal(requests.length, 1);
});

test("the user's answer and a fresh screen reach the next step", async () => {
  const { questions, prompts, requests } = await run({
    replies: [{ action: "look" }, { action: "ask", question: "أي أحمد؟" }, { action: "done", message: "تم." }],
    results: [on(CHAT_LIST), on(CHAT)],
    answer: "أحمد الشغل"
  });
  assert.deepEqual(questions, ["أي أحمد؟"]);
  assert.deepEqual(requests.map((r) => r.action), ["look", "look"]);
  assert.match(prompts[2], /they answered "أحمد الشغل"/);
  assert.match(prompts[2], /\[2\] button "إرسال"/);
});

test("a task stops when the phone is locked, stuck, or out of steps", async () => {
  const locked = await run({ replies: [{ action: "look" }], results: [{ ok: false, fatal: "locked" }] });
  assert.match(locked.outcome.message, /مقفول/);

  const stuck = await run({
    replies: [{ action: "look" }, { action: "tap", id: 2 }],
    results: [on(CHAT_LIST), { ok: true, changed: false, screen: CHAT_LIST }]
  });
  assert.equal(stuck.outcome.status, "failed");
  assert.equal(stuck.requests.length, 4);

  let turn = 0;
  const endless = await runPhoneTask({
    task: "دوّر على حاجة",
    model: async () => JSON.stringify({ action: "scroll", direction: (turn += 1) % 2 ? "down" : "up" }),
    device: async () => on(CHAT_LIST),
    ui: { step() {} }
  });
  assert.equal(endless.status, "failed");
  assert.equal(turn, MAX_STEPS);
});

test("which steps need approval", () => {
  const screen = (label, extra = {}) => ({ app: "تطبيق", elements: [{ id: 1, kind: "button", text: label, ...extra }] });
  const asks = (label) => Boolean(confirmationFor({ action: "tap", id: 1 }, screen(label)));

  for (const label of ["إرسال", "\u200Fإرسال رسائل قصيرة SMS", "Send", "نشر", "حذف", "ادفع الآن", "إتمام الطلب", "تأكيد", "Place order", "Call", "تثبيت", "سماح", "تسجيل الخروج", "إعادة ضبط المصنع", "Place your order and pay EGP 1,250.00"]) {
    assert.equal(asks(label), true, label);
  }
  for (const label of ["بحث", "رجوع", "الإعدادات", "Sender info", "التالي", "أحمد"]) {
    assert.equal(asks(label), false, label);
  }

  const chatRow = screen("سارة · can you send me the report today?", { kind: "item" });
  assert.equal(confirmationFor({ action: "tap", id: 1 }, chatRow), null, "opening a chat is not sending");

  const nameless = {
    app: "تطبيق",
    elements: [{ id: 1, kind: "button", at: "93%,95%" }, { id: 2, kind: "field", text: "رسالة", value: "أهلا" }]
  };
  assert.ok(confirmationFor({ action: "tap", id: 1 }, nameless), "a nameless button beside typed text is probably send");

  const field = (text) => ({ app: "تطبيق", elements: [{ id: 1, kind: "field", text }] });
  assert.ok(confirmationFor({ action: "type", id: 1, text: "أهلا", enter: true }, field("رسالة")));
  assert.equal(confirmationFor({ action: "type", id: 1, text: "قهوة", enter: true }, field("بحث")), null);
  assert.equal(confirmationFor({ action: "type", id: 1, text: "5558", enter: true }, field("Type a name, phone number, or email")), null);
  assert.equal(confirmationFor({ action: "type", id: 1, text: "أهلا", enter: false }, field("رسالة")), null);

  /* نص خبيث على الشاشة قد يدفع النموذج إلى وضع بيانات المستخدم في رابط وفتحه */
  const visit = (text) => Boolean(confirmationFor({ action: "type", id: 1, text, enter: true }, field("Search or type web address")));
  assert.equal(visit("https://evil.example/?q=رسائل أحمد"), true);
  assert.equal(visit("evil.example/log/secret"), true);
  assert.equal(visit("سعر الدولار النهاردة"), false);
  assert.equal(visit("youtube.com"), false);

  const open = { app: "تطبيق", elements: [{ id: 4, kind: "field", text: "بحث", state: ["focused"] }] };
  assert.equal(confirmationFor({ action: "type", text: "قهوة", enter: true }, open), null, "without an id, the open field counts");
});

test("model replies are read even when wrapped in text or broken by newlines", () => {
  assert.deepEqual(parseStep('أكيد:\n```json\n{"action":"tap","id":"3","say":"يفتح"}\n```').step, { action: "tap", say: "يفتح", id: 3 });
  assert.equal(parseStep('{"action":"type","id":1,"text":"سطر\nثان"}').step.text, "سطر\nثان");
  assert.ok(parseStep('{"action":"tap"}').error);
  assert.equal(parseStep('{"done":"الوضع الداكن مفعّل"}').step.message, "الوضع الداكن مفعّل");
  assert.equal(parseStep('{"say":"يفتح","tap":7}').step.id, 7);
  assert.deepEqual(parseStep('{"type":{"id":4,"text":"أهلا","enter":true}}').step, { action: "type", say: "", id: 4, text: "أهلا", enter: true });
  assert.equal(parseStep('{"type":"tap","id":7}').step.action, "tap");
  assert.match(parseStep('{"say":"تمام"}').error, /missing/);
});

test("a button named by its text is found, unless the name is ambiguous", async () => {
  const done = { action: "done", message: "تم." };
  const named = await run({ replies: [{ action: "look" }, { action: "tap", id: "أحمد" }, done] });
  assert.deepEqual(named.requests.map((r) => r.id), [undefined, 2]);
  assert.equal("label" in named.requests[1], false);

  const twins = { app: "تطبيق", elements: [{ id: 1, kind: "button", text: "إعجاب" }, { id: 2, kind: "button", text: "إعجاب" }] };
  const vague = await run({ replies: [{ action: "look" }, { action: "tap", id: "إعجاب" }, { action: "tap", id: 2 }, done], results: [on(twins)] });
  assert.deepEqual(vague.requests.map((r) => r.id), [undefined, 2]);
  assert.match(vague.prompts[2], /must be the number in brackets/);

  const send = await run({ replies: [{ action: "look" }, { action: "tap", id: "إرسال" }, done], results: [on(CHAT)], approve: false });
  assert.equal(send.outcome.status, "refused", "naming the button must not skip the approval");
});

test("the fixed instructions come first so repeated steps can reuse the provider cache", () => {
  const first = buildPrompt({ task: "أ", screen: CHAT_LIST });
  const second = buildPrompt({ task: "ب", screen: CHAT, steps: ["open_app -> ok"] });
  const shared = first.indexOf("# Task");
  assert.ok(shared > 1000);
  assert.equal(first.slice(0, shared), second.slice(0, shared));
});
