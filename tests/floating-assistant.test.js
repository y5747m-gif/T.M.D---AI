"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

/* --- Minimal dependency-free DOM harness to run floating-assistant.js in Node --- */
function createFakeElement(tag) {
  const classes = new Set();
  const attrs = new Map();
  const listeners = new Map();
  const children = [];

  const node = {
    tagName: String(tag || "div").toUpperCase(),
    dataset: {},
    style: {},
    hidden: false,
    disabled: false,
    value: "",
    textContent: "",
    scrollTop: 0,
    scrollHeight: 40,
    videoWidth: 0,
    videoHeight: 0,
    srcObject: null,
    children,
    ownerDocument: null,
    classList: {
      add(...names) { names.forEach((n) => n && classes.add(n)); },
      remove(...names) { names.forEach((n) => classes.delete(n)); },
      toggle(name, force) {
        const shouldAdd = typeof force === "boolean" ? force : !classes.has(name);
        if (shouldAdd) classes.add(name);
        else classes.delete(name);
        return shouldAdd;
      },
      contains(name) { return classes.has(name); }
    },
    set className(val) {
      classes.clear();
      String(val || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
    },
    get className() {
      return Array.from(classes).join(" ");
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    appendChild(child) {
      children.push(child);
      return child;
    },
    remove() {},
    focus() {},
    click() {
      const fns = listeners.get("click") || [];
      fns.forEach((fn) => fn({ preventDefault() {} }));
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    getBoundingClientRect() {
      return { left: 300, top: 600, width: 62, height: 168 };
    },
    set innerHTML(html) {
      this._html = String(html || "");
      children.length = 0;
      const dataElRegex = /<([a-z0-9]+)\b[^>]*\bdata-el="([^"]+)"[^>]*>/gi;
      let match;
      while ((match = dataElRegex.exec(this._html)) !== null) {
        const child = createFakeElement(match[1]);
        child.dataset.el = match[2];
        if (/\bhidden\b/i.test(match[0])) child.hidden = true;
        const spanChild = createFakeElement("span");
        child._spanChild = spanChild;
        children.push(child);
      }
    },
    get innerHTML() {
      return this._html || "";
    },
    querySelectorAll(selector) {
      if (selector === "[data-el]") {
        return children.filter((c) => c.dataset && c.dataset.el);
      }
      return [];
    },
    querySelector(selector) {
      if (selector === "span") return this._spanChild || createFakeElement("span");
      const m = selector.match(/^\[data-el=([^\]]+)\]$/);
      if (m) return children.find((c) => c.dataset.el === m[1]) || createFakeElement("span");
      return createFakeElement("span");
    }
  };
  return node;
}

function bootAssistantEnv({ android = true, fetchHandler = null, phone = null, speech = null } = {}) {
  const bridgeCalls = {
    auraStates: [],
    expanded: [],
    dockHeights: [],
    locationPermissionRequests: 0,
    spoken: [],
    baselineMarked: 0,
    wakeStarts: 0,
    wakeStops: 0,
    wakePaused: []
  };

  const storage = new Map();
  const body = createFakeElement("body");
  if (android) body.classList.add("tmd-assistant-page");

  const doc = {
    body,
    documentElement: createFakeElement("html"),
    styleSheets: [],
    createElement(tag) {
      const el = createFakeElement(tag);
      el.ownerDocument = doc;
      return el;
    },
    addEventListener() {},
    removeEventListener() {}
  };
  body.ownerDocument = doc;

  const prevWindow = global.window;
  const prevDoc = global.document;
  const prevStorage = global.localStorage;
  const prevRaf = global.requestAnimationFrame;
  const prevCaf = global.cancelAnimationFrame;
  const prevFetch = global.fetch;

  const winObj = {
    location: {
      href: android
        ? "https://t-m-d-ai.vercel.app/__tmd-local/assistant.html?android=1"
        : "https://t-m-d-ai.vercel.app/",
      search: android ? "?android=1" : ""
    },
    innerWidth: 412,
    innerHeight: 915,
    screen: { width: 412, height: 915, availWidth: 412, availHeight: 915 },
    navigator: { mediaDevices: {} },
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (cb) => { cb(); return 1; },
    cancelAnimationFrame: () => {},
    matchMedia: () => ({ matches: false }),
    TmdAndroid: android
      ? {
          isNativeApp: () => true,
          setAuraState: (mode) => bridgeCalls.auraStates.push(mode),
          setOverlayExpanded: (v) => bridgeCalls.expanded.push(v),
          setDockHeightDp: (h) => bridgeCalls.dockHeights.push(h),
          speakText: (t) => bridgeCalls.spoken.push(t),
          stopSpeaking: () => {},
          getLatestScreenshot: () => "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/",
          getFrameChangePercent: () => 25,
          markFrameBaseline: () => { bridgeCalls.baselineMarked += 1; },
          startScreenShare: () => {},
          stopScreenShare: () => {},
          requestLocationPermission: () => { bridgeCalls.locationPermissionRequests += 1; },
          startWakeListening: () => { bridgeCalls.wakeStarts += 1; },
          stopWakeListening: () => { bridgeCalls.wakeStops += 1; },
          setWakePaused: (value) => { bridgeCalls.wakePaused.push(Boolean(value)); },
          ...phone
        }
      : undefined,
    SpeechRecognition: speech || undefined,
    AsoPhoneAgent: phone ? require("../phone-agent.js") : undefined,
    AsoCommandEngine: require("../command-engine.js"),
    AsoWake: require("../aso-wake.js")
  };

  global.window = winObj;
  global.document = doc;
  global.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  };
  global.requestAnimationFrame = (cb) => { cb(); return 1; };
  global.cancelAnimationFrame = () => {};
  if (fetchHandler) global.fetch = fetchHandler;

  const modulePath = require.resolve("../floating-assistant.js");
  delete require.cache[modulePath];
  require(modulePath);

  const api = winObj.__tmdFloatingAssistant;
  const cleanup = () => {
    api._test.destroy();
    global.window = prevWindow;
    global.document = prevDoc;
    global.localStorage = prevStorage;
    global.requestAnimationFrame = prevRaf;
    global.cancelAnimationFrame = prevCaf;
    global.fetch = prevFetch;
  };

  return { api, winObj, doc, bridgeCalls, cleanup };
}

test("new Aso bubble logo: perfect circle, octopus mark, unique gradient IDs, 512 source exists", () => {
  const svgFile = fs.readFileSync(path.join(ROOT, "images/aso-bubble-icon.svg"), "utf8");
  assert.match(svgFile, /<svg\b[^>]*viewBox="0 0 512 512"/);
  assert.match(svgFile, /asoBubbleRing/);
  assert.match(svgFile, /asoBubbleOcto/);
  assert.match(svgFile, /<circle\b[^>]*r="248\.3"/, "plate is a circle, not a rounded square");
  assert.doesNotMatch(svgFile, /<rect\b/, "no square edges anywhere in the bubble icon");
  assert.doesNotMatch(svgFile, /<text\b/, "brand mark stays a pure shape, no letterforms");
  assert.match(svgFile, /fill-opacity="0\.8"/, "dark plate at 80% opacity");

  const png = fs.readFileSync(path.join(ROOT, "images/aso-bubble-icon-512.png"));
  assert.equal(png.readUInt32BE(16), 512, "PNG must be 512x512");
  assert.equal(png.readUInt32BE(20), 512, "PNG must be 512x512");
  assert.equal(png[25], 6, "PNG must be RGBA (transparent background)");

  const env = bootAssistantEnv({ android: false });
  try {
    const first = env.api._test.asoLogoSVG();
    const second = env.api._test.asoLogoSVG();
    assert.match(first, /tmdAsoRing_/);
    assert.match(first, /<circle\b/);
    assert.doesNotMatch(first, /<rect\b/, "rendered bubble must be circular too");
    assert.notEqual(first, second, "each rendered logo instance must use unique SVG gradient IDs");
  } finally {
    env.cleanup();
  }
});

test("tapping the bubble ignites screen-edge colorful aura and opens transparent bottom chat dock", () => {
  const env = bootAssistantEnv({ android: true });
  try {
    const { api, bridgeCalls } = env;
    assert.equal(api.state.open, false);
    assert.equal(api.state.aura.classList.contains("is-active"), false);

    api.open();

    assert.equal(api.state.open, true);
    assert.equal(api.state.aura.classList.contains("is-active"), true, "screen-edge glow must activate immediately");
    assert.equal(api.state.aura.classList.contains("is-burst"), true, "initial tap burst glow must trigger");
    assert.equal(api.state.win.classList.contains("is-open"), true, "bottom chat dock must open");
    assert.equal(api.state.fab.classList.contains("is-open-hidden"), true, "bubble morphs into bottom dock");
    assert.ok(bridgeCalls.auraStates.includes("burst"), "native Android AmbientEdgeGlowView must receive burst state");
    assert.ok(bridgeCalls.expanded.includes(true), "native Android overlay must expand to bottom dock");
    assert.ok(bridgeCalls.dockHeights.some((h) => h >= 128), "native Android dock height must sync");

    api.close();

    assert.equal(api.state.open, false);
    assert.equal(api.state.aura.classList.contains("is-active"), false);
    assert.equal(bridgeCalls.auraStates.at(-1), "hidden");
    assert.equal(bridgeCalls.expanded.at(-1), false);
  } finally {
    env.cleanup();
  }
});

test("16x16 live broadcast frame signature detects screen changes accurately", () => {
  const env = bootAssistantEnv({ android: false });
  try {
    const { signatureFromRGBA, signatureDiffPercent } = env.api._test;
    const darkFrame = new Uint8ClampedArray(16 * 16 * 4);
    const brightFrame = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < brightFrame.length; i += 4) {
      brightFrame[i] = 230;
      brightFrame[i + 1] = 240;
      brightFrame[i + 2] = 255;
      brightFrame[i + 3] = 255;
    }
    const sigDark1 = signatureFromRGBA(darkFrame, 16, 16);
    const sigDark2 = signatureFromRGBA(darkFrame, 16, 16);
    const sigBright = signatureFromRGBA(brightFrame, 16, 16);

    assert.equal(signatureDiffPercent(sigDark1, sigDark2), 0, "identical screen frames must report 0% diff");
    assert.ok(signatureDiffPercent(sigDark1, sigBright) >= 80, "changed screen scene must report strong diff");
  } finally {
    env.cleanup();
  }
});

test("live screen broadcast attaches live screen frame to vision model and speaks Arabic response", async () => {
  const requests = [];
  const fakeFetch = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true, reply: "أرى شاشة هاتفك الآن، يمكنك المتابعة." };
      }
    };
  };

  const env = bootAssistantEnv({ android: true, fetchHandler: fakeFetch });
  try {
    const { api, winObj, bridgeCalls } = env;
    winObj.tmdAndroidScreenShareStarted();
    assert.equal(api.isLiveBroadcast(), true, "live screen broadcast state must be active");

    await api.ask("ماذا يظهر أمامي؟");

    assert.ok(requests.length >= 1, "must send vision request to /api/chat");
    const sent = requests[0].body;
    assert.equal(sent.model, "qwen/qwen3.8-27b", "live screen broadcast must use vision model");
    const lastMsg = sent.messages.at(-1);
    assert.ok(Array.isArray(lastMsg.content), "multimodal payload must include text + live screen image");
    assert.equal(lastMsg.content[1].type, "image_url");
    assert.match(lastMsg.content[1].image_url.url, /^data:image\/jpeg;base64,/);
    assert.ok(bridgeCalls.spoken.some((s) => s.includes("أرى شاشة هاتفك")), "native Android TTS must speak reply");
    assert.ok(bridgeCalls.baselineMarked >= 1, "baseline frame must update after live analysis");
  } finally {
    env.cleanup();
  }
});

/* هاتف وهمي: واتساب مفتوح على محادثة أحمد وفيها رسالة مكتوبة، والنموذج يرد بالخطوات بالترتيب */
function bootPhoneTask(steps) {
  const performed = [];
  const taskModes = [];
  const chatScreen = {
    app: "WhatsApp",
    package: "com.whatsapp",
    elements: [
      { id: 1, kind: "field", text: "رسالة", value: "أنا في الطريق" },
      { id: 2, kind: "button", text: "إرسال" }
    ]
  };
  const pending = steps.slice();
  const env = bootAssistantEnv({
    phone: {
      phoneControlState: () => "on",
      setTaskMode: (mode) => taskModes.push(mode),
      phoneRequest(id, json) {
        performed.push(JSON.parse(json));
        setTimeout(() => global.window.tmdAndroidPhoneReply(id, JSON.stringify({ ok: true, changed: true, screen: chatScreen })), 0);
      }
    },
    fetchHandler: async (url, options) => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        reply: JSON.parse(options.body).mode === "phone" ? JSON.stringify(pending.shift()) : "القاهرة."
      })
    })
  });
  env.api.state.phoneWanted = true;
  const part = (name) => env.api.state.win.querySelector(`[data-el=${name}]`);
  const until = async (ready) => {
    for (let i = 0; i < 200 && !ready(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok(ready(), "timed out waiting for the phone task");
  };
  return { ...env, performed, taskModes, part, until, lastMessage: () => env.api.state.messages.at(-1) };
}

const SEND_STEPS = [
  { action: "open_app", app: "WhatsApp" },
  { action: "tap", id: 2 },
  { action: "done", message: "أرسلت الرسالة لأحمد." }
];

test("phone task shows a status strip, waits for approval before sending, then returns to the chat", async () => {
  const phone = bootPhoneTask(SEND_STEPS);
  try {
    const finished = phone.api.ask("ابعت الرسالة لأحمد");
    await phone.until(() => !phone.part("taskAsk").hidden);
    assert.deepEqual(phone.performed.map((step) => step.action), ["open_app"], "send must wait for the user");
    assert.equal(phone.api.state.win.classList.contains("is-task"), true);
    assert.equal(phone.bridgeCalls.auraStates.at(-1), "hidden", "edge glow must not cover the app that is being read");

    phone.part("taskYes").click();
    await finished;
    assert.deepEqual(phone.performed.at(-1).action, "tap");
    assert.equal(phone.lastMessage().content, "أرسلت الرسالة لأحمد.");
    assert.deepEqual(phone.taskModes, ["strip", "off"], "the dock must come back when the task ends");
    assert.equal(phone.part("taskBox").hidden, true);
  } finally {
    phone.cleanup();
  }
});

test("refusing or stopping a phone task never presses the send button", async () => {
  for (const [button, expected] of [["taskNo", /لم أنفّذ هذه الخطوة/], ["taskStop", /أوقفت المهمة/]]) {
    const phone = bootPhoneTask(SEND_STEPS);
    try {
      const finished = phone.api.ask("ابعت الرسالة لأحمد");
      await phone.until(() => !phone.part("taskAsk").hidden);
      phone.part(button).click();
      await finished;
      assert.deepEqual(phone.performed.map((step) => step.action), ["open_app"], button);
      assert.match(phone.lastMessage().content, expected);
      assert.equal(phone.api.state.busy, false);
    } finally {
      phone.cleanup();
    }
  }
});

test("an ordinary question is answered in the chat without touching the phone", async () => {
  const phone = bootPhoneTask([{ action: "chat" }]);
  try {
    await phone.api.ask("عاصمة مصر إيه؟");
    assert.deepEqual(phone.performed, []);
    assert.deepEqual(phone.taskModes, []);
    assert.equal(phone.lastMessage().content, "القاهرة.");
  } finally {
    phone.cleanup();
  }
});

test("only the control edition declares an accessibility service", () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, "android-app/app/src", rel), "utf8");
  /* Play Protect يمنع تثبيت أي APK من خارج المتجر يعلن خدمة وصول، فالنسخة العادية تبقى بدونها */
  assert.doesNotMatch(read("main/AndroidManifest.xml"), /ACCESSIBILITY/i);
  assert.match(read("main/res/values/bools.xml"), /name="phone_control">false</);
  assert.match(read("control/AndroidManifest.xml"), /BIND_ACCESSIBILITY_SERVICE/);
  assert.match(read("control/res/values/control.xml"), /name="phone_control">true</);
});


test("voice command transcribes, sends to Aso itself, and replies by voice on Android", async () => {
  const requests = [];
  const env = bootAssistantEnv({
    fetchHandler: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return { ok: true, status: 200, async json() { return { ok: true, reply: "القاهرة هي العاصمة." }; } };
    }
  });
  try {
    const { api, winObj, bridgeCalls } = env;
    await api.sendVoiceText("ما عاصمة مصر؟");
    assert.equal(requests.length, 1, "voice text must be sent to the AI itself");
    assert.equal(requests[0].body.model, "openai/gpt-oss-20b", "short clear question uses the fast model");
    assert.match(JSON.stringify(requests[0].body.messages), /تحليل الأمر قبل التنفيذ/, "analysis is injected before executing");
    assert.ok(bridgeCalls.spoken.some((t) => t.includes("القاهرة")), "reply must be spoken");
    assert.equal(api.state.voiceTurn, false);

    // من recognizer أندرويد مباشرة أيضًا: كان يملأ الحقل فقط، الآن يُرسل ويُنطق الرد
    winObj.tmdAndroidVoiceResult("عاصمة مصر إيه؟");
    for (let i = 0; i < 200 && bridgeCalls.spoken.length < 2; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.ok(bridgeCalls.spoken.length >= 2, "Android voice result must auto-send and speak the reply");
  } finally {
    env.cleanup();
  }
});

test("location is opt-in only: no permission, no geolocation call, command still completes", async () => {
  const requests = [];
  const env = bootAssistantEnv({
    fetchHandler: async (url, options) => {
      requests.push(JSON.parse(options.body));
      return { ok: true, status: 200, async json() { return { ok: true, reply: "فعّل زر الموقع وسأعرض موقعك." }; } };
    }
  });
  try {
    const { api, winObj, bridgeCalls } = env;
    const part = (name) => api.state.win.querySelector(`[data-el=${name}]`);
    assert.equal(api.state.locationWanted, false, "location starts off");
    part("locationBtn").click();
    assert.equal(bridgeCalls.locationPermissionRequests, 1, "Android must ask system permission first");
    assert.equal(api.state.locationWanted, false, "not enabled before the user grants");

    winObj.tmdAndroidLocationPermission(true);
    assert.equal(api.state.locationWanted, true);

    await api.ask("أين أنا الآن؟");
    assert.ok(requests.length >= 1, "location question still answered gracefully without a geo fix");
    assert.equal(requests[0].location, undefined, "no coordinates are sent when none were obtained");
  } finally {
    env.cleanup();
  }
});

test("56dp circular bubble, Aso branding, and Control-first download are enforced in sources", () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const css = read("floating-assistant.css");
  assert.match(css, /--fab-size:\s*56px/, "floating bubble must be 56dp");
  assert.match(css, /\.tmd-fab\.is-half/, "bubble collapses to half on the right edge");
  assert.match(css, /right:\s*max\(8px, env\(safe-area-inset-right\)\)/, "bubble docks to the physical right edge");

  const overlay = read("android-app/app/src/main/java/ai/tmd/assistant/OverlayService.java");
  assert.match(overlay, /COMPACT_DP = 56/, "native bubble window must be 56dp");
  assert.match(overlay, /HALF_COLLAPSE_DELAY_MS/, "native bubble collapses to half after idle on the right edge");
  assert.match(overlay, /command-engine\.js/, "APK must bundle the command engine");

  const strings = read("android-app/app/src/main/res/values/strings.xml");
  assert.match(strings, /name="app_name">ASO Octopus Arms</);
  assert.doesNotMatch(strings, /AURA AI/, "product name must be Aso AI everywhere user-visible");

  const gradle = read("android-app/app/build.gradle.kts");
  assert.match(gradle, /versionName = "2\.5\.1"/);
  assert.match(gradle, /versionCode = 10/);

  const landing = read("assistant.html");
  assert.match(landing, /id="downloadApkBtn" href="\/Aso-AI-Control\.apk"/, "primary download is the full Control version");
  assert.match(landing, /id="downloadStandardApkBtn" href="\/Aso-AI\.apk"/, "standard chat+live version stays as secondary download");
});

test("CSS and Android native sources enforce 100% transparent background, edge aura, and APK assets", () => {
  const css = fs.readFileSync(path.join(ROOT, "floating-assistant.css"), "utf8");
  assert.match(css, /\.tmd-edge-aura\b/, "CSS must include screen-edge colorful aura");
  assert.match(css, /background:\s*transparent\s*!important/, "assistant container must remain transparent");

  const stylesXml = fs.readFileSync(
    path.join(ROOT, "android-app/app/src/main/res/values/styles.xml"),
    "utf8"
  );
  assert.match(stylesXml, /android:windowIsTranslucent">true</);
  assert.match(stylesXml, /@android:color\/transparent/);

  const manifest = fs.readFileSync(
    path.join(ROOT, "android-app/app/src/main/AndroidManifest.xml"),
    "utf8"
  );
  assert.match(manifest, /@mipmap\/ic_launcher/);
  assert.match(manifest, /\.BootReceiver/);

  const overlayJava = fs.readFileSync(
    path.join(ROOT, "android-app/app/src/main/java/ai/tmd/assistant/OverlayService.java"),
    "utf8"
  );
  assert.match(overlayJava, /AmbientEdgeGlowView/);
  assert.match(overlayJava, /setAuraState/);
  assert.match(overlayJava, /setDockHeightDp/);
  assert.match(overlayJava, /speakText/);
  assert.match(overlayJava, /getFrameChangePercent/);

  const expectedCredit = "ياسين عمرو";
  for (const rel of [
    "floating-assistant.js",
    "assistant.html",
    "index.html",
    "api/chat.js",
    "app.js",
    "android-app/app/src/main/java/ai/tmd/assistant/MainActivity.java"
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(content.includes(expectedCredit), `${rel} must contain designer signature "${expectedCredit}"`);
  }
});


/* ---------- نداء آسو في تطبيق الهاتف: «يلا يا آسو» / Okay Asu ---------- */

function bootWakeEnv() {
  const requests = [];
  const env = bootAssistantEnv({
    android: true,
    fetchHandler: async (url, options) => {
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        status: 200,
        async json() { return { ok: true, reply: "تم" }; }
      };
    }
  });
  return { ...env, requests };
}

const tick = () => new Promise((done) => setTimeout(done, 0));

test("the phone bubble wakes on Okay Asu / Yalla ya Asu and sends the request to ASO", async () => {
  const env = bootWakeEnv();
  try {
    const { api, winObj, bridgeCalls, requests } = env;
    assert.equal(api.wakeAvailable(), true, "the shared wake module is bundled");
    assert.equal(api.setWake(true), true);
    assert.equal(bridgeCalls.wakeStarts, 1, "the native recognizer starts only after the switch");
    assert.equal(api.state.wake, true);

    winObj.tmdAndroidWake("Okay Asu, open WhatsApp");
    await tick();
    await tick();

    assert.ok(requests.length >= 1, "the request after the phrase reaches /api/chat");
    const last = requests.at(-1).messages.at(-1).content;
    assert.match(String(last), /open WhatsApp/);
    assert.equal(api.state.wakeArmed, false, "speaking the phrase and the request together is one turn");
  } finally {
    env.cleanup();
  }
});

test("the phrase alone arms the ear, and the next sentence is the request", async () => {
  const env = bootWakeEnv();
  try {
    const { api, winObj, requests } = env;
    api.setWake(true);
    winObj.tmdAndroidWake("Yalla ya Asu");
    assert.equal(api.state.wakeArmed, true);
    assert.equal(requests.length, 0);

    winObj.tmdAndroidWake("افتح كروم وابحث عن الطقس");
    await tick();
    await tick();

    assert.equal(api.state.wakeArmed, false);
    assert.ok(requests.length >= 1);
    assert.match(String(requests.at(-1).messages.at(-1).content), /افتح كروم/);
  } finally {
    env.cleanup();
  }
});

test("ASO does not wake on ordinary speech, its own voice, or while it runs a task", async () => {
  const env = bootWakeEnv();
  try {
    const { api, winObj, requests } = env;
    api.setWake(true);

    winObj.tmdAndroidWake("هذا كلام عادي في الغرفة");
    await tick();
    assert.equal(requests.length, 0);
    assert.equal(api.state.wakeArmed, false);

    winObj.tmdAndroidSpeechStarted();
    winObj.tmdAndroidWake("Okay Asu are you there");
    await tick();
    assert.equal(requests.length, 0, "the bubble must not answer its own text-to-speech");
    winObj.tmdAndroidSpeechEnded();

    api.state.busy = true;
    winObj.tmdAndroidWake("Okay Asu do something else");
    await tick();
    assert.equal(requests.length, 0, "a running task keeps the ear shut");
    api.state.busy = false;
  } finally {
    env.cleanup();
  }
});

test("speaking pauses the wake ear and stopping the voice resumes it", () => {
  const env = bootWakeEnv();
  try {
    const { api, bridgeCalls } = env;
    api.setWake(true);
    api.speak("مرحبا بك");
    assert.equal(bridgeCalls.wakePaused.at(-1), true, "microphone pauses while ASO speaks");
    api.stopSpeaking();
    assert.equal(bridgeCalls.wakePaused.at(-1), false, "microphone resumes after the voice stops");
    api.setWake(false);
    assert.equal(bridgeCalls.wakeStops, 1);
  } finally {
    env.cleanup();
  }
});

test("the phone APK ships the shared wake module, the microphone service and the new button", () => {
  const root = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const assistantWeb = root("android-app/app/src/main/android-web/assistant.html");
  assert.ok(assistantWeb.indexOf("aso-wake.js") < assistantWeb.indexOf("floating-assistant.js"),
    "the wake matcher loads before the bubble");
  assert.match(root("android-app/app/build.gradle.kts"), /aso-wake\.js/);

  const manifest = root("android-app/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /FOREGROUND_SERVICE_MICROPHONE/);
  assert.match(manifest, /foregroundServiceType="specialUse\|mediaProjection\|microphone"/);

  const engine = root("android-app/app/src/main/java/ai/tmd/assistant/WakeWordEngine.java");
  assert.match(engine, /SpeechRecognizer/);
  assert.match(engine, /onHeard/);
  assert.match(engine, /setPaused/);
  assert.match(engine, /ERROR_INSUFFICIENT_PERMISSIONS/);

  const overlay = root("android-app/app/src/main/java/ai/tmd/assistant/OverlayService.java");
  assert.match(overlay, /startWakeListening/);
  assert.match(overlay, /stopWakeListening/);
  assert.match(overlay, /setWakePaused/);
  assert.match(overlay, /FOREGROUND_SERVICE_TYPE_MICROPHONE/);
  assert.match(overlay, /aso-wake\.js/);

  const assistant = root("floating-assistant.js");
  assert.match(assistant, /das?el="wakeBtn"|data-el="wakeBtn"/);
  assert.match(assistant, /Talk to Aso/);
  assert.match(assistant, /tmdAndroidWake/);
  assert.match(root("floating-assistant.css"), /\.tmd-talk-btn/);
  assert.match(root("floating-assistant.css"), /\.tmd-wake-toggle\.is-active/);
});


/* ---------- بديل المتصفح: Web Speech يقظ للنداء داخل الفقاعة ---------- */

test("the bubble's browser fallback wakes on Okay Asu too", async () => {
  class FakeRecognition {
    constructor() {
      this.onstart = null;
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
      FakeRecognition.last = this;
    }
    start() { this.started = true; this.onstart?.({}); }
    abort() { this.aborted = true; }
  }
  const requests = [];
  const env = bootAssistantEnv({
    android: false,
    speech: FakeRecognition,
    fetchHandler: async (url, options) => {
      requests.push(JSON.parse(options.body));
      return { ok: true, status: 200, async json() { return { ok: true, reply: "حاضر" }; } };
    }
  });
  try {
    const { api, winObj } = env;
    winObj.tmdAndroidWake = undefined;
    assert.equal(api.setWake(true), true);
    assert.equal(api.state.wakeMode, "web");
    const rec = FakeRecognition.last;
    assert.equal(rec.started, true);
    assert.equal(rec.lang, "ar-SA");

    const result = [{ transcript: "Okay Asu open Chrome" }];
    result.isFinal = true;
    rec.onresult({ results: [result], resultIndex: 0 });
    await tick();
    await tick();

    assert.ok(requests.length >= 1);
    assert.match(String(requests.at(-1).messages.at(-1).content), /open Chrome/);
    assert.equal(api.wakeLanguage(), "en-US", "an English wake phrase switches the browser ear to English");
  } finally {
    env.cleanup();
  }
});


test("a refused phone microphone turns the wake switch off and says why", () => {
  const env = bootWakeEnv();
  try {
    const { api, winObj, bridgeCalls } = env;
    api.setWake(true);
    assert.equal(api.state.wake, true);
    winObj.tmdAndroidWakeError("permission");
    assert.equal(api.state.wake, false, "a denied microphone must never look like listening");
    assert.equal(bridgeCalls.wakeStops, 1);
    assert.ok(api.state.messages.some((m) => m.role === "error"));
  } finally {
    env.cleanup();
  }
});


test("in-app updates notify once, verify the APK, and install over the existing app", () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const manifest = read("android-app/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /android\.permission\.REQUEST_INSTALL_PACKAGES/, "Android must allow the one-tap installer flow");
  assert.match(manifest, /UpdateCheckReceiver/, "a daily background check must be registered");
  assert.match(manifest, /android:name="\.UpdateFileProvider"/, "the APK is shared through a read-only provider");
  assert.match(manifest, /android:authorities="\$\{applicationId\}\.updates"/);

  const manager = read("android-app/app/src/main/java/ai/tmd/assistant/UpdateManager.java");
  assert.match(manager, /https:\/\/t-m-d-ai\.vercel\.app\/android-update\.json/, "updates come from the project's own HTTPS manifest");
  assert.match(manager, /MessageDigest\.getInstance\("SHA-256"\)/, "the downloaded APK must be hashed");
  assert.match(manager, /sameSigner\(installed, archive\)/, "an APK signed by another key must be refused before install");
  assert.match(manager, /getPackageArchiveInfo/, "package name and versionCode are checked before install");
  assert.match(manager, /REQUEST_INSTALL_PACKAGES|canRequestPackageInstalls/, "the system install permission is respected");
  assert.match(manager, /MarkDismissed|markDismissed/, "«لاحقًا» must not nag again for the same version");

  const activity = read("android-app/app/src/main/java/ai/tmd/assistant/MainActivity.java");
  assert.match(activity, /ACTION_UPDATE/);
  assert.match(activity, /لن يبدأ التنزيل قبل ضغطك/, "nothing is downloaded before the user taps update");
  assert.match(activity, /تحديث الآن/);

  const builder = read("scripts/android-update-manifest.py");
  assert.match(builder, /sha256/);
  assert.match(builder, /Aso-AI-Control\.apk/);
  assert.match(builder, /Aso-AI\.apk/);

  const workflow = read(".github/workflows/android-apk.yml");
  assert.match(workflow, /android-update\.json/, "CI must publish the manifest with the APKs");
  assert.match(workflow, /signing key changed/, "CI must stop publishing when the signature changes");
  assert.match(workflow, /versionCode \$NEW_CODE is not greater/, "CI must not republish the same versionCode");
});


test("the published update manifest matches the committed APKs byte for byte", () => {
  const file = path.join(ROOT, "android-update.json");
  assert.ok(fs.existsSync(file), "CI must publish android-update.json next to the APKs");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(manifest.versionCode, 10);
  assert.match(manifest.versionName, /^2\.5\.1/);
  for (const [edition, name] of [["control", "Aso-AI-Control.apk"], ["standard", "Aso-AI.apk"]]) {
    const bytes = fs.readFileSync(path.join(ROOT, name));
    const entry = manifest.apk[edition];
    assert.equal(entry.url, `https://t-m-d-ai.vercel.app/${name}`);
    assert.equal(entry.size, bytes.length, `${name} size must match its manifest entry`);
    assert.equal(entry.sha256, crypto.createHash("sha256").update(bytes).digest("hex"),
      `${name} SHA-256 must match its manifest entry`);
  }
});
