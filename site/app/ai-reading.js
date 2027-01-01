/* The optional AI reading of a website: the tick box in Settings, and the silent question whether this service can do
   it, which the line "Citebase uses AI to read what you sell" of a new website asks too (setup-screens.js). A service
   from before the AI reading refuses an audit that asks for one, so the choice is taken away there and the audit
   always goes on without it. Used by setup-screens.js, first-project.js, setup-flow.js and about-website.js. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var ITEMS = [{ job: 'website_ai_reading', units: 1 }], WAIT_MS = 4000;
  var asked = null;

  // Whether this service offers the AI reading to this account: only one that knows it answers with a spending limit.
  // Nothing of that answer is shown. Screens share one answer; after a no the next screen asks again.
  function offered() {
    if (CB.demo) return Promise.resolve(false);
    var session = CB.sessionId();
    if (asked && asked.session === session) return asked.answer;
    var entry = asked = { session: session, answer: null };
    entry.answer = CB.tool('quote_cost', { items: ITEMS }).then(function (quote) {
      var cap = quote && quote.suggested_cap_usd;
      return typeof cap === 'number' && Number.isFinite(cap) && cap > 0;
    }, function () { return false; }).then(function (yes) {
      if (!yes && asked === entry) asked = null;
      return yes && session === CB.sessionId();
    });
    return entry.answer;
  }
  // For the moment a full read is sent. wanted: the person wants AI to read along. False when nobody does, when the
  // service cannot, or when its answer takes too long: then the audit goes on without AI.
  function ready(wanted) {
    if (!wanted) return Promise.resolve(false);
    var timer, late = new Promise(function (resolve) { timer = setTimeout(function () { resolve(false); }, WAIT_MS); });
    return Promise.race([offered(), late]).then(function (yes) { clearTimeout(timer); return yes; });
  }

  // choice(): the tick, or null when the box is not there and so nothing was chosen.
  function box(ticked) {
    var input = h('input', { type: 'checkbox' }), root = h('div', { class: 'bz-ai' }, h('label', {}, input, h('span', { text: 'Let AI read what you sell' })));
    input.checked = !!ticked; root.hidden = !!CB.demo;
    if (!CB.demo) offered().then(function (yes) { root.hidden = !yes; });
    return { el: root, choice: function () { return root.hidden ? null : input.checked; },
      untick: function () { input.checked = false; }, lock: function (on) { input.disabled = on; } };
  }

  // The one line about an AI reading that did not work (business-model.js words it), with the way to the account.
  function note(text, refused) {
    return [text].concat(refused ? [' ', h('a', { class: 'bz-quiet bz-ai-account', href: 'https://console.apify.com/billing', target: '_blank', rel: 'noopener noreferrer', text: 'Open Apify' })] : []);
  }

  // offered: the plain answer, however late it comes. ready: the same with a limit, for the moment a read is sent.
  CB.aiReading = { offered: offered, ready: ready, box: box, note: note };
})();
