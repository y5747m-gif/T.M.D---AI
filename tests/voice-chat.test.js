"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { findWake, isGoodbye, speechText, speechPieces, createVoice } = require("../voice-chat.js");
const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

/* ---------- A clock and a microphone the tests control ---------- */

function setup(options = {}) {
  let now = 0;
  let id = 0;
  const due = new Map();
  const clock = {
    Date: { now: () => now },
    setTimeout: (run, ms) => { due.set(++id, { at: now + ms, run }); return id; },
    clearTimeout: (key) => due.delete(key)
  };
  const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
  const pass = async (ms) => {
    const end = now + ms;
    for (;;) {
      const next = [...due].filter(([, job]) => job.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      due.delete(next[0]);
      now = next[1].at;
      next[1].run();
      await settle();
    }
    now = end;
    await settle();
  };

  const ears = [];
  class Recognition {
    constructor() { ears.push(this); this.open = false; this.results = []; }
    start() { this.open = true; this.onstart?.({}); }
    abort() { this.open = false; }
    end(error) {
      if (error) this.onerror?.({ error });
      this.open = false;
      this.onend?.({});
    }
  }
  const mic = {
    ears,
    now: () => ears.filter((ear) => ear.open),
    /** Replaces the unfinished result, or finishes it. Strings after the first are alternatives. */
    hear(final, ...options) {
      const ear = mic.now()[0];
      const result = options.map((transcript) => ({ transcript }));
      result.isFinal = final;
      if (ear.results.length && !ear.results.at(-1).isFinal) ear.results.pop();
      ear.results.push(result);
      ear.onresult({ results: ear.results, resultIndex: ear.results.length - 1 });
    }
  };

  const log = { asked: [], said: [], problems: [], woke: 0, stopped: 0, cancelled: 0 };
  let finishSpeech = null;
  const page = { allowed: true, speaks: true, busy: false, canSpeak: true, reply: async () => "الرد" };
  const voice = createVoice({
    Recognition,
    clock,
    speaker: {
      busy: () => page.busy,
      say(text) {
        log.said.push(text);
        return page.canSpeak ? new Promise((done) => { finishSpeech = () => done(true); }) : Promise.resolve(false);
      },
      stop() { log.stopped += 1; finishSpeech?.(); }
    },
    ask: async (words, wanted) => { log.asked.push(words); return page.reply(words, wanted); },
    cancelAsk: () => { log.cancelled += 1; },
    allowed: () => page.allowed,
    speaks: () => page.speaks,
    onWake: () => { log.woke += 1; },
    onProblem: (code) => log.problems.push(code),
    ...options
  });
  return { voice, mic, log, page, pass, spoken: async () => { finishSpeech(); await settle(); } };
}

/* ---------- The phrase ---------- */

test("the wake phrase is found in what Chrome really hears", () => {
  // Left: transcripts Chrome returned for spoken test sentences.
  const heard = {
    "يلا يا اسو": "",
    "يلا يا اسو ما هي عاصمه مصر": "ما هي عاصمه مصر",
    "يلا يا اوسو ما هي عاصمه مصر": "ما هي عاصمه مصر",
    "اوكي اسو": "",
    "اوكي اسو اكتب لي رساله شكر قصيره": "اكتب لي رساله شكر قصيره",
    "اوكي هي اسو": "",
    "اوكي ياسو": "",
    "اوكي يا سو": "",
    "يلا يا آسو، ما هي عاصمة مصر؟": "ما هي عاصمة مصر؟",
    "أوكي آسو! افتح": "افتح",
    "أوكيه يا آسو": "",
    "يلّا يا آسُو": "",
    "يالله يا اسو": "",
    "OK آسو": "",
    "Okay Asu what time is it": "what time is it",
    "Yalla ya Aso": "",
    "Yalla ya Asu, open Chrome": "open Chrome",
    "Okay Asu, summarize this page": "summarize this page",
    "OK Asu": "",
    "ok aso": "",
    "YALA YA ASU": "",
    "yalla ya aso, play music": "play music",
    "كنت أقول له يلا يا اسو ترجم هذا": "ترجم هذا",
    "يلا يا اسو يلا يا اسو ابدأ": "ابدأ"
  };
  for (const [text, rest] of Object.entries(heard)) {
    assert.deepEqual(findWake(text), { rest }, text);
  }
});

test("everyday sentences do not wake ASO", () => {
  for (const text of [
    "يلا يا احمد نمشي", "هذا اسوء يوم في حياتي", "هذا أسوأ يوم", "اوكي يا ساره اكلمك بكره",
    "اوكي اسوي لك قهوة", "اوكي ياسر", "يلا يا سوسو", "يلا نمشي", "اوكي", "اسو", "يا اسو",
    "آسو برنامج جميل", "ولا يا اسو", "okay also", "okay as you like", "يلا يا اسود", "",
    "okay astronaut", "yalla habibi", "hey as you like"
  ]) {
    assert.equal(findWake(text), null, text);
  }
});

test("only a whole goodbye ends the conversation", () => {
  for (const text of ["خلاص", "خلاص يا آسو", "شكرًا يا آسو.", "إلغاء", "مع السلامة"]) assert.ok(isGoodbye(text), text);
  for (const text of ["اكتب رسالة شكر", "خلاص المشروع خلص، لخّصه", "شكرا على ماذا"]) assert.ok(!isGoodbye(text), text);
});

test("the shared wake matcher reads the language of what was said", () => {
  const { createVoice: _, ...helpers } = require("../aso-wake.js");
  assert.equal(helpers.scriptOf("Okay Asu open Chrome"), "en");
  assert.equal(helpers.scriptOf("يلا يا آسو افتح كروم"), "ar");
  assert.equal(helpers.scriptOf("Okay Asu افتح"), "mixed");
  assert.equal(helpers.languageFor("Okay Asu open Chrome", helpers.ARABIC), helpers.ENGLISH);
  assert.equal(helpers.languageFor("يلا يا آسو افتح كروم", helpers.ENGLISH), helpers.ARABIC);
  assert.equal(helpers.languageFor("123", helpers.ENGLISH), helpers.ENGLISH);
});

/* ---------- The conversation ---------- */

test("phrase and request in one breath: only the request reaches ASO", async () => {
  const { voice, mic, log, pass, spoken } = setup();
  voice.setWake(true);
  assert.equal(voice.view().phase, "wake");
  mic.hear(true, "كلام في الغرفة لا يخص آسو");
  mic.hear(false, "يلا يا");
  mic.hear(false, "يلا يا اسو");
  assert.equal(log.woke, 0, "an unfinished word is given a moment");
  mic.hear(false, "يلا يا اسو ما هي");
  assert.equal(log.woke, 1);
  assert.equal(mic.ears.length, 1, "the same session goes on, so no word is lost");
  mic.hear(true, "يلا يا اسو ما هي عاصمه مصر");
  assert.equal(voice.view().text, "ما هي عاصمه مصر");
  await pass(950);
  assert.deepEqual(log.asked, ["ما هي عاصمه مصر"]);
  assert.equal(voice.view().phase, "speaking");
  assert.equal(mic.now().length, 0, "the microphone is off while ASO speaks");
  await spoken();
  assert.equal(voice.view().phase, "listening");
  assert.equal(mic.now().length, 1);
  await pass(9100);
  assert.equal(voice.view().phase, "wake", "silence returns to waiting for the phrase");
  assert.deepEqual(log.asked.length, 1);
});

test("an English wake phrase keeps the next request in English", async () => {
  const { voice, mic, log, pass, spoken } = setup();
  voice.setWake(true);
  mic.hear(true, "Okay Asu what is the weather today");
  await pass(330);
  assert.equal(voice.view().lang, "en-US", "the ear follows the language that woke ASO");
  await pass(950);
  assert.deepEqual(log.asked, ["what is the weather today"]);
  await spoken();
  assert.equal(mic.now()[0].lang, "en-US", "the following turn listens in English too");
  voice.finish();
});

test("an Arabic wake phrase switches an English ear back to Arabic", async () => {
  const { voice, mic, log, pass } = setup({ language: "en-US" });
  assert.equal(voice.view().lang, "en-US");
  voice.setWake(true);
  mic.hear(true, "يلا يا اسو افتح كروم");
  await pass(330);
  assert.equal(voice.view().lang, "ar-SA");
  await pass(950);
  assert.deepEqual(log.asked, ["افتح كروم"]);
  voice.finish();
});

test("a device without Arabic speech still wakes in English", async () => {
  const { voice, mic, log, pass } = setup();
  voice.setWake(true);
  mic.ears[0].end("language-not-supported");
  await pass(400);
  assert.equal(voice.view().phase, "wake", "the ear stays open");
  assert.equal(voice.view().lang, "en-US");
  assert.ok(mic.now()[0], "a new English session is running");
  assert.equal(mic.now()[0].lang, "en-US");
  mic.hear(true, "Yalla ya Asu open Chrome");
  assert.equal(log.woke, 1);
  voice.finish();
});

test("the phrase alone waits for the request", async () => {
  const { voice, mic, log, pass } = setup();
  voice.setWake(true);
  mic.hear(false, "اوكي اسو");
  await pass(330);
  assert.equal(log.woke, 1);
  assert.equal(voice.view().phase, "listening");
  mic.hear(true, "اوكي اسو", "اوكي");
  await pass(3000);
  assert.deepEqual(log.asked, []);
  mic.hear(false, "ترجم");
  mic.hear(true, "ترجم كلمة سلام");
  await pass(950);
  assert.deepEqual(log.asked, ["ترجم كلمة سلام"]);
});

test("a word that only began like the name does not wake ASO", async () => {
  const { voice, mic, log, pass } = setup();
  voice.setWake(true);
  mic.hear(false, "اوكي اسو");
  await pass(150);
  mic.hear(false, "اوكي اسوي");
  mic.hear(true, "اوكي اسوي لك قهوة");
  await pass(2000);
  assert.equal(log.woke, 0);
  assert.equal(voice.view().phase, "wake");
});

test("the phrase is also found in the browser's other guesses", () => {
  const { voice, mic, log } = setup();
  voice.setWake(true);
  mic.hear(true, "اوكي ياسر", "اوكي ياسو", "اوكي يا سو");
  assert.equal(log.woke, 1);
});

test("a pause in the middle does not cut the request", async () => {
  const { voice, mic, log, pass } = setup();
  voice.talk();
  mic.hear(true, "اكتب رسالة");
  await pass(600);
  mic.hear(false, "إلى مديري");
  await pass(600);
  mic.hear(true, "إلى مديري");
  await pass(950);
  assert.deepEqual(log.asked, ["اكتب رسالة إلى مديري"]);
});

test("a browser that never finishes a result still gets the request sent", async () => {
  const { voice, mic, log, pass } = setup();
  voice.talk();
  mic.hear(false, "كم الساعة");
  await pass(2700);
  assert.deepEqual(log.asked, ["كم الساعة"]);
});

test("the button works without the phrase and closes the microphone afterwards", async () => {
  const { voice, mic, pass } = setup();
  voice.talk();
  assert.equal(voice.view().phase, "listening");
  await pass(9100);
  assert.equal(voice.view().phase, "off");
  assert.equal(mic.now().length, 0);
});

test("ASO can be interrupted while it thinks and while it speaks", async () => {
  const { voice, mic, log, page, pass } = setup();
  let answer;
  page.reply = () => new Promise((done) => { answer = done; });
  voice.talk();
  mic.hear(true, "سؤال");
  await pass(950);
  assert.equal(voice.view().phase, "thinking");
  voice.act();
  assert.equal(log.cancelled, 1);
  assert.equal(voice.view().phase, "listening");
  answer("رد متأخر");
  await pass(10);
  assert.deepEqual(log.said, [], "a cancelled answer is not read out");

  page.reply = async () => "رد";
  mic.hear(true, "سؤال آخر");
  await pass(950);
  assert.equal(voice.view().phase, "speaking");
  voice.act();
  assert.equal(voice.view().phase, "listening");
  assert.equal(mic.now().length, 1);
});

test("the microphone closes when the page is hidden and opens again after", async () => {
  const { voice, mic, page, pass } = setup();
  voice.setWake(true);
  page.allowed = false;
  voice.refresh();
  assert.equal(mic.now().length, 0);
  await pass(60000);
  assert.equal(mic.now().length, 0, "nothing reopens it in the background");
  page.allowed = true;
  voice.refresh();
  assert.equal(mic.now().length, 1);
  voice.setWake(false);
  assert.equal(mic.now().length, 0);
  assert.equal(voice.view().phase, "off");
});

test("a refused microphone turns the phrase off and says why", () => {
  const { voice, mic, log } = setup();
  voice.setWake(true);
  mic.now()[0].end("not-allowed");
  assert.deepEqual(log.problems, ["not-allowed"]);
  assert.equal(voice.view().wake, false);
  assert.equal(voice.view().phase, "off");
});

test("waiting for the phrase survives ended sessions and slows down when offline", async () => {
  const { voice, mic, pass } = setup();
  voice.setWake(true);
  await pass(8000);
  mic.now()[0].end("no-speech");
  await pass(310);
  assert.equal(mic.now().length, 1);
  assert.equal(voice.view().trouble, false);

  for (let i = 0; i < 8; i += 1) {
    mic.now()[0].end("network");
    await pass(30000);
  }
  assert.equal(voice.view().trouble, true);
  assert.ok(mic.ears.length < 14, `no rush of retries (${mic.ears.length})`);
  mic.hear(true, "يلا يا اسو");
  assert.equal(voice.view().phase, "listening");
});

test("ASO reading a message aloud does not call itself", () => {
  const { voice, mic, log, page } = setup();
  voice.setWake(true);
  page.busy = true;
  mic.hear(true, "قل يلا يا اسو لتبدأ");
  page.busy = false;
  mic.hear(true, "كلام عادي");
  assert.equal(log.woke, 0);
});

test("without a voice for the language the reply stays written and there is time to read it", async () => {
  const { voice, mic, page, pass } = setup();
  page.canSpeak = false;
  voice.talk();
  mic.hear(true, "سؤال");
  await pass(950);
  assert.equal(voice.view().phase, "listening");
  assert.equal(voice.view().note, "no-voice");
  await pass(15000);
  assert.equal(voice.view().phase, "listening");
  await pass(11000);
  assert.equal(voice.view().phase, "off");
});

test("a browser without speech recognition gets an explanation", () => {
  const { voice, log } = setup({ Recognition: undefined });
  voice.talk();
  voice.setWake(true);
  assert.deepEqual(log.problems, ["unsupported", "unsupported"]);
  assert.equal(voice.view().phase, "off");
});

/* ---------- Reading aloud ---------- */

test("replies are read without code, links or markup, in short pieces", () => {
  const text = speechText("## العنوان\n\n- **أولًا** افتح [الموقع](https://x.y)\n- ثانيًا https://a.b/c 🎉\n\n```js\nlet a = 1;\n```\nانتهى");
  assert.equal(text, "العنوان. أولًا افتح الموقع. ثانيًا رابط. مقطع برمجي. انتهى");
  assert.equal(speechText("| أ | ب |\n|---|---|\n| 1 | 2 |").includes("-"), false);

  const long = "هذه جملة عادية من الرد. ".repeat(80);
  const short = speechText(long);
  assert.ok(short.length <= 900 && short.endsWith("."));
  const pieces = speechPieces(short);
  assert.ok(pieces.every((piece) => piece.length <= 170));
  assert.equal(pieces.join(" "), short);
  assert.equal(speechPieces("ا".repeat(400)).join(""), "ا".repeat(400));
});

/* ---------- The page ---------- */

test("the chat offers the button, the phrase and its settings", () => {
  const html = read("index.html");
  const js = read("voice-chat.js");
  for (const id of ["talkButton", "voicePanel", "voiceState", "voiceText", "voiceAction", "voiceClose",
    "voiceConsent", "voiceConsentYes", "voiceConsentNo", "wakeQuickHint", "wakePhraseToggle", "voiceReplyToggle"]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
    assert.ok(js.includes(`byId("${id}")`), id);
  }
  assert.match(html, /تحدث مع آسو/);
  assert.match(html, /Talk to Asu/);
  assert.match(html, /class="talk-button__glow"/);
  assert.match(html, /class="talk-button__copy"/);
  assert.match(html, /data-state="idle"/);
  assert.match(html, /Yalla ya Asu/);
  assert.match(html, /Okay Asu/);
  assert.match(read("voice-chat.css"), /data-state="listening"/);
  assert.match(read("voice-chat.css"), /data-state="thinking"/);
  assert.match(read("voice-chat.css"), /data-state="wake"/);
  assert.match(read("voice-chat.css"), /prefers-reduced-motion/);
  assert.match(read("voice-chat.js"), /onLanguage/);
  assert.match(read("voice-chat.js"), /dataset\.asoVoiceLang/);
  assert.match(html, /src="\/aso-wake\.js"/);
  assert.match(html, /src="\/voice-chat\.js"/);
  assert.ok(html.indexOf('src="/aso-wake.js"') < html.indexOf('src="/voice-chat.js"'),
    "the shared wake matcher must load before the voice chat");
  assert.match(html, /href="\/voice-chat\.css"/);
  const shell = read("service-worker.js");
  assert.match(shell, /"\/voice-chat\.css"/);
  assert.match(shell, /"\/voice-chat\.js"/);
  assert.match(shell, /"\/aso-wake\.js"/);
  assert.match(read("vercel.json"), /microphone=\(self\)/);
  assert.match(read("privacy.html"), /نداء «يلا يا آسو»/);
});

test("the shutter opens for the phrase and stays open during a conversation", () => {
  const js = read("idle-shutter.js");
  assert.match(js, /addEventListener\("aso:wake", openShutter\)/);
  assert.match(js, /#voicePanel:not\(\[hidden\]\)/);
  assert.match(read("floating-assistant.js"), /aso:microphone/);
});
