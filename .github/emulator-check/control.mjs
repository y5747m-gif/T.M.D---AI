import fs from "node:fs";
import { OUT, PKG, say, wait, sh, shTry, shot, attach, windows, metrics } from "./lib.mjs";
// Drives the real page, bridge and accessibility service. The "model" is scripted, so every run is the same.
const HARNESS = `(() => {
  window.__realFetch = window.__realFetch || window.fetch.bind(window);
  window.__turns = []; window.__hold = null;
  window.__screen = (prompt) => prompt.slice(prompt.lastIndexOf("# Current screen"));
  window.__pick = (prompt, re) => { const line = window.__screen(prompt).split("\\n").find((l) => /^\\[\\d+\\]/.test(l) && re.test(l)); return line ? Number(line.match(/^\\[(\\d+)\\]/)[1]) : 0; };
  window.fetch = async (url, options) => {
    const body = JSON.parse(options.body), prompt = body.messages[body.messages.length - 1].content, started = Date.now();
    if (window.__script && body.mode === "phone") {
      const n = window.__turns.length, step = window.__script[Math.min(n, window.__script.length - 1)];
      let reply; try { reply = step(prompt); } catch (e) { reply = { action: "done", message: "SCRIPT ERROR " + e.message }; }
      window.__turns.push({ prompt, reply: JSON.stringify(reply), at: started });
      if (window.__hold) await window.__hold; await new Promise((r) => setTimeout(r, 300));
      return { ok: true, status: 200, json: async () => ({ ok: true, reply: JSON.stringify(reply) }) };
    }
    const response = await window.__realFetch(url, options); const text = await response.clone().text();
    window.__turns.push({ prompt, reply: text.slice(0, 1500), status: response.status, ms: Date.now() - started, at: started, mode: body.mode || "chat" });
    return response;
  }; return 1; })()`;
const front = () => (sh("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -2").match(/ ([\w.]+)\/[\w.$]+/) || [])[1];
const state = (page) => page.eval(`(() => { const v = (s) => { const n = document.querySelector(s); return !!n && n.offsetHeight > 0; }; const s = window.__tmdFloatingAssistant.state; const last = s.messages[s.messages.length - 1] || {}; return { busy: s.busy, step: document.querySelector(".tmd-task__step").textContent, bar: v(".tmd-task"), confirm: v(".tmd-task__ask"), question: document.querySelector(".tmd-task__question").textContent, facts: [...document.querySelectorAll(".tmd-task__facts div")].map((d) => d.textContent), turns: window.__turns.length, last: last.role + ": " + last.content }; })()`);

export async function controlChecks({ phase, tapElement }) {
  const page = await attach(); await page.eval(HARNESS);
  say("control state", await page.eval("window.TmdAndroid.phoneControlState()"), "front", front());
  const save = async (name) => { const turns = await page.eval("window.__turns"); fs.appendFileSync(`${OUT}/turns.txt`, `\n\n################ ${name}\n` + turns.map((t, i) => `--- turn ${i + 1} ${t.status || ""} ${t.ms ? t.ms + "ms" : ""} ${t.mode || ""}\n${i === 0 ? t.prompt.slice(Math.max(0, t.prompt.indexOf("# Task"))) : t.prompt.slice(Math.max(0, t.prompt.indexOf("# Steps done")))}\n>>> ${t.reply}`).join("\n")); return turns; };
  // Runs one task to its end; onTick can press the real buttons.
  const task = async (name, text, script, { approve = true, limit = 90000, onTick, shots = [] } = {}) => {
    await page.eval(`window.__script = ${script ? `[${script}]` : "null"}; window.__turns = []; window.__hold = null; window.__done = false; window.__tmdFloatingAssistant.ask(${JSON.stringify(text)}).then(() => { window.__done = true; }); 1`);
    const started = Date.now(); let lastStep = "", confirms = 0, seen = new Set();
    while (Date.now() - started < limit) {
      const s = await state(page); if (s.step && s.step !== lastStep) { say("  step:", s.step); lastStep = s.step; }
      if (onTick) await onTick(s, page);
      if (s.confirm && !seen.has(s.turns)) { seen.add(s.turns); confirms += 1; say("  CONFIRM", s.question, s.facts, windows().filter((w) => w.name === PKG || /InputMethod/.test(w.name))); shot(`${name}-confirm${confirms}`); if (approve !== null) await tapElement(page, approve ? ".tmd-task__yes" : ".tmd-task__no"); }
      else if (s.bar && !s.confirm && shots.includes(s.turns) && !seen.has("s" + s.turns)) { seen.add("s" + s.turns); shot(`${name}-turn${s.turns}`); }
      if (await page.eval("window.__done")) break; await wait(250);
    }
    await wait(900); const s = await state(page); const turns = await save(name);
    say("  =>", s.last, `| turns ${turns.length}, confirms ${confirms}, ${((Date.now() - started) / 1000).toFixed(1)}s, front ${front()}`); shot(`${name}-end`);
    return { ...s, turns, confirms };
  };
  const expect = (label, ok, extra = "") => say(ok ? "  PASS" : "  **FAIL**", label, extra);

  await phase("settings: open, tap, back, scroll, home", async () => {
    const r = await task("settings", "افتح الإعدادات", `
      () => ({ say: "يفتح الإعدادات", action: "open_app", app: "Settings" }),
      (p) => ({ say: "يفتح الشبكة", action: "tap", id: window.__pick(p, /Network/) }),
      () => ({ action: "back" }),
      () => ({ action: "scroll", direction: "down" }),
      (p) => ({ action: "tap", id: window.__pick(p, /System|About/) }),
      () => ({ action: "home" }),
      () => ({ action: "done", message: "خلصت." })`, { shots: [2] });
    const p = r.turns.map((t) => t.prompt); expect("opened settings", /App: Settings/.test(p[1])); expect("tapped network", /Internet|Wi.?Fi|SIM/.test(p[2].split("# Current screen")[1])); expect("scrolled", p[3].split("# Current screen")[1] !== p[4].split("# Current screen")[1]); expect("every step ok", !/failed|no visible change/.test(p[6]), p[6].slice(p[6].indexOf("# Steps done"), p[6].indexOf("# Current screen")));
  });
  await phase("settings search: type and enter, flip a switch", async () => {
    shTry("cmd uimode night no"); await wait(1500);
    const r = await task("dark", "شغّل الوضع الداكن", `
      () => ({ action: "open_app", app: "Settings", package: "com.android.settings" }),
      (p) => ({ action: "tap", id: window.__pick(p, /Search/) }),
      (p) => ({ say: "يكتب في البحث", action: "type", id: window.__pick(p, /field/), text: "dark theme", enter: true }),
      (p) => ({ action: "tap", id: window.__pick(p.replace(/^\\[\\d+\\] field.*$/gm, ""), /dark theme/i) }),
      (p) => ({ action: "tap", id: window.__pick(p, /(switch|item|checkbox).*dark theme/i) || window.__pick(p, /dark theme/i) }),
      () => ({ action: "done", message: "تم." })`, { shots: [3, 4] });
    expect("dark theme is on", /yes/.test(shTry("cmd uimode night")), shTry("cmd uimode night")); expect("no approval for a search", r.confirms === 0); shTry("cmd uimode night no"); await wait(1500);
  });
  await phase("launcher: swipe, long press, recents", async () => {
    const r = await task("launcher", "افتح الساعة", `
      () => ({ action: "home" }),
      () => ({ action: "scroll", direction: "down" }),
      (p) => ({ action: "long_press", id: window.__pick(p, /Clock/) }),
      () => ({ action: "back" }),
      (p) => ({ action: "tap", id: window.__pick(p, /Clock/) || window.__pick(p, /Chrome|Messages/) }),
      () => ({ action: "recents" }),
      () => ({ action: "home" }),
      () => ({ action: "notifications" }),
      () => ({ action: "back" }),
      () => ({ action: "done", message: "تم." })`, { shots: [2, 3] });
    say(r.turns[r.turns.length - 1].prompt.split("# Current screen")[0].split("# Steps done")[1]);
  });
  await phase("contact: fill a form and save", async () => {
    const r = await task("contact", "ضيف كريم في جهات الاتصال", `
      () => ({ action: "open_app", app: "Contacts" }),
      (p) => window.__pick(p, /Allow|سماح/) ? ({ action: "tap", id: window.__pick(p, /Allow/) }) : ({ action: "tap", id: window.__pick(p, /Create|Add/) }),
      (p) => window.__pick(p, /First name/) ? ({ action: "type", id: window.__pick(p, /First name/), text: "كريم" }) : ({ action: "tap", id: window.__pick(p, /Create|Device|Cancel|Skip|Continue/) }),
      (p) => window.__pick(p, /field.*First name.*contains/) ? ({ action: "type", id: window.__pick(p, /field.*Phone/), text: "01012345678" }) : ({ action: "type", id: window.__pick(p, /First name/), text: "كريم" }),
      (p) => window.__pick(p, /field.*Phone.*contains/) ? ({ action: "tap", id: window.__pick(p, /Save/) }) : ({ action: "type", id: window.__pick(p, /field.*Phone/), text: "01012345678" }),
      (p) => window.__pick(p, /Save/) ? ({ action: "tap", id: window.__pick(p, /Save/) }) : ({ action: "done", message: "تم." }),
      () => ({ action: "done", message: "تم." })`, { shots: [4, 5] });
    say("saved contacts:", shTry("content query --uri content://com.android.contacts/data/phones --projection display_name:data1"));
  });
  const sms = `
      () => ({ action: "look" }),
      (p) => ({ say: "يكتب الرسالة", action: "type", id: window.__pick(p, /field/), text: "أنا في الطريق" }),
      (p) => ({ say: "يرسل الرسالة", action: "tap", id: window.__pick(p, /Send/i), confirm: "أرسل هذه الرسالة إلى 5556؟" }),
      () => ({ action: "done", message: "أرسلت الرسالة." })`;
  const sent = () => shTry("content query --uri content://sms/sent --projection address:body");
  const compose = async () => { shTry("am start -a android.intent.action.SENDTO -d sms:5556"); await wait(5000); shot("sms-compose"); };
  await phase("sms: refuse, then approve", async () => {
    await compose(); let r = await task("sms-refuse", "ابعت رسالة إني في الطريق", sms, { approve: false }); expect("refused: nothing sent", !/الطريق/.test(sent()), sent()); expect("asked once", r.confirms === 1);
    r = await task("sms-approve", "ابعت رسالة إني في الطريق", sms); await wait(3000); expect("approved: sent", /الطريق/.test(sent()), sent());
  });
  await phase("stop button", async () => {
    let pressed = false; const r = await task("stop", "افتح الإعدادات", `() => ({ action: "open_app", app: "Settings" }), () => { window.__hold = new Promise((r) => setTimeout(r, 6000)); return { action: "tap", id: 1 }; }`, { onTick: async (s, pg) => { if (!pressed && s.turns >= 2) { pressed = true; await tapElement(pg, ".tmd-task__stop"); } } });
    expect("stopped", /أوقفت المهمة/.test(r.last), r.last);
  });
  await phase("the screen changes before the step runs", async () => {
    const run = async (name, command, wanted) => { let moved = false; const r = await task(name, "افتح الشبكة", `() => ({ action: "open_app", app: "Settings" }), (p) => { window.__hold = new Promise((r) => { window.__release = r; }); return { action: "tap", id: window.__pick(p, /Network/) }; }, () => { window.__hold = null; return { action: "done", message: "تم." }; }`, { onTick: async (s, pg) => { if (!moved && s.turns >= 2) { moved = true; shTry(command); await wait(3000); await pg.eval("window.__release(); 1"); } } }); const log = r.turns[r.turns.length - 1].prompt; expect(name, wanted.test(log), log.slice(log.indexOf("# Steps done"), log.indexOf("# Current screen")) + " front " + front()); };
    await run("another app in front", "am start -n com.google.android.deskclock/com.android.deskclock.DeskClock", /Another app came to the front/);
    await run("same app, other page", "am start -a android.settings.DISPLAY_SETTINGS", /changed or left the screen/);
  });
  await phase("locked phone", async () => { sh("input keyevent 26"); await wait(2500); const r = await task("locked", "افتح الإعدادات", `() => ({ action: "open_app", app: "Settings" })`); expect("reported as locked", /مقفول/.test(r.last), r.last); sh("input keyevent 224"); await wait(1500); shTry("wm dismiss-keyguard"); await wait(1500); });
  await phase("what other apps look like to the model", async () => { for (const [name, app] of [["chrome", "Chrome"], ["youtube", "YouTube"], ["clock", "Clock"], ["maps", "Maps"], ["missing", "واتساب"]]) await task("app-" + name, "افتح " + app, `() => ({ action: "open_app", app: ${JSON.stringify(app)} }), () => ({ action: "done", message: "تم." })`, { limit: 40000 }); });
  say("page errors", page.consoleLines); page.close();
}
