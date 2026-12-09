/* Full interaction smoke test: boots the REAL index.html + app.js in jsdom,
   mocks /api/chat, then drives the real UI (send, mode chips, theme toggle,
   copy, clear) looking for functional breakage and console errors. */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import jsdomPkg from "jsdom";

const { JSDOM, VirtualConsole } = jsdomPkg;

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");

let failures = 0;
let checks = 0;
function check(label, condition, extra) {
  checks += 1;
  if (condition) {
    console.log(`  ok   ${label}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL ${label}${extra ? ` — ${extra}` : ""}`);
}

const errors = [];
const virtualConsole = new VirtualConsole();
["jsdomError", "error"].forEach((kind) => {
  virtualConsole.on(kind, (...args) => {
    const message = args.map((v) => (v?.stack ? v.stack : String(v))).join(" ");
    if (/Not implemented: (HTMLFormElement|window\.open|scrollTo|navigator\.clipboard|document\.execCommand|speechSynthesis|SpeechSynthesis)/.test(message)) return;
    errors.push(message);
  });
});
virtualConsole.on("warn", () => {});
virtualConsole.on("log", () => {});

const html = readFileSync(resolve(root, "index.html"), "utf8");

const dom = new JSDOM(html, {
  url: "https://t-m-d-ai.vercel.app/",
  runScripts: "outside-only",
  pretendToBeVisual: true,
  virtualConsole,
});

const { window } = dom;
const { document } = window;

// ---- fetch mock: /api/chat succeeds after ~20ms ----
let fetchCalls = [];
window.fetch = async (url, opts) => {
  fetchCalls.push({ url: String(url), body: opts?.body ? JSON.parse(opts.body) : null });
  await new Promise((r) => setTimeout(r, 20));
  return {
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      reply: "رد تجريبي من النموذج.",
      model: "openai/gpt-oss-120b",
      provider: "groq",
      usage: { total_tokens: 320 },
    }),
  };
};

// minimal canvas 2D stub
window.HTMLCanvasElement.prototype.getContext = () => ({
  fillRect() {}, clearRect() {}, drawImage() {}, save() {}, restore() {},
  beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
  arc() {}, translate() {}, rotate() {}, scale() {}, createRadialGradient: () => ({ addColorStop() {} }),
  createLinearGradient: () => ({ addColorStop() {} }), setTransform() {},
  measureText: () => ({ width: 10 }), fillText() {}, strokeText() {},
});

// matchMedia stub
window.matchMedia = window.matchMedia || ((q) => ({
  matches: false, media: q, addListener() {}, removeListener() {},
  addEventListener() {}, removeEventListener() {},
}));

// Run the app scripts
const appSrc = readFileSync(resolve(root, "app.js"), "utf8");
try {
  window.eval(appSrc);
} catch (e) {
  check("app.js evaluates", false, e.stack);
}

// let boot finish
await new Promise((r) => setTimeout(r, 50));

// release welcome overlay if present
const skip = document.getElementById("lampSkip") || document.getElementById("lampMobileAction");
skip?.click();
// the reveal animation runs for up to 920ms before the app is un-inert
await new Promise((r) => setTimeout(r, 1200));

const app = document.getElementById("appContainer");
check("app container is interactive", app && !app.inert);

const input = document.getElementById("input");
check("input exists", !!input);

// ---- type & send ----
input.value = "مرحبا";
input.dispatchEvent(new window.Event("input", { bubbles: true }));
await new Promise((r) => setTimeout(r, 10));

const sendBtn = document.getElementById("send");
check("send button enabled", sendBtn && !sendBtn.disabled);
sendBtn.click();

await new Promise((r) => setTimeout(r, 300));

check("fetch called for chat", fetchCalls.some((c) => c.url.includes("/api/chat")), JSON.stringify(fetchCalls.map(c => c.url)));
const chat = document.getElementById("chat");
const messages = chat.querySelectorAll(".message");
check("user + assistant messages rendered", messages.length >= 2, `got ${messages.length}`);
check("assistant reply text present", chat.textContent.includes("رد تجريبي"), chat.textContent.slice(0, 120));
check("token meta shown", /توكن/.test(chat.textContent));

// ---- theme toggle ----
const themeBtn = document.getElementById("themeTopDesktop");
const before = document.documentElement.dataset.theme;
themeBtn.click();
await new Promise((r) => setTimeout(r, 10));
const after = document.documentElement.dataset.theme;
check("theme toggles", before !== after, `${before} -> ${after}`);

// capture bubble background after theme change (computed style is not available
// for css rules in jsdom; assert the class hooks exist instead)
const assistantText = chat.querySelector(".message.assistant .message-text");
check("assistant bubble node exists", !!assistantText);

// toggle back
themeBtn.click();
await new Promise((r) => setTimeout(r, 10));

// ---- mode chip (deep search) ----
const deepBtn = document.querySelector('[data-mode="deep-search"], #modeWheel [data-mode]');
if (deepBtn) {
  deepBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  check("mode chip click does not throw", true);
} else {
  check("mode chip found", false, "no [data-mode] node");
}

// ---- clear chat ----
const clearBtn = document.getElementById("clearChatBtn");
clearBtn.click();
await new Promise((r) => setTimeout(r, 50));
check("clear chat resets messages", chat.querySelectorAll(".message").length === 0);

// ---- send again after clear (state.busy must have been released) ----
input.value = "سؤال ثاني";
input.dispatchEvent(new window.Event("input", { bubbles: true }));
await new Promise((r) => setTimeout(r, 10));
sendBtn.click();
await new Promise((r) => setTimeout(r, 300));
check("second send works after clear", chat.querySelectorAll(".message").length >= 2, `got ${chat.querySelectorAll(".message").length}`);

check("no unexpected runtime errors", errors.length === 0, errors.slice(0, 3).join(" | ").slice(0, 500));

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
