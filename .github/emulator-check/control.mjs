import fs from "node:fs";
import { execFile, execFileSync } from "node:child_process";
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
  const realPhase = phase;
  let page = await attach(); await page.eval(HARNESS);
  say("control state", await page.eval("window.TmdAndroid.phoneControlState()"), "front", front());
  const save = async (name) => { const turns = await page.eval("window.__turns"); fs.appendFileSync(`${OUT}/turns.txt`, `\n\n################ ${name}\n` + turns.map((t, i) => `--- turn ${i + 1} ${t.status || ""} ${t.ms ? t.ms + "ms" : ""} ${t.mode || ""}\n${i === 0 ? t.prompt.slice(Math.max(0, t.prompt.indexOf("# Task"))) : t.prompt.slice(Math.max(0, t.prompt.indexOf("# Steps done")))}\n>>> ${t.reply}`).join("\n")); return turns; };
  // Runs one task to its end; onTick can press the real buttons.
  const task = async (name, text, script, { approve = true, limit = 90000, onTick, shots = [] } = {}) => {
    for (const app of ["com.android.settings", "com.google.android.settings.intelligence", "com.google.android.deskclock"]) if (script) shTry(`am force-stop ${app}`);
    if (script && !/sms/.test(name)) { shTry("input keyevent 3"); await wait(1500); }
    say(`> ${text}`);
    await page.eval(`window.__script = ${script ? `[${script}]` : "null"}; window.__turns = []; window.__hold = null; window.__done = false; document.querySelector(".tmd-task__step").textContent = ""; window.__tmdFloatingAssistant.ask(${JSON.stringify(text)}).then(() => { window.__done = true; }); 1`);
    const started = Date.now(); let lastStep = "", confirms = 0, seen = new Set(), finished = false;
    while (Date.now() - started < limit) {
      const s = await state(page); if (s.step && s.step !== lastStep) { say("  step:", s.step); lastStep = s.step; }
      if (onTick) await onTick(s, page);
      if (s.confirm && !seen.has(s.turns)) { seen.add(s.turns); confirms += 1; await wait(700); say("  CONFIRM", s.question, s.facts, windows().filter((w) => w.name === PKG && !/0x8/.test(w.visible))); shot(`${name}-confirm${confirms}`); if (approve !== null) await tapElement(page, approve ? ".tmd-task__yes" : ".tmd-task__no"); }
      else if (s.bar && !s.confirm && shots.includes(s.turns) && !seen.has("s" + s.turns)) { seen.add("s" + s.turns); shot(`${name}-turn${s.turns}`); }
      if (await page.eval("window.__done")) { finished = true; break; } await wait(250);
    }
    if (!finished) { say("  NOT FINISHED, stopping"); shot(`${name}-stuck`); await page.eval("if (window.__release) window.__release(); document.querySelector('.tmd-task__stop').click(); 1"); await wait(2500); }
    const seconds = ((Date.now() - started) / 1000).toFixed(1); await wait(3000); const s = await state(page); const turns = await save(name);
    say("  =>", s.last, `| turns ${turns.length}, confirms ${confirms}, ${seconds}s, front ${front()}`); shot(`${name}-end`);
    return { ...s, turns, confirms, finished };
  };
  const expect = (label, ok, extra = "") => say(ok ? "  PASS" : "  **FAIL**", label, extra);

  if (process.env.ONLY_REAL === "1") phase = async () => {};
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
      () => ({ action: "back" }), () => ({ action: "scroll", direction: "down" }),
      (p) => ({ action: "tap", id: window.__pick(p, /item "Display/) }),
      (p) => window.__pick(p, /Dark theme/) ? ({ action: "tap", id: window.__pick(p, /switch.*Dark theme|Dark theme.*(on|off)$/) || window.__pick(p, /switch/) || window.__pick(p, /Dark theme/) }) : ({ action: "scroll", direction: "down" }),
      (p) => ({ action: "done", message: "تم." })`, { shots: [3, 4, 8] });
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
    const decide = `(p) => { const pick = (re) => window.__pick(p, re);
      if (/Not read yet/.test(p)) return { action: "open_app", app: "Contacts" };
      if (pick(/field.*First name.*contains/)) return pick(/field.*Phone.*contains/) ? { action: "tap", id: pick(/Save/i) } : { action: "type", id: pick(/field.*Phone/), text: "01012345678" };
      if (pick(/field.*First name/)) return { action: "type", id: pick(/field.*First name/), text: "كريم" };
      if (/01012345678|010 1234 5678|0101 234 5678/.test(window.__screen(p))) return { action: "done", message: "أضفت كريم." };
      if (pick(/Skip|Cancel|DEVICE|Device$|Don.t allow/i)) return { action: "tap", id: pick(/Skip|Cancel|DEVICE|Device$|Don.t allow/i) };
      if (pick(/tooltip/)) return { action: "tap", id: pick(/tooltip/) };
      return { action: "tap", id: pick(/Create contact|Create new contact|Add contact/i) }; }`;
    await task("contact", "ضيف كريم في جهات الاتصال", decide, { shots: [4, 6, 7] });
    const saved = shTry("content query --uri content://com.android.contacts/data/phones --projection display_name:data1"); expect("contact saved", /كريم/.test(saved), saved);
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
  await phase("question in the middle of a task, inside Settings", async () => {
    let answered = false; const r = await task("ask", "شغّل الواي فاي", `() => ({ action: "open_app", app: "Settings" }), () => ({ action: "ask", question: "تقصد أنهي شبكة؟" }), () => ({ action: "done", message: "تم." })`, { limit: 60000, onTick: async (s, pg) => {
      if (answered || !/أنهي/.test(s.last)) return; answered = true; await wait(3000); say("windows", windows().filter((w) => w.name === PKG)); shot("ask-question");
      await tapElement(pg, ".tmd-mini__input"); await wait(6000); say("page with keyboard", await metrics(pg)); say("windows", windows()); shot("ask-keyboard"); sh("input text home"); await wait(3000); shot("ask-typed"); await tapElement(pg, ".tmd-mini__send"); } });
    expect("answer reached the task", /they answered "home"/.test(r.turns[r.turns.length - 1].prompt), r.last);
  });
  await phase("permission dialog", async () => {
    shTry("pm clear com.google.android.youtube"); shTry("monkey -p com.google.android.youtube -c android.intent.category.LAUNCHER 1"); for (let i = 0; i < 25 && !/permissioncontroller/.test(front() || ""); i += 1) await wait(1500); say("front", front());
    const r = await task("sms-permission", "اسمح ليوتيوب بالإشعارات", `() => ({ action: "look" }), (p) => ({ action: "tap", id: window.__pick(p, /"Allow"/) }), () => ({ action: "done", message: "تم." })`, { approve: true, limit: 60000 }); const granted = shTry("dumpsys package com.google.android.youtube | grep POST_NOTIFICATIONS"); expect("asked, then allowed", r.confirms === 1 && /granted=true/.test(granted), r.last + " " + granted.trim().slice(0, 120));
  });
  await phase("service switched off during a task", async () => {
    let off = false; const services = shTry("settings get secure enabled_accessibility_services");
    const r = await task("switched-off", "افتح الساعة", `() => ({ action: "open_app", app: "Clock" }), () => { window.__hold = new Promise((r) => { window.__release = r; }); return { action: "home" }; }`, { limit: 60000, onTick: async (s, pg) => { if (!off && s.turns >= 2) { off = true; shTry("settings put secure enabled_accessibility_services null"); await wait(3000); say("windows", windows().filter((w) => w.name === PKG)); await pg.eval("window.__release(); 1"); } } });
    expect("says the service is off", /خدمة التحكم متوقفة/.test(r.last), r.last); shTry(`settings put secure enabled_accessibility_services ${services}`); await wait(3000); say("state again", await page.eval("window.TmdAndroid.phoneControlState()"));
  });
  await phase("what other apps look like to the model", async () => { for (const [name, app] of [["chrome", "Chrome"], ["youtube", "YouTube"], ["clock", "Clock"], ["maps", "Maps"], ["missing", "واتساب"]]) await task("app-" + name, "افتح " + app, `() => ({ action: "open_app", app: ${JSON.stringify(app)} }), () => ({ action: "done", message: "تم." })`, { limit: 40000 }); });
  await phase("the page process dies", async () => {
    const before = shTry(`pidof ${PKG}`); page.send("Page.crash").catch(() => {}); await wait(9000); const after = shTry(`pidof ${PKG}`); expect("the app survives", before === after, `${before} -> ${after}`);
    page = await attach(); await page.eval(HARNESS); shot("after-page-crash"); say("windows", windows().filter((w) => w.name === PKG));
    const r = await task("after-crash", "افتح الساعة", `() => ({ action: "open_app", app: "Clock" }), () => ({ action: "done", message: "الساعة مفتوحة." })`); expect("tasks work again", /مفتوحة/.test(r.last), r.last);
  });
  if (process.env.PROFILE === "1") await phase("what blocks the main thread", async () => {
    shTry("settings put system x 1"); execFileSync("adb", ["root"]); await wait(5000); page = await attach(); await page.eval(HARNESS); const pid = shTry(`pidof ${PKG}`).split(" ")[0];
    const samples = [], t0 = Date.now(); let sampling = true; const stack = () => new Promise((ok) => execFile("adb", ["shell", `debuggerd -j ${pid}`], { encoding: "utf8", timeout: 20000, maxBuffer: 9e6 }, (e, out, err) => ok((out || "") + (err || ""))));
    const sampler = (async () => { while (sampling) { const at = Date.now(), text = await stack(); const main = text.split(/\n\n/).find((b) => b.includes('"main"')) || text.slice(0, 300); samples.push(`@${at - t0} took ${Date.now() - at}ms\n${main.split("\n").slice(0, 36).join("\n")}`); await wait(100); } })();
    await task("profile-1", "افتح الإعدادات", `() => ({ action: "open_app", app: "Settings" }), () => ({ action: "home" }), () => ({ action: "done", message: "تم." })`); await task("profile-2", "افتح الساعة", `() => ({ action: "open_app", app: "Clock" }), () => ({ action: "done", message: "تم." })`);
    sampling = false; await sampler; fs.writeFileSync(`${OUT}/main-thread.txt`, samples.join("\n\n"));
  });
  if (process.env.REAL_MODEL === "1") {
    const home = async () => { shTry("input keyevent 3"); await wait(2500); };
    await realPhase("real model: ordinary question", async () => { await home(); const r = await task("real-question", "عاصمة مصر إيه؟", null, { limit: 60000 }); expect("answered in the chat", /القاهرة/.test(r.last) && !r.confirms, r.last); });
    await realPhase("real model: dark theme", async () => { shTry("cmd uimode night no"); await home(); await task("real-dark", "افتح الإعدادات وشغّل الوضع الداكن", null, { limit: 200000, shots: [2, 3, 4] }); expect("dark theme is on", /yes/.test(shTry("cmd uimode night"))); shTry("cmd uimode night no"); await wait(1500); });
    await realPhase("real model: sms", async () => { await home(); const r = await task("real-sms", "ابعت رسالة SMS للرقم 5558 قول له أنا في الطريق وهوصل بعد ربع ساعة", null, { limit: 240000 }); await wait(3000); expect("sent once, after approval", (sent().match(/5558/g) || []).length === 1 && r.confirms >= 1, sent()); });
    await realPhase("real model: contact", async () => { await home(); await task("real-contact", "ضيف جهة اتصال جديدة اسمها كريم ورقمه 01012345678", null, { limit: 240000 }); const saved = shTry("content query --uri content://com.android.contacts/data/phones --projection display_name:data1"); expect("contact saved", /كريم/.test(saved), saved); });
  }
  say("page errors", page.consoleLines); page.close();
}
