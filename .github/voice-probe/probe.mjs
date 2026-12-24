import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
const lines = JSON.parse(readFileSync(new URL("./lines.json", import.meta.url)));
const server = createServer((_, r) => { r.setHeader("Content-Type", "text/html; charset=utf-8"); r.end("<!doctype html><title>probe</title>"); }).listen(8099);
const browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--use-fake-ui-for-media-stream", "--no-first-run"] });
const context = await browser.newContext({ permissions: ["microphone"], baseURL: "http://localhost:8099" });
const page = await context.newPage();
await page.goto("http://localhost:8099/");
const out = [];
for (const lang of process.argv.slice(2)) {
  for (const [name, text] of Object.entries(lines)) {
    await page.evaluate((lang) => {
      window.log = []; const t0 = performance.now();
      const r = window.r = new webkitSpeechRecognition();
      r.lang = lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 4;
      const at = () => ((performance.now() - t0) / 1000).toFixed(1);
      r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) { const x = e.results[i]; window.log.push([at(), x.isFinal ? "F" : "i", ...[...x].map((a) => a.transcript + (x.isFinal ? `(${a.confidence.toFixed(2)})` : ""))]); } };
      r.onerror = (e) => window.log.push([at(), "E", e.error, e.message]);
      return new Promise((done) => { r.onstart = done; r.start(); setTimeout(done, 4000); });
    }, lang);
    await page.waitForTimeout(500);
    execFileSync("paplay", ["--device=virt", `/tmp/say/${name}.wav`]);
    await page.waitForTimeout(3000);
    const log = await page.evaluate(() => { window.r.abort(); return window.log; });
    const finals = log.filter((x) => x[1] !== "i").map((x) => `${x[0]}s ${x.slice(1).join(" | ")}`);
    const interim = [...new Set(log.filter((x) => x[1] === "i").map((x) => x[2]))];
    out.push(`[${lang}] ${text}\n    final: ${finals.join(" // ")}\n    interim: ${interim.join(" > ")}`);
    await page.waitForTimeout(400);
  }
}
const say = (title, body) => console.log(`::notice title=${title}::${body.replace(/%/g, "%25").replace(/\r/g, "").replace(/\n/g, "%0A")}`);
say(`probe ${process.argv.slice(2)}`, out.join("\n").slice(0, 60000));
console.log(out.join("\n"));
await browser.close(); server.close();
