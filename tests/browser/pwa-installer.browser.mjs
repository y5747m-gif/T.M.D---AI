/* PWA installer regression test.

   Loads the REAL index.html and the REAL pwa.js inside jsdom and asserts that
   the installation message is not a decorative banner — it really installs:

     * a synthetic `beforeinstallprompt` arms the install buttons;
     * the interactive sheet opens with per-device steps, progress and actions;
     * the primary action drives the REAL deferred prompt to completion and
       celebrates the install with the success state;
     * the copy-link fallback actually copies the app URL;
     * iOS gets its own share-sheet instructions;
     * Escape closes the sheet and "ليس الآن" persists the dismissal;
     * assistant.html's install CTA opens the real installer (no dead alert).

   Run with:  npm i --no-save jsdom && node tests/browser/pwa-installer.browser.mjs
   (not part of `npm test`, which stays dependency-free)
   */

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
["jsdomError", "error", "warn", "log"].forEach((kind) => {
  virtualConsole.on(kind, (...args) => {
    const message = args.map((value) => (value?.stack ? value.stack : String(value))).join(" ");
    if (kind === "log" || kind === "warn") return;
    if (kind === "jsdomError" && /Could not load (script|link)/.test(message)) return;
    errors.push(`${kind}: ${message}`);
  });
});

const pwaSource = readFileSync(resolve(root, "pwa.js"), "utf8");
const rawHtml = readFileSync(resolve(root, "index.html"), "utf8");

// The harness executes pwa.js explicitly; strip every <script> so index.html's
// own inline/external scripts (app.js, CDN fonts) never run here.
const html = rawHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function boot({ userAgent, clipboard } = {}) {
  const dom = new JSDOM(html, {
    url: "https://example.com/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole
  });
  const { window } = dom;
  const { document } = window;

  if (userAgent) {
    Object.defineProperty(window.navigator, "userAgent", { value: userAgent, configurable: true });
  }
  if (clipboard) {
    Object.defineProperty(window.navigator, "clipboard", { value: clipboard, configurable: true });
  }
  window.HTMLElement.prototype.scrollIntoView = () => {};

  window.eval(pwaSource);
  return { dom, window, document };
}

function fireBeforeInstallPrompt(window) {
  const calls = { prompted: 0, outcome: "accepted" };
  const event = new window.Event("beforeinstallprompt");
  event.prompt = () => {
    calls.prompted += 1;
    return Promise.resolve();
  };
  event.userChoice = Promise.resolve({ outcome: calls.outcome });
  window.dispatchEvent(event);
  return calls;
}

const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
const IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

/* ---- Scenario A: Android + native prompt → 1-tap install + success state ---- */
{
  console.log("\nA. Android: 1-tap install calls the native prompt immediately");
  const { window, document } = boot({ userAgent: ANDROID_UA });

  const installBtn = document.getElementById("installAppBtn");
  check("install buttons are visible from boot", installBtn && installBtn.hidden === false);

  const calls = fireBeforeInstallPrompt(window);
  check("beforeinstallprompt arms a direct install", installBtn.title.includes("تثبيت Aso AI"));
  installBtn.click();
  await sleep(30);

  check("one click calls the native install prompt without an intermediate sheet", calls.prompted === 1, `prompted=${calls.prompted}`);
  check("landing install button is bound too", document.getElementById("installLandingBtn") !== null);
  check("the install is persisted", window.localStorage.getItem("tmd_pwa_installed") === "1");
  check("install buttons disappear once installed", installBtn.hidden === true);

  window.close();
}

/* ---- Scenario A2: guide sheet also drives the real prompt + success state ---- */
{
  console.log("\nA2. Guide sheet primary CTA still drives the real prompt");
  const { window, document } = boot({ userAgent: ANDROID_UA });

  const calls = fireBeforeInstallPrompt(window);
  window.TMDAI_PWA.openGuide();
  await sleep(20);

  const sheet = document.getElementById("pwaInstallSheet");
  check("opening the guide shows the sheet", sheet && sheet.hidden === false);
  check("the sheet shows a device hero mockup", Boolean(sheet.querySelector(".pwa-phone__icon img")));
  check("the sheet badges the platform", sheet.querySelector("[data-pwa-platform-badge]")?.textContent.includes("Android"));
  check("the sheet renders 3 interactive steps", sheet.querySelectorAll(".pwa-step").length === 3);
  check("the primary action is a real install CTA", sheet.querySelector("[data-pwa-action-label]")?.textContent === "تثبيت الآن");
  check("Android guide offers the direct local APK too", sheet.querySelector("[data-pwa-apk-wrap]")?.style.display === "block");

  const firstToggle = sheet.querySelector(".pwa-step__toggle");
  firstToggle.click();
  check("steps can be checked off", sheet.querySelector(".pwa-step").classList.contains("is-done"));
  check("progress counts the checked step", sheet.querySelector("[data-pwa-progress-label]")?.textContent === "الخطوة 1 من 3");

  sheet.querySelector("[data-pwa-action]").click();
  await sleep(30);

  check("the sheet primary action calls the deferred prompt for real", calls.prompted === 1, `prompted=${calls.prompted}`);
  const success = sheet.querySelector("[data-pwa-success]");
  check("an accepted install flips the sheet to its success state", success && success.hidden === false);
  check("the success state celebrates in Arabic", success.querySelector("h3")?.textContent.includes("تم التثبيت بنجاح"));
  check("the install is persisted", window.localStorage.getItem("tmd_pwa_installed") === "1");

  success.querySelector(".pwa-success__done").click();
  check("the success button closes the sheet", sheet.hidden === true);

  window.close();
}

/* ---- Scenario A3: landing hero chip installs in one tap ---- */
{
  console.log("\nA3. Landing hero install chip: visible on landing, 1-tap native install");
  const { window, document } = boot({ userAgent: ANDROID_UA });
  const chip = document.getElementById("installLandingBtn");
  check("landing hero chip is visible on landing from boot", chip && chip.hidden === false);

  const calls = fireBeforeInstallPrompt(window);
  chip.click();
  await sleep(30);

  check("clicking landing chip calls native install prompt in one tap", calls.prompted === 1, `prompted=${calls.prompted}`);
  check("landing chip hides after install", chip.hidden === true);

  window.close();
}

/* ---- Scenario B: desktop without prompt → copy-link + keyboard handling ---- */
{
  console.log("\nB. Desktop: fallback actions really copy and close");
  const copied = [];
  const { window, document } = boot({
    userAgent: DESKTOP_UA,
    clipboard: { writeText: async (text) => { copied.push(text); } }
  });

  const installBtn = document.getElementById("installAppBtn");
  check("install buttons show even before Chrome fires beforeinstallprompt", installBtn.hidden === false);
  installBtn.click();
  await sleep(30);

  const sheet = document.getElementById("pwaInstallSheet");
  check("the sheet opens on desktop too", sheet.hidden === false);
  check("the sheet badges desktop", sheet.querySelector("[data-pwa-platform-badge]")?.textContent.includes("سطح المكتب"));
  check("without a prompt the primary action becomes copy", sheet.querySelector("[data-pwa-action-label]")?.textContent === "نسخ الرابط");

  sheet.querySelector("[data-pwa-action]").click();
  await sleep(30);
  check("the copy action copies the app URL for real", copied.length === 1 && /^https:\/\/example\.com\//.test(copied[0]), `copied=${JSON.stringify(copied)}`);

  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  check("Escape closes the sheet", sheet.hidden === true);

  const dismiss = document.getElementById("dismissInstallWelcomeBtn");
  dismiss.click();
  check("«ليس الآن» persists the dismissal", window.localStorage.getItem("tmd_pwa_notice_dismissed") === "1");
  check("the welcome promo hides after dismissal", document.getElementById("pwaInstallWelcome").hidden === true);

  window.close();
}

/* ---- Scenario C: iOS gets the share-sheet instructions ---- */
{
  console.log("\nC. iOS: tailored share-sheet guide");
  const { window, document } = boot({ userAgent: IOS_UA });

  const installBtn = document.getElementById("installAppBtn");
  installBtn.click();
  await sleep(30);

  const sheet = document.getElementById("pwaInstallSheet");
  check("the sheet badges iPhone/iPad", sheet.querySelector("[data-pwa-platform-badge]")?.textContent.includes("iPhone / iPad"));
  check("the iOS guide mentions the Safari share button", sheet.textContent.includes("زر المشاركة في Safari"));
  check("the iOS primary action starts the guide", sheet.querySelector("[data-pwa-action-label]")?.textContent === "ابدأ التعليمات");

  sheet.querySelector("[data-pwa-action]").click();
  check("starting the guide highlights the steps", sheet.querySelector("[data-pwa-steps]").classList.contains("is-pulsing"));

  window.close();
}

/* ---- Scenario D: assistant.html's CTA opens the real installer ---- */
{
  console.log("\nD. assistant.html: «تثبيت سريع على الهاتف» is wired to the real installer");
  // Keep assistant.html's inline scripts (they wire the CTA) but drop external
  // <script src> tags — pwa.js is eval'ed explicitly below.
  const assistantHtml = readFileSync(resolve(root, "assistant.html"), "utf8")
    .replace(/<script\b[^>]*\bsrc=[^>]*>\s*<\/script>/gi, "")
    .replace(/<script\b[^>]*\bsrc=[^>]*\/>/gi, "");

  const dom = new JSDOM(assistantHtml, {
    url: "https://example.com/assistant.html",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      // jsdom has no fetch; assistant.html HEAD-checks the optional APK link.
      window.fetch = async () => ({ ok: false, status: 404 });
    }
  });
  const { window } = dom;
  const { document } = window;
  Object.defineProperty(window.navigator, "userAgent", { value: ANDROID_UA, configurable: true });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.eval(pwaSource);

  const apkBtn = document.getElementById("downloadApkBtn");
  check("assistant.html APK button downloads /TMD-AI.apk directly", apkBtn?.getAttribute("href") === "/TMD-AI.apk" && apkBtn.getAttribute("download") === "TMD-AI.apk");
  check("assistant.html never links to the site's GitHub", !readFileSync(resolve(root, "assistant.html"), "utf8").includes("github.com"));
  check("pwa.js exposes a public installer hook", typeof window.TMDAI_PWA?.open === "function");
  check("assistant.html has no stray #installAppBtn to click", document.getElementById("installAppBtn") === null);

  document.getElementById("installPwaDirectBtn").click();
  await sleep(30);

  const sheet = document.getElementById("pwaInstallSheet");
  check("the assistant CTA opens the interactive install sheet", sheet && sheet.hidden === false);
  check("the sheet renders its steps on assistant.html too", sheet.querySelectorAll(".pwa-step").length === 3);

  window.close();
}

if (errors.length) {
  console.log("\nUnexpected runtime errors:");
  for (const line of errors) console.log("   ", line.split("\n")[0].slice(0, 200));
  failures += errors.length;
}

console.log(`\n${checks - failures}/${checks} checks passed${failures ? ` — ${failures} FAILED` : ""}`);
process.exit(failures ? 1 : 0);
