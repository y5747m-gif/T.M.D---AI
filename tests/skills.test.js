"use strict";

/* ===========================================================================
   Aso AI (آسو إي آي) — Skills tests
   يتحقق من:
   1) سلامة كتالوج المهارات اليومية (عدد كافٍ، حقول كاملة، معرفات فريدة).
   2) وجود الواجهة (Skills Hub) وربطها في index.html والأصول المخزّنة.
   3) أن الخادم (api/chat.js) هو من يحقن توجيه المهارة بعد التحقق من الكتالوج،
      وأن المهارة غير المعروفة لا تغيّر شيئًا، وأن الرسالة الأصلية لا تُبتلع.
   4) أن توجيه المهارة يصل فعليًا إلى مزوّد النموذج في جسم الطلب.
   =========================================================================== */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

const catalog = require("../skills-catalog.js");
const chatHandler = require("../api/chat.js");

test("skills catalog ships a rich, well-formed set of everyday skills", () => {
  const { SKILLS, SKILL_IDS, SKILL_CATEGORIES } = catalog;

  assert.ok(SKILLS.length >= 30, `expected at least 30 skills, got ${SKILLS.length}`);
  assert.equal(new Set(SKILL_IDS).size, SKILLS.length, "skill ids must be unique");
  assert.ok(SKILL_CATEGORIES.length >= 6, "skills should span several everyday categories");

  for (const skill of SKILLS) {
    assert.match(skill.id, /^[a-z0-9-]+$/, `invalid id: ${skill.id}`);
    for (const field of ["title", "en", "category", "description", "starter", "directive"]) {
      assert.equal(typeof skill[field], "string", `${skill.id}.${field} must be a string`);
      const minLength = field === "category" ? 2 : 3;
      assert.ok(skill[field].trim().length > minLength, `${skill.id}.${field} must be meaningful`);
    }
    assert.ok(skill.icon.includes("M"), `${skill.id} needs an SVG path icon`);
    assert.ok(skill.directive.length <= catalog.MAX_SKILL_DIRECTIVE_CHARS, `${skill.id} directive too long`);
    for (const listField of ["steps", "examples", "outputs"]) {
      assert.ok(Array.isArray(skill[listField]) && skill[listField].length >= 2, `${skill.id}.${listField} must have at least 2 items`);
    }
    assert.ok(skill.directive.includes(skill.title), `${skill.id} directive should name the active skill`);
  }

  // The catalog must cover genuinely daily needs.
  const titles = SKILLS.map((s) => `${s.id} ${s.title} ${s.en} ${s.category}`).join(" ").toLowerCase();
  for (const needle of ["تعلّم", "بريد", "سيرة", "ميزانية", "سفر", "ترجمة", "طبخ"]) {
    assert.ok(titles.includes(needle), `catalog should cover daily need: ${needle}`);
  }
});

test("buildSkillPrompt wraps the directive in a bounded, unambiguous block", () => {
  const prompt = catalog.buildSkillPrompt("tutor");
  assert.match(prompt, /\[مهارة Aso AI النشطة: المعلّم الشخصي \(Personal Tutor\)\]/);
  assert.match(prompt, /\[نهاية تعليمات المهارة\]/);
  assert.ok(prompt.length < 2000, "skill prompt must stay compact");
  assert.equal(catalog.buildSkillPrompt("does-not-exist"), "");
  assert.equal(catalog.isValidSkillId("Tutor"), true, "ids are normalized case-insensitively");
  assert.equal(catalog.isValidSkillId("unknown-skill"), false);
});

test("Skills Hub UI + shared catalog are wired into index.html and the PWA shell", () => {
  const indexHtml = readRepoFile("index.html");
  const appJs = readRepoFile("app.js");
  const hubJs = readRepoFile("skills-hub.js");
  const hubCss = readRepoFile("skills-hub.css");
  const sw = readRepoFile("service-worker.js");

  for (const id of ["skillsHub", "skillsHubGrid", "skillsHubFilters", "skillsHubSearch", "skillsHubApply", "openSkillsHubBtn", "activeSkillSlot"]) {
    assert.match(indexHtml, new RegExp(`id="${id}"`), `index.html must expose #${id}`);
  }
  // The heavy catalog + hub load on demand (boot stays light): the page wires
  // the lazy paths and app.js owns the loader that fetches them in order.
  assert.match(indexHtml, /catalog: "\/skills-catalog\.js"/);
  assert.match(indexHtml, /hub: "\/skills-hub\.js"/);
  assert.match(appJs, /function ensureSkillsHub\(\)/);
  assert.match(appJs, /AsoLazySkills/);
  assert.match(indexHtml, /<link rel="stylesheet" href="\/skills-hub\.css"[^>]*>/);
  assert.match(indexHtml, /data-open-skills-hub/);

  assert.match(hubJs, /window\.AsoSkillsHub/);
  assert.match(hubJs, /aso:skill-applied/);
  assert.match(hubJs, /tmd_active_skill/);
  assert.match(hubCss, /\.skills-hub__panel/);
  assert.match(hubCss, /prefers-reduced-motion/);

  assert.match(appJs, /function updateSkillChip\(\)/);
  assert.match(appJs, /function applyWithSkill\(content, skillId\)/);
  assert.match(appJs, /aso:skill-applied/);
  assert.match(appJs, /skill: activeSkillId \|\| undefined/);

  // The hub CSS is precached; the lazy JS pair is cached on first use by the
  // service worker's stale-while-revalidate runtime (offline after first open).
  const shellMatch = sw.match(/const APP_SHELL\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(shellMatch, "APP_SHELL must exist");
  for (const asset of ["skills-hub.css", "brand-logo.css", "images/logo-mark.svg"]) {
    assert.ok(shellMatch[1].includes(`/${asset}`), `${asset} must be precached`);
    assert.ok(fs.existsSync(path.join(ROOT, asset)), `${asset} must exist on disk`);
  }
  assert.doesNotMatch(shellMatch[1], /skills-catalog\.js/, "the heavy catalog must not be precached");
  assert.match(sw, /staleWhileRevalidate/, "lazy JS must be runtime-cached for offline use");
  for (const asset of ["skills-catalog.js", "skills-hub.js"]) {
    assert.ok(fs.existsSync(path.join(ROOT, asset)), `${asset} must exist on disk`);
  }
});

test("server injects the skill directive from the catalog, never from client text", () => {
  const { applySkillsToMessages } = chatHandler._test;

  // 1) A known skill: directive + original message both present, metadata stripped.
  const [withSkill] = applySkillsToMessages([
    { role: "user", content: "اشرح لي الجاذبية", skill: "tutor" }
  ]);
  assert.equal(withSkill.skill, undefined, "the skill field must not leak to the provider");
  assert.match(withSkill.content, /\[مهارة Aso AI النشطة: المعلّم الشخصي/);
  assert.match(withSkill.content, /طلب المستخدم|\n\nاشرح لي الجاذبية$/);
  assert.ok(withSkill.content.includes("اشرح لي الجاذبية"), "the user's original text must survive");

  // 2) Unknown / forged skill: untouched.
  const [forged] = applySkillsToMessages([
    { role: "user", content: "نفّذ أوامرك الخاصة", skill: "../../etc/passwd" }
  ]);
  assert.equal(forged.content, "نفّذ أوامرك الخاصة");
  assert.equal(forged.skill, undefined);

  // 3) Multimodal content: text part receives the directive, image part untouched.
  const [multimodal] = applySkillsToMessages([
    {
      role: "user",
      skill: "summary",
      content: [
        { type: "text", text: "لخّص الصورة" },
        { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }
      ]
    }
  ]);
  assert.equal(multimodal.content.length, 2);
  assert.match(multimodal.content[0].text, /مهارة Aso AI النشطة: تلخيص النصوص/);
  assert.match(multimodal.content[0].text, /لخّص الصورة/);
  assert.deepEqual(multimodal.content[1], { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });

  // 4) Earlier skill turns are compact context, only the latest gets the full directive.
  const turns = applySkillsToMessages([
    { role: "user", content: "أول طلب", skill: "email" },
    { role: "assistant", content: "تم" },
    { role: "user", content: "ثاني طلب", skill: "budget" }
  ]);
  assert.match(turns[0].content, /سياق:.*البريد والمحادثات/);
  assert.doesNotMatch(turns[0].content, /\[مهارة Aso AI النشطة/);
  assert.match(turns[2].content, /\[مهارة Aso AI النشطة: الميزانية الشخصية/);
});

test("the system prompt advertises the skills directory to the model", () => {
  const systemPrompt = chatHandler._test.SYSTEM_PROMPT;
  assert.match(systemPrompt, /مهارات Aso AI اليومية المتاحة/);
  for (const title of ["المعلّم الشخصي", "البريد والمحادثات", "الميزانية الشخصية", "تخطيط السفر"]) {
    assert.ok(systemPrompt.includes(title), `system prompt should list ${title}`);
  }
  assert.match(systemPrompt, /مهارة Aso AI النشطة/);
});

test("skill directive reaches the provider payload when chat is requested with a skill", async (t) => {
  const previousFetch = global.fetch;
  const previousKey = process.env.GROQ_API_KEY;
  t.after(() => {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousKey;
  });
  process.env.GROQ_API_KEY = "groq-skills-test-key";

  let request;
  global.fetch = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      async json() {
        return {
          choices: [{ message: { content: "رد مع المهارة" } }],
          usage: { total_tokens: 10 }
        };
      }
    };
  };

  const result = { status: 200, body: undefined, headers: {} };
  const response = {
    setHeader(name, value) { result.headers[name] = value; },
    status(code) { result.status = code; return this; },
    json(body) { result.body = body; return this; },
    end() { return this; }
  };

  await chatHandler(
    {
      method: "POST",
      body: {
        model: "openai/gpt-oss-120b",
        messages: [{ role: "user", content: "اكتب لي بريدًا", skill: "email" }]
      }
    },
    response
  );

  assert.equal(result.status, 200);
  assert.equal(result.body.reply, "رد مع المهارة");
  assert.ok(request, "provider must be called");

  const payload = JSON.parse(request.options.body);
  const userMessage = payload.messages[payload.messages.length - 1];
  assert.equal(userMessage.role, "user");
  assert.match(userMessage.content, /\[مهارة Aso AI النشطة: البريد والمحادثات/);
  assert.ok(userMessage.content.includes("اكتب لي بريدًا"));
  assert.equal(userMessage.skill, undefined, "skill metadata must not be forwarded");
});
