"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const engine = require("../command-engine.js");
const phoneAgent = require("../phone-agent.js");
const { buildPrompt, parseStep } = phoneAgent._test;
const phoneTest = phoneAgent._test;
const { runPhoneTask } = phoneAgent;

test("analyze before executing: a plain question is confident chat (no phone touch)", () => {
  const a = engine.analyzeCommand("عاصمة مصر إيه؟");
  assert.equal(a.intent, "question");
  assert.equal(a.needsPhoneControl, false);
  assert.equal(a.confidentChat, true);
  assert.equal(a.fastChat, true);
  assert.equal(a.requiresConfirmation, false);
  assert.ok(a.breakdownLines.some((l) => l.includes("الهدف المفهوم")));
});

test("broad interpretation: «write a message» composes the full text, no phone unless sending", () => {
  const draft = engine.analyzeCommand("اكتب رسالة اعتذار لمديري عشان اتأخرت");
  assert.equal(draft.intent, "write");
  assert.equal(draft.needsDraft, true);
  assert.equal(draft.needsPhoneControl, false, "pure drafting must not touch the phone");
  assert.match(engine.contextForModel(draft), /صِغْ أنت النص الكامل/);

  const send = engine.analyzeCommand("اكتب رسالة لأحمد على واتساب إني متأخر وابعتها له");
  assert.equal(send.intent, "write_and_send");
  assert.equal(send.needsPhoneControl, true);
  assert.equal(send.requiresConfirmation, true, "sending always needs explicit approval first");
  assert.match(send.breakdownLines.join("\n"), /موافقة صريحة/);
});

test("simple clear steps are fast-pathed without a model round trip", async () => {
  for (const [task, action] of [
    ["افتح واتساب", "open_app"],
    ["open WhatsApp", "open_app"],
    ["رجوع", "back"],
    ["افتح جوجل كروم", "open_app"]
  ]) {
    const a = engine.analyzeCommand(task);
    assert.equal(a.simpleAction && a.simpleAction.action, action, task);
  }

  const seen = [];
  const outcome = await runPhoneTask({
    task: "افتح واتساب",
    model: async () => { throw new Error("model must not be called for a simple step"); },
    device: async (request) => {
      seen.push(request);
      return { ok: true, changed: true, screen: { app: "WhatsApp", elements: [] } };
    },
    ui: { step() {}, confirm: async () => true, ask: async () => "" }
  });
  assert.equal(outcome.status, "done");
  assert.deepEqual(seen.map((r) => r.action), ["open_app"]);
  assert.equal(seen[0].package, "com.whatsapp");
});

test("ambiguous screen help is NOT shortcut to chat; the model still reads the screen", async () => {
  const a = engine.analyzeCommand("ساعدني في الخطوة التالية");
  assert.equal(a.screenHelp, true);
  assert.equal(a.ambiguous, true);
  assert.equal(a.confidentChat, false);

  const prompts = [];
  const outcome = await runPhoneTask({
    task: "ساعدني في الخطوة التالية",
    model: async (prompt) => { prompts.push(prompt); return JSON.stringify({ action: "look" }); },
    device: async () => ({ ok: true, changed: true, screen: { app: "X", elements: [] } }),
    ui: { step() {}, confirm: async () => true, ask: async () => "" }
  });
  assert.equal(prompts.length >= 1, true);
  assert.equal(outcome.status, "failed"); // look forever hits the step cap guard in this stub
});

test("location + Google links: real https links, no fabricated short urls", () => {
  const a = engine.analyzeCommand("أين أقرب مطعم مني؟");
  assert.equal(a.needsLocation, true);
  const links = engine.buildGoogleLinks({ query: "مطاعم قريبة", location: { lat: 30.05, lng: 31.24 } });
  assert.ok(links.length >= 2);
  for (const l of links) assert.match(l.url, /^https:\/\/www\.google\.com\//);
  assert.match(links[0].url, /31\.24/);

  const plain = engine.analyzeCommand("عاصمة مصر إيه؟");
  assert.doesNotMatch(engine.contextForModel(plain, { lat: 30, lng: 31 }), /خط عرض/,
    "coordinates must not leak into unrelated requests");

  const search = engine.analyzeCommand("ابحث في جوجل عن سعر الذهب اليوم");
  assert.equal(search.intent, "google_search");
  assert.equal(search.googleLinks.length, 1);
  assert.match(search.googleLinks[0].url, /google\.com\/search\?q=/);
});

test("getCurrentLocation never rejects: success, denial, and missing API all settle", async () => {
  const ok = await engine.getCurrentLocation({
    geolocation: { getCurrentPosition: (s) => s({ coords: { latitude: 30, longitude: 31.2, accuracy: 25 } }) }
  });
  assert.deepEqual(ok, { lat: 30, lng: 31.2, accuracy: 25 });

  const denied = await engine.getCurrentLocation({
    geolocation: { getCurrentPosition: (s, e) => e(new Error("denied")) }
  });
  assert.equal(denied, null);

  assert.equal(await engine.getCurrentLocation({ geolocation: null }), null);
});

test("split-screen / multitask is detected and the phone agent accepts split_screen", () => {
  const a = engine.analyzeCommand("افتح واتساب ويوتيوب في شاشة مقسومة جنب بعض");
  assert.equal(a.splitScreen, true);
  assert.equal(a.multitask, true);
  assert.equal(a.needsPhoneControl, true);
  assert.ok(a.steps.some((s) => s.includes("تقسيم الشاشة")));

  assert.equal(parseStep('{"action":"split_screen"}').step.action, "split_screen");
  assert.match(buildPrompt({ task: "افتح واتساب ويوتيوب في شاشة مقسومة", screen: null }), /split_screen/);
  assert.match(buildPrompt({ task: "افتح واتساب ويوتيوب في شاشة مقسومة", screen: null }), /Analysis before acting/);
  assert.equal(phoneTest.analyzeCommand("افتح واتساب").simpleAction.action, "open_app");
});

test("confirmation rule covers send/share/delete/pay/call vocabulary", () => {
  for (const t of ["ابعت الرسالة لأحمد", "امسح الصورة", "ادفع الفاتورة", "اتصل بأمي", "انشر المنشور"]) {
    assert.equal(engine.analyzeCommand(t).requiresConfirmation, true, t);
  }
  assert.equal(engine.analyzeCommand("افتح واتساب").requiresConfirmation, false);
});

test("a request for directions builds a real link instead of crashing", () => {
  const links = engine.analyzeCommand("اتجاهات إلى المطار").googleLinks;
  assert.ok(links.some((link) => link.url.startsWith("https://www.google.com/maps/dir/?api=1&destination=")));
  assert.match(engine.mapsDirectionsUrl("المطار", { lat: 38.6, lng: -90.2 }), /&origin=38\.6%2C-90\.2$/);
  assert.doesNotMatch(engine.mapsDirectionsUrl("المطار", null), /origin/);
});
