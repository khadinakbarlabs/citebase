/* Motion layer: the headline numbers on a page count up once when the page is drawn. Styles are in motion.css.
   With reduced motion, or without MutationObserver, numbers simply show their value. */
(function () {
  'use strict';
  var main = document.getElementById('main');
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!main || still || typeof MutationObserver !== 'function') return;

  var COUNT_MS = 700;
  var SETTLE_MS = 40;
  var MIN_VALUE = 2;
  var TARGETS = '.home-big, .pc-big, .board-val, .home-bar-val, .home-eng-val, .c4-bar-val';
  var counted = new WeakSet();

  // Animates the first whole number in the element's own text and always ends on the exact original text.
  function countUp(el) {
    var node = null;
    for (var i = 0; i < el.childNodes.length; i += 1) {
      var child = el.childNodes[i];
      if (child.nodeType === 3 && /\d/.test(child.nodeValue)) { node = child; break; }
    }
    if (!node) return;
    var original = node.nodeValue;
    var parts = /^(\D*)(\d+)([\s\S]*)$/.exec(original);
    if (!parts || /^[.,]\d/.test(parts[3]) || Number(parts[2]) < MIN_VALUE) return;
    var end = Number(parts[2]);
    var began = performance.now();
    function step(now) {
      if (!node.isConnected) return;
      var done = Math.min(1, (now - began) / COUNT_MS);
      node.nodeValue = done < 1 ? parts[1] + Math.round(end * (1 - Math.pow(1 - done, 3))) + parts[3] : original;
      if (done < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  var timer = 0;
  function run() {
    timer = 0;
    var found = main.querySelectorAll(TARGETS);
    for (var i = 0; i < found.length; i += 1) {
      if (counted.has(found[i])) continue;
      counted.add(found[i]);
      countUp(found[i]);
    }
  }
  function schedule() { if (!timer) timer = setTimeout(run, SETTLE_MS); }

  new MutationObserver(schedule).observe(main, { childList: true, subtree: true });
  schedule();
})();
