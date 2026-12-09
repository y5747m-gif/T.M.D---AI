"use strict";

/*
 * Regression tests for the light-theme readability bug:
 * the "glass skin" dark backgrounds used to cover the chat bubbles in BOTH
 * themes, which rendered assistant replies as dark text on a dark card in
 * light mode (unreadable), and left the copy/listen actions nearly invisible.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

/*
 * Naive but effective check: extract the declarations of every rule whose
 * selector list matches `selectorRe`, and report the declared values for
 * `property`. Later rules override earlier ones with equal specificity, so
 * the last match wins (enough for this stylesheet's flat structure).
 */
function declaredValues(css, selectorRe, property) {
  const values = [];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = ruleRe.exec(css))) {
    const selectors = match[1].replace(/\/\*[\s\S]*?\*\//g, "");
    if (!selectorRe.test(selectors)) continue;
    const declRe = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "g");
    let decl;
    while ((decl = declRe.exec(match[2]))) {
      values.push(decl[1].trim());
    }
  }
  return values;
}

test("light theme overrides the dark glass chat bubbles", () => {
  const css = readRepoFile("style.css");

  // There must be an explicit light-theme rule for each bubble.
  assert.match(
    css,
    /:root\[data-theme="light"\]\s+\.message\.assistant\s+\.message-text/,
    "missing light override for the assistant bubble"
  );
  assert.match(
    css,
    /:root\[data-theme="light"\]\s+\.message\.user\s+\.message-text/,
    "missing light override for the user bubble"
  );

  // The assistant bubble in light theme must declare a light background —
  // never the dark glass one.
  const assistantLightBg = declaredValues(
    css,
    /:root\[data-theme="light"\]\s+\.message\.assistant\s+\.message-text/,
    "background"
  );
  assert.ok(assistantLightBg.length > 0, "light assistant bubble declares no background");
  for (const value of assistantLightBg) {
    assert.doesNotMatch(value, /rgba\(\s*16\s*,\s*12\s*,\s*36/, "light bubble keeps the dark glass background");
    assert.match(value, /255\s*,\s*255\s*,\s*255/, "light bubble background is not light");
  }

  // The user bubble keeps the purple gradient but must force white text.
  const userLightColor = declaredValues(
    css,
    /:root\[data-theme="light"\]\s+\.message\.user\s+\.message-text\s*(?:,|$)/,
    "color"
  );
  assert.ok(userLightColor.includes("#fff") || userLightColor.includes("#ffffff"), "user bubble text is not white in light theme");
});

test("message action buttons stay legible in both themes", () => {
  const css = readRepoFile("style.css");

  const buttonColor = declaredValues(css, /\.msg-action-btn\b/, "color");
  assert.ok(buttonColor.length > 0);
  assert.ok(
    buttonColor.some((value) => /--color-muted|--color-text/.test(value)),
    "msg-action-btn should use --color-muted/--color-text, not the faint --color-subtle"
  );

  const actionsOpacity = declaredValues(css, /\.message-actions\b/, "opacity");
  const lastOpacity = Number(actionsOpacity[actionsOpacity.length - 1]);
  assert.ok(lastOpacity >= 0.8, `message actions opacity too faint: ${lastOpacity}`);
});

test("light theme covers the remaining dark glass panels", () => {
  const css = readRepoFile("style.css");
  for (const selector of [
    /\.new-chat-btn/,
    /\.circle-button/,
    /\.footer-btn:hover/,
    /\.history-item:hover/,
  ]) {
    const re = new RegExp(`:root\\[data-theme="light"\\][^{]*${selector.source}`);
    assert.match(css, re, `missing light override for ${selector}`);
  }
  // The +/attach button must not swallow the send button's gradient.
  assert.match(css, /\.circle-button:not\(\.send-button\)/);
});

test("mobile screens get a cheaper backdrop blur", () => {
  const css = readRepoFile("style.css");
  const mediaRe = /@media \(max-width: 720px\)\s*\{([\s\S]*?)\n\}/;
  const match = css.match(mediaRe);
  assert.ok(match, "no small-screen media query found");
  assert.match(match[1], /backdrop-filter:\s*blur\(10px\)/);
});

test("copy buttons use the resilient clipboard helper", () => {
  const app = readRepoFile("app.js");
  assert.match(app, /async function copyTextToClipboard/);
  assert.match(app, /document\.execCommand\("copy"\)/);
  assert.match(app, /copyTextToClipboard\(message\.content\)/);
  assert.match(app, /copyTextToClipboard\(pre\.innerText \|\| pre\.textContent\)/);
  // The raw, unguarded clipboard call must be gone from the message actions.
  assert.doesNotMatch(app, /await navigator\.clipboard\.writeText\(message\.content\)/);
});
