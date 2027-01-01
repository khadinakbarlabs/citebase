/* A read that failed is asked again: by the person with "Try again", and by the page itself when the line is back, when the
   person returns to the tab, and a few times by the clock. One place, so every page repairs itself in the same way.
     CB.retry.watch(el, again)     el shows a failed read. again() reads once more, draws el new and returns a promise.
                                   A third argument, may(), says whether the page may be drawn again right now.
     CB.retry.first(ask)           a whole page that is read: { answer, again }. The first answer counts, whoever asked.
     CB.retry.button(again, label) the "Try again" button.
     CB.retry.note(error, what, again)  the whole failed card: one sentence, the button, and it is watched already.
     CB.retry.slowly(el, again)    a word after 6 seconds and a button after 30, below a line that says what is loading.
     CB.retry.load(host, o)        a part of a page that is read: placeholders, a word when it is slow, a button when it is
                                   very slow, the answer or the failed card. o: { what, ask, draw, current, look, shape, quiet }. quiet: nothing shows while it loads.
   Only ever give a read to these. A save, or anything that starts a run, is the person's own press. Loaded after feedback.js. */
(function () {
  'use strict';
  var CB = window.CB, h = function () { return CB.h.apply(null, arguments); };
  var WAITS_MS = [10000, 30000, 60000];  // by the clock; after the last one the page waits for the line, the person or the button
  var RETURN_GAP_MS = 5000;              // going to and from the tab quickly does not ask each time
  var SLOW_MS = 6000, STUCK_MS = 30000;  // a word, then a button; a question this old is no longer waited for alone
  var UNSEEN_MS = 60000;                 // a card made but never put on the page is forgotten after this
  var watched = new Map(), asking = new WeakMap(), before = []; // before: spots that were repaired a moment ago

  /* ---------- one question at a time ---------- */
  function ask(again) {
    var open = asking.get(again);
    if (open && Date.now() - open.at < STUCK_MS) return open.promise;
    var mine = { at: Date.now() };
    mine.promise = new Promise(function (done) { done(again()); }).finally(function () { if (asking.get(again) === mine) asking.delete(again); });
    asking.set(again, mine);
    return mine.promise;
  }

  /* ---------- what the page asks again by itself ---------- */
  function forget(el) {
    var record = watched.get(el);
    if (record) { clearTimeout(record.timer); watched.delete(el); }
  }
  // false: the card is not on the page any more, so nobody waits for its answer.
  function there(record) {
    if (record.el.isConnected) { record.seen = true; return true; }
    if (record.seen || Date.now() - record.since > UNSEEN_MS) { forget(record.el); return false; }
    return true;
  }
  function half(el) { return !!(CB.redraw && CB.redraw.typedIn && CB.redraw.typedIn(el)); }
  function arm(record) {
    clearTimeout(record.timer);
    if (record.step < WAITS_MS.length) record.timer = setTimeout(function () { go(record, true); }, WAITS_MS[record.step]);
  }
  function go(record, byClock) {
    if (watched.get(record.el) !== record || !there(record) || record.busy) return;
    if (!record.seen || half(record.el) || (record.may && !record.may())) {
      // Somebody is writing. The clock looks again later, also when it had stopped already.
      record.step = Math.min(record.step, WAITS_MS.length - 1); arm(record); return;
    }
    if (byClock && document.hidden) return; // coming back to the tab asks
    clearTimeout(record.timer);
    record.busy = true; record.renewed = false; record.at = Date.now(); record.step++;
    record.places = placesOf(record.el);
    var focus = CB.redraw && CB.redraw.keepFocus ? CB.redraw.keepFocus() : function () {};
    // An answer that never comes does not keep the card from asking once more.
    function over(repaired) {
      clearTimeout(limit);
      if (!record.busy) return;
      record.busy = false; focus();
      if (watched.get(record.el) !== record) return;
      if (repaired) { before = before.filter(recent).concat({ el: record.el, places: record.places, step: record.step, over: Date.now() }); forget(record.el); } else if (there(record)) arm(record);
    }
    var limit = setTimeout(function () { over(false); }, STUCK_MS);
    ask(record.again).then(function () { over(!record.renewed); }, function () { over(false); });
  }
  function placesOf(el) { var all = []; for (var at = el; at; at = at.parentElement) all.push(at); return all; }
  function recent(spot) { return Date.now() - spot.over < STUCK_MS; }
  // The page often shows the same trouble again in a new card on the same spot, sometimes a moment after it was drawn well.
  // The clock goes on there, so it ends. Beside a card that is still on the page is another spot.
  function stepBefore(el) {
    var step = 0;
    function same(spot) { if (spot.places.indexOf(el) >= 0 || el.parentElement === spot.el || (!spot.el.isConnected && spot.places.indexOf(el.parentElement) >= 0)) step = Math.max(step, spot.step); }
    watched.forEach(function (record) { if (record.el !== el && record.busy) same(record); });
    before.filter(recent).forEach(same);
    return step;
  }
  function watch(el, again, may) {
    Array.from(watched.values()).forEach(function (record) { if (!record.busy) there(record); });
    var record = watched.get(el);
    if (record) {
      record.again = again; record.may = may; record.renewed = true;
      if (!record.busy) arm(record);
      return el;
    }
    record = { el: el, again: again, may: may, step: 0, since: Date.now(), at: Date.now(), seen: false, busy: false };
    watched.set(el, record);
    // A card is mostly made first and put on the page right after.
    Promise.resolve().then(function () {
      if (watched.get(el) !== record || record.busy) return;
      record.step = stepBefore(el); arm(record);
    });
    return el;
  }
  function askAll(gap) {
    Array.from(watched.values()).forEach(function (record) { if (Date.now() - record.at >= gap) { record.step = Math.max(0, record.step - 1); go(record); } });
  }
  // feedback.js calls this when the line is back.
  function lineBack() { askAll(0); }
  function returned() { if (!document.hidden) askAll(RETURN_GAP_MS); }
  window.addEventListener('focus', returned);
  document.addEventListener('visibilitychange', returned);
  window.addEventListener('hashchange', function () { before = []; }); // another page begins its own clock

  /* ---------- what the person sees ---------- */
  function button(again, label) {
    var words = label || 'Try again', timer;
    var btn = h('button', { type: 'button', class: 'btn ghost small', text: words, onclick: function () {
      btn.disabled = true; btn.textContent = 'Trying again…';
      timer = setTimeout(ready, STUCK_MS);
      ask(again).then(ready, ready);
    } });
    function ready() { clearTimeout(timer); btn.disabled = false; btn.textContent = words; }
    return btn;
  }
  function note(error, what, again) {
    var why = CB.readTrouble(error, what);
    return h('div', { class: 'read-failed', role: 'alert' }, h('p', { text: why.text }),
      h('div', { class: 'read-failed-actions' }, why.kind === 'auth' ? CB.signInButton() : null, again ? button(again) : null,
        why.kind === 'apify' ? CB.usage.openLink() : null));
  }

  // Below a "loading" line: a word after a while, and later a button, although the first question may still answer.
  function slowly(place, again) {
    var line = h('span', { class: 'load-note' }), row = place.appendChild(h('div', { class: 'load-slow' }, line));
    var timers = [setTimeout(function () { line.textContent = 'Still working.'; }, SLOW_MS), setTimeout(function () {
      line.textContent = 'This is taking longer than usual.'; row.appendChild(button(again));
    }, STUCK_MS)];
    return { stop: function () { timers.forEach(clearTimeout); row.remove(); } };
  }

  /* ---------- a part of a page ---------- */
  // o.what: what is read, as in "Could not load your keywords". o.ask(again) gives the promise of the read. o.draw(answer)
  // fills the host itself. o.current(): whether the page is still the same one. o.look: what stands there while it loads
  // (o.shape: which grey blocks, when o.look is not given; see CB.bones).
  // o.question(): what is asked for, for a part with a choice such as a date or a filter.
  // Gives refresh(): reads again and keeps what is on the page until the answer is there. Something was saved or chosen, so
  // answers to what was asked before that do not count any more.
  function load(host, o) {
    var turn = 0, answered = 0, waiting = 0, since = 0, told = null, slow = { stop: function () {} }, drawn = false, seen = false;
    function left() { seen = seen || host.isConnected; return (o.current && !o.current()) || (seen && !host.isConnected); }
    function quiet() { slow.stop(); }
    function show(node) { CB.clear(host).appendChild(node); }
    // Grey blocks where the part will stand; the sentence is for screen readers. o.quiet: a part that mostly has
    // nothing to show. It gets one slim line and no word about being slow. Without loading.js: the plain sentence.
    function placeholder() {
      var words = 'Loading ' + o.what;
      var box = o.look ? o.look() : h('div', { class: 'loading2 part', role: 'status' },
        CB.partWait ? CB.partWait(words, o.quiet ? 'line' : o.shape || 'part') : h('span', { text: words }));
      show(box);
      if (!o.quiet) slow = slowly(box, again);
    }
    function begin(isAgain, bySave) {
      if (bySave) { since = turn + 1; waiting = 0; }
      var mine = ++turn, asked = question(); waiting++;
      host.setAttribute('aria-busy', 'true');
      return Promise.resolve().then(function () { seen = seen || host.isConnected; return o.ask(isAgain); }).then(function (answer) {
        if (mine < since) return;
        settled();
        if (left()) { quiet(); forget(host); return; }
        if (mine < answered) return; // a newer answer is on the page already
        if (drawn && !bySave && half(host)) throw new Error('Somebody is typing here.');
        answered = turn; quiet(); drawn = true; told = asked; host.removeAttribute('aria-busy');
        // draw() may watch the host again, when a smaller part of the answer is missing.
        var record = watched.get(host);
        if (record) record.renewed = false;
        CB.clear(host); o.draw(answer);
        if (record && !record.renewed) forget(host);
      }, function (error) {
        if (mine < since) return;
        settled();
        if (left() || error.message === 'signed out') { quiet(); forget(host); return; }
        if (mine < answered) return;
        if (!waiting && !(drawn && half(host))) {
          quiet();
          if (asked !== told) drawn = false; // what is on the page answers another choice
          if (drawn) stale(error); else show(note(error, o.what, again));
          watch(host, again);
        }
        throw error;
      });
    }
    function question() { return o.question ? o.question() : null; }
    function settled() { if (!--waiting) host.removeAttribute('aria-busy'); }
    // What was read before stays, with one line above it.
    function stale(error) {
      var old = host.querySelector(':scope > .read-failed');
      if (old) old.remove();
      host.insertBefore(note(error, o.what, again), host.firstChild);
    }
    function again() { return begin(true); }
    placeholder();
    begin(false).catch(function () { /* The card says it. */ });
    return { refresh: function () { return begin(true, true).catch(function () { /* The card says it. */ }); } };
  }

  function first(ask) {
    var open = 0, done, lost, answer = new Promise(function (yes, no) { done = yes; lost = no; });
    function again() { open++; return ask().then(done, function (error) { if (!--open) lost(error); }); }
    again();
    return { answer: answer, again: again };
  }

  CB.retry = { first: first, watch: watch, forget: forget, button: button, note: note, slowly: slowly, load: load, lineBack: lineBack, ask: ask };
})();
