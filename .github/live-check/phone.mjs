// Temporary: the published APKs on an emulator, against the published server. Removed when done.
import { spawnSync } from "node:child_process"; import fs from "node:fs";
import { OUT, PKG, say, wait, sh, shTry, shot, attach, install, launch, windows } from "./lib.mjs";
const SITE = process.env.SITE; // the APKs as downloaded from the website
const phase = async (name, run) => { say(`\n##### ${name} (pid ${shTry(`pidof ${PKG}`)})`); try { await run(); } catch (e) { say("PHASE FAILED", name, String(e && e.stack || e).slice(0, 900)); try { shot("failed-" + name.replace(/\W+/g, "-")); } catch { /* no screen */ } } };
const expect = (label, ok, extra = "") => say(ok ? "  PASS" : "  **FAIL**", label, extra);
const allow = () => { shTry(`appops set ${PKG} SYSTEM_ALERT_WINDOW allow`); shTry(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); };
const tapElement = async (page, selector) => { const r = await page.eval(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [(b.left + b.width / 2) * devicePixelRatio, (b.top + b.height / 2) * devicePixelRatio]; })()`); const w = windows().filter((x) => x.frame && x.name === PKG).sort((a, b) => (a.frame[3] - a.frame[1]) - (b.frame[3] - b.frame[1]))[0]; sh(`input tap ${Math.round(w.frame[0] + r[0])} ${Math.round(w.frame[1] + r[1])}`); };
const HARNESS = `(() => { window.__realFetch = window.__realFetch || window.fetch.bind(window); window.__turns = [];
  window.fetch = async (url, options) => { const body = JSON.parse(options.body), started = Date.now(); const response = await window.__realFetch(url, options); const text = await response.clone().text(); window.__turns.push({ prompt: body.messages[body.messages.length - 1].content, reply: text.slice(0, 1500), status: response.status, ms: Date.now() - started, at: started, mode: body.mode || "chat" }); return response; }; return 1; })()`;
const front = () => (sh("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -2").match(/ ([\w.]+)\/[\w.$]+/) || [])[1];
const state = (page) => page.eval(`(() => { const v = (s) => { const n = document.querySelector(s); return !!n && n.offsetHeight > 0; }; const s = window.__tmdFloatingAssistant.state; const last = s.messages[s.messages.length - 1] || {}; return { step: document.querySelector(".tmd-task__step").textContent, confirm: v(".tmd-task__ask"), question: document.querySelector(".tmd-task__question").textContent, facts: [...document.querySelectorAll(".tmd-task__facts div")].map((d) => d.textContent), turns: window.__turns.length, last: last.role + ": " + last.content }; })()`);

shTry("settings put secure show_ime_with_hard_keyboard 1"); shTry("svc power stayon true");
await phase("saved chats survive the update", async () => {
  const QUESTION = "فاكر خطة المذاكرة؟";
  const look = (page) => page.eval(`({ stored: (localStorage.getItem("tmd_float_chat") || "").includes(${JSON.stringify(QUESTION)}), shown: [...document.querySelectorAll(".tmd-mini__body .tmd-msg")].some((n) => n.textContent.includes(${JSON.stringify(QUESTION)})), phoneButton: !!document.querySelector("[data-el=phoneBtn]") })`);
  install("/tmp/old.apk"); allow(); let page = await launch(); await wait(1500);
  await page.eval(`window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, reply: "أيوه، ابدأ بالرياضيات." }) }); window.tmdAndroidOpenDock(); 1`); await wait(1500);
  await page.eval(`window.__tmdFloatingAssistant.ask(${JSON.stringify(QUESTION)})`); await wait(15000); say("2.0.0", await look(page)); page.close();
  for (const file of ["TMD-AI.apk", "TMD-AI-Control.apk"]) {
    install(`${SITE}/${file}`); await wait(1500); say(file, shTry(`dumpsys package ${PKG} | grep versionName`)); page = await launch(); await wait(2500); const s = await look(page); expect(`${file} over the previous one: chat kept`, s.stored && s.shown, s); await wait(8000); page.close();
  }
});

spawnSync("adb", ["root"]); await wait(5000); shTry("setprop persist.sys.locale ar-EG"); spawnSync("adb", ["reboot"]); await wait(20000);
for (let i = 0; i < 80 && shTry("getprop sys.boot_completed") !== "1"; i += 1) await wait(3000);
await wait(60000); shTry("settings put secure show_ime_with_hard_keyboard 1"); shTry("svc power stayon true"); say("locale", shTry("getprop persist.sys.locale"), "android", sh("getprop ro.build.version.release"));

for (let attempt = 1; attempt <= 3 && !/PhoneControlService/.test(shTry("settings get secure enabled_accessibility_services")); attempt += 1) await phase("turn phone control on", async () => {
  install(`${SITE}/TMD-AI-Control.apk`); await wait(1500); allow(); const page = await launch(); await wait(1000); say("control state before", await page.eval("window.TmdAndroid.phoneControlState()"));
  await page.eval("window.tmdAndroidOpenDock(); 1"); await wait(1500); await page.eval("document.querySelector('[data-el=phoneBtn]').click(); 1"); await wait(3000); shot("consent");
  const dump = () => { shTry("uiautomator dump /sdcard/u.xml"); return shTry("cat /sdcard/u.xml"); };
  const tapText = (re) => { const xml = dump(); const node = [...xml.matchAll(/<node [^>]*>/g)].map((m) => m[0]).find((n) => re.test((n.match(/ text=(?:"([^"]*)"|'([^']*)')/) || []).slice(1).join("")) || re.test((n.match(/content-desc="([^"]*)"/) || [])[1] || "")); if (!node) { say("not found", String(re), [...xml.matchAll(/ text="([^"]+)"/g)].map((m) => m[1]).slice(0, 40)); return false; } const b = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number); sh(`input tap ${(b[0] + b[2]) / 2} ${(b[1] + b[3]) / 2}`); return true; };
  say("agree", tapText(/موافق، افتح/)); await wait(3500); let found = false; for (let i = 0; i < 4 && !found; i += 1) { found = tapText(/تحكم آسو/); if (!found) { sh("input swipe 540 1700 540 700 300"); await wait(1200); } }
  say("service row", found); await wait(2500); say("switch", tapText(/^Use |استخدام/)); await wait(2500); say("allow", tapText(/^Allow$|^السماح$|^سماح$/)); await wait(2500);
  say("enabled services", shTry("settings get secure enabled_accessibility_services")); for (let i = 0; i < 3; i += 1) { sh("input keyevent 4"); await wait(1500); } await wait(1000); shot("control-on"); page.close();
});

const page = await attach(); await page.eval(HARNESS); say("control state", await page.eval("window.TmdAndroid.phoneControlState()"));
const task = async (name, text, limit = 600000) => {
  shTry("input keyevent 3"); await wait(2500); say(`> ${text}`);
  await page.eval(`window.__turns = []; window.__done = false; document.querySelector(".tmd-task__step").textContent = ""; window.__tmdFloatingAssistant.ask(${JSON.stringify(text)}).then(() => { window.__done = true; }); 1`);
  const started = Date.now(); let lastStep = "", confirms = 0, waited = 0, finished = false; const seen = new Set();
  while (Date.now() - started < limit) {
    const s = await state(page);
    if (s.step && s.step !== lastStep) { if (/وصلنا لحد/.test(s.step)) { waited += 1; if (!/وصلنا لحد/.test(lastStep)) { say("  QUOTA WAIT:", s.step); shot(`${name}-quota`); } } else say("  step:", s.step); lastStep = s.step; }
    if (s.confirm && !seen.has(s.turns)) { seen.add(s.turns); confirms += 1; await wait(1200); say("  CONFIRM", s.question, s.facts); shot(`${name}-confirm${confirms}`); await tapElement(page, ".tmd-task__yes"); }
    if (await page.eval("window.__done")) { finished = true; break; } await wait(250);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1); if (!finished) { say("  NOT FINISHED, stopping"); shot(`${name}-stuck`); await page.eval("document.querySelector('.tmd-task__stop').click(); 1"); await wait(2500); }
  await wait(3000); const s = await state(page); const turns = await page.eval("window.__turns");
  fs.appendFileSync(`${OUT}/turns.txt`, `\n\n################ ${name}\n` + turns.map((t, i) => `--- turn ${i + 1} HTTP ${t.status} ${t.ms}ms ${t.mode} at +${((t.at - turns[0].at) / 1000).toFixed(1)}s\n${t.prompt.slice(Math.max(0, t.prompt.indexOf(i === 0 ? "# Task" : "# Steps done")))}\n>>> ${t.reply}`).join("\n"));
  const info = turns.map((t) => { try { const d = JSON.parse(t.reply); return `${t.status}/${t.mode}/${String(d.model || "").replace("openai/", "")}/${d.usage ? (d.usage.total_tokens || JSON.stringify(d.usage)) : ""}`; } catch { return `${t.status}/${t.mode}/unparsed`; } });
  say("  =>", s.last, `| requests ${turns.length}, approvals ${confirms}, ${seconds}s of which ~${waited}s waiting for the quota, front ${front()}`); say("  requests:", info); shot(`${name}-end`);
  return { ...s, turns, confirms, finished };
};
const sent = () => shTry("content query --uri content://sms/sent --projection address:body");
await phase("sms", async () => { const r = await task("sms", "ابعت رسالة SMS للرقم 5558 قول له أنا في الطريق وهوصل بعد ربع ساعة"); await wait(3000); expect("sent once, after approval", (sent().match(/5558/g) || []).length === 1 && r.confirms >= 1, sent()); });
await phase("dark theme", async () => { shTry("cmd uimode night no"); await wait(1500); await task("dark", "افتح الإعدادات وشغّل الوضع الداكن"); expect("dark theme is on", /yes/.test(shTry("cmd uimode night")), shTry("cmd uimode night")); });
say("page errors", page.consoleLines); page.close(); process.exit(0);
