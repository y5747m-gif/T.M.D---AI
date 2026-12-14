"use strict";

(() => {
  const STORAGE_KEY = "tmd_idle_shutter_timeout_v1";
  const DEFAULT_TIMEOUT = 10000;
  const SLAT_COUNT = 14;
  const MOTION_MS = 620;
  const STAGGER_MS = 28;
  const root = document.documentElement;
  const timeoutControl = document.getElementById("idleShutterTimeout");
  if (!timeoutControl || !document.body) return;

  let timeout = DEFAULT_TIMEOUT;
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY));
    if ([0, 10000, 30000, 60000, 300000, 600000].includes(saved)) timeout = saved;
  } catch (_) { /* Storage can be disabled; the page still works with defaults. */ }
  timeoutControl.value = String(timeout);

  const shutter = document.createElement("div");
  shutter.className = "idle-shutter";
  shutter.hidden = true;
  shutter.setAttribute("aria-hidden", "true");
  shutter.innerHTML = `<div class="idle-shutter__slats" aria-hidden="true"></div><div class="idle-shutter__rail idle-shutter__rail--start" aria-hidden="true"></div><div class="idle-shutter__rail idle-shutter__rail--end" aria-hidden="true"></div><div class="idle-shutter__housing" aria-hidden="true"><span class="idle-shutter__roller"></span><span class="idle-shutter__housing-cap idle-shutter__housing-cap--start"></span><span class="idle-shutter__housing-cap idle-shutter__housing-cap--end"></span></div><div class="idle-shutter__bottom-bar" aria-hidden="true"><span class="idle-shutter__grip"></span></div><div class="idle-shutter__hint">آسو معك — اسحب الباب لأعلى للمتابعة</div><button class="idle-shutter__prompt" type="button" aria-label="اسحب لأعلى لفتح الشاشة والعودة إلى آسو"><span class="idle-shutter__arrow" aria-hidden="true">↑</span><span>اسحب لأعلى للمتابعة</span></button>`;
  const slats = shutter.querySelector(".idle-shutter__slats");
  for (let i = 0; i < SLAT_COUNT; i += 1) {
    const slat = document.createElement("div");
    slat.className = "idle-shutter__slat";
    slat.style.top = `${(i * 100) / SLAT_COUNT}%`;
    slat.style.setProperty("--slat-height", `${100 / SLAT_COUNT}%`);
    slat.style.transitionDelay = `${i * STAGGER_MS}ms`;
    slats.appendChild(slat);
  }
  document.body.appendChild(shutter);

  let idleTimer = 0;
  let animationTimer = 0;
  let pointerStartY = null;
  let state = "open";
  const prompt = shutter.querySelector(".idle-shutter__prompt");

  function clearIdleTimer() {
    window.clearTimeout(idleTimer);
    idleTimer = 0;
  }

  function hasBlockingWork() {
    return Boolean(
      document.querySelector(".loading-message") ||
      document.querySelector(".modal-backdrop:not(.hidden)")
    );
  }

  function startTimer() {
    clearIdleTimer();
    if (!timeout || document.visibilityState === "hidden" || state !== "open") return;
    idleTimer = window.setTimeout(() => {
      if (hasBlockingWork()) {
        startTimer();
        return;
      }
      closeShutter();
    }, timeout);
  }

  function closeShutter() {
    if (state !== "open" || document.visibilityState === "hidden") return;
    clearIdleTimer();
    state = "closing";
    shutter.hidden = false;
    shutter.setAttribute("aria-hidden", "false");
    shutter.classList.add("is-active", "is-closing");
    shutter.classList.remove("is-opening", "is-closed");
    window.clearTimeout(animationTimer);
    animationTimer = window.setTimeout(() => {
      if (state !== "closing") return;
      state = "closed";
      shutter.classList.remove("is-closing");
      shutter.classList.add("is-closed");
      // Reverse stagger order, so the shutter rolls upward from the bottom.
      shutter.querySelectorAll(".idle-shutter__slat").forEach((slat, index) => {
        slat.style.transitionDelay = `${(SLAT_COUNT - 1 - index) * STAGGER_MS}ms`;
      });
    }, MOTION_MS + (SLAT_COUNT - 1) * STAGGER_MS + 80);
  }

  function openShutter() {
    if (state !== "closed" && state !== "closing") return;
    state = "opening";
    shutter.classList.remove("is-closing", "is-closed");
    shutter.classList.add("is-opening");
    shutter.querySelectorAll(".idle-shutter__slat").forEach((slat, index) => {
      slat.style.transitionDelay = `${(SLAT_COUNT - 1 - index) * STAGGER_MS}ms`;
    });
    window.clearTimeout(animationTimer);
    animationTimer = window.setTimeout(() => {
      if (state !== "opening") return;
      state = "open";
      shutter.classList.remove("is-opening", "is-active");
      shutter.hidden = true;
      shutter.setAttribute("aria-hidden", "true");
      startTimer();
    }, MOTION_MS + (SLAT_COUNT - 1) * STAGGER_MS + 80);
  }

  timeoutControl.addEventListener("change", () => {
    const value = Number(timeoutControl.value);
    timeout = [0, 10000, 30000, 60000, 300000, 600000].includes(value) ? value : DEFAULT_TIMEOUT;
    try { window.localStorage.setItem(STORAGE_KEY, String(timeout)); } catch (_) { /* Ignore storage errors. */ }
    startTimer();
  });

  // Meaningful activity resets the idle countdown; pointer movement alone does not.
  ["pointerdown", "keydown", "touchstart", "wheel", "input", "change", "click", "scroll"].forEach((eventName) => {
    document.addEventListener(eventName, () => {
      if (state === "closed" || state === "closing") return;
      if (state === "opening") return;
      startTimer();
    }, { passive: eventName !== "keydown" });
  });

  prompt.addEventListener("pointerdown", (event) => {
    pointerStartY = event.clientY;
    if (prompt.setPointerCapture) prompt.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  prompt.addEventListener("pointerup", (event) => {
    if (pointerStartY !== null && pointerStartY - event.clientY >= 36) openShutter();
    pointerStartY = null;
  });
  prompt.addEventListener("pointercancel", () => { pointerStartY = null; });
  prompt.addEventListener("click", () => openShutter());
  shutter.addEventListener("pointerdown", (event) => {
    if (event.target === prompt || prompt.contains(event.target)) return;
    pointerStartY = event.clientY;
  });
  shutter.addEventListener("pointerup", (event) => {
    if (pointerStartY !== null && pointerStartY - event.clientY >= 48) openShutter();
    pointerStartY = null;
  });
  shutter.addEventListener("pointercancel", () => { pointerStartY = null; });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") clearIdleTimer();
    else if (state === "open") startTimer();
  });

  startTimer();
})();
