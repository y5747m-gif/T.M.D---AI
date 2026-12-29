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
    '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><radialGradient id="obPlate" cx="38%" cy="28%" r="85%"><stop offset="0" stop-color="#0C332B"/><stop offset="50%" stop-color="#061A16"/><stop offset="100%" stop-color="#04100D"/></radialGradient><linearGradient id="obArm" x1="256" y1="118" x2="256" y2="472" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#25D3AC"/><stop offset="50%" stop-color="#109676"/><stop offset="1" stop-color="#0B7A6B"/></linearGradient></defs><rect x="2" y="2" width="96" height="96" rx="26" fill="url(#obPlate)" stroke="#19F0C3" stroke-width="1.4" stroke-opacity="0.55"/><g transform="translate(-14.09,-24.05) scale(0.25036)"><path d="M157.5 268.6 L155.3 278.6 L152.8 288.5 L150.2 298.6 L147.6 308.7 L145.1 318.8 L142.9 329.0 L141.2 339.1 L140.2 349.1 L139.9 359.0 L140.7 368.7 L142.7 378.1 L146.1 387.0 L151.0 395.4 L157.5 402.6 L162.5 399.3 L158.6 391.1 L156.1 383.3 L154.8 375.6 L154.5 367.7 L155.2 359.6 L156.6 351.3 L158.8 342.6 L161.5 333.7 L164.7 324.6 L168.2 315.1 L171.9 305.5 L175.6 295.6 L179.2 285.5 L182.5 275.4 Z" fill="#0A6B5C"/><path d="M329.5 275.5 L332.8 285.4 L336.4 295.2 L340.2 304.9 L343.9 314.3 L347.3 323.5 L350.5 332.4 L353.2 341.1 L355.4 349.5 L356.8 357.7 L357.5 365.5 L357.2 373.2 L355.9 380.7 L353.4 388.3 L349.5 396.3 L354.5 399.7 L361.0 392.7 L365.9 384.5 L369.2 375.7 L371.3 366.5 L372.1 357.0 L371.8 347.3 L370.8 337.5 L369.1 327.6 L366.9 317.7 L364.4 307.7 L361.8 297.8 L359.2 288.0 L356.7 278.3 L354.5 268.5 Z" fill="#0A6B5C"/><path d="M181.7 281.7 L180.4 293.5 L178.9 305.3 L177.4 317.2 L175.8 329.0 L174.4 340.8 L173.2 352.6 L172.3 364.2 L171.9 375.7 L172.1 387.0 L172.9 398.0 L174.7 408.7 L177.3 419.0 L181.1 428.7 L186.2 437.5 L191.8 435.3 L189.7 425.8 L188.3 416.6 L187.7 407.1 L187.9 397.4 L188.6 387.4 L190.0 377.1 L191.8 366.6 L194.0 355.7 L196.5 344.6 L199.3 333.3 L202.1 321.8 L205.0 310.1 L207.8 298.2 L210.3 286.3 Z" fill="#0E8A6E"/><path d="M301.7 286.4 L304.3 297.8 L307.0 309.3 L309.9 320.5 L312.7 331.6 L315.5 342.5 L318.0 353.1 L320.2 363.5 L322.0 373.6 L323.4 383.4 L324.1 393.0 L324.3 402.3 L323.7 411.4 L322.3 420.3 L320.2 429.4 L325.7 431.7 L330.9 423.2 L334.7 413.9 L337.3 403.9 L339.1 393.6 L339.9 383.0 L340.1 372.1 L339.7 361.0 L338.8 349.8 L337.6 338.5 L336.2 327.1 L334.6 315.7 L333.1 304.3 L331.6 293.0 L330.3 281.6 Z" fill="#0E8A6E"/><path d="M205.6 288.6 L205.2 301.6 L204.8 314.6 L204.3 327.5 L203.8 340.4 L203.4 353.3 L203.2 366.0 L203.1 378.5 L203.4 390.9 L204.0 403.0 L205.0 414.8 L206.5 426.3 L208.5 437.3 L211.3 447.9 L215.1 457.6 L221.0 456.4 L220.7 446.2 L220.5 435.9 L220.8 425.4 L221.4 414.4 L222.3 403.2 L223.5 391.7 L225.0 379.9 L226.8 367.8 L228.6 355.5 L230.6 343.0 L232.6 330.3 L234.7 317.4 L236.6 304.4 L238.4 291.4 Z" fill="url(#obArm)"/><path d="M273.6 291.3 L275.4 304.8 L277.3 318.3 L279.4 331.6 L281.4 344.8 L283.4 357.7 L285.2 370.5 L286.9 383.0 L288.5 395.2 L289.7 407.2 L290.6 418.8 L291.2 430.1 L291.5 441.1 L291.3 451.8 L291.0 462.3 L296.9 463.5 L300.7 453.3 L303.5 442.4 L305.5 431.0 L307.0 419.2 L308.0 407.0 L308.6 394.5 L308.9 381.7 L308.8 368.7 L308.6 355.6 L308.2 342.3 L307.7 328.9 L307.2 315.5 L306.8 302.1 L306.4 288.7 Z" fill="url(#obArm)"/><path d="M227.5 288.8 L227.5 299.7 L227.3 310.6 L227.1 321.5 L226.9 332.4 L226.8 343.2 L226.9 353.9 L227.0 364.5 L227.4 374.9 L228.1 385.1 L229.1 395.1 L230.5 404.8 L232.3 414.1 L234.7 423.0 L238.1 431.2 L243.9 430.1 L244.2 421.5 L244.4 412.9 L244.8 404.0 L245.5 394.8 L246.4 385.4 L247.6 375.7 L249.0 365.7 L250.5 355.6 L252.1 345.2 L253.8 334.7 L255.5 324.0 L257.2 313.2 L258.9 302.2 L260.5 291.2 Z" fill="url(#obArm)"/><path d="M251.5 291.1 L253.1 303.6 L254.8 316.2 L256.5 328.6 L258.2 340.9 L259.9 353.0 L261.5 364.9 L263.0 376.6 L264.4 388.1 L265.6 399.2 L266.5 410.1 L267.2 420.7 L267.6 430.9 L267.8 440.9 L268.0 450.7 L274.0 451.7 L277.3 442.2 L279.7 432.0 L281.5 421.4 L282.9 410.4 L283.9 399.0 L284.6 387.4 L285.0 375.5 L285.1 363.5 L285.2 351.2 L285.1 338.9 L284.9 326.4 L284.7 314.0 L284.6 301.5 L284.5 288.9 Z" fill="url(#obArm)"/><path d="M144.0 208.0 L144.3 201.7 L145.4 195.5 L147.1 189.3 L149.5 183.3 L152.5 177.4 L156.2 171.7 L160.5 166.2 L165.4 161.0 L170.8 156.0 L176.8 151.4 L183.3 147.2 L190.2 143.3 L197.5 139.8 L205.2 136.7 L213.1 134.1 L221.4 131.9 L229.9 130.2 L238.5 129.0 L247.2 128.2 L256.0 128.0 L264.8 128.2 L273.5 129.0 L282.1 130.2 L290.6 131.9 L298.9 134.1 L306.8 136.7 L314.5 139.8 L321.8 143.3 L328.7 147.2 L335.2 151.4 L341.2 156.0 L346.6 161.0 L351.5 166.2 L355.8 171.7 L359.5 177.4 L362.5 183.3 L364.9 189.3 L366.6 195.5 L367.7 201.7 L368.0 208.0 L370.0 256.0 L352.0 282.0 L296.0 292.0 L256.0 296.0 L216.0 292.0 L160.0 282.0 L142.0 256.0 Z" fill="url(#obArm)"/></g></svg>';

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
        '<div class="octo-boot__word"><span>A</span><span>S</span><span class="octo-boot__last">O</span></div>' +
        '<div class="octo-boot__thrown" aria-hidden="true">O</div>' +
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
