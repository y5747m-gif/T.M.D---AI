import { spawnSync } from "node:child_process";
import { OUT, ROOT, PKG, say, wait, adb, sh, shTry, shot, attach, install, launch, windows, metrics } from "./lib.mjs";
const phase = async (name, run) => { if (process.env.ONLY_REAL === "1" && /reported problem|installs over/.test(name)) return; say(`\n##### ${name} (pid ${shTry(`pidof ${PKG}`)})`); try { await run(); } catch (e) { say("PHASE FAILED", name, String(e && e.stack || e).slice(0, 900)); try { shot("failed-" + name.replace(/\W+/g, "-")); } catch { /* no screen */ } } };
const REPLY = "أهلًا بيك! دي نقطة البداية اللي أنصحك بيها:\n\n1. رتّب المهام حسب الأولوية.\n2. ابدأ بالأصعب وانت مركز.\n3. خد راحة كل ٤٥ دقيقة.\n\nلو حابب أعمل لك جدول كامل للأسبوع قولي مواعيدك وأنا أظبطه معاك خطوة بخطوة.";
const stubChat = (page) => page.eval(`window.__realFetch = window.__realFetch || window.fetch.bind(window); window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, reply: ${JSON.stringify(REPLY)} }) }); 1`);
const pid = () => shTry(`pidof ${PKG}`);
const report = async (page, label) => { say(label, "page:", await metrics(page)); say(label, "windows:", windows()); };
const tapElement = async (page, selector) => { const r = await page.eval(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [(b.left + b.width / 2) * devicePixelRatio, (b.top + b.height / 2) * devicePixelRatio]; })()`); const w = windows().filter((x) => x.frame && x.name === PKG).sort((a, b) => (a.frame[3] - a.frame[1]) - (b.frame[3] - b.frame[1]))[0]; const x = Math.round(w.frame[0] + r[0]), y = Math.round(w.frame[1] + r[1]); sh(`input tap ${x} ${y}`); return [x, y]; };

shTry("settings put secure show_ime_with_hard_keyboard 1"); shTry("settings put global window_animation_scale 1"); shTry("svc power stayon true");
if (process.env.ONLY_REAL === "1") { spawnSync("adb", ["root"]); await wait(5000); shTry("setprop persist.sys.locale ar-EG"); spawnSync("adb", ["reboot"]); await wait(20000); for (let i = 0; i < 80 && shTry("getprop sys.boot_completed") !== "1"; i += 1) await wait(3000); await wait(15000); shTry("settings put secure show_ime_with_hard_keyboard 1"); shTry("svc power stayon true"); }
say("locale", shTry("getprop persist.sys.locale")); say("device", sh("getprop ro.build.version.release"), sh("wm size"), sh("wm density"));
say("launcher apps", shTry("cmd package query-activities -a android.intent.action.MAIN -c android.intent.category.LAUNCHER --brief | grep /").split("\n").map((x) => x.trim()));

await phase("old app (main): the reported problem", async () => {
  install("/tmp/old.apk"); shTry(`appops set ${PKG} SYSTEM_ALERT_WINDOW allow`); shTry(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
  shTry("am start -n com.google.android.deskclock/com.android.deskclock.DeskClock"); await wait(5000);
  const page = await launch(); await wait(1500); shot("old-bubble");
  await stubChat(page); await page.eval("window.tmdAndroidOpenDock(); 1"); await wait(1500);
  await page.eval(`(async () => { const a = window.__tmdFloatingAssistant; await a.ask("ساعدني أنظم يومي"); await a.ask("طيب ابدأ منين النهاردة؟"); })()`); await wait(3500);
  await report(page, "old"); shot("old-chat"); page.close();
});

await phase("new app installs over the old one", async () => {
  install(`${ROOT}/TMD-AI.apk`); await wait(1500);
  const page = await launch(); await wait(1500);
  await stubChat(page); await page.eval("window.__tmdFloatingAssistant.state.messages.length = 0; document.querySelector('.tmd-mini__body').innerHTML = ''; window.tmdAndroidOpenDock(); 1"); await wait(1500);
  await report(page, "empty"); shot("new-empty");
  await page.eval(`window.__tmdFloatingAssistant.ask("ساعدني أنظم يومي")`); await wait(3500); await report(page, "one answer"); shot("new-one");
  await page.eval(`window.__tmdFloatingAssistant.ask("طيب ابدأ منين النهاردة؟")`); await wait(3500); await report(page, "two answers"); shot("new-two");
  say("tap input", await tapElement(page, ".tmd-mini__input")); await wait(6000); await report(page, "keyboard"); shot("new-keyboard");
  sh("input text hello"); await wait(3000); await report(page, "typing"); shot("new-typing"); say("typed", await page.eval("document.querySelector('.tmd-mini__input').value"));
  sh("input keyevent 4"); await wait(4000); await report(page, "after back"); shot("new-after-back");
  shTry("settings put system accelerometer_rotation 0"); shTry("settings put system user_rotation 1"); await wait(8000); await report(page, "landscape"); shot("new-landscape"); await tapElement(page, ".tmd-mini__input"); await wait(6000); await report(page, "landscape keyboard"); shot("new-landscape-keyboard"); sh("input keyevent 4"); await wait(3000);
  shTry("settings put system user_rotation 0"); await wait(8000); await report(page, "portrait again"); shot("new-portrait-again");
  shTry("wm size 720x1280"); shTry("wm density 320"); await wait(4000); const small = await attach(); await small.eval("window.tmdAndroidOpenDock(); 1"); await wait(1500); await report(small, "small phone"); shot("new-small");
  await tapElement(small, ".tmd-mini__input"); await wait(6000); await report(small, "small keyboard"); shot("new-small-keyboard");
  shTry("wm size reset"); shTry("wm density reset"); shTry("settings put system font_scale 1.3"); await wait(4000); const big = await attach(); await big.eval("window.tmdAndroidOpenDock(); 1"); await wait(1500); await report(big, "large font"); shot("new-large-font");
  shTry("settings put system font_scale 1.0"); say("page errors", page.consoleLines); page.close(); small.close(); big.close();
});

await wait(process.env.ONLY_REAL === "1" ? 45000 : 5000);
for (let attempt = 1; attempt <= 3 && !/PhoneControlService/.test(shTry("settings get secure enabled_accessibility_services")); attempt += 1) await phase("consent sheet", async () => {
  install(`${ROOT}/TMD-AI-Control.apk`); await wait(1500); shTry(`appops set ${PKG} SYSTEM_ALERT_WINDOW allow`); shTry(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
  const page = await launch(); await wait(1000); say("control state before", await page.eval("window.TmdAndroid.phoneControlState()"));
  await page.eval("window.tmdAndroidOpenDock(); 1"); await wait(1500); shot("control-off");
  await page.eval("document.querySelector('[data-el=phoneBtn]').click(); 1"); await wait(3000); shot("consent"); say("windows", windows());
  const dump = () => { shTry("uiautomator dump /sdcard/u.xml"); return shTry("cat /sdcard/u.xml"); };
  const tapText = (re) => { const xml = dump(); const node = [...xml.matchAll(/<node [^>]*>/g)].map((m) => m[0]).find((n) => re.test((n.match(/ text=(?:"([^"]*)"|'([^']*)')/) || []).slice(1).join("")) || re.test((n.match(/content-desc="([^"]*)"/) || [])[1] || "")); if (!node) { say("not found", String(re), [...xml.matchAll(/ text="([^"]+)"/g)].map((m) => m[1]).slice(0, 40)); return false; } const b = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number); sh(`input tap ${(b[0] + b[2]) / 2} ${(b[1] + b[3]) / 2}`); return true; };
  say("agree", tapText(/موافق، افتح/)); await wait(3500); shot("accessibility-settings"); say("windows in settings", windows());
  let found = false; for (let i = 0; i < 4 && !found; i += 1) { found = tapText(/تحكم آسو/); if (!found) { sh("input swipe 540 1700 540 700 300"); await wait(1200); } }
  say("service row", found); await wait(2500); shot("service-page");
  say("switch", tapText(/^Use |استخدام/)); await wait(2500); shot("service-warning"); say("allow", tapText(/^Allow$|^السماح$|^سماح$/)); await wait(2500); shot("service-enabled");
  say("enabled services", shTry("settings get secure enabled_accessibility_services"));
  sh("input keyevent 4"); await wait(1500); sh("input keyevent 4"); await wait(1500); sh("input keyevent 4"); await wait(2500); shot("back-in-chat");
  say("control state after", await page.eval("window.TmdAndroid.phoneControlState()"), await page.eval("window.__tmdFloatingAssistant.state.messages.slice(-1)[0]")); say("windows", windows()); page.close();
});
await phase("phone control", async () => { const { controlChecks } = await import("./control.mjs"); await controlChecks({ phase, tapElement }); });
