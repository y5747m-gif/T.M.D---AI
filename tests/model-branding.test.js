const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");

const modelOptions = [
  ["openai/gpt-oss-120b", "Aso the Researcher"],
  ["MiniMax-M3", "Aso the Developer"],
  ["openai/gpt-oss-20b", "Aso the Swift"],
  ["qwen/qwen3.8-27b", "Aso the Visionary"]
];

test("the top model selector uses branded role names without changing backend model IDs", () => {
  const topSelector = html.match(/<select id="modelSelect"[\s\S]*?<\/select>/)?.[0];
  assert.ok(topSelector, "top model selector exists");
  for (const [modelId, label] of modelOptions) {
    assert.match(topSelector, new RegExp(`<option value="${modelId.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}">${label}`));
  }
  assert.doesNotMatch(topSelector, /GPT OSS|MiniMax M3|Qwen 3\.8/);
});

test("settings selector mirrors the branded model names", () => {
  const settingsSelector = html.match(/<select id="modelSelectSettings"[\s\S]*?<\/select>/)?.[0];
  assert.ok(settingsSelector, "settings model selector exists");
  for (const [modelId, label] of modelOptions) {
    assert.ok(settingsSelector.includes(`value="${modelId}">${label}`));
  }
});

test("active-model status uses the same branded identities", () => {
  for (const [identity] of modelOptions.map(([, identity]) => [identity])) {
    assert.ok(app.includes(identity));
  }
});
