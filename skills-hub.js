"use strict";

/* ===========================================================================
   ASO (آسو الأذرع الأخطبوطية) — Skills Hub (واجهة المهارات اليومية)
   - تعمل مستقلة عن app.js والتفاصيل مشتركة عبر window.AsoSkills (الكتالوج).
   - تختار المهارة وتضع توجيهها في حقل المحادثة، ثم يلتقطه app.js ويحقنه في
     آخر رسالة مستخدم؛ والخادم (api/chat.js) يتحقق منه مرة أخرى فيعيد بناء
     التوجيه من الكتالوج نفسه حتى لا يمكن التلاعب به من المتصفح.
   - تحترم prefers-reduced-motion، وتغلق بـ Esc أو النقر خارج النافذة.
   =========================================================================== */

(function () {
  const SKILL_EVENT = "aso:skill-applied";
  const STORAGE_KEY = "tmd_active_skill";
  const catalog = window.AsoSkills;

  if (!catalog || !Array.isArray(catalog.SKILLS)) return;

  const state = {
    open: false,
    selected: "",
    category: "",
    query: "",
    active: ""
  };

  let hub, panel, grid, filters, search, closeBtn, applyBtn, exampleBtn, clearBtn, activeNote;
  let previewEmpty, previewBody, previewTitle, previewDesc, previewIcon, previewCategory, previewName, previewEn, previewText, previewSteps, previewBox, previewOutputs;
  let triggerBtn;
  let previouslyFocused = null;

  function $(selector) {
    return document.querySelector(selector);
  }

  function escapeHTML(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function reducedMotion() {
    try {
      return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (_) {
      return false;
    }
  }

  function readActive() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) || "";
    } catch (_) {
      return "";
    }
  }

  function persistActive(id) {
    try {
      if (id) window.localStorage.setItem(STORAGE_KEY, id);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch (_) {
      /* الوضع الخاص يمنع التخزين — المهارة تبقى في حالة الجلسة الحالية. */
    }
  }

  function setActive(id, silent) {
    const skill = catalog.getSkill(id);
    state.active = skill ? skill.id : "";
    persistActive(state.active);

    if (activeNote) {
      activeNote.textContent = state.active
        ? `المهارة النشطة: ${catalog.getSkill(state.active).title} — ستُطبَّق على الرسالة القادمة تلقائيًا.`
        : "لا توجد مهارة نشطة";
    }
    if (clearBtn) clearBtn.hidden = !state.active;
    if (triggerBtn) triggerBtn.classList.toggle("is-active-skill", Boolean(state.active));

    // الملصق الدائم يظهر في الشريحة فوق حقل الإدخال (app.js)؛ لا نغيّر placeholder
    // لأن أوضاع الذكاء (منافسة/مقارنة/بحث عميق) تستخدمه أيضًا.
    document.dispatchEvent(new CustomEvent(SKILL_EVENT, {
      detail: { id: state.active, skill: state.active ? catalog.getSkill(state.active) : null, silent: Boolean(silent) }
    }));
  }

  function iconSVG(skill) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${skill.icon}"/></svg>`;
  }

  function renderFilters() {
    if (!filters) return;
    const allLabel = `الكل <b>${catalog.SKILLS.length}</b>`;
    const chips = [
      `<button class="skills-hub__chip${state.category ? "" : " is-active"}" type="button" role="tab" aria-selected="${state.category ? "false" : "true"}" data-category="">${allLabel}</button>`
    ].concat(catalog.SKILL_CATEGORIES.map((cat) => {
      const count = catalog.SKILLS.filter((skill) => skill.category === cat).length;
      return `<button class="skills-hub__chip${state.category === cat ? " is-active" : ""}" type="button" role="tab" aria-selected="${state.category === cat}" data-category="${escapeHTML(cat)}">${escapeHTML(cat)} <b>${count}</b></button>`;
    }));
    filters.innerHTML = chips.join("");
  }

  function visibleSkills() {
    const q = state.query.trim().toLowerCase();
    return catalog.SKILLS.filter((skill) => {
      if (state.category && skill.category !== state.category) return false;
      if (!q) return true;
      return [skill.title, skill.en, skill.category, skill.description]
        .join(" ").toLowerCase().includes(q);
    });
  }

  function renderGrid() {
    if (!grid) return;
    const items = visibleSkills();
    if (!items.length) {
      grid.innerHTML = `
        <div class="skills-hub__empty">
          <span aria-hidden="true">✦</span>
          <strong>لا توجد مهارة بهذا الاسم بعد</strong>
          <p>جرّب كلمة أخرى، أو أرسل طلبك للمحادثة مباشرة وسيتولاه ASO.</p>
        </div>`;
      return;
    }
    grid.innerHTML = items.map((skill) => `
      <button class="skill-card${state.selected === skill.id ? " is-selected" : ""}${state.active === skill.id ? " is-active" : ""}"
        type="button" role="option" aria-selected="${state.selected === skill.id}" data-skill="${skill.id}">
        <span class="skill-card__icon">${iconSVG(skill)}</span>
        <span class="skill-card__body">
          <strong>${escapeHTML(skill.title)}</strong>
          <small>${escapeHTML(skill.category)} · ${escapeHTML(skill.en)}</small>
        </span>
        ${state.active === skill.id ? `<span class="skill-card__flag">نشطة</span>` : `<span class="skill-card__arrow" aria-hidden="true">↗</span>`}
      </button>
    `).join("");
  }

  function renderPreview() {
    const skill = catalog.getSkill(state.selected);
    if (!skill) {
      previewEmpty?.classList.remove("hidden");
      previewBody?.classList.add("hidden");
      if (previewTitle) previewTitle.textContent = "اختر مهارة لتظهر تفاصيلها هنا";
      if (previewDesc) previewDesc.textContent = "كل مهارة تأتي بتوجيهها الخاص ومراحلها وأمثلة طلبات جاهزة. اضغط أي بطاقة، جرّب المثال، ثم أرسل.";
      return;
    }

    previewEmpty?.classList.add("hidden");
    previewBody?.classList.remove("hidden");
    if (previewCategory) previewCategory.textContent = skill.category;
    if (previewName) previewName.textContent = skill.title;
    if (previewEn) previewEn.textContent = skill.en;
    if (previewIcon) previewIcon.innerHTML = iconSVG(skill);
    if (previewText) previewText.textContent = skill.description;
    if (previewSteps) {
      previewSteps.innerHTML = skill.steps
        .map((step, index) => `<span class="skills-hub__step"><i>${index + 1}</i>${escapeHTML(step)}</span>`)
        .join("");
    }
    if (previewBox) {
      previewBox.innerHTML = skill.examples
        .map((example) => `<button class="skills-hub__example" type="button" data-example="${escapeHTML(example)}">${escapeHTML(example)}</button>`)
        .join("");
    }
    if (previewOutputs) {
      previewOutputs.innerHTML = `<span class="skills-hub__outputs-label">تحصل على:</span>` +
        skill.outputs.map((out) => `<span>${escapeHTML(out)}</span>`).join("");
    }
    if (applyBtn) applyBtn.disabled = false;
  }

  function selectSkill(id) {
    const skill = catalog.getSkill(id);
    if (!skill) return;
    state.selected = skill.id;
    renderGrid();
    renderPreview();
    const card = grid?.querySelector(`[data-skill="${skill.id}"]`);
    if (card && card.scrollIntoView && window.innerWidth < 760) {
      try { card.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" }); } catch (_) {}
    }
  }

  function openHub(opts) {
    if (!hub) return;
    previouslyFocused = document.activeElement;
    hub.classList.remove("hidden");
    document.documentElement.classList.add("skills-hub-open");
    state.open = true;
    if (!state.selected && state.active) state.selected = state.active;
    renderFilters();
    renderGrid();
    renderPreview();
    persistActive(state.active);
    if (activeNote) {
      activeNote.textContent = state.active
        ? `المهارة النشطة: ${catalog.getSkill(state.active).title} — ستُطبَّق على الرسالة القادمة تلقائيًا.`
        : "لا توجد مهارة نشطة";
    }
    if (clearBtn) clearBtn.hidden = !state.active;
    if (opts && opts.focus !== false) {
      window.requestAnimationFrame(() => (search || closeBtn)?.focus());
    }
  }

  function closeHub(returnFocus = true) {
    if (!hub) return;
    hub.classList.add("hidden");
    document.documentElement.classList.remove("skills-hub-open");
    state.open = false;
    if (returnFocus && previouslyFocused && previouslyFocused.focus) {
      try { previouslyFocused.focus(); } catch (_) {}
    }
  }

  /* يضع المهارة في الحقل ويغلق النافذة، أو يملأ المثال المختار. */
  function applySkill(exampleText) {
    const skill = catalog.getSkill(state.selected);
    if (!skill) return;
    setActive(skill.id);

    const chatInput = document.getElementById("input");
    const text = exampleText || skill.starter;
    if (chatInput) {
      chatInput.value = text;
      chatInput.dispatchEvent(new Event("input", { bubbles: true }));
      chatInput.focus();
      try {
        chatInput.setSelectionRange(text.length, text.length);
      } catch (_) {}
    }
    closeHub(exampleText ? false : true);
  }

  function bindEvents() {
    $("#openSkillsHubBtn")?.addEventListener("click", (event) => {
      event.preventDefault();
      triggerBtn = $("#openSkillsHubBtn");
      openHub();
    });

    document.querySelectorAll("[data-open-skills-hub]").forEach((node) => {
      node.addEventListener("click", (event) => {
        event.preventDefault();
        triggerBtn = $("#openSkillsHubBtn");
        openHub();
      });
    });

    grid?.addEventListener("click", (event) => {
      const card = event.target.closest?.("[data-skill]");
      if (!card) return;
      selectSkill(card.dataset.skill);
    });

    grid?.addEventListener("dblclick", (event) => {
      const card = event.target.closest?.("[data-skill]");
      if (card) {
        selectSkill(card.dataset.skill);
        applySkill();
      }
    });

    filters?.addEventListener("click", (event) => {
      const chip = event.target.closest?.("[data-category]");
      if (!chip) return;
      state.category = chip.dataset.category || "";
      renderFilters();
      renderGrid();
    });

    search?.addEventListener("input", () => {
      state.query = search.value || "";
      renderGrid();
    });

    $("#skillsHubPreviewExamples")?.addEventListener("click", (event) => {
      const example = event.target.closest?.("[data-example]");
      if (!example) return;
      applySkill(example.dataset.example);
    });

    applyBtn?.addEventListener("click", () => applySkill());
    exampleBtn?.addEventListener("click", () => {
      const skill = catalog.getSkill(state.selected);
      if (skill) applySkill(skill.examples[0] || skill.starter);
    });

    clearBtn?.addEventListener("click", () => {
      setActive("");
      renderGrid();
      renderPreview();
      if (typeof window.showToast === "function") {
        window.showToast("أُلغيت المهارة النشطة — عاد ASO للمحادثة العادية.", "info");
      }
    });

    closeBtn?.addEventListener("click", () => closeHub());
    hub?.addEventListener("click", (event) => {
      if (event.target.hasAttribute?.("data-skills-close")) closeHub();
    });

    document.addEventListener("keydown", (event) => {
      if (!state.open) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        closeHub();
        return;
      }
      // حصر التركيز داخل النافذة (Tab / Shift+Tab) حتى لا يتسرب للخلفية.
      if (event.key === "Tab") {
        const focusables = Array.from(
          hub.querySelectorAll(
            'button:not([disabled]):not([hidden]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }, true);

    // Escape أعلاه يستخدم capture حتى يغلق النافذة قبل أي نافذة أخرى.
    document.addEventListener("aso:open-skills-hub", () => {
      triggerBtn = $("#openSkillsHubBtn");
      openHub();
    });
  }

  function init() {
    hub = $("#skillsHub");
    if (!hub) return;
    panel = hub.querySelector(".skills-hub__panel");
    grid = $("#skillsHubGrid");
    filters = $("#skillsHubFilters");
    search = $("#skillsHubSearch");
    closeBtn = $("#skillsHubClose");
    applyBtn = $("#skillsHubApply");
    exampleBtn = $("#skillsHubTryExample");
    clearBtn = $("#skillsHubClear");
    activeNote = $("#skillsHubActiveNote");
    previewEmpty = $("#skillsHubPreviewEmpty");
    previewBody = $("#skillsHubPreviewBody");
    previewTitle = $("#skillsHubPreviewTitle");
    previewDesc = $("#skillsHubPreviewDesc");
    previewIcon = $("#skillsHubPreviewIcon");
    previewCategory = $("#skillsHubPreviewCategory");
    previewName = $("#skillsHubPreviewName");
    previewEn = $("#skillsHubPreviewEn");
    previewText = $("#skillsHubPreviewText");
    previewSteps = $("#skillsHubPreviewSteps");
    previewBox = $("#skillsHubPreviewExamples");
    previewOutputs = $("#skillsHubPreviewOutputs");
    triggerBtn = $("#openSkillsHubBtn");

    state.active = catalog.isValidSkillId(readActive()) ? readActive() : "";

    const badge = $("#skillsCountBadge");
    if (badge) badge.textContent = String(catalog.SKILLS.length);
    if (applyBtn) applyBtn.disabled = true;

    bindEvents();
    renderFilters();
    renderGrid();
    renderPreview();
    if (activeNote) {
      activeNote.textContent = state.active
        ? `المهارة النشطة: ${catalog.getSkill(state.active).title} — ستُطبَّق على الرسالة القادمة تلقائيًا.`
        : "لا توجد مهارة نشطة";
    }
    if (clearBtn) clearBtn.hidden = !state.active;
    if (triggerBtn) triggerBtn.classList.toggle("is-active-skill", Boolean(state.active));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  /* الواجهة العامة — يستخدمها app.js لمعرفة المهارة النشطة وإلغائها */
  window.AsoSkillsHub = {
    open: openHub,
    close: closeHub,
    getActiveSkill() {
      return state.active ? catalog.getSkill(state.active) : null;
    },
    setActiveSkill(id, silent) {
      setActive(catalog.isValidSkillId(id) ? id : "", silent);
    },
    clearActiveSkill() {
      setActive("");
    },
    _state: state
  };
})();
