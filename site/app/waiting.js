/* Waiting screen for a check that takes a while: a live counter ("Checking AI tools… 3 of 7"), the steps when
   there are any (each one ticks when it is really done), the first real result as soon as there is one, and a
   plain-word tip that changes every few seconds. Never an empty chart that says "wait".
   Used by the New project window (flows.js) and the running AI check notice (app.js).
   counter() and tipAt() have no DOM, so Node tests can load this file. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var ROTATE_MS = 6000;
  var TIPS = [
    'AI tools often quote review sites, lists and guides. Being named on those pages helps AI tools name you.',
    'Clear page titles and a short answer near the top of a page make your site easier for AI tools to read.',
    'Each topic gives about 5 buying questions. 5 topics are plenty to start.',
    'Your rivals show next to you, so you can see who AI tools pick instead of you.',
    'After you fix something, check again. The change shows on Home after your next check.',
    'Nothing is sent or published without your yes.'
  ];

  function tipAt(i) { var n = TIPS.length; return TIPS[((i % n) + n) % n]; }
  // "Checking AI tools… 3 of 7"
  function counter(label, done, total) { return label + '… ' + done + ' of ' + total; }
  // Keeps the tip moving across re-draws: the same moment gives the same tip.
  function tipNow() { return Math.floor(Date.now() / ROTATE_MS); }

  // A "Tip: …" line that changes every few seconds and stops by itself once it leaves the page.
  function tip(start) {
    var h = CB.h, i = start == null ? tipNow() : start, text = h('span', { text: tipAt(i) });
    var el = h('p', { class: 'cb-wait-tip' }, h('b', { text: 'Tip: ' }), text);
    var timer = setInterval(function () {
      if (!el.isConnected) { clearInterval(timer); return; }
      text.textContent = tipAt(++i);
    }, ROTATE_MS);
    return { el: el, stop: function () { clearInterval(timer); } };
  }

  // Steps with a counter. set(i, state, text) matches the older progress list: state is doing, done or fail.
  // first(label, text) shows one real result as soon as the work has one; it is never filled with a guess.
  function panel(opts) {
    var h = CB.h, labels = opts.steps.slice(), count = h('p', { class: 'cb-wait-count', 'aria-live': 'polite' });
    var list = h('ol', { class: 'progress-steps' }), items = labels.map(function (t) { var li = h('li', { text: t }); list.appendChild(li); return li; });
    var hint = tip(opts.tipStart), early = h('div', { class: 'cb-wait-first', hidden: true });
    var el = h('section', { class: 'cb-wait', 'aria-label': opts.title },
      h('span', { class: 'cb-wait-spin', 'aria-hidden': 'true' }), h('h3', { text: opts.title }), count, list, early, hint.el);
    function draw() {
      var done = items.filter(function (li) { return li.className === 'done'; }).length;
      var doing = items.findIndex(function (li) { return li.className === 'doing'; });
      var failed = items.some(function (li) { return li.className === 'fail'; });
      count.textContent = failed ? 'Stopped at step ' + (items.findIndex(function (li) { return li.className === 'fail'; }) + 1) + ' of ' + items.length
        : doing >= 0 ? 'Step ' + (doing + 1) + ' of ' + items.length + ': ' + items[doing].textContent
        : done === items.length ? 'All ' + items.length + ' steps done' : counter('Getting ready', done, items.length);
      el.classList.toggle('is-done', !failed && done === items.length);
      el.classList.toggle('is-failed', failed);
      if (failed || done === items.length) hint.stop();
    }
    draw();
    return { el: el, stop: hint.stop,
      set: function (i, state, text) { items[i].className = state; if (text) items[i].textContent = text; draw(); },
      first: function (label, text) {
        if (!early.hidden || !text) return;
        early.hidden = false;
        early.append(h('span', { class: 'cb-wait-first-mark', 'aria-hidden': 'true' }, CB.icon ? CB.icon('check') : null),
          h('p', {}, h('b', { text: label }), h('span', { text: text })));
      } };
  }

  CB.waiting = { TIPS: TIPS, ROTATE_MS: ROTATE_MS, tipAt: tipAt, counter: counter, tipNow: tipNow, tip: tip, panel: panel };
})();
