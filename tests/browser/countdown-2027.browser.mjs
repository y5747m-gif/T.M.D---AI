/* Runtime smoke test for the 2027 prologue.

   Loads the real index.html + app.js + countdown-2027.js in jsdom, confirms it
   does NOT open on load, clicks the explicit replay button, and checks that the
   cinematic overlay takes over, builds its 19-node timeline, and releases the app when skipped. Canvas rasterisation is stubbed;
   everything else runs the shipped code paths.

   Run with: npm run test:browser:countdown
*/

import { readFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import jsdomPkg from "jsdom";

const { JSDOM, VirtualConsole, requestInterceptor } = jsdomPkg;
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
virtualConsole.on("jsdomError", (...args) => {
  const message = args.map((value) => (value?.stack ? value.stack : String(value))).join(" ");
  if (/Could not load (script|link)/.test(message)) return;
  errors.push(message);
});
virtualConsole.on("error", (...args) => errors.push(args.map(String).join(" ")));
virtualConsole.on("warn", () => {});
virtualConsole.on("log", () => {});

const interceptor = requestInterceptor((request) => {
  const url = new URL(request.url);
  if (url.hostname === "localhost") {
    try {
      return new Response(readFileSync(join(root, url.pathname)), { status: 200 });
    } catch {
      return new Response("not found", { status: 404 });
    }
  }
  return new Response("", { status: 204 });
});

const html = readFileSync(resolve(root, "index.html"), "utf8");
const dom = new JSDOM(html, {
  url: "http://localhost/",
  runScripts: "dangerously",
  resources: { interceptors: [interceptor] },
  pretendToBeVisual: true,
  virtualConsole
});

const { window } = dom;
const { document } = window;

window.HTMLCanvasElement.prototype.getContext = () => new Proxy(
  {
    canvas: null,
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({}),
    measureText: () => ({ width: 0 }),
    getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
    putImageData() {},
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    fill() {},
    arc() {},
    translate() {},
    rotate() {},
    scale() {}
  },
  {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => undefined;
    },
    set() { return true; }
  }
);

window.matchMedia = window.matchMedia || ((query) => ({
  matches: false,
  media: query,
  addListener() {},
  removeListener() {}
}));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// لا يفتح العدّ التنازلي تلقائيًا على أول زيارة (فتح فوري للموقع)؛ ننتظر إقلاع
// التطبيق ثم نفتحه عمدًا عبر زر الرحلة في صفحة الهبوط.
await wait(700);

const overlay = document.getElementById("countdownExperience");
const app = document.getElementById("appContainer");
const skip = document.getElementById("countdownSkip");
const replay = document.getElementById("replayCountdownBtn");
const nodes = document.getElementById("countdownNodes");
const year = document.getElementById("countdownYear");

check("countdown does not force itself open on first visit", overlay.hidden === true);
check("page is immediately usable on first visit", app.inert === false);

document.getElementById("landingReplay")?.click();
for (let i = 0; i < 60; i += 1) {
  if (overlay && !overlay.hidden) break;
  await wait(50);
}

check("countdown opens on explicit replay click", overlay.hidden === false);
check("countdown starts in journey phase", overlay.dataset.phase === "journey");
check("year is in the 2009–2027 range", Number(year.textContent) >= 2009 && Number(year.textContent) <= 2027);
check("timeline has one node per year", nodes.children.length === 19);
check("app stays inert during the prologue", app.inert === true);
const initialYear = Number(year.textContent);
await wait(1100);
check("counter advances and reports the remaining years", Number(year.textContent) > initialYear && Number(document.getElementById("countdownRemaining").textContent) === 2027 - Number(year.textContent));

skip.click();
await wait(750);

check("skip hides the countdown overlay", overlay.hidden === true);
check("skip releases the app", app.inert === false);

replay.click();
await wait(120);
check("replay reopens the prologue", overlay.hidden === false);
check("replay makes the app inert again", app.inert === true);
skip.click();
await wait(750);
check("replay skip closes the prologue", overlay.hidden === true);
check("replay skip restores the app", app.inert === false);
check("no unexpected runtime errors", errors.length === 0, errors.slice(0, 3).join(" | "));

window.close();
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
