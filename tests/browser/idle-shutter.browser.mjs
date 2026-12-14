/* Idle shutter browser-ish test: boots the REAL idle-shutter.js in jsdom and
   drives the real pointer flow — the shutter closes after the applied 10s
   timeout, follows the finger upward (site revealed) and downward (site
   hidden again), and settles open/closed depending on where the drag ends. */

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
    errors.push(args.map((v) => (v?.stack ? v.stack : String(v))).join(" "));
  });
});
virtualConsole.on("warn", () => {});
virtualConsole.on("log", () => {});

const dom = new JSDOM(
  `<!doctype html><html lang="ar" dir="rtl"><body>
     <select id="idleShutterTimeout">
       <option value="10000">بعد 10 ثوانٍ</option>
       <option value="0">إيقاف</option>
     </select>
   </body></html>`,
  { url: "https://t-m-d-ai.vercel.app/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole }
);
const { window } = dom;
const { document } = window;
window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
const viewportHeight = window.innerHeight;

// Deterministic clock: performance.now follows the fake timeline.
let fakeNow = 0;
Object.defineProperty(window.performance, "now", { value: () => fakeNow, configurable: true });

// Collapse timers so the test runs fast: door animations (< 1s) and the idle
// countdown (>= 1s) can be compressed independently.
const realSetTimeout = window.setTimeout.bind(window);
let collapseAnim = true; // door animations (<1s) are always collapsed after boot
let collapseIdle = false;
window.setTimeout = (fn, delay, ...rest) => {
  let d = delay;
  if (collapseIdle && delay >= 1000) d = 15;
  else if (collapseAnim && delay < 1000) d = 15;
  return realSetTimeout(fn, d, ...rest);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const triggerInactivity = async () => {
  collapseIdle = true;
  document.dispatchEvent(new window.Event("keydown"));
  await sleep(110);
  collapseIdle = false;
};
const finishAnimation = () => sleep(60);

window.eval(readFileSync(resolve(root, "idle-shutter.js"), "utf8"));

const shutter = document.querySelector(".idle-shutter");
check("shutter is created", !!shutter);
const door = () => shutter.querySelector(".idle-shutter__door");
check("door element exists", !!door());
check("default timeout applied and selected", document.getElementById("idleShutterTimeout").value === "10000");
check("starts hidden with the site visible", shutter.hidden === true && shutter.dataset.state === "open");

const pointer = (type, opts) => new window.PointerEvent(type, {
  bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, ...opts,
});
// jsdom serialises translate3d(0, -70%, 0) as translate3d(0px, -70%, 0px).
const coveredOf = () => {
  const match = /translate3d\([^,]+,\s*(-?[\d.]+)%,\s*[^)]+\)/.exec(door().style.transform || "");
  if (!match) return null;
  return Math.min(1, Math.max(0, 1 + Number(match[1]) / 100));
};

// 1. The applied default is 10 seconds of inactivity.
let capturedDelay = null;
const captureTimer = window.setTimeout;
window.setTimeout = (fn, delay, ...rest) => {
  if (delay >= 1000 && capturedDelay === null) capturedDelay = delay;
  return captureTimer(fn, delay, ...rest);
};
document.dispatchEvent(new window.Event("keydown"));
window.setTimeout = captureTimer;
check("idle countdown uses the 10 second default", capturedDelay === 10000, String(capturedDelay));
check("still open right after activity", shutter.hidden === true && shutter.dataset.state === "open");

// 2. Closes on inactivity; the curtain ends fully lowered.
await triggerInactivity();
await finishAnimation();
check("shutter closes after inactivity", shutter.hidden === false && shutter.dataset.state === "closed", shutter.dataset.state);
check("curtain is fully lowered", coveredOf() === 1, String(coveredOf()));

// 3. Dragging upward follows the finger and reveals the site; dragging down
//    again lowers the door back — one-to-one with the finger.
door().dispatchEvent(pointer("pointerdown", { clientY: viewportHeight }));
check("grab puts the shutter in dragging state", shutter.dataset.state === "dragging", shutter.dataset.state);
fakeNow += 16;
window.dispatchEvent(pointer("pointermove", { clientY: viewportHeight - viewportHeight * 0.3 }));
check("door rose with the finger (30%)", Math.abs(coveredOf() - 0.7) < 0.01, String(coveredOf()));
check("shutter is still closing the view while half raised", shutter.hidden === false, shutter.dataset.state);
fakeNow += 16;
window.dispatchEvent(pointer("pointermove", { clientY: viewportHeight - viewportHeight * 0.2 }));
check("moving back down lowers the door again", Math.abs(coveredOf() - 0.8) < 0.01, String(coveredOf()));

// Releasing above the open threshold snaps it open and hides the shutter.
fakeNow += 16;
window.dispatchEvent(pointer("pointermove", { clientY: viewportHeight - viewportHeight * 0.8 }));
fakeNow += 16;
window.dispatchEvent(pointer("pointerup", { clientY: viewportHeight - viewportHeight * 0.8 }));
check("release at 20% covered settles open", shutter.dataset.state === "opening", shutter.dataset.state);
await finishAnimation();
check("shutter hides once fully raised", shutter.hidden === true && shutter.dataset.state === "open", `${shutter.dataset.state} hidden=${shutter.hidden}`);
check("door ends fully raised", coveredOf() === 0, String(coveredOf()));

// 4. A fast upward flick opens even from a small lift.
await triggerInactivity();
await finishAnimation();
check("closed again after inactivity", shutter.dataset.state === "closed", shutter.dataset.state);
door().dispatchEvent(pointer("pointerdown", { clientY: viewportHeight }));
fakeNow += 10;
window.dispatchEvent(pointer("pointermove", { clientY: viewportHeight - 140 }));
fakeNow += 10;
window.dispatchEvent(pointer("pointerup", { clientY: viewportHeight - 140 }));
check("fast upward flick opens even from a small lift", shutter.dataset.state === "opening", shutter.dataset.state);
await finishAnimation();
check("flick leaves the shutter open and hidden", shutter.dataset.state === "open" && shutter.hidden === true, `${shutter.dataset.state} hidden=${shutter.hidden}`);

// 5. Pulling downward from the closed state keeps it covering.
await triggerInactivity();
await finishAnimation();
check("closed before downward drag", shutter.dataset.state === "closed", shutter.dataset.state);
door().dispatchEvent(pointer("pointerdown", { clientY: 100 }));
fakeNow += 16;
window.dispatchEvent(pointer("pointermove", { clientY: 100 + viewportHeight * 0.15 }));
check("pulling down from closed keeps it fully covering", coveredOf() === 1, String(coveredOf()));
fakeNow += 16;
window.dispatchEvent(pointer("pointerup", { clientY: 100 + viewportHeight * 0.15 }));
check("release after downward drag settles closed", shutter.dataset.state === "closing", shutter.dataset.state);
await finishAnimation();
check("shutter remains closed", shutter.dataset.state === "closed" && coveredOf() === 1, `${shutter.dataset.state} / ${coveredOf()}`);

// 6. A plain tap on the closed door (or its prompt) opens it. A real drag
//    suppresses the click that the browser fires right after pointerup, so
//    only a later, genuine tap counts.
await sleep(450);
door().dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
check("tap opens the closed shutter", shutter.dataset.state === "opening", shutter.dataset.state);
await finishAnimation();
check("tap leaves the site visible", shutter.dataset.state === "open" && shutter.hidden === true);
// A click fired immediately after a drag must NOT reopen the door.
await triggerInactivity();
await finishAnimation();
door().dispatchEvent(pointer("pointerdown", { clientY: viewportHeight }));
fakeNow += 500; // slow drag: 30px over half a second, not a flick
window.dispatchEvent(pointer("pointermove", { clientY: viewportHeight - 30 }));
fakeNow += 100;
window.dispatchEvent(pointer("pointerup", { clientY: viewportHeight - 30 }));
await sleep(30);
door().dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
check("the click trailing a drag is ignored", ["closing", "closed"].includes(shutter.dataset.state), shutter.dataset.state);
await finishAnimation();
check("shutter settled closed after the drag", shutter.dataset.state === "closed", shutter.dataset.state);
await sleep(450);
door().dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
check("a later genuine tap opens it", shutter.dataset.state === "opening", shutter.dataset.state);
await finishAnimation();
check("genuine tap leaves the site visible", shutter.dataset.state === "open" && shutter.hidden === true);

// 7. Turning the shutter off from settings stops it closing; the choice sticks.
const select = document.getElementById("idleShutterTimeout");
select.value = "0";
select.dispatchEvent(new window.Event("change", { bubbles: true }));
await triggerInactivity();
check("timeout 0 keeps the site visible", shutter.dataset.state === "open" && shutter.hidden === true);
check("choice is persisted", window.localStorage.getItem("tmd_idle_shutter_timeout_v1") === "0");

// 8. A saved choice of 30s is restored instead of the 10s default.
const dom2 = new JSDOM(
  `<!doctype html><html lang="ar" dir="rtl"><body>
     <select id="idleShutterTimeout">
       <option value="10000">بعد 10 ثوانٍ</option>
       <option value="30000">بعد 30 ثانية</option>
       <option value="0">إيقاف</option>
     </select>
   </body></html>`,
  { url: "https://t-m-d-ai.vercel.app/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole }
);
dom2.window.localStorage.setItem("tmd_idle_shutter_timeout_v1", "30000");
dom2.window.eval(readFileSync(resolve(root, "idle-shutter.js"), "utf8"));
check("saved longer timeout is restored and selectable", dom2.window.document.getElementById("idleShutterTimeout").value === "30000");

check("no runtime errors", errors.length === 0, errors.join(" | "));

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures > 0 ? 1 : 0);
