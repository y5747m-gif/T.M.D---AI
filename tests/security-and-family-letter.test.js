"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ownerLoginHandler = require("../api/owner-login");
const settingsHandler = require("../api/settings");
const ownerAuth = require("../api/_auth");
const letterLock = require("../dedication-lock");

const ROOT = path.resolve(__dirname, "..");
const read = (relPath) => fs.readFileSync(path.join(ROOT, relPath), "utf8");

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
  });
}

const familyData = {
  title: "إلى عيلتي",
  members: [{ name: "بابا", paragraphs: ["كلام عائلي خاص."] }]
};

test("the family letter round-trips with the right code and only with it", async () => {
  const payload = await letterLock.encryptLetter(familyData, "correct horse battery staple", { iterations: 150000 });

  assert.equal(JSON.stringify(payload).includes("كلام عائلي خاص"), false, "ciphertext must not leak the letter");
  assert.equal(payload.alg, "AES-256-GCM");
  assert.equal(payload.kdf, "PBKDF2-SHA256");
  assert.equal(payload.iterations, 150000);

  // The code is forgiving about case and spacing, just like the gate field.
  const decrypted = await letterLock.decryptPayload(payload, "  Correct   Horse  Battery Staple ");
  assert.deepEqual(decrypted, familyData);

  await assert.rejects(
    () => letterLock.decryptPayload(payload, "correct horse battery stapler"),
    (error) => error.code === "WRONG_CODE"
  );
});

test("a tampered or malformed payload fails closed", async () => {
  const payload = await letterLock.encryptLetter(familyData, "family-code", { iterations: 150000 });

  const tampered = { ...payload, data: `${payload.data.slice(0, -2)}AA` };
  await assert.rejects(
    () => letterLock.decryptPayload(tampered, "family-code"),
    (error) => error.code === "WRONG_CODE",
    "AES-GCM must authenticate the payload"
  );

  for (const broken of [
    { ...payload, v: 2 },
    { ...payload, alg: "AES-128-CBC" },
    { ...payload, kdf: "scrypt" },
    { ...payload, iterations: 10 },
    { ...payload, salt: "short" },
    { ...payload, iv: "" },
    { ...payload, data: "AAAA" }
  ]) {
    await assert.rejects(
      () => letterLock.decryptPayload(broken, "family-code"),
      (error) => error.code === "INVALID_PAYLOAD"
    );
  }

  await assert.rejects(
    () => letterLock.decryptPayload(payload, "   "),
    (error) => error.code === "EMPTY_CODE"
  );
});

test("the committed letter is ciphertext only and the plaintext stays out of git", () => {
  const payloadText = read("dedication-letter.enc.json");
  const payload = JSON.parse(payloadText);

  assert.deepEqual(Object.keys(payload).sort(), ["alg", "data", "iterations", "iv", "kdf", "salt", "v"]);
  assert.equal(payload.v, 1);
  assert.equal(payload.alg, "AES-256-GCM");
  assert.equal(payload.kdf, "PBKDF2-SHA256");
  assert.ok(payload.iterations >= 100000, "PBKDF2 work factor must stay meaningful");
  assert.ok(payload.salt.length >= 20 && payload.iv.length >= 16 && payload.data.length > 100);

  assert.doesNotMatch(payloadText, /[\u0600-\u06FF]/u, "no readable Arabic may live in the payload");
  assert.doesNotMatch(payloadText, /yaseen woy 80/i, "the code must never be committed");
  for (const privateDetail of [/(?<![\p{L}])منة(?![\p{L}])/u, /إسلام/, /يونس/, /هبة/, /أروى/, /عبد الله/, /١٤ سنة/]) {
    assert.doesNotMatch(payloadText, privateDetail);
  }

  assert.match(read(".gitignore"), /^private\/$/m, "the plaintext folder must stay ignored");
  assert.equal(fs.existsSync(path.join(ROOT, "api", "family-letter.js")), false, "the old server route must be gone");
});

test("the letter shape validator rejects empty or oversized content", () => {
  assert.equal(letterLock.isValidLetter(familyData), true);
  assert.equal(letterLock.isValidLetter({ ...familyData, title: "" }), false);
  assert.equal(letterLock.isValidLetter({ ...familyData, members: [] }), false);
  assert.equal(letterLock.isValidLetter({ ...familyData, members: [{ name: "بابا", paragraphs: [] }] }), false);
  assert.equal(letterLock.isValidLetter({ ...familyData, members: [{ name: "بابا", paragraphs: [" "] }] }), false);
  assert.equal(letterLock.isValidLetter({ ...familyData, members: [{ name: "بابا", paragraphs: ["x".repeat(1801)] }] }), false);
  assert.equal(letterLock.isValidLetter({ ...familyData, members: Array.from({ length: 9 }, () => familyData.members[0]) }), false);
});

test("encrypting refuses an empty code or a missing letter", async () => {
  await assert.rejects(
    () => letterLock.encryptLetter(familyData, "   ", { iterations: 150000 }),
    (error) => error.code === "EMPTY_CODE"
  );
  await assert.rejects(
    () => letterLock.encryptLetter(null, "family-code", { iterations: 150000 }),
    (error) => error.code === "INVALID_PAYLOAD"
  );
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
  const publicCode = ["index.html", "app.js", "dedication-lock.js", "video-studio.js", "eraser-studio.js", "floating-assistant.js"]
    .map((file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8"))
    .join("\n");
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
