/* App boot regression test.

   Loads the REAL index.html and the REAL app.js inside jsdom and asserts that
   the interface always comes up — even when the environment is hostile:

     * no canvas 2D context (StarfieldEngine used to throw during init and
       abort everything after it: no event handlers, no textarea wiring, a
       page that looked alive but was completely frozen);
     * the welcome overlay is released after clicking "skip";
     * the composer is wired (Enter reaches the send handler).

   Rasterisation, layout and network are stubbed — everything else executes
   the shipped code paths.

   Run with:  npm i --no-save jsdom && node tests/browser/app-boot.browser.mjs
   (not part of `npm test`, which stays dependency-free)
   */

import { readFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import jsdomPkg from "jsdom";

const require = createRequire(import.meta.url);
const letterLock = require("../../dedication-lock.js");

const { JSDOM, VirtualConsole, requestInterceptor } = jsdomPkg;

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const noCanvas = process.env.NO_CANVAS === "1";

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
const notes = [];
const virtualConsole = new VirtualConsole();
["jsdomError", "error", "warn", "log"].forEach((kind) => {
  virtualConsole.on(kind, (...args) => {
    const message = args.map((value) => (value?.stack ? value.stack : String(value))).join(" ");
    // Informational output (app logs, expected jsdom limitations) is kept
    // aside so it can be asserted on without counting as a failure.
    if (kind === "log" || kind === "warn") {
      console.log(`  [${kind}]`, message.split("\n")[0].slice(0, 160));
      notes.push(`${kind}: ${message}`);
      return;
    }
    if (kind === "jsdomError" && /Could not load (script|link)/.test(message)) return; // CDN stubbed out
    errors.push(`${kind}: ${message}`);
  });
});

const interceptor = requestInterceptor((request) => {
  const url = new URL(request.url);
  if (url.hostname === "localhost") {
    try {
      return new Response(readFileSync(join(root, url.pathname)), { status: 200 });
    } catch {
      return new Response("not found", { status: 404 });
    }
  }
  return new Response("", { status: 204 }); // external CDN: never reached
});

const makeCtx = (canvas) =>
  new Proxy(
    {
      canvas,
      createRadialGradient: () => ({ addColorStop() {} }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createPattern: () => ({}),
      measureText: () => ({ width: 0 }),
      getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
      putImageData() {},
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return () => undefined;
      },
      set() {
        return true;
      },
    }
  );

// A throwaway code and payload keep the real family letter out of the test.
const testLetter = {
  title: "إلى عيلتي",
  members: [{ name: "بابا", paragraphs: ["كلام عائلي خاص."] }]
};
const testPayload = await letterLock.encryptLetter(testLetter, "family-passphrase", { iterations: 100000 });
const soulTestPayload = await letterLock.encryptLetter({ title: "إلى روح الروح", members: [{ name: "رسالة خاصة", paragraphs: ["رسالة اختبار للخزنة الثانية."] }] }, "soul-passphrase", { iterations: 100000 });

const html = readFileSync(resolve(root, "index.html"), "utf8").replace(
  '<script src="/app.js"></script>',
  '<script src="http://localhost/app.js"></script>'
);

const dom = new JSDOM(html, {
  url: "http://localhost/",
  runScripts: "dangerously",
  resources: { interceptors: [interceptor] },
  pretendToBeVisual: true,
  virtualConsole,
  beforeParse(window) {
    // jsdom ships no canvas: either emulate a working one, or reproduce the
    // broken-browser case the boot sequence must survive.
    // jsdom has no Web Crypto; the real browser implementation is used so the
    // shipped unlock path (PBKDF2 + AES-GCM) really runs.
    if (!window.crypto || !window.crypto.subtle) {
      try {
        Object.defineProperty(window, "crypto", { value: globalThis.crypto, configurable: true });
      } catch (_) {
        // If the property is locked, the unlock check below reports it.
      }
    }
    window.HTMLCanvasElement.prototype.getContext = noCanvas
      ? function () {
          return null;
        }
      : function () {
          return makeCtx(this);
        };
    window.HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,";
    // jsdom ships no matchMedia / observers; a real browser has them.
    window.matchMedia = (query) => ({
      media: query,
      matches: false,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    });
    class FakeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    window.ResizeObserver = window.ResizeObserver || FakeObserver;
    window.IntersectionObserver = window.IntersectionObserver || FakeObserver;
    window.scrollTo = () => {};
    // The letter is a static encrypted file; serve a fixture payload so the
    // real client-side decrypt path runs end to end.
    window.fetch = async (url) => {
      if (String(url).includes("/soul-dedication.enc.json")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => soulTestPayload
        };
      }
      if (String(url).includes("/dedication-letter.enc.json")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => testPayload
        };
      }
      // Every other endpoint (chat, settings…) answers with a harmless error
      // so no promise rejects outside the app's own error handling.
      return {
        ok: false,
        status: 500,
        headers: { get: () => null },
        json: async () => ({ ok: false, error: "stubbed in boot test" })
      };
    };
    window.addEventListener("error", (event) => errors.push(`window.error: ${event.error?.stack || event.message}`));
    window.addEventListener("unhandledrejection", (event) => errors.push(`unhandledrejection: ${event.reason?.stack || event.reason}`));
  },
});

const { window } = dom;
const doc = window.document;

const sleep = (ms) => new Promise((resolve_) => setTimeout(resolve_, ms));

console.log(`app boot (${noCanvas ? "no 2D context" : "normal canvas"})`);

await sleep(2000);

const intro = doc.getElementById("countdownExperience");
const input = doc.getElementById("input");

check("app reports itself as booted", window.__TMD_APP_BOOTED__ === true);
check("no boot step failed", !errors.some((error) => error.includes("boot step")), errors.filter((e) => e.includes("boot step")).join(" | "));
check("no unexpected runtime error", errors.length === 0, errors.map((e) => e.split("\n")[0]).join(" | "));
check("welcome overlay is NOT forced on first visit (instant open)", intro && intro.hidden === true);
check("app container is not made inert on first visit", doc.getElementById("appContainer")?.inert === false);
check("landing is immediately visible on first visit", doc.getElementById("premiumLanding")?.hidden === false);
check("inline loading pill cleans itself up after boot", !doc.getElementById("tmdBootLoader") || doc.getElementById("tmdBootLoader").classList.contains("is-done"));

// The optional journey still opens explicitly via the landing replay button
// and never traps the visitor when skipped.
doc.getElementById("landingReplay")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
await sleep(150);
check("clicking landing replay opens the prologue on demand", intro?.hidden === false);
check("prologue makes surfaces inert only while it runs", doc.getElementById("appContainer")?.inert === true);
doc.getElementById("countdownSkip")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
await sleep(1400);
check("clicking skip releases the welcome overlay", intro?.hidden === true);
check("app container is interactive again", doc.getElementById("appContainer")?.inert === false);

// Open the assistant from the new landing page.
doc.getElementById("premiumInput").value = "فكرة جديدة";
doc.getElementById("premiumCompose").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
check("landing composer carries the question to the assistant", input.value === "فكرة جديدة");
check("landing opens the assistant", doc.getElementById("premiumLanding")?.hidden === true && doc.getElementById("appContainer")?.hidden === false);

// The composer must be wired: typing keeps the value, Enter reaches sendMessage.
check("composer textarea exists", Boolean(input));
if (input) {
  input.value = "مرحبا";
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  check("typing reaches the textarea", input.value === "مرحبا");
  check("send button is enabled for a non-empty message", doc.getElementById("send")?.disabled === false);

  const before = notes.length;
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await sleep(300);
  const reachedSendHandler = notes.slice(before).some((entry) => /Message Error|sendMessage|fetch/i.test(entry));
  check("Enter reaches the send handler", reachedSendHandler, notes.slice(before).map((e) => e.split("\n")[0]).join(" | "));
}

// The page-level overlays must be real siblings of the app, not children of a
// closed dialog: a missing </div> once nested the whole welcome screen, the
// toast and every modal inside the hidden family-letter backdrop.
check("welcome overlay sits at body level", intro?.parentElement === doc.body);
check("toast sits at body level", doc.getElementById("toast")?.parentElement === doc.body);
check("developer modal sits at body level", doc.getElementById("developerModalBackdrop")?.parentElement === doc.body);
check("Seedance studio sits at body level", doc.getElementById("seedanceStudioBackdrop")?.parentElement === doc.body);
check("eraser studio sits at body level", doc.getElementById("eraserStudioBackdrop")?.parentElement === doc.body);

// Open the private letter and unlock it end to end.
const settingsBackdrop = doc.getElementById("modalBackdrop");
const dedicationTrigger = doc.getElementById("dedicationTrigger");
const dedicationBackdrop = doc.getElementById("dedicationModalBackdrop");
const dedicationGate = doc.getElementById("dedicationGate");
const dedicationLetter = doc.getElementById("dedicationLetter");
const dedicationPassword = doc.getElementById("dedicationPassword");
const dedicationForm = doc.getElementById("dedicationPasswordForm");

settingsBackdrop?.classList.remove("hidden");
const holdEvent = new window.Event("pointerdown", { bubbles: true, cancelable: true });
Object.defineProperties(holdEvent, {
  pointerId: { value: 1 },
  isPrimary: { value: true },
  pointerType: { value: "touch" },
  button: { value: 0 }
});
dedicationTrigger?.dispatchEvent(holdEvent);
await sleep(1200);
check("holding the designer card opens the letter gate", dedicationBackdrop?.classList.contains("hidden") === false);
check("the gate is visible before unlocking", dedicationGate?.hidden === false && dedicationLetter?.hidden === true);

if (dedicationPassword && dedicationForm) {
  dedicationPassword.value = "not-the-code";
  dedicationForm.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(1200);
  check("a wrong code keeps the gate closed", dedicationLetter?.hidden === true);
  check("a wrong code is reported", doc.getElementById("dedicationPasswordError")?.textContent.includes("مش مظبوط") === true);

  dedicationPassword.value = "family-passphrase";
  dedicationForm.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(1200);
  check("a correct passphrase opens the letter", dedicationLetter?.hidden === false && dedicationGate?.hidden === true);
  check("the letter keeps its backdrop open", dedicationBackdrop?.classList.contains("hidden") === false);
  check("the returned copy is rendered", doc.getElementById("dedicationMessage")?.textContent.includes("كلام عائلي خاص."));
  check("the letter is no longer marked hidden by class", !dedicationLetter?.classList.contains("hidden"));

  const soulTrigger = doc.getElementById("soulVaultTrigger");
  const soulHoldEvent = new window.Event("pointerdown", { bubbles: true, cancelable: true });
  Object.defineProperties(soulHoldEvent, {
    pointerId: { value: 2 }, isPrimary: { value: true }, pointerType: { value: "touch" }, button: { value: 0 }
  });
  soulTrigger?.dispatchEvent(soulHoldEvent);
  await sleep(1200);
  check("holding the final Yaseen Amr signature opens the second vault gate", dedicationGate?.hidden === false && doc.getElementById("dedicationGateTitle")?.textContent === "خزنة سرية");
  dedicationPassword.value = "soul-passphrase";
  dedicationForm.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(1200);
  check("the second vault decrypts its own separate letter", dedicationLetter?.hidden === false && doc.getElementById("dedicationTitle")?.textContent === "إلى روح الروح");
}

console.log(`\n${checks - failures}/${checks} checks passed${failures ? ` — ${failures} FAILED` : ""}`);
process.exit(failures ? 1 : 0);
