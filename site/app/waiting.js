/* Words for a running AI check: a live counter ("Checking AI tools… 3 of 7") and a plain-word tip that changes every
   few seconds. Never an empty chart that says "wait". Used by the running AI check notice (app.js).
   counter() and tipAt() have no DOM, so Node tests can load this file. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var ROTATE_MS = 6000;
  var TIPS = [
    'AI tools often quote review sites, lists and guides. Being named on those pages helps AI tools name you.',
    'Clear page titles and a short answer near the top of a page make your site easier for AI tools to read.',
    'Each topic gives about 5 buying questions. 5 topics are plenty to start.',
    'Your rivals show next to you, so you can see who AI tools name, and how often.',
    'After you fix something, check again. The change shows on Home after your next check.',
    'Your fixes, drafts and emails wait for your yes, unless you turned on autopilot for emails.'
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

  CB.waiting = { TIPS: TIPS, ROTATE_MS: ROTATE_MS, tipAt: tipAt, counter: counter, tipNow: tipNow, tip: tip };
})();
