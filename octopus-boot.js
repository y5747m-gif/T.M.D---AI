/* ===========================================================================
   ASO Octopus Arms — Startup Animation controller
   Builds the boot overlay, runs the timeline (mark -> arms -> grab last
   letter -> fling it -> seed the cursor), then hands off via "octo:boot-done".
   Safe: never blocks the app; if anything throws, the overlay is removed.
   =========================================================================== */
(function () {
  "use strict";
  var prefersReduced = window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var MARK_SVG =
    '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<defs>' +
    '<radialGradient id="obPlate" cx="38%" cy="28%" r="85%"><stop offset="0" stop-color="#0A2230"/><stop offset="46%" stop-color="#06141E"/><stop offset="100%" stop-color="#02050A"/></radialGradient>' +
    '<linearGradient id="obArm" x1="50" y1="52" x2="58" y2="14" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#0E5B53"/><stop offset="42%" stop-color="#19F0C3"/><stop offset="100%" stop-color="#7CFFB2"/></linearGradient>' +
    '</defs>' +
    '<rect x="2" y="2" width="96" height="96" rx="26" fill="url(#obPlate)" stroke="#19F0C3" stroke-width="1.4" stroke-opacity="0.55"/>' +
    '<g>' +
    '<path fill="url(#obArm)" d="M50 53 C45.5 45 44.5 35 48.5 27 C51.5 20.5 57.5 18.5 60 22.5 C61.4 24.8 59.3 27.2 56 27 C52.6 26.7 51.6 30.5 52.6 36 C53.6 41.2 54.6 47.5 52.6 53 Z"/>' +
    '<circle cx="58.4" cy="22.4" r="2.3" fill="#7CFFB2"/>' +
    '</g>' +
    '<g transform="rotate(45 50 50)"><path fill="url(#obArm)" d="M50 53 C45.5 45 44.5 35 48.5 27 C51.5 20.5 57.5 18.5 60 22.5 C61.4 24.8 59.3 27.2 56 27 C52.6 26.7 51.6 30.5 52.6 36 C53.6 41.2 54.6 47.5 52.6 53 Z"/><circle cx="58.4" cy="22.4" r="2.3" fill="#7CFFB2"/></g>' +
    '<g transform="rotate(90 50 50)"><path fill="url(#obArm)" d="M50 53 C45.5 45 44.5 35 48.5 27 C51.5 20.5 57.5 18.5 60 22.5 C61.4 24.8 59.3 27.2 56 27 C52.6 26.7 51.6 30.5 52.6 36 C53.6 41.2 54.6 47.5 52.6 53 Z"/><circle cx="58.4" cy="22.4" r="2.3" fill="#7CFFB2"/></g>' +
    '<g transform="rotate(135 50 50)"><path fill="url(#obArm)" d="M50 53 C45.5 45 44.5 35 48.5 27 C51.5 20.5 57.5 18.5 60 22.5 C61.4 24.8 59.3 27.2 56 27 C52.6 26.7 51.6 30.5 52.6 36 C53.6 41.2 54.6 47.5 52.6 53 Z"/><circle cx="58.4" cy="22.4" r="2.3" fill="#7CFFB2"/></g>' +
    '<g transform="rotate(180 50 50)"><path fill="url(#obArm)" d="M50 53 C45.5 45 44.5 35 48.5 27 C51.5 20.5 57.5 18.5 60 22.5 C61.4 24.8 59.3 27.2 56 27 C52.6 26.7 51.6 30.5 52.6 36 C53.6 41.2 54.6 47.5 52.6 53 Z"/><circle cx="58.4" cy="22.4" r="2.3" fill="#7CFFB2"/></g>' +
    '<g transform="rotate(225 50 50)"><path fill="url(#obArm)" d="M50 53 C45.5 45 44.5 35 48.5 27 C51.5 20.5 57.5 18.5 60 22.5 C61.4 24.8 59.3 27.2 56 27 C52.6 26.7 51.6 30.5 52.6 36 C53.6 41.2 54.6 47.5 52.6 53 Z"/><circle cx="58.4" cy="22.4" r="2.3" fill="#7CFFB2"/></g>' +
    '<g transform="rotate(270 50 50)"><path fill="url(#obArm)" d="M50 53 C45.5 45 44.5 35 48.5 27 C51.5 20.5 57.5 18.5 60 22.5 C61.4 24.8 59.3 27.2 56 27 C52.6 26.7 51.6 30.5 52.6 36 C53.6 41.2 54.6 47.5 52.6 53 Z"/><circle cx="58.4" cy="22.4" r="2.3" fill="#7CFFB2"/></g>' +
    '<g transform="rotate(315 50 50)"><path fill="url(#obArm)" d="M50 53 C45.5 45 44.5 35 48.5 27 C51.5 20.5 57.5 18.5 60 22.5 C61.4 24.8 59.3 27.2 56 27 C52.6 26.7 51.6 30.5 52.6 36 C53.6 41.2 54.6 47.5 52.6 53 Z"/><circle cx="58.4" cy="22.4" r="2.3" fill="#7CFFB2"/></g>' +
    '<ellipse cx="50" cy="46" rx="15.5" ry="17" fill="#072028" stroke="#19F0C3" stroke-width="0.9" stroke-opacity="0.6"/>' +
    '<ellipse cx="44" cy="44.5" rx="3.5" ry="4.3" fill="#BFFFF0"/><ellipse cx="56" cy="44.5" rx="3.5" ry="4.3" fill="#BFFFF0"/>' +
    '<circle cx="44" cy="44.5" r="1.5" fill="#04121A"/><circle cx="56" cy="44.5" r="1.5" fill="#04121A"/>' +
    '</svg>';

  var ARM_PATH = "M100 106 C90 92 88 70 96 52 C101 38 114 33 122 41 C126 45 121 51 113 50 C105 49 102 60 105 72 C108 86 110 98 104 106 Z";

  function build() {
    var root = document.createElement("div");
    root.className = "octo-boot";
    root.setAttribute("aria-hidden", "true");
    root.innerHTML =
      '<div class="octo-boot__stage">' +
        '<div class="octo-boot__halo"></div>' +
        '<svg class="octo-boot__arms" viewBox="0 0 200 200" aria-hidden="true">' +
          '<defs><linearGradient id="octoBootArmGrad" x1="100" y1="106" x2="122" y2="20" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0" stop-color="#0E5B53"/><stop offset="45%" stop-color="#19F0C3"/><stop offset="100%" stop-color="#7CFFB2"/></linearGradient></defs>' +
          '<g class="octo-arm" style="--octo-rot:0deg"><path d="' + ARM_PATH + '"/></g>' +
          '<g class="octo-arm" style="--octo-rot:45deg"><path d="' + ARM_PATH + '"/></g>' +
          '<g class="octo-arm" style="--octo-rot:90deg"><path d="' + ARM_PATH + '"/></g>' +
          '<g class="octo-arm" style="--octo-rot:135deg"><path d="' + ARM_PATH + '"/></g>' +
          '<g class="octo-arm" style="--octo-rot:180deg"><path d="' + ARM_PATH + '"/></g>' +
          '<g class="octo-arm" style="--octo-rot:225deg"><path d="' + ARM_PATH + '"/></g>' +
          '<g class="octo-arm" style="--octo-rot:270deg"><path d="' + ARM_PATH + '"/></g>' +
          '<g class="octo-arm" style="--octo-rot:315deg"><path d="' + ARM_PATH + '"/></g>' +
        '</svg>' +
        '<div class="octo-boot__mark">' + MARK_SVG + '</div>' +
        '<div class="octo-boot__word"><span>A</span><span>S</span><span class="octo-boot__last">U</span></div>' +
        '<div class="octo-boot__thrown" aria-hidden="true">U</div>' +
        '<div class="octo-boot__ripple" aria-hidden="true"></div>' +
      '</div>' +
      '<div class="octo-boot__hint" data-i18n="boot.hint">آسو يستيقظ من الأعماق...</div>';
    return root;
  }

  function run() {
    try {
      if (document.getElementById("octoBoot")) return;
      var root = build();
      document.body.appendChild(root);
      // force reflow then activate
      void root.offsetWidth;
      root.classList.add("is-active");

      var thrown = root.querySelector(".octo-boot__thrown");
      var ripple = root.querySelector(".octo-boot__ripple");
      var leaveAt = prefersReduced ? 600 : 3400;
      var flingAt = prefersReduced ? 200 : 2000;
      var rippleAt = prefersReduced ? 300 : 2650;

      var flung = false, rippled = false;
      var tFling = setTimeout(function () {
        if (flung) return; flung = true;
        thrown.classList.add("is-flung");
      }, flingAt);

      var tRipple = setTimeout(function () {
        if (rippled) return; rippled = true;
        // place ripple near where the letter "lands" (upper-right area)
        ripple.style.left = "78%";
        ripple.style.top = "26%";
        ripple.classList.add("is-out");
        document.dispatchEvent(new CustomEvent("octo:boot-done", {
          detail: { x: window.innerWidth * 0.78, y: window.innerHeight * 0.26 }
        }));
      }, rippleAt);

      // allow skipping
      function skip() {
        root.classList.add("is-skip");
        finish();
      }
      root.addEventListener("click", skip);
      var tSkip = setTimeout(skip, 6000); // auto safety

      var finished = false;
      function finish() {
        if (finished) return; finished = true;
        clearTimeout(tFling); clearTimeout(tRipple); clearTimeout(tSkip);
        root.classList.remove("is-active");
        root.classList.add("is-leaving");
        setTimeout(function () {
          if (root.parentNode) root.parentNode.removeChild(root);
        }, 520);
      }

      setTimeout(finish, leaveAt);
    } catch (e) {
      var bad = document.getElementById("octoBoot");
      if (bad && bad.parentNode) bad.parentNode.removeChild(bad);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", run);
  } else {
    run();
  }
})();
