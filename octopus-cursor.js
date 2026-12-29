/* ===========================================================================
   Asu Octopus Arms — Octopus Cursor & Autonomous Phone Helper
   - Fine pointer (desktop): the octopus IS the pointer and handles every press.
   - Coarse pointer (phone): an autonomous octopus roams the UI, navigates to
     interactive elements and performs the taps. Toggle via the floating button.
   =========================================================================== */
(function () {
  "use strict";

  var CURSOR_SVG =
    '<svg viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<defs><radialGradient id="obcGrad" cx="40%" cy="32%" r="70%">' +
    '<stop offset="0" stop-color="#7CFFB2"/><stop offset="55%" stop-color="#19F0C3"/><stop offset="100%" stop-color="#0E5B53"/>' +
    '</radialGradient></defs>' +
    '<g fill="url(#obcGrad)">' +
    '<path d="M22 30 C16 30 13 33 14 37 C15 40 18 39 19 36 C20 33 21 33 22 35 C23 33 24 33 25 36 C26 39 29 40 30 37 C31 33 28 30 22 30 Z"/>' +
    '<ellipse cx="22" cy="18" rx="12" ry="11"/>' +
    '</g>' +
    '<ellipse cx="17.5" cy="17" rx="3" ry="3.6" fill="#04121A"/>' +
    '<ellipse cx="26.5" cy="17" rx="3" ry="3.6" fill="#04121A"/>' +
    '<circle cx="17.5" cy="16" r="1.1" fill="#BFFFF0"/><circle cx="26.5" cy="16" r="1.1" fill="#BFFFF0"/>' +
    '<circle cx="35" cy="9" r="1.2" fill="#7CFFB2"/><circle cx="9" cy="12" r="1" fill="#19F0C3"/>' +
    '</svg>';

  var isFine = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var root = document.documentElement;
  var cur = document.createElement("div");
  cur.className = "octo-cursor";
  cur.id = "octoCursor";
  cur.setAttribute("aria-hidden", "true");
  cur.innerHTML = '<div class="octo-cursor__body">' + CURSOR_SVG + '</div><div class="octo-cursor__ripple"></div>';
  document.body.appendChild(cur);

  var body = cur.querySelector(".octo-cursor__body");
  var ripple = cur.querySelector(".octo-cursor__ripple");

  var pos = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  var tgt = { x: pos.x, y: pos.y };
  var rafId = 0;

  function setTransform(x, y) {
    cur.style.transform = "translate3d(" + x + "px," + y + "px,0)";
  }

  /* ---------- ripple / press feedback ---------- */
  function press(x, y) {
    ripple.style.left = x + "px";
    ripple.style.top = y + "px";
    ripple.classList.remove("is-out");
    void ripple.offsetWidth;
    ripple.classList.add("is-out");
  }

  /* ---------- DESKTOP: octopus follows the pointer ---------- */
  function onMove(e) {
    tgt.x = e.clientX; tgt.y = e.clientY;
    if (!cur.classList.contains("is-visible")) cur.classList.add("is-visible");
  }
  function onOver(e) {
    var el = e.target;
    if (el && el.closest && el.closest('a,button,input,textarea,select,[role="button"],[data-open-app],.premium-button,.premium-install-chip')) {
      cur.classList.add("is-hover");
    } else {
      cur.classList.remove("is-hover");
    }
  }
  function onDown(e) {
    cur.classList.add("is-down");
    press(e.clientX, e.clientY);
  }
  function onUp(e) {
    cur.classList.remove("is-down");
    cur.classList.add("is-press");
    setTimeout(function () { cur.classList.remove("is-press"); }, 130);
  }

  function loop() {
    pos.x += (tgt.x - pos.x) * 0.28;
    pos.y += (tgt.y - pos.y) * 0.28;
    setTransform(Math.round(pos.x), Math.round(pos.y));
    rafId = requestAnimationFrame(loop);
  }

  /* ---------- PHONE: autonomous octopus helper ---------- */
  var roamTimer = 0, roaming = false, livePress = false;
  var SAFE_CLICK = '[data-open-app], .premium-button, .premium-install-chip, #premiumCompose button';
  function candidates() {
    var all = Array.prototype.slice.call(
      document.querySelectorAll('a, button, [role="button"], input, textarea, .premium-button, [data-open-app], .premium-install-chip, .skills-hub__btn')
    );
    return all.filter(function (el) {
      if (el.hasAttribute("data-octo-skip")) return false;
      if (el.offsetParent === null && getComputedStyle(el).visibility !== "visible") return false;
      var r = el.getBoundingClientRect();
      if (r.width < 6 || r.height < 6) return false;
      if (r.bottom < 0 || r.top > window.innerHeight) return false;
      return true;
    });
  }
  function roam() {
    if (!roaming) return;
    var list = candidates();
    if (!list.length) { roamTimer = setTimeout(roam, 1500); return; }
    var el = list[Math.floor(Math.random() * list.length)];
    var r = el.getBoundingClientRect();
    var cx = r.left + r.width / 2;
    var cy = r.top + r.height / 2;
    setTransform(cx, cy);
    cur.classList.add("is-visible");
    var isLink = el.tagName === "A" && el.getAttribute("href");
    var willClick = livePress && (el.matches(SAFE_CLICK) || el.hasAttribute("data-octo-act")) && !isLink;
    setTimeout(function () {
      if (!roaming) return;
      cur.classList.add("is-press");
      press(cx, cy);
      if (willClick && el.click) { try { el.click(); } catch (_) {} }
      setTimeout(function () { cur.classList.remove("is-press"); }, 220);
      roamTimer = setTimeout(roam, reduce ? 700 : 1400);
    }, reduce ? 300 : 900);
  }

  /* ---------- toggle UI ---------- */
  var toggle = document.createElement("button");
  toggle.className = "octo-cursor-toggle";
  toggle.type = "button";
  toggle.setAttribute("aria-pressed", "false");
  toggle.innerHTML =
    '<svg viewBox="0 0 44 44" aria-hidden="true">' +
    '<defs><radialGradient id="obcTG" cx="40%" cy="32%" r="70%"><stop offset="0" stop-color="#7CFFB2"/><stop offset="100%" stop-color="#0E5B53"/></radialGradient></defs>' +
    '<ellipse cx="22" cy="20" rx="12" ry="11" fill="url(#obcTG)"/><circle cx="17.5" cy="19" r="3" fill="#04121A"/><circle cx="26.5" cy="19" r="3" fill="#04121A"/></svg>' +
    '<span class="octo-cursor-toggle__label"></span>' +
    '<span class="octo-cursor-toggle__dot"></span>';
  document.body.appendChild(toggle);
  var label = toggle.querySelector(".octo-cursor-toggle__label");

  function refreshLabel() {
    if (isFine) {
      label.textContent = cur.classList.contains("is-on-fine") ? "مساعد الأخطبوط يعمل" : "تفعيل مؤشر الأخطبوط";
    } else {
      label.textContent = roaming ? "الأخطبوط يتنقل بالهاتف" : "مساعد الأخطبوط";
    }
    toggle.classList.toggle("is-on", isFine ? cur.classList.contains("is-on-fine") : roaming);
    toggle.setAttribute("aria-pressed", isFine ? String(cur.classList.contains("is-on-fine")) : String(roaming));
  }

  toggle.addEventListener("click", function () {
    if (isFine) {
      var on = !cur.classList.contains("is-on-fine");
      cur.classList.toggle("is-on-fine", on);
      root.setAttribute("data-octo-cursor", on ? "on" : "off");
      if (on) { cur.classList.add("is-visible"); loop(); }
    } else {
      roaming = !roaming;
      cur.classList.toggle("is-roaming", roaming);
      if (roaming) { cur.classList.add("is-visible"); roam(); }
      else { clearTimeout(roamTimer); cur.classList.remove("is-visible"); }
    }
    refreshLabel();
  });

  /* ---------- boot hand-off: start the cursor at the letter's landing point ---------- */
  document.addEventListener("octo:boot-done", function (e) {
    if (e.detail) { tgt.x = pos.x = e.detail.x; tgt.y = pos.y = e.detail.y; setTransform(pos.x, pos.y); }
  });

  /* ---------- init ---------- */
  if (isFine) {
    // default ON for desktop: the octopus handles the presses
    cur.classList.add("is-on-fine", "is-visible");
    root.setAttribute("data-octo-cursor", "on");
    document.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("mouseover", onOver, { passive: true });
    document.addEventListener("mousedown", onDown);
    document.addEventListener("mouseup", onUp);
    loop();
  }
  refreshLabel();
  window.addEventListener("resize", function () {
    if (!isFine && !roaming) setTransform(window.innerWidth / 2, window.innerHeight / 2);
  });
})();
