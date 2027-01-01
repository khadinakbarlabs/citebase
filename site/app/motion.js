/* Motion layer: the one count-up of the dashboard. A headline number counts up only when it is not the number this
   tab showed the last time, so a page that is opened again stands still. What was shown is kept per project and
   number in sessionStorage, for this tab only (the house rule keeps the dashboard out of the lasting store): numbers
   under a short code of the project, never its name. A screen reader gets the final number only, and with less motion the number is simply there.
   Styles are in motion.css. parts() and seen() have no page, so Node tests can run them. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var STORE = 'citebase:numbers-seen';
  var MOST = 200;         // projects remembered; the oldest goes first. More than one Projects page shows, so its cards never push each other out
  var SETTLE_MS = 40;
  var MIN_VALUE = 2;
  var FALLBACK_MS = 360;  // --t-page, when the theme cannot be read
  var TARGETS = '.home-big, .pc-big, .home-bar-val, .home-eng-val';

  // The first whole number of a text and the words around it; null for a text with nothing to count.
  function parts(text) {
    var found = /^(\D*)(\d+)([\s\S]*)$/.exec(String(text == null ? '' : text));
    if (!found || /^[.,]\d/.test(found[3]) || Number(found[2]) < MIN_VALUE) return null;
    return { head: found[1], end: Number(found[2]), tail: found[3] };
  }
  // A short code for a project: enough to tell projects apart here, and it does not give the name away.
  function code(project) {
    var sum = 5381, text = String(project || '');
    for (var i = 0; i < text.length; i += 1) sum = ((sum * 33) ^ text.charCodeAt(i)) >>> 0;
    return sum.toString(36);
  }
  // Was this number shown before? Returns the answer and the memory with the number in it; the memory given stays as it was.
  function seen(memory, project, name, value) {
    var key = code(project), mine = memory[key] || {};
    if (mine[name] === value) return { changed: false, memory: memory };
    var next = {}, kept = Object.keys(memory).filter(function (k) { return k !== key; }).slice(-(MOST - 1));
    kept.forEach(function (k) { next[k] = memory[k]; });
    next[key] = Object.assign({}, mine);
    next[key][name] = value;
    return { changed: true, memory: next };
  }
  CB.countUp = { parts: parts, seen: seen, MOST: MOST, STORE: STORE };

  function calm() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return true; } }
  // One of the three speeds of theme.css, in milliseconds.
  function speed(name, fallback) {
    try { var said = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)); return said > 0 ? said : fallback; } catch (_) { return fallback; }
  }
  /* A window, the side panel or the Customize panel that closes. For the browser it is closed and off the page at
     once, as it always was: the close event, the keyboard going back, the page behind. So a closed window is never
     found beside the next one, by a person, a screen reader or a test. What fades for one --t-move is a stand-in: an
     empty sheet of the window's size, place and surface that nobody can reach or read. It is taken away when the fade
     ends (or by a clock a little after), and at once when another window opens, another one closes or the address
     moves. With less motion there is no stand-in. */
  var LEAVE_SLACK_MS = 80, LEAVE_MS = 220, SURFACE = /^(background-color|box-shadow|border-.+-(width|style|color|radius))$/, sheet = null;
  function clearSheet() {
    if (!sheet) return;
    clearTimeout(sheet.timer); sheet.el.remove(); sheet = null;
  }
  // Measured while the window is still shown. The side panel and the Customize panel go the way they came.
  function standIn(dlg) {
    var box = dlg.getBoundingClientRect(), look = getComputedStyle(dlg), el = document.createElement('div');
    if (!box.width || !box.height) return null;
    el.className = 'window-leaving' + (dlg.matches('.side-panel, .cz-panel') ? ' is-sliding' : '');
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    Array.prototype.filter.call(look, function (name) { return SURFACE.test(name); }).forEach(function (name) { el.style.setProperty(name, look.getPropertyValue(name)); });
    ['left', 'top', 'width', 'height'].forEach(function (side) { el.style[side] = box[side] + 'px'; });
    return el;
  }
  CB.leave = function (dlg) {
    if (!dlg || !dlg.isConnected) return;
    var el = dlg.open && !calm() ? standIn(dlg) : null;
    if (dlg.open) dlg.close();
    dlg.remove();
    clearSheet();
    if (!el) return;
    document.body.appendChild(el);
    sheet = { el: el, timer: setTimeout(clearSheet, speed('--t-move', LEAVE_MS) + LEAVE_SLACK_MS) };
    el.addEventListener('animationend', clearSheet);
  };
  if (typeof MutationObserver === 'function' && document.body) new MutationObserver(function (changes) {
    if (sheet && changes.some(function (change) { return Array.prototype.some.call(change.addedNodes, function (node) { return node.nodeName === 'DIALOG'; }); })) clearSheet();
  }).observe(document.body, { childList: true });
  if (window.addEventListener) window.addEventListener('hashchange', clearSheet);

  var main = document.getElementById('main');
  if (!main || typeof MutationObserver !== 'function') return;

  function recall() { try { return JSON.parse(sessionStorage.getItem(STORE) || '{}') || {}; } catch (_) { return {}; } }
  function keep(memory) { try { sessionStorage.setItem(STORE, JSON.stringify(memory)); } catch (_) { /* a full or closed store: the number counts again next time */ } }
  function numberNode(el) {
    for (var i = 0; i < el.childNodes.length; i += 1) {
      var child = el.childNodes[i];
      if (child.nodeType === 3 && /\d/.test(child.nodeValue)) return child;
    }
    return null;
  }
  // The running number is for the eye only; the final text stands beside it for a screen reader until the count ends.
  function run(el, node, p) {
    var shown = document.createElement('span'), said = document.createElement('span'), began = performance.now(), ms = speed('--t-page', FALLBACK_MS);
    shown.setAttribute('aria-hidden', 'true');
    said.className = 'sr-only';
    said.textContent = node.nodeValue;
    el.replaceChild(shown, node);
    el.insertBefore(said, shown.nextSibling);
    function step(now) {
      if (!shown.isConnected) return;
      var done = Math.min(1, (now - began) / ms);
      if (done < 1) { shown.textContent = p.head + Math.round(p.end * (1 - Math.pow(1 - done, 3))) + p.tail; requestAnimationFrame(step); return; }
      said.remove();
      el.replaceChild(node, shown);
    }
    step(began);
  }

  // A number on a project's card (the Projects page) belongs to that project, wherever finding and sorting put the card.
  function cardOf(el) {
    var card = el.closest && el.closest('.pc'), link = card && card.querySelector('.pc-link');
    return ((link && /^#\/p\/([^/?]+)/.exec(link.getAttribute('href') || '')) || [])[1] || '';
  }
  /* Each number is kept under the code of its project and a name made of the page, its kind and its place among its
     kind. The page is the address after the project's part, so no piece of a project's name is ever written down. */
  var handled = new WeakSet(), timer = 0;
  function look() {
    timer = 0;
    var found = main.querySelectorAll(TARGETS), memory = recall(), fresh = memory, order = {};
    var at = /^#\/p\/([^/]+)(.*)$/.exec(location.hash.split('?')[0]), project = at ? at[1] : '', page = at ? at[2] : location.hash.split('?')[0];
    for (var i = 0; i < found.length; i += 1) {
      var el = found[i], kind = el.classList[0], own = cardOf(el), whose = own || project, place = whose + ' ' + kind;
      var name = (own ? 'card' : page) + ' ' + kind + ':' + (order[place] = (order[place] || 0) + 1);
      if (handled.has(el)) continue;
      handled.add(el);
      var node = numberNode(el), p = node && parts(node.nodeValue);
      if (!p) continue;
      var step = seen(fresh, whose, name, p.end);
      fresh = step.memory;
      if (step.changed && !calm()) run(el, node, p);
    }
    if (fresh !== memory) keep(fresh);
  }
  function schedule() { if (!timer) timer = setTimeout(look, SETTLE_MS); }
  CB.countUp.look = look;

  new MutationObserver(schedule).observe(main, { childList: true, subtree: true });
  schedule();
})();
