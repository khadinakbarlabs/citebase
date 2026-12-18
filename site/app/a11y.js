/* Small keyboard and screen-reader helpers shared by every page (wave F1).
   - headingLevels: heading levels never skip a step (h1, h2, h3), whatever each page was built with.
   - wrapTarget: where Tab goes inside an open window, so focus cannot leave it.
   The first two are plain functions (tests run them in Node); the rest touches the page. Uses window.CB when present. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  // levels: the natural heading levels in page order, e.g. [1, 3, 3, 4]. Returns the levels to announce: each one at
  // most one deeper than the heading before it, and the first one stays as it is, e.g. [1, 2, 2, 3].
  function headingLevels(levels) {
    var stack = []; // [natural level, announced level] of the headings still open above this one
    return levels.map(function (level) {
      while (stack.length && stack[stack.length - 1][0] >= level) stack.pop();
      var announced = stack.length ? stack[stack.length - 1][1] + 1 : level;
      stack.push([level, announced]);
      return announced;
    });
  }
  // count: how many controls Tab can reach in the window; index: where focus is now (-1 when outside the list);
  // back: Shift+Tab. Returns the index to focus when Tab would leave the window or wrap, or -1 to let the browser move on.
  function wrapTarget(count, index, back) {
    if (count < 1) return -2;
    if (index < 0) return back ? count - 1 : 0;
    if (back && index === 0) return count - 1;
    if (!back && index === count - 1) return 0;
    return -1;
  }

  var TABBABLE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]';
  function visible(el) { return typeof el.checkVisibility === 'function' ? el.checkVisibility({ visibilityProperty: true }) : el.offsetParent !== null; }
  // Keep Tab and Shift+Tab inside an open window (dialog or side panel).
  function trap(dlg) {
    dlg.addEventListener('keydown', function (event) {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      var items = Array.from(dlg.querySelectorAll(TABBABLE)).filter(function (el) { return !el.disabled && el.tabIndex >= 0 && visible(el); });
      var at = wrapTarget(items.length, items.indexOf(document.activeElement), event.shiftKey);
      if (at === -1) return;
      event.preventDefault();
      if (at >= 0) items[at].focus();
    });
  }

  // Set aria-level on headings that would skip a step; remove it again when the heading is in order.
  function fixHeadings(root) {
    var list = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter(visible);
    var natural = list.map(function (el) { return Number(el.tagName.charAt(1)); });
    headingLevels(natural).forEach(function (level, i) {
      if (level !== natural[i]) list[i].setAttribute('aria-level', String(level)); else list[i].removeAttribute('aria-level');
    });
  }
  function watchHeadings() {
    var main = document.getElementById('main'), queued = false;
    if (!main || typeof MutationObserver !== 'function') return;
    new MutationObserver(function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; fixHeadings(main); });
    }).observe(main, { childList: true, subtree: true });
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchHeadings); else watchHeadings();
  }

  // Touch screens have no hover: a tap on a shortened line shows its full explanation (the title) as a short notice.
  var INTERACTIVE = 'a, button, input, select, textarea, summary, label, [role="button"], [role="switch"], [role="tab"]';
  function hintFor(target) {
    if (!target || !target.closest) return '';
    var el = target.closest('main [title]');
    if (!el || target.closest(INTERACTIVE)) return '';
    var text = (el.getAttribute('title') || '').trim();
    return text.split(/\s+/).length >= 4 ? text : '';
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('click', function (e) {
      if (!window.matchMedia || !window.matchMedia('(hover: none)').matches) return;
      var text = hintFor(e.target);
      if (text && CB.toast) CB.toast(text, { ms: 6000 });
    });
  }

  CB.a11y = { hintFor: hintFor, headingLevels: headingLevels, wrapTarget: wrapTarget, trap: trap, fixHeadings: fixHeadings };
})();
