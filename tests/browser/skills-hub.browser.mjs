/* Skills Hub browser-ish test: boots the REAL index.html + catalog + hub in jsdom,
   opens the hub, filters, searches, selects a skill, applies it, and then runs the
   real app.js send flow to prove the `skill` field travels with the chat request. */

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
["jsdomError", "error"].forEach((kind) => {
  virtualConsole.on(kind, (...args) => {
    const message = args.map((v) => (v?.stack ? v.stack : String(v))).join(" ");
    if (/Not implemented: (HTMLFormElement|window\.open|scrollTo|navigator\.clipboard|document\.execCommand|speechSynthesis|SpeechSynthesis|Element\.scrollIntoView)/.test(message)) return;
    errors.push(message);
  });
});
virtualConsole.on("warn", () => {});
virtualConsole.on("log", () => {});

const html = readFileSync(resolve(root, "index.html"), "utf8");
const dom = new JSDOM(html, {
  url: "https://t-m-d-ai.vercel.app/",
  runScripts: "outside-only",
  pretendToBeVisual: true,
  virtualConsole,
});
const { window } = dom;
const { document } = window;

window.matchMedia = window.matchMedia || ((q) => ({
  matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
}));
window.HTMLElement.prototype.scrollIntoView = function () {};
window.HTMLCanvasElement.prototype.getContext = () => ({
  fillRect() {}, clearRect() {}, drawImage() {}, save() {}, restore() {},
  beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
  arc() {}, translate() {}, rotate() {}, scale() {},
  createRadialGradient: () => ({ addColorStop() {} }),
  createLinearGradient: () => ({ addColorStop() {} }),
  setTransform() {}, measureText: () => ({ width: 10 }), fillText() {}, strokeText() {},
});

let fetchCalls = [];
window.fetch = async (url, opts) => {
  fetchCalls.push({ url: String(url), body: opts?.body ? JSON.parse(opts.body) : null });
  await new Promise((r) => setTimeout(r, 10));
  return {
    ok: true,
    status: 200,
    json: async () => ({ ok: true, reply: "رد تجريبي", model: "openai/gpt-oss-120b", provider: "groq", usage: { total_tokens: 5 } }),
  };
};

const run = (file) => {
  try {
    window.eval(readFileSync(resolve(root, file), "utf8"));
  } catch (e) {
    check(`${file} evaluates`, false, e.stack);
  }
};

run("skills-catalog.js");
run("skills-hub.js");
run("app.js");

await new Promise((r) => setTimeout(r, 80));
const skip = document.getElementById("lampSkip");
skip?.click();
await new Promise((r) => setTimeout(r, 1300));

const hub = document.getElementById("skillsHub");
const grid = document.getElementById("skillsHubGrid");
const search = document.getElementById("skillsHubSearch");
const applyBtn = document.getElementById("skillsHubApply");

check("catalog exposes 30+ skills to the window", window.AsoSkills?.SKILLS?.length >= 30, String(window.AsoSkills?.SKILLS?.length));
check("skills hub starts hidden", hub.classList.contains("hidden"));
check("topbar exposes the skills button", !!document.getElementById("openSkillsHubBtn"));

document.getElementById("openSkillsHubBtn").click();
await new Promise((r) => setTimeout(r, 30));
check("clicking the topbar button opens the hub", !hub.classList.contains("hidden"));
check("hub renders all skill cards", grid.querySelectorAll("[data-skill]").length === window.AsoSkills.SKILLS.length, String(grid.querySelectorAll("[data-skill]").length));
check("category chips render", document.querySelectorAll("#skillsHubFilters [data-category]").length >= 6);

// search narrows the grid
search.value = "ميزانية";
search.dispatchEvent(new window.Event("input", { bubbles: true }));
await new Promise((r) => setTimeout(r, 20));
const searchCount = grid.querySelectorAll("[data-skill]").length;
check("search narrows the grid and keeps the budget skill", searchCount > 0 && searchCount < window.AsoSkills.SKILLS.length && !!grid.querySelector('[data-skill="budget"]'), String(searchCount));
search.value = "";
search.dispatchEvent(new window.Event("input", { bubbles: true }));

// category filter
const workChip = document.querySelector('#skillsHubFilters [data-category="عمل"]');
workChip?.click();
await new Promise((r) => setTimeout(r, 20));
const workCount = window.AsoSkills.SKILLS.filter((s) => s.category === "عمل").length;
check("category chip filters skills", grid.querySelectorAll("[data-skill]").length === workCount, `${grid.querySelectorAll("[data-skill]").length} vs ${workCount}`);
document.querySelector('#skillsHubFilters [data-category=""]').click();

// select + preview
const emailCard = grid.querySelector('[data-skill="email"]');
emailCard.click();
await new Promise((r) => setTimeout(r, 20));
check("selecting a card shows the preview", !document.getElementById("skillsHubPreviewBody").classList.contains("hidden"));
check("preview shows skill name", document.getElementById("skillsHubPreviewName").textContent === "البريد والمحادثات");
check("apply button enables", applyBtn.disabled === false);

// apply -> active skill, input filled, hub closed
applyBtn.click();
await new Promise((r) => setTimeout(r, 30));
check("apply closes the hub", hub.classList.contains("hidden"));
check("apply fills the composer with the starter", document.getElementById("input").value.length > 5);
check("active chip appears above the composer", !document.getElementById("activeSkillSlot").hidden);
check("active skill stored in localStorage", window.localStorage.getItem("tmd_active_skill") === "email", String(window.localStorage.getItem("tmd_active_skill")));
check("hub state tracks active skill", window.AsoSkillsHub.getActiveSkill()?.id === "email");

// send the message through the REAL app flow
document.getElementById("send").click();
await new Promise((r) => setTimeout(r, 120));
const chatCall = fetchCalls.filter((c) => c.url.includes("/api/chat")).pop();
check("chat request sent", !!chatCall);
const lastUser = chatCall?.body?.messages?.filter((m) => m.role === "user").pop();
check("chat request carries the skill metadata", lastUser?.skill === "email", JSON.stringify(lastUser));
check("chat request keeps clean user text (directive injected server-side)", lastUser?.content && !lastUser.content.includes("مهارة Aso AI النشطة"), String(lastUser?.content)?.slice(0, 80));
check("user message renders the skill badge", !!document.querySelector(".message.user .message-skill-badge"), document.querySelector(".message.user")?.textContent?.slice(0, 60));

// clear active skill from the chip
document.querySelector(".active-skill-chip__clear")?.click();
await new Promise((r) => setTimeout(r, 20));
check("clearing the chip hides it", document.getElementById("activeSkillSlot").hidden);
check("clearing removes stored skill", window.localStorage.getItem("tmd_active_skill") === null);

// double-click a card applies immediately with an example
document.getElementById("openSkillsHubBtn").click();
await new Promise((r) => setTimeout(r, 20));
const tutorCard = grid.querySelector('[data-skill="tutor"]');
tutorCard.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
await new Promise((r) => setTimeout(r, 30));
check("double-click applies the skill", window.AsoSkillsHub.getActiveSkill()?.id === "tutor");
check("double-click closes the hub", hub.classList.contains("hidden"));

// Escape closes
document.getElementById("openSkillsHubBtn").click();
await new Promise((r) => setTimeout(r, 20));
document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
await new Promise((r) => setTimeout(r, 20));
check("Escape closes the hub", hub.classList.contains("hidden"));

check("no unexpected runtime errors", errors.length === 0, errors.slice(0, 3).join(" | ").slice(0, 400));

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
