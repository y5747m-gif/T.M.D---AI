"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const chatHandler = require("../api/chat");
const imageHandler = require("../api/image");
const healthHandler = require("../api/health");
const {
  getGroqApiKeys,
  getRotatedGroqApiKeys,
  resetGroqKeyRotation
} = require("../api/_groq-keys");

const TINY_PNG = "data:image/png;base64,iVBORw0KGgo=";

function preserveGroqEnv(t, overrides = {}) {
  const keys = new Set([
    "GROQ_API_KEY",
    "GROQ_API_KEY2",
    "GROQ_API_KEY3",
    ...Object.keys(overrides)
  ]);
  const saved = {};
  for (const name of keys) saved[name] = process.env[name];

  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    resetGroqKeyRotation();
  });

  for (const name of ["GROQ_API_KEY", "GROQ_API_KEY2", "GROQ_API_KEY3"]) {
    delete process.env[name];
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  resetGroqKeyRotation();
}

function createResponse() {
  const result = { status: 200, body: undefined, headers: {} };
  const response = {
    setHeader(name, value) {
      result.headers[name] = value;
    },
    status(code) {
      result.status = code;
      return this;
    },
    json(body) {
      result.body = body;
      return this;
    },
    end() {
      return this;
    }
  };
  return { response, result };
}

function mockFetchResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async json() {
      return body;
    }
  };
}

async function invokeJson(handler, req) {
  const { response, result } = createResponse();
  await handler({ headers: {}, ...req }, response);
  return result;
}

test("collects numbered Groq keys, ignores blanks and rotates their order", async (t) => {
  preserveGroqEnv(t, {
    GROQ_API_KEY: "groq-primary",
    GROQ_API_KEY2: "groq-secondary",
    GROQ_API_KEY3: "   "
  });

  assert.deepEqual(getGroqApiKeys(), ["groq-primary", "groq-secondary"]);
  assert.deepEqual(getRotatedGroqApiKeys(), ["groq-primary", "groq-secondary"]);
  assert.deepEqual(getRotatedGroqApiKeys(), ["groq-secondary", "groq-primary"]);

  process.env.GROQ_API_KEY3 = "groq-third";
  assert.deepEqual(getGroqApiKeys(), ["groq-primary", "groq-secondary", "groq-third"]);

  process.env.GROQ_API_KEY = "same-key";
  process.env.GROQ_API_KEY2 = "same-key";
  delete process.env.GROQ_API_KEY3;
  assert.deepEqual(getGroqApiKeys(), ["same-key"]);
});

test("chat switches from GROQ_API_KEY to GROQ_API_KEY2 on rate limit without waiting", async (t) => {
  const previousFetch = global.fetch;
  t.after(() => {
    global.fetch = previousFetch;
  });
  preserveGroqEnv(t, {
    GROQ_API_KEY: "groq-key-1",
    GROQ_API_KEY2: "groq-key-2"
  });

  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, auth: options.headers.Authorization, model: JSON.parse(options.body).model });
    if (options.headers.Authorization === "Bearer groq-key-1") {
      return mockFetchResponse({ error: { message: "Rate limit reached" } }, 429);
    }
    return mockFetchResponse({ choices: [{ message: { content: "رد من المفتاح الثاني" } }] });
  };

  const started = Date.now();
  const result = await invokeJson(chatHandler, {
    method: "POST",
    body: {
      model: "openai/gpt-oss-120b",
      messages: [{ role: "user", content: "مرحبًا" }]
    }
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.reply, "رد من المفتاح الثاني");
  assert.equal(result.body.provider, "groq");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((call) => call.auth), ["Bearer groq-key-1", "Bearer groq-key-2"]);
  assert.ok(calls.every((call) => call.url === "https://api.groq.com/openai/v1/chat/completions"));
  assert.ok(Date.now() - started < 2000, "switches key immediately instead of sleeping on 429");
});

test("chat switches to GROQ_API_KEY2 when the first key is invalid (401)", async (t) => {
  const previousFetch = global.fetch;
  t.after(() => {
    global.fetch = previousFetch;
  });
  preserveGroqEnv(t, {
    GROQ_API_KEY: "groq-invalid-key",
    GROQ_API_KEY2: "groq-valid-key"
  });

  const calls = [];
  global.fetch = async (url, options) => {
    calls.push(options.headers.Authorization);
    if (options.headers.Authorization === "Bearer groq-invalid-key") {
      return mockFetchResponse({ error: { message: "Invalid API Key" } }, 401);
    }
    return mockFetchResponse({ choices: [{ message: { content: "رد صالح" } }] });
  };

  const result = await invokeJson(chatHandler, {
    method: "POST",
    body: { messages: [{ role: "user", content: "مرحبًا" }] }
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.reply, "رد صالح");
  assert.deepEqual(calls, ["Bearer groq-invalid-key", "Bearer groq-valid-key"]);
});

test("chat distributes consecutive requests across both Groq keys", async (t) => {
  const previousFetch = global.fetch;
  t.after(() => {
    global.fetch = previousFetch;
  });
  preserveGroqEnv(t, {
    GROQ_API_KEY: "groq-key-1",
    GROQ_API_KEY2: "groq-key-2"
  });

  const authHeaders = [];
  global.fetch = async (url, options) => {
    authHeaders.push(options.headers.Authorization);
    return mockFetchResponse({ choices: [{ message: { content: "رد" } }] });
  };

  const first = await invokeJson(chatHandler, {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.10" },
    body: { messages: [{ role: "user", content: "واحد" }] }
  });
  const second = await invokeJson(chatHandler, {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.11" },
    body: { messages: [{ role: "user", content: "اثنان" }] }
  });

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.deepEqual(authHeaders, ["Bearer groq-key-1", "Bearer groq-key-2"]);
});

test("MiniMax billing fallback uses GROQ_API_KEY2 when GROQ_API_KEY is rate-limited", async (t) => {
  const previousFetch = global.fetch;
  t.after(() => {
    global.fetch = previousFetch;
  });
  preserveGroqEnv(t, {
    MINIMAX_API_KEY: "minimax-empty",
    PRO_PLAN_CODES: "pro-multi-key-test",
    GROQ_API_KEY: "groq-key-1",
    GROQ_API_KEY2: "groq-key-2"
  });

  const calls = [];
  global.fetch = async (url, options) => {
    const auth = options.headers.Authorization;
    calls.push({ url, auth });
    if (url.includes("minimax")) {
      return mockFetchResponse({ base_resp: { status_code: 1008, status_msg: "insufficient balance" } }, 402);
    }
    if (auth === "Bearer groq-key-1") {
      return mockFetchResponse({ error: { message: "Rate limit reached" } }, 429);
    }
    return mockFetchResponse({ choices: [{ message: { content: "رد Groq البديل" } }] });
  };

  const result = await invokeJson(chatHandler, {
    method: "POST",
    body: {
      model: "MiniMax-M3",
      proCode: "pro-multi-key-test",
      messages: [{ role: "user", content: "مرحبًا" }]
    }
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.provider, "groq");
  assert.equal(result.body.notice.type, "billing");
  assert.deepEqual(calls.map((call) => call.auth), [
    "Bearer minimax-empty",
    "Bearer groq-key-1",
    "Bearer groq-key-2"
  ]);
});

test("image endpoint falls back from GROQ_API_KEY to GROQ_API_KEY2", async (t) => {
  const previousFetch = global.fetch;
  t.after(() => {
    global.fetch = previousFetch;
  });
  preserveGroqEnv(t, {
    GROQ_API_KEY: "groq-vision-1",
    GROQ_API_KEY2: "groq-vision-2"
  });

  const calls = [];
  global.fetch = async (url, options) => {
    calls.push(options.headers.Authorization);
    if (options.headers.Authorization === "Bearer groq-vision-1") {
      return mockFetchResponse({ error: { message: "Rate limit reached" } }, 429);
    }
    return mockFetchResponse({ choices: [{ message: { content: "وصف الصورة" } }] });
  };

  const result = await invokeJson(imageHandler, {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.22" },
    body: { image: TINY_PNG }
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.reply, "وصف الصورة");
  assert.deepEqual(calls, ["Bearer groq-vision-1", "Bearer groq-vision-2"]);
});

test("health reports Groq as available when only GROQ_API_KEY2 is configured", async (t) => {
  preserveGroqEnv(t, { GROQ_API_KEY2: "groq-secondary-only" });

  const result = await invokeJson(healthHandler, { method: "GET" });
  assert.equal(result.status, 200);
  assert.equal(result.body.providers.groq, true);
});

test("chat and image report missing Groq keys only when none of them exist", async (t) => {
  const previousFetch = global.fetch;
  t.after(() => {
    global.fetch = previousFetch;
  });
  preserveGroqEnv(t);

  let fetchCalled = false;
  global.fetch = async () => {
    fetchCalled = true;
    throw new Error("fetch should not run");
  };

  const chatResult = await invokeJson(chatHandler, {
    method: "POST",
    body: { messages: [{ role: "user", content: "مرحبًا" }] }
  });
  assert.equal(chatResult.status, 500);
  assert.equal(chatResult.body.code, "MISSING_GROQ_API_KEY");
  assert.match(chatResult.body.error, /GROQ_API_KEY2/);

  const imageResult = await invokeJson(imageHandler, {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.33" },
    body: { image: TINY_PNG }
  });
  assert.equal(imageResult.status, 500);
  assert.match(imageResult.body.error, /GROQ_API_KEY2/);
  assert.equal(fetchCalled, false);
});

test("pools comma-separated Groq keys from GROQ_API_KEY, GROQ_API_KEYS and numbered vars", async (t) => {
  preserveGroqEnv(t, {
    GROQ_API_KEY: "list-key-1, list-key-2",
    GROQ_API_KEYS: "pool-key-1,pool-key-2",
    GROQ_API_KEY3: "third-key, list-key-1"
  });

  assert.deepEqual(getGroqApiKeys(), [
    "list-key-1",
    "list-key-2",
    "pool-key-1",
    "pool-key-2",
    "third-key"
  ]);
});
