/* Drawing the page again when nobody asked for it: an AI check ended, answers were counted again, a look setting came
   from the account. busy() says whether that would take something from the person: words that are typed, the cursor in
   a field, an open window, a page that is being read. keepPlace() remembers how far the page is scrolled and which
   folds are open, and puts both back once the page is drawn again. Used by app.js and account-settings.js. */
(function () {
  'use strict';
  var CB = window.CB;
  var READING_PX = 80, SETTLE_MS = 8000;
  var FIELD = 'input, textarea, select', CURSOR = 'textarea, select, [contenteditable], input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])';
  var OPEN = 'dialog[open], details.project-tools[open], details.account-menu[open]';
  var FOLD = 'details:not(.project-tools)';
  var began = new WeakMap(), changed = new WeakSet();

  /* ---------- is somebody in the middle of something? ---------- */
  function ticks(field) { return field.type === 'checkbox' || field.type === 'radio'; }
  function valueOf(field) { return ticks(field) ? field.checked : field.value; }
  function isField(el) { return !!el && !!el.matches && el.matches(FIELD); }
  document.addEventListener('focusin', function (event) {
    var field = event.target;
    if (isField(field) && !changed.has(field)) began.set(field, valueOf(field));
  }, true);
  document.addEventListener('input', function (event) {
    var field = event.target;
    if (!isField(field)) return;
    // Safari does not focus a box that is ticked with the mouse; words that typed.js brings back need no cursor either.
    if (!began.has(field)) began.set(field, ticks(field) ? !field.checked : field.defaultValue || '');
    changed.add(field);
  }, true);
  function typedInto(fields) {
    return Array.from(fields).some(function (field) { return changed.has(field) && valueOf(field) !== began.get(field); });
  }
  function typed() { return typedInto(document.querySelectorAll('main ' + FIELD.split(', ').join(', main '))); }
  // Is somebody writing inside this part of the page, or is a press there still being answered (a part that is inert)?
  // Then it is not drawn again.
  function typedIn(root) {
    var at = document.activeElement;
    return !!(at && at.matches && at.matches(CURSOR) && root.contains(at)) || typedInto(root.querySelectorAll(FIELD)) || !!root.querySelector('[inert]');
  }
  // May the page ask for itself again right now? Not under an open window or menu, typed words, or a sign-in that is starting.
  function free() { return !document.querySelector(OPEN) && !typedIn(document.querySelector('main')); }
  // Words that are half typed, the cursor in a field, or an open window.
  function typing() {
    var at = document.activeElement;
    return !!document.querySelector(OPEN) || !!(at && at.matches && at.matches(CURSOR)) || typed();
  }
  function busy() {
    var picked = window.getSelection ? window.getSelection() : null;
    return typing() ||
      (window.scrollY || 0) > READING_PX || !!(picked && !picked.isCollapsed && String(picked).trim());
  }

  /* ---------- the same place after the page is drawn again ---------- */
  function words(el) { return (el ? el.textContent : '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim(); }
  // A fold is known by its own words and the heading of the row or card it is in.
  function folds() {
    var seen = {};
    return Array.from(document.querySelectorAll(FOLD.replace('details', 'main details'))).map(function (el) {
      var home = el.parentElement && el.parentElement.closest('li, article, section');
      var name = words(home && home.querySelector('h2, h3, h4, h5, strong')) + '|' + words(el.querySelector('summary'));
      seen[name] = (seen[name] || 0) + 1;
      return { el: el, name: name + '|' + seen[name] };
    });
  }
  // Calls run(stop) at each change of the page, for a few seconds and until the person does something.
  function whileStill(run) {
    var ACTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    var watch = new MutationObserver(function () { run(stop); }), timer = setTimeout(stop, SETTLE_MS);
    function stop() {
      watch.disconnect(); clearTimeout(timer);
      ACTS.forEach(function (act) { window.removeEventListener(act, stop, true); });
    }
    watch.observe(document.querySelector('main'), { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    ACTS.forEach(function (act) { window.addEventListener(act, stop, true); });
  }
  // Gives back(): call it right after asking for the new page. Parts of a page arrive one by one, so it goes on for a
  // few seconds, and stops the moment the person does something.
  function keepPlace() {
    var y = window.scrollY, open = new Set(folds().filter(function (f) { return f.el.open; }).map(function (f) { return f.name; }));
    return function back() {
      function put() {
        if (open.size) folds().forEach(function (f) { if (open.delete(f.name)) f.el.open = true; });
        var reach = document.documentElement.scrollHeight - window.innerHeight;
        if (y > 0 && window.scrollY !== y && reach > 0) window.scrollTo({ top: Math.min(y, reach), behavior: 'instant' });
      }
      if (y || open.size) whileStill(put);
    };
  }

  // The button or link that has the keyboard, by its words and its turn among the same ones. Gives back(): when the page
  // was drawn again and that button went with the old page, the same one in the new page gets the keyboard, or else the
  // nearest part around it that is still there. Without this a keyboard starts again at the top of the page. A button can
  // come a little later than the page, so it is waited for until the person does something.
  var CONTROL = 'button, a[href], summary, [tabindex]';
  function keepFocus() {
    var at = document.activeElement, main = document.querySelector('main');
    if (!at || !main || at === main || !main.contains(at) || !at.matches(CONTROL)) return function () {};
    function name(el) { return el.tagName + '|' + (el.getAttribute('aria-controls') || words({ textContent: el.getAttribute('aria-label') || el.textContent })); }
    function same() { return Array.from(document.querySelectorAll('main :is(' + CONTROL + ')')).filter(function (el) { return name(el) === mine && el.checkVisibility(); }); }
    var mine = name(at), turn = same().indexOf(at), around = [];
    for (var up = at.parentElement; up && up !== main.parentElement; up = up.parentElement) around.push(up);
    return function back() {
      if (at.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
      if (put(same()[turn])) return;
      var near = around.find(function (el) { return el.isConnected; });
      if (near && !near.hasAttribute('tabindex')) near.tabIndex = -1;
      put(near);
      whileStill(function (stop) { if (document.activeElement !== near && document.activeElement !== document.body) stop(); else if (put(same()[turn])) stop(); });
    };
    function put(el) { if (el) el.focus({ preventScroll: true }); return !!el; }
  }

  CB.redraw = { keepFocus: keepFocus, busy: busy, typing: typing, keepPlace: keepPlace, typedIn: typedIn, free: free };
})();
