"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const chatHandler = require("../api/chat");
const imageHandler = require("../api/image");
const healthHandler = require("../api/health");
const {
  collectGroupApiKeys,
  getRotatedGroupApiKeys,
  resetGroupKeyRotation,
  getGroupBaseUrl,
  getGroupChatModel,
  getGroupVisionModel,
  isGroupChatConfigured,
  isGroupVisionConfigured
} = require("../api/_group");

const GROUP_BASE = "https://gateway.example.test/v1";
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const TINY_PNG = "data:image/png;base64,iVBORw0KGgo=";

const GROUP_ENV = [
  "GROUP_API_KEY",
  "GROUP_API_KEY2",
  "GROUP_API_KEY3",
  "GROUP_API_BASE_URL",
  "GROUP_API_MODEL",
  "GROUP_API_IMAGE_MODEL"
];
const GROQ_ENV = ["GROQ_API_KEY", "GROQ_API_KEY2", "GROQ_API_KEY3"];

function preserveEnv(t, overrides = {}) {
  const names = new Set([...GROUP_ENV, ...GROQ_ENV, ...Object.keys(overrides)]);
  const saved = {};
  for (const name of names) saved[name] = process.env[name];

  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    resetGroupKeyRotation();
  });

  for (const name of names) delete process.env[name];
  for (const [name, value] of Object.entries(overrides)) {
    if (value !== undefined) process.env[name] = value;
  }
  resetGroupKeyRotation();
}

function fullGroupEnv(extra = {}) {
  return {
    GROUP_API_KEY: "group-key-1",
    GROUP_API_BASE_URL: GROUP_BASE,
    GROUP_API_MODEL: "group-model-1",
    GROQ_API_KEY: "groq-key-1",
    ...extra
  };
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

function stubFetch(t, calls, responder) {
  const previousFetch = global.fetch;
  t.after(() => {
    global.fetch = previousFetch;
  });
  global.fetch = async (url, options) => {
    calls.push({
      url,
      auth: options.headers.Authorization,
      model: JSON.parse(options.body).model
    });
    return responder(url, options);
  };
}

test("collects numbered Group API keys, ignores blanks and rotates order", async (t) => {
  preserveEnv(t, {
    GROUP_API_KEY: "group-primary",
    GROUP_API_KEY2: "group-secondary",
    GROUP_API_KEY3: "   "
  });

  assert.deepEqual(collectGroupApiKeys(process.env.GROUP_API_KEY), [
    "group-primary",
    "group-secondary"
  ]);
  assert.deepEqual(getRotatedGroupApiKeys(), ["group-primary", "group-secondary"]);
  assert.deepEqual(getRotatedGroupApiKeys(), ["group-secondary", "group-primary"]);
});

test("normalizes the Group API base URL and rejects invalid values", () => {
  assert.equal(
    getGroupBaseUrl({ GROUP_API_BASE_URL: "https://gateway.example.test/v1/" }),
    "https://gateway.example.test/v1"
  );
  assert.equal(
    getGroupBaseUrl({ GROUP_API_BASE_URL: "https://gateway.example.test/v1/chat/completions" }),
    "https://gateway.example.test/v1"
  );
  assert.equal(getGroupBaseUrl({ GROUP_API_BASE_URL: "" }), null);
  assert.equal(getGroupBaseUrl({ GROUP_API_BASE_URL: "gateway.example.test/v1" }), null);
  assert.equal(getGroupBaseUrl({ GROUP_API_BASE_URL: "ftp://gateway.example.test/v1" }), null);
  assert.equal(getGroupBaseUrl({}), null);
});

test("Group API activates only with key + base URL + model", () => {
  assert.equal(isGroupChatConfigured({}), false);
  assert.equal(isGroupChatConfigured({ GROUP_API_KEY: "k" }), false);
  assert.equal(
    isGroupChatConfigured({ GROUP_API_KEY: "k", GROUP_API_BASE_URL: GROUP_BASE }),
    false
  );
  assert.equal(
    isGroupChatConfigured({
      GROUP_API_KEY: "k",
      GROUP_API_BASE_URL: GROUP_BASE,
      GROUP_API_MODEL: "m1"
    }),
    true
  );
  assert.equal(getGroupChatModel({ GROUP_API_MODEL: " m1 " }), "m1");
  assert.equal(getGroupVisionModel({ GROUP_API_MODEL: "m1" }), "m1");
  assert.equal(
    getGroupVisionModel({ GROUP_API_MODEL: "m1", GROUP_API_IMAGE_MODEL: "vision-1" }),
    "vision-1"
  );
  assert.equal(isGroupVisionConfigured({ GROUP_API_KEY: "k", GROUP_API_BASE_URL: GROUP_BASE }), false);
});

test("chat routes through Group API first when configured and never calls Groq", async (t) => {
  preserveEnv(t, fullGroupEnv());
  const calls = [];
  stubFetch(t, calls, (url) => {
    if (url.startsWith(GROUP_BASE)) {
      return mockFetchResponse({
        model: "group-model-1",
        choices: [{ message: { content: "رد من Group API" } }]
      });
    }
    return mockFetchResponse({ choices: [{ message: { content: "رد Groq" } }] });
  });

  const result = await invokeJson(chatHandler, {
    method: "POST",
    body: {
      model: "openai/gpt-oss-120b",
      messages: [{ role: "user", content: "مرحبًا" }]
    }
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.reply, "رد من Group API");
  assert.equal(result.body.provider, "group");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${GROUP_BASE}/chat/completions`);
  assert.equal(calls[0].auth, "Bearer group-key-1");
  assert.equal(calls[0].model, "group-model-1");
});

test("chat falls back to Groq when the Group API gateway fails", async (t) => {
  preserveEnv(t, fullGroupEnv());
  const calls = [];
  stubFetch(t, calls, (url) => {
    if (url.startsWith(GROUP_BASE)) {
      return mockFetchResponse({ error: { message: "gateway down" } }, 500);
    }
    return mockFetchResponse({ choices: [{ message: { content: "رد Groq الاحتياطي" } }] });
  });

  const result = await invokeJson(chatHandler, {
    method: "POST",
    body: {
      model: "openai/gpt-oss-120b",
      messages: [{ role: "user", content: "مرحبًا" }]
    }
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.reply, "رد Groq الاحتياطي");
  assert.equal(result.body.provider, "groq");
  assert.equal(calls[0].url, `${GROUP_BASE}/chat/completions`);
  assert.equal(calls[1].url, GROQ_CHAT_URL);
});

test("image analysis routes through Group API vision model when configured", async (t) => {
  preserveEnv(t, fullGroupEnv({ GROUP_API_IMAGE_MODEL: "group-vision-1" }));
  if (imageHandler._test?.resetRateLimit) imageHandler._test.resetRateLimit();

  const calls = [];
  stubFetch(t, calls, (url) => {
    if (url.startsWith(GROUP_BASE)) {
      return mockFetchResponse({
        model: "group-vision-1",
        choices: [{ message: { content: "وصف الصورة من Group API" } }]
      });
    }
    return mockFetchResponse({ choices: [{ message: { content: "وصف Groq" } }] });
  });

  const result = await invokeJson(imageHandler, {
    method: "POST",
    body: { image: TINY_PNG, prompt: "صف الصورة" }
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.reply, "وصف الصورة من Group API");
  assert.equal(result.body.model, "group-vision-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${GROUP_BASE}/chat/completions`);
  assert.equal(calls[0].model, "group-vision-1");
  assert.equal(calls[0].auth, "Bearer group-key-1");
});

test("health reports Group API state without exposing any key", async (t) => {
  preserveEnv(t, fullGroupEnv());
  const on = await invokeJson(healthHandler, { method: "GET" });
  assert.equal(on.body.providers.group, true);
  assert.equal(on.body.providers.groupVision, true);

  delete process.env.GROUP_API_MODEL;
  const off = await invokeJson(healthHandler, { method: "GET" });
  assert.equal(off.body.providers.group, false);
  assert.equal(off.body.providers.groupVision, false);
});
