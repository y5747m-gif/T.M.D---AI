import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
const browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--no-first-run", "--enable-speech-dispatcher"] });
const context = await browser.newContext({ permissions: ["microphone"], viewport: { width: 1280, height: 720 }, serviceWorkers: "block" });
const page = await context.newPage();
const sent = [], out = [];
page.on("pageerror", (e) => out.push(`PAGE ERROR ${e.message}`));
await page.route("**/api/chat", async (r) => {
  const m = r.request().postDataJSON().messages.at(-1).content; sent.push(typeof m === "string" ? m : JSON.stringify(m));
  await new Promise((d) => setTimeout(d, 600));
  await r.fulfill({ json: { ok: true, reply: "العاصمة هي **القاهرة**. إن أردت المزيد فقل يلا يا آسو وسأكمل.", model: "openai/gpt-oss-120b", provider: "groq" } });
});
await page.addInitScript(() => {
  window.heard = []; const S = window.webkitSpeechRecognition; const start = S.prototype.start;
  S.prototype.start = function () { this.addEventListener("result", (e) => { const x = e.results[e.results.length - 1]; if (x.isFinal) window.heard.push([...x].map((a) => a.transcript).join(" | ")); }); this.addEventListener("error", (e) => window.heard.push("E:" + e.error)); return start.call(this); };
});
await page.goto("http://localhost:3111/");
await page.waitForTimeout(2500);
await page.evaluate(() => document.querySelector("[data-open-app]").click());
await page.waitForTimeout(1500);
const view = () => page.evaluate(() => ({ ...window.AsoVoice.view(), door: document.querySelector(".idle-shutter")?.dataset.state }));
const until = async (test, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await view(); if (test(v)) return ((Date.now() - t) / 1000).toFixed(1) + "s"; await page.waitForTimeout(100); } return `TIMEOUT ${JSON.stringify(await view())}`; };
const play = (n) => execFileSync("paplay", ["--device=virt", `/tmp/say/${n}.wav`]);
const step = async (name, run) => { const before = sent.length; await page.evaluate(() => { window.heard.length = 0; }); let r; try { r = await run(); } catch (e) { r = "FAIL " + e.message; } out.push(`${name}\n    ${r}\n    sent: ${JSON.stringify(sent.slice(before))}\n    heard: ${JSON.stringify(await page.evaluate(() => window.heard))}\n    now: ${JSON.stringify(await view())}`); };
const isWake = (v) => v.phase === "wake" && v.ready;

await step("1 turn the phrase on", async () => { await page.click("#wakeQuickHint"); await page.click("#voiceConsentYes"); return "waiting after " + await until(isWake); });
await step("voices", async () => page.evaluate(async () => { speechSynthesis.getVoices(); await new Promise((d) => setTimeout(d, 1500)); const v = speechSynthesis.getVoices(); return v.length + " voices, arabic: " + v.filter((x) => x.lang.startsWith("ar")).map((x) => x.name + " " + x.lang).slice(0, 3); }));
await step("3 question, spoken reply, no answer to itself (a2)", async () => { play("a2"); const a = await until((v) => v.phase === "thinking"); const b = await until((v) => v.phase === "speaking"); const c = await until((v) => v.phase === "listening" && v.ready, 30000); await page.waitForTimeout(3000); return `thinking ${a}, speaking ${b}, listening again ${c}`; });
await step("4 cut in while it speaks", async () => { play("c1"); const a = await until((v) => v.phase === "speaking"); await page.waitForTimeout(700); await page.click("#voiceAction"); const b = await until((v) => v.phase === "listening" && v.ready); return `speaking ${a}, listening ${b}, still speaking: ${await page.evaluate(() => speechSynthesis.speaking)}`; });
await step("5 message read aloud with the phrase in it", async () => { await page.click("#voiceClose"); await until(isWake); await page.evaluate(() => { const u = new SpeechSynthesisUtterance("إن أردت المزيد فقل يلا يا آسو وسأكمل"); u.lang = "ar"; speechSynthesis.speak(u); }); await page.waitForTimeout(7000); return ""; });
await step("6 talk", async () => { await page.click("#talkButton"); return await until((v) => v.ready); });
await step("12 english Okay Aso (e1)", async () => { await until((v) => v.phase === "listening"); await page.click("#voiceClose"); await until(isWake); play("e1"); return "listening after " + await until((v) => v.phase === "listening", 6000); });
await step("13 the button, phrase on (c1)", async () => { if ((await view()).phase !== "wake") await page.click("#voiceClose"); await until(isWake); await page.click("#talkButton"); const ready = await until((v) => v.phase === "listening" && v.ready); const n = sent.length; play("c1"); return `ready ${ready}, asked after ` + await until(() => sent.length > n); });
await step("14 phrase off closes the microphone", async () => { await until((v) => v.phase === "listening"); await page.click("#voiceClose"); await until(isWake); await page.click("#wakeQuickHint"); play("a1"); await page.waitForTimeout(2500); return ""; });
await step("15 the button, phrase off (c1)", async () => { await page.click("#talkButton"); await until((v) => v.ready); const n = sent.length; play("c1"); return "asked after " + await until(() => sent.length > n); });
console.log(out.join("\n"));
for (let i = 0; i < out.length; i += 4) console.log(`::notice title=page ${i}::${out.slice(i, i + 4).join("\n").replace(/%/g, "%25").replace(/\n/g, "%0A")}`);
await browser.close();
