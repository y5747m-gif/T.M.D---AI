import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import WebSocket from "ws";
export const OUT = process.env.OUT, ROOT = process.env.ROOT, PKG = "ai.tmd.assistant";
const t0 = Date.now(); const lines = [];
export const say = (...a) => { const l = `[${((Date.now() - t0) / 1000).toFixed(1)}] ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "); console.log(l); lines.push(l); fs.writeFileSync(`${OUT}/log.txt`, lines.join("\n") + "\n"); };
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 9e7, timeout: 90000 }).trim();
export const sh = (cmd) => adb("shell", cmd);
export const shTry = (cmd) => { const r = spawnSync("adb", ["shell", cmd], { encoding: "utf8", timeout: 60000 }); return (r.stdout + r.stderr).trim(); };
let shots = 0;
export function shot(name) {
  const png = execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 9e7 });
  const file = `${OUT}/${String((shots += 1)).padStart(2, "0")}-${name}`;
  fs.writeFileSync(`${file}.png`, png);
  spawnSync("convert", [`${file}.png`, "-resize", "540x", "-quality", "82", `${file}.jpg`]); fs.rmSync(`${file}.png`, { force: true });
}
export async function attach() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const pid = sh(`pidof ${PKG}`).split(" ")[0];
      spawnSync("adb", ["forward", "--remove-all"]);
      adb("forward", "tcp:9222", `localabstract:webview_devtools_remote_${pid}`);
      const pages = await (await fetch("http://127.0.0.1:9222/json/list")).json();
      const page = pages.find((p) => p.url.includes("assistant.html"));
      if (page) return await connect(page.webSocketDebuggerUrl);
    } catch { /* not ready yet */ }
    await wait(1000);
  }
  throw new Error("the WebView never became reachable");
}
async function connect(url) {
  const ws = new WebSocket(url, { perMessageDeflate: false }); let n = 0; const open = new Map(), failures = new Map(); const consoleLines = [];
  await new Promise((ok, no) => { ws.once("open", ok); ws.once("error", no); });
  ws.on("message", (m) => { const d = JSON.parse(m); if (d.id && open.has(d.id)) { open.get(d.id)(d); open.delete(d.id); } if (d.method === "Runtime.exceptionThrown") consoleLines.push("EXCEPTION " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text)); if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") consoleLines.push("console.error " + d.params.args.map((x) => x.value || x.description).join(" ")); });
  ws.on("close", (code) => { say("devtools connection closed", code); for (const no of failures.values()) no(new Error("devtools connection closed")); failures.clear(); });
  const send = (method, params = {}) => new Promise((ok, no) => { n += 1; const id = n; const timer = setTimeout(() => no(new Error("no answer to " + method + " " + String(params.expression).slice(0, 80))), 90000); const done = (fn) => (v) => { clearTimeout(timer); failures.delete(id); fn(v); }; open.set(id, done(ok)); failures.set(id, done(no)); if (ws.readyState !== 1) return no(new Error("devtools connection is not open")); ws.send(JSON.stringify({ id, method, params })); });
  await send("Runtime.enable");
  return { consoleLines, send, close: () => ws.close(), async eval(code) { const r = await send("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; } };
}
export const install = (file) => say("install", file.split("/").pop(), adb("install", "-r", file).split("\n").pop());
export async function launch() { sh(`am start -n ${PKG}/.MainActivity`); await wait(2500); return attach(); }
// The overlay windows as the window manager placed them (pixels).
export const windows = () => { const dump = sh("dumpsys window windows"); const list = []; for (const part of dump.split(/\n\s*Window #/).slice(1)) { if (!part.slice(0, 200).includes(PKG) && !/InputMethod/.test(part.slice(0, 160))) continue; const frame = part.match(/ frame=\[(\d+),(\d+)\]\[(\d+),(\d+)\]/) || part.match(/mFrame=\[(\d+),(\d+)\]\[(\d+),(\d+)\]/); const visible = (part.match(/mViewVisibility=0x\d|isOnScreen=\w+|isVisible=\w+/g) || []).join(" "); list.push({ name: part.slice(0, 140).split("\n")[0].replace(/^\d+ Window\{\w+ u\d+ /, "").replace("}:", ""), frame: frame && frame.slice(1).map(Number), visible }); } return list; };
export const metrics = (page) => page.eval(`(() => { const r = (s) => { const n = document.querySelector(s); if (!n) return null; const b = n.getBoundingClientRect(); return { top: Math.round(b.top), h: Math.round(b.height), bottom: Math.round(b.bottom) }; }; const body = document.querySelector(".tmd-mini__body"); return { dpr: devicePixelRatio, screen: [screen.width, screen.height], viewport: [innerWidth, innerHeight], chat: r(".tmd-mini__body"), chatContent: body.scrollHeight, fromBottom: Math.round(body.scrollHeight - body.scrollTop - body.clientHeight), composer: r(".tmd-composer-dock"), task: r(".tmd-task") }; })()`);
