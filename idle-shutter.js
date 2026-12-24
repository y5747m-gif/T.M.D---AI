"use strict";

(() => {
  const STORAGE_KEY = "tmd_idle_shutter_timeout_v1";
  const DEFAULT_TIMEOUT = 10000;
  const ALLOWED_TIMEOUTS = [0, 10000, 30000, 60000, 300000, 600000];
  const CLOSE_MS = 680;
  const OPEN_MS = 560;
  // The door snaps open once the user has lifted more than this share of the
  // screen (covered <= OPEN_AT_COVERED) or flicks it upward faster than
  // FLICK_VELOCITY (px/ms). Pulling it back down settles it closed again.
  const OPEN_AT_COVERED = 0.45;
  const FLICK_VELOCITY = 0.35;
  const DRAG_EPSILON = 4;
  const VELOCITY_STALE_MS = 140;

  const root = document.documentElement;
  const timeoutControl = document.getElementById("idleShutterTimeout");
  if (!timeoutControl || !document.body) return;

  const reducedMotion = Boolean(
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const motionScale = reducedMotion ? 0.05 : 1;
  const now = () => (
    window.performance && typeof window.performance.now === "function"
      ? window.performance.now()
      : Date.now()
  );

  /* The applied timeout is 10 seconds out of the box; the visitor can pick a
     different value (or turn the shutter off) from the settings modal. */
  let timeout = DEFAULT_TIMEOUT;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    // Missing key -> null; Number(null) is 0, which would silently mean "off".
    if (stored !== null && stored !== "") {
      const saved = Number(stored);
      if (ALLOWED_TIMEOUTS.includes(saved)) timeout = saved;
    }
  } catch (_) { /* Storage can be disabled; the page still works with defaults. */ }
  timeoutControl.value = String(timeout);

  const shutter = document.createElement("div");
  shutter.className = "idle-shutter";
  shutter.hidden = true;
  shutter.setAttribute("aria-hidden", "true");
  shutter.dataset.state = "open";
  // A single solid brushed-steel curtain travels as one sheet with its bottom
  // rail attached, so it can follow the finger up and down without gaps.
  shutter.innerHTML = `<div class="idle-shutter__door" aria-hidden="true"><div class="idle-shutter__curtain"></div><div class="idle-shutter__bottom-bar"><span class="idle-shutter__grip"></span></div></div><div class="idle-shutter__rail idle-shutter__rail--start" aria-hidden="true"></div><div class="idle-shutter__rail idle-shutter__rail--end" aria-hidden="true"></div><div class="idle-shutter__housing" aria-hidden="true"><span class="idle-shutter__roller"></span><span class="idle-shutter__housing-cap idle-shutter__housing-cap--start"></span><span class="idle-shutter__housing-cap idle-shutter__housing-cap--end"></span></div><div class="idle-shutter__hint">آسو معك — اسحب الباب لأعلى للمتابعة</div><button class="idle-shutter__prompt" type="button" aria-label="اسحب لأعلى لفتح الشاشة والعودة إلى آسو"><span class="idle-shutter__arrow" aria-hidden="true">↑</span><span>اسحب لأعلى للمتابعة</span></button>`;
  document.body.appendChild(shutter);

  const door = shutter.querySelector(".idle-shutter__door");
  const prompt = shutter.querySelector(".idle-shutter__prompt");
  const hint = shutter.querySelector(".idle-shutter__hint");
  const HINT = hint.textContent;

  let state = "open"; // open | closing | closed | dragging | opening
  let covered = 0; // 0 = fully raised (site visible), 1 = fully lowered (site hidden)
  let idleTimer = 0;
  let animationTimer = 0;
  let drag = null;
  let suppressClickUntil = 0;

  function viewportHeight() {
    const rect = door.getBoundingClientRect ? door.getBoundingClientRect() : null;
    if (rect && rect.height > 1) return rect.height;
    return Math.max(1, window.innerHeight || root.clientHeight || 1);
  }

  function measureCovered() {
    const rect = door.getBoundingClientRect ? door.getBoundingClientRect() : null;
    if (rect && rect.height > 1) {
      return Math.min(1, Math.max(0, rect.bottom / rect.height));
    }
    return covered;
  }

  function applyCovered(value) {
    covered = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
    door.style.transform = `translate3d(0, ${((covered - 1) * 100).toFixed(3)}%, 0)`;
    shutter.style.setProperty("--idle-shutter-covered", covered.toFixed(3));
    shutter.classList.toggle("is-covering", covered > 0.001);
  }

  function setState(next) {
    state = next;
    shutter.dataset.state = next;
  }

  function clearIdleTimer() {
    window.clearTimeout(idleTimer);
    idleTimer = 0;
  }

  function hasBlockingWork() {
    return Boolean(
      document.querySelector(".loading-message") ||
      document.querySelector(".modal-backdrop:not(.hidden)") ||
      document.querySelector("#skillsHub:not(.hidden)") ||
      document.querySelector("#voicePanel:not([hidden])") ||
      document.querySelector("#countdownExperience:not([hidden])")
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

  function showShutter() {
    shutter.hidden = false;
    shutter.setAttribute("aria-hidden", "false");
    shutter.classList.add("is-active");
  }

  function hideShutter() {
    shutter.classList.remove("is-active", "is-covering");
    shutter.hidden = true;
    shutter.setAttribute("aria-hidden", "true");
  }

  function animateCovered(target, duration, done) {
    window.clearTimeout(animationTimer);
    const ms = Math.max(1, Math.round(duration * motionScale));
    shutter.style.setProperty("--idle-shutter-motion", `${ms}ms`);
    shutter.classList.add("is-animating");
    void door.offsetWidth; // flush the current transform so the transition runs from it
    applyCovered(target);
    animationTimer = window.setTimeout(() => {
      animationTimer = 0;
      if (state === "dragging") return; // grabbed mid-flight
      shutter.classList.remove("is-animating");
      done();
    }, ms + 30);
  }

  function settleClosed() {
    shutter.classList.remove("is-closing");
    shutter.classList.add("is-closed");
    setState("closed");
  }

  function finishOpen() {
    shutter.classList.remove("is-opening", "is-closing", "is-closed", "is-dragging");
    setState("open");
    applyCovered(0);
    hideShutter();
    startTimer();
  }

  function closeShutter() {
    if (state !== "open" || document.visibilityState === "hidden") return;
    clearIdleTimer();
    setState("closing");
    // The microphone stays open behind the door, so the door says so.
    hint.textContent = root.dataset.asoWake === "on"
      ? "الميكروفون مفتوح — قل «يلا يا آسو» لفتح الباب"
      : HINT;
    showShutter();
    shutter.classList.remove("is-opening", "is-dragging");
    shutter.classList.add("is-closing");
    animateCovered(1, CLOSE_MS, () => {
      if (state !== "closing") return;
      settleClosed();
    });
  }

  function openShutter() {
    if (state !== "closed" && state !== "closing" && state !== "dragging") return;
    clearIdleTimer();
    const travel = Math.max(0.15, covered);
    setState("opening");
    shutter.classList.remove("is-closed", "is-closing", "is-dragging");
    shutter.classList.add("is-opening");
    animateCovered(0, OPEN_MS * travel, () => {
      if (state !== "opening") return;
      finishOpen();
    });
  }

  function settleFromDrag(velocity) {
    // velocity is in px/ms; negative means the finger was moving upward.
    const wantsOpen = velocity <= -FLICK_VELOCITY
      ? true
      : velocity >= FLICK_VELOCITY
        ? false
        : covered <= OPEN_AT_COVERED;
    if (wantsOpen) {
      setState("opening");
      shutter.classList.remove("is-dragging", "is-closed", "is-closing");
      shutter.classList.add("is-opening");
      animateCovered(0, OPEN_MS * Math.max(0.15, covered), () => {
        if (state !== "opening") return;
        finishOpen();
      });
      return;
    }
    setState("closing");
    shutter.classList.remove("is-dragging", "is-closed", "is-opening");
    shutter.classList.add("is-closing");
    animateCovered(1, CLOSE_MS * Math.max(0.18, 1 - covered), () => {
      if (state !== "closing") return;
      settleClosed();
    });
  }

  /* ----- Finger / pointer tracking: the door follows the drag live. ----- */
  shutter.addEventListener("pointerdown", (event) => {
    if (state !== "closed" && state !== "closing") return;
    if (event.isPrimary === false) return;
    if (event.pointerType === "mouse" && typeof event.button === "number" && event.button !== 0) return;
    // A plain tap on the prompt is handled by the click handler below.
    if (prompt === event.target || (prompt.contains && prompt.contains(event.target))) return;
    const startedAt = now();
    const grabbedCovered = measureCovered();
    window.clearTimeout(animationTimer);
    animationTimer = 0;
    // Freeze the curtain exactly where it is, then drag from that point.
    shutter.classList.remove("is-animating", "is-closing", "is-closed", "is-opening");
    applyCovered(grabbedCovered);
    drag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startCovered: covered,
      height: viewportHeight(),
      lastY: event.clientY,
      lastTime: startedAt,
      lastMoveTime: startedAt,
      velocity: 0,
      moved: false,
    };
    setState("dragging");
    shutter.classList.add("is-dragging");
    try { if (shutter.setPointerCapture) shutter.setPointerCapture(event.pointerId); } catch (_) { /* Optional. */ }
  });

  window.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const y = event.clientY;
    const t = now();
    const dt = t - drag.lastTime;
    if (dt > 0) {
      const instant = (y - drag.lastY) / dt;
      drag.velocity = drag.velocity * 0.35 + instant * 0.65;
    }
    drag.lastY = y;
    drag.lastTime = t;
    drag.lastMoveTime = t;
    const dy = y - drag.startY;
    if (Math.abs(dy) > DRAG_EPSILON) drag.moved = true;
    // Moving up (dy < 0) raises the door and reveals the site; moving down
    // (dy > 0) lowers it and hides the site again — one-to-one with the finger.
    applyCovered(drag.startCovered + dy / drag.height);
    if (event.cancelable) event.preventDefault();
  }, { passive: false });

  function endDrag(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const finished = drag;
    drag = null;
    try { if (shutter.releasePointerCapture) shutter.releasePointerCapture(event.pointerId); } catch (_) { /* Optional. */ }
    if (finished.moved) suppressClickUntil = Date.now() + 400;
    const stale = now() - finished.lastMoveTime > VELOCITY_STALE_MS;
    const velocity = (event.type === "pointercancel" || stale) ? 0 : finished.velocity;
    settleFromDrag(velocity);
  }
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);

  // Tapping the prompt (or the closed door) lifts it; a click fired right after
  // a drag is ignored so releasing a half-raised door never reopens it.
  shutter.addEventListener("click", (event) => {
    if (Date.now() < suppressClickUntil) {
      event.preventDefault();
      return;
    }
    if (state === "closed") openShutter();
  });

  timeoutControl.addEventListener("change", () => {
    const value = Number(timeoutControl.value);
    timeout = ALLOWED_TIMEOUTS.includes(value) ? value : DEFAULT_TIMEOUT;
    try { window.localStorage.setItem(STORAGE_KEY, String(timeout)); } catch (_) { /* Ignore storage errors. */ }
    startTimer();
  });

  // Meaningful activity resets the idle countdown; pointer movement alone does not.
  ["pointerdown", "keydown", "touchstart", "wheel", "input", "change", "click", "scroll"].forEach((eventName) => {
    document.addEventListener(eventName, startTimer, { passive: eventName !== "keydown" });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") clearIdleTimer();
    else if (state === "open") startTimer();
  });

  // «يلا يا آسو» (voice-chat.js) lifts the door for the conversation.
  window.addEventListener("aso:wake", openShutter);

  applyCovered(0);
  startTimer();
})();
