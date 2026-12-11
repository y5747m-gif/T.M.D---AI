"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const familyLetterHandler = require("../api/family-letter");
const ownerLoginHandler = require("../api/owner-login");
const settingsHandler = require("../api/settings");
const ownerAuth = require("../api/_auth");

function responseMock() {
  const result = { status: 200, body: undefined, headers: {} };
  const res = {
    setHeader(name, value) { result.headers[name.toLowerCase()] = value; },
    status(code) { result.status = code; return this; },
    json(body) { result.body = body; return this; },
    end() { return this; }
  };
  return { res, result };
}

async function invoke(handler, { method = "POST", body, headers = {} } = {}) {
  const { res, result } = responseMock();
  await handler({ method, body, headers }, res);
  return result;
}

function preserveEnv(t, names) {
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    familyLetterHandler._test.resetRateLimit();
  });
  familyLetterHandler._test.resetRateLimit();
}

const familyData = {
  title: "إلى عيلتي",
  members: [{ name: "بابا", paragraphs: ["كلام عائلي خاص."] }]
};

test("family letter API fails closed until its password and content are configured", async (t) => {
  preserveEnv(t, ["FAMILY_LETTER_PASSWORD", "FAMILY_LETTER_CONTENT"]);
  delete process.env.FAMILY_LETTER_PASSWORD;
  delete process.env.FAMILY_LETTER_CONTENT;
  const result = await invoke(familyLetterHandler, { body: { password: "anything" } });
  assert.equal(result.status, 503);
  assert.equal(result.headers["cache-control"], "private, no-store, max-age=0");
  assert.equal(JSON.stringify(result.body).includes(familyData.members[0].paragraphs[0]), false);
});

test("family letter is returned only after a case-insensitive password check", async (t) => {
  preserveEnv(t, ["FAMILY_LETTER_PASSWORD", "FAMILY_LETTER_CONTENT"]);
  process.env.FAMILY_LETTER_PASSWORD = "fixture-passphrase";
  process.env.FAMILY_LETTER_CONTENT = JSON.stringify(familyData);

  const denied = await invoke(familyLetterHandler, { body: { password: "wrong" }, headers: { "x-real-ip": "192.0.2.10" } });
  assert.equal(denied.status, 401);
  assert.equal(JSON.stringify(denied.body).includes("كلام عائلي خاص"), false);

  const accepted = await invoke(familyLetterHandler, { body: { password: "FIXTURE-PASSPHRASE" }, headers: { "x-real-ip": "192.0.2.11" } });
  assert.equal(accepted.status, 200);
  assert.deepEqual(accepted.body.familyLetter, familyData);
  assert.equal(accepted.headers["cache-control"], "private, no-store, max-age=0");
});

test("family letter rate limits repeated incorrect guesses per client", async (t) => {
  preserveEnv(t, ["FAMILY_LETTER_PASSWORD", "FAMILY_LETTER_CONTENT"]);
  process.env.FAMILY_LETTER_PASSWORD = "fixture-passphrase";
  process.env.FAMILY_LETTER_CONTENT = JSON.stringify(familyData);
  const headers = { "x-real-ip": "192.0.2.22" };
  for (let i = 0; i < 8; i += 1) {
    assert.equal((await invoke(familyLetterHandler, { body: { password: "bad" }, headers })).status, 401);
  }
  const blocked = await invoke(familyLetterHandler, { body: { password: "fixture-passphrase" }, headers });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers["retry-after"]);
});

test("owner bearer tokens are signed, tamper-resistant, and expire", (t) => {
  preserveEnv(t, ["OWNER_SECRET"]);
  process.env.OWNER_SECRET = "random-owner-secret-for-test";
  const now = 1_900_000_000_000;
  const token = ownerAuth.createOwnerToken(process.env.OWNER_SECRET, now);
  const request = { headers: { authorization: `Bearer ${token}` } };
  assert.equal(ownerAuth.isOwner(request, now), true);
  assert.equal(ownerAuth.isOwner(request, now + ownerAuth.OWNER_TOKEN_TTL_SECONDS * 1000 + 1000), false);
  assert.equal(ownerAuth.isOwner({ headers: { authorization: `Bearer ${token}x` } }, now), false);
  assert.equal(ownerAuth.isOwner({ headers: { authorization: `Bearer ${process.env.OWNER_SECRET}` } }, now), false);
});

test("owner login and settings share the configured secret and no fallback password", async (t) => {
  preserveEnv(t, ["OWNER_PASSWORD", "OWNER_SECRET", "TMD_SETTINGS"]);
  process.env.OWNER_PASSWORD = "owner-password-for-test";
  process.env.OWNER_SECRET = "random-owner-secret-for-test";
  delete process.env.TMD_SETTINGS;

  const denied = await invoke(ownerLoginHandler, { body: { password: "incorrect" } });
  assert.equal(denied.status, 401);
  const login = await invoke(ownerLoginHandler, { body: { password: "owner-password-for-test" } });
  assert.equal(login.status, 200);
  assert.notEqual(login.body.token, process.env.OWNER_SECRET);
  assert.match(login.body.token, /^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/);

  const unauthorized = await invoke(settingsHandler, { body: { siteName: "attacker" } });
  assert.equal(unauthorized.status, 401);
  const authorized = await invoke(settingsHandler, {
    body: { siteName: "authorized" },
    headers: { authorization: `Bearer ${login.body.token}` }
  });
  assert.equal(authorized.status, 200);
  assert.equal(authorized.body.settings.siteName, "authorized");

  delete process.env.OWNER_PASSWORD;
  delete process.env.OWNER_SECRET;
  const unavailable = await invoke(ownerLoginHandler, { body: { password: "legacy-fixture-password" } });
  assert.equal(unavailable.status, 503);
});

test("provider key values never appear in browser-delivered UI code", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const publicCode = ["index.html", "app.js", "video-studio.js", "eraser-studio.js", "floating-assistant.js"]
    .map((file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8"))
    .join("\\n");
  assert.doesNotMatch(publicCode, /(?:sk-[A-Za-z0-9_-]{24,}|gsk_[A-Za-z0-9]{20,}|r8_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,})/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "api", "chat.js"), "utf8"), /process\.env\.GROQ_API_KEY/);
});

test("family letter UI builds returned copy with textContent rather than HTML injection", () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "app.js"), "utf8");
  const start = source.indexOf("function renderFamilyLetter(letter)");
  const end = source.indexOf("function clearFamilyLetter()", start);
  const renderer = source.slice(start, end);
  assert.ok(start !== -1 && end > start);
  assert.match(renderer, /heading\.textContent\s*=/);
  assert.match(renderer, /node\.textContent\s*=/);
  assert.doesNotMatch(renderer, /innerHTML/);
});

test("prefixed secret content preserves eight complete letters and remains password protected", async (t) => {
  preserveEnv(t, ["FAMILY_LETTER_PASSWORD", "FAMILY_LETTER_CONTENT"]);
  const letters = {
    title: "رسائل اختبار خاصة",
    members: Array.from({ length: 8 }, (_, index) => ({
      name: `قسم ${index + 1}`,
      paragraphs: Array.from({ length: index === 7 ? 5 : 4 }, (_, paragraph) =>
        `فقرة ${paragraph + 1}: ${"نص عربي طويل للاختبار. ".repeat(20)}`)
    }))
  };
  process.env.FAMILY_LETTER_PASSWORD = "fixture-passphrase";
  process.env.FAMILY_LETTER_CONTENT = `json:${JSON.stringify(letters)}`;
  assert.ok(Buffer.byteLength(process.env.FAMILY_LETTER_CONTENT) < 32 * 1024);

  const denied = await invoke(familyLetterHandler, { body: { password: "wrong" } });
  assert.equal(denied.status, 401);
  assert.equal(denied.body.familyLetter, undefined);
  const accepted = await invoke(familyLetterHandler, { body: { password: "fixture-passphrase" } });
  assert.equal(accepted.status, 200);
  assert.deepEqual(accepted.body.familyLetter, letters);
  assert.match(accepted.headers["cache-control"], /no-store/);
});

test("invalid or oversized prefixed secret content fails closed", async (t) => {
  preserveEnv(t, ["FAMILY_LETTER_PASSWORD", "FAMILY_LETTER_CONTENT"]);
  process.env.FAMILY_LETTER_PASSWORD = "fixture-passphrase";
  for (const content of ["json:{broken", "json:{}", `json:${"x".repeat(32 * 1024)}`]) {
    process.env.FAMILY_LETTER_CONTENT = content;
    const result = await invoke(familyLetterHandler, { body: { password: "fixture-passphrase" } });
    assert.equal(result.status, 503);
    assert.equal(result.body.familyLetter, undefined);
  }
});
