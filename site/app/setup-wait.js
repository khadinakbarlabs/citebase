/* The screen shown while Citebase reads a website. Every tick is true: a step is done only when its own data has
   arrived (steps() in setup-report-model.js). The quick read of the home page fills the preview on the side while the
   full read is still going. Used by setup-flow.js. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  // An AI reading comes on top of the pages, so "slow" starts later: leaving early would drop its answer.
  var SHOW_CLOCK_MS = 10000, SLOW_MS = 90000, SLOW_AI_MS = 120000, PREVIEW_OFFERS = 5;
  // The words of the reading (setup-report-model.js) for the states of the shared progress part (CB.jobSteps, loading.js).
  var STATE = { done: 'done', doing: 'now', waiting: 'todo' };

  function clock(ms) { return CB.jobSteps.clock(ms); }
  function preview(read, waiting) {
    if (!read) return waiting ? h('div', { class: 'su-peek is-empty', 'aria-hidden': 'true' }, h('i', { class: 'su-sk is-mark' }), h('i', { class: 'su-sk is-name' }), h('i', { class: 'su-sk' }), h('i', { class: 'su-sk is-short' })) : null;
    var b = read.business, offers = b.offers.slice(0, PREVIEW_OFFERS);
    return h('section', { class: 'su-peek', 'aria-label': 'Found on your home page' }, h('div', { class: 'su-id' }, CB.journey.badge(b.name || b.host || '?', 'lg'),
      h('div', {}, h('h3', { text: b.name || b.host }), b.name && b.host ? h('p', { class: 'su-host', text: b.host }) : null)),
      b.summary ? h('p', { class: 'su-summary', text: b.summary }) : null,
      offers.length ? h('ul', {}, offers.map(function (o) { return h('li', {}, h('span', { text: o.name }), h('span', { class: 'bz-price', text: o.price })); })) : null);
  }

  // opts: {address, practice, again (a report exists already), cancel(), useHome()}.
  // Returns {el, set(quick, full, quickOver), withAi() once AI reads along, stop()}.
  function view(opts) {
    var S = CB.setupModel, began = Date.now(), quick = null, full = null, quickOver = false, ai = false;
    var side = h('div', { class: 'su-side' }), slow = h('div', { class: 'su-slow' });
    function steps() {
      return S.steps(opts.address, quick, full, ai).map(function (step) { return { label: step.label, state: STATE[step.state], note: step.found }; });
    }
    function time() {
      var ms = Date.now() - began, late = ms > (ai ? SLOW_AI_MS : SLOW_MS);
      return { late: late, elapsed: ms > SHOW_CLOCK_MS ? ms : null,
        note: late ? 'This site answers slowly.' : opts.practice ? 'A real read can take up to 2 minutes.' : 'This can take up to 2 minutes.' };
    }
    var job = CB.jobSteps({ title: 'Reading ' + S.shownHost(opts.address), level: 2, steps: steps(), note: time().note, more: [opts.practice ? null : CB.waitNote(), slow],
      onCancel: opts.cancel, cancel: opts.again ? 'Back to my report' : 'Cancel', big: true });
    function draw() {
      job.set({ steps: steps() });
      var peek = preview(S.reading(quick, full), !quickOver);
      side.replaceChildren.apply(side, peek ? [peek] : []);
      tick();
    }
    function tick() {
      var now = time();
      job.set({ note: now.note, elapsed: now.elapsed });
      if (now.late && S.readable(quick) && !slow.firstChild) {
        if (opts.again) slow.append(h('p', { text: 'You can keep waiting, or go back to your report.' }));
        else slow.append(h('p', { text: 'You can keep waiting, or go on with what your home page says.' }), h('button', { type: 'button', class: 'btn ghost big', text: 'Go on with my home page', onclick: opts.useHome }));
      }
    }
    var timer = setInterval(tick, 1000);
    draw();
    return { el: h('div', { class: 'su-wait' }, h('div', { class: 'su-wait-main' }, job.el), side),
      focus: function () { job.title.focus({ preventScroll: true }); },
      set: function (a, b, over) { quick = a; full = b; quickOver = over; draw(); }, withAi: function () { ai = true; draw(); }, stop: function () { clearInterval(timer); } };
  }

  CB.setupWait = { view: view, clock: clock };
})();
