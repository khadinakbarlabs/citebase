/* One setup card per project (the Intercom and Wix pattern): "2 of 5 done. Next: Add your rivals. Continue".
   It shows in the project sidebar on wide screens and at the top of Home on phones, until all 5 steps are done
   or the user hides it for that project. It replaces the older setup lists: the Projects page checklist, the
   Home progress bar and the header "Resume setup" button. Each step opens in place (site check and AI check
   open their own window with the price first) or links to the exact page.
   state() has no DOM, so Node tests can run it. Load after journey.js and money.js. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  var STEPS = [
    { key: 'website', label: 'Add your website' },
    { key: 'questions', label: 'Pick the questions buyers ask AI' },
    { key: 'rivals', label: 'Add your rivals' },
    { key: 'site', label: 'Check your site', cost: 'usage' },
    { key: 'ai', label: 'Run your first AI check', cost: 'priced' }
  ];

  function count(list) { return Array.isArray(list) ? list.length : 0; }
  // Questions, site check and AI check use the journey rules (journey.js), so the card and the project cards agree.
  function doneMap(d) {
    var brand = d.brand || {}, p = CB.journey && CB.journey.progress ? CB.journey.progress(d) : null;
    var questions = count(d.questions) || Number(d.panel_prompts) || 0, rounds = count(d.snapshots);
    return {
      website: !!(brand.site || brand.domain),
      questions: p ? !!p.done.setup : questions > 0 || rounds > 0,
      rivals: count(brand.competitors) > 0,
      site: p ? !!p.done.site : count(d.audits) > 0,
      ai: p ? !!p.done.ai : rounds > 0
    };
  }
  // Where each step goes. run: opens in place. section: the exact page (older tab keys work, see nav-map.js).
  // With project work on, Settings › Project setup reads the site and suggests rivals (Track or skip each one),
  // search terms and questions, so the first three steps go there.
  function target(key, projectWork) {
    return {
      website: { section: projectWork ? 'setup' : 'home' },
      questions: { section: projectWork ? 'setup' : 'questions' },
      rivals: { section: projectWork ? 'setup' : 'answers' },
      site: { run: 'checkSite' },
      ai: { run: 'aiCheck' }
    }[key];
  }
  function state(d, projectWork) {
    var done = doneMap(d || {});
    var steps = STEPS.map(function (st) {
      return Object.assign({}, st, { done: !!done[st.key], where: target(st.key, projectWork) });
    });
    var doneCount = steps.filter(function (st) { return st.done; }).length;
    var next = steps.find(function (st) { return !st.done; }) || null;
    return { steps: steps, done: doneCount, total: steps.length, next: next, complete: !next,
      summary: doneCount + ' of ' + steps.length + ' done' };
  }
  function costChip(st) {
    if (!CB.money) return '';
    return st.cost === 'priced' ? CB.money.PRICED : st.cost === 'usage' ? CB.money.USAGE_CHIP : '';
  }

  /* ---------- hide per project ----------
     Saved with the other display choices (CitebasePrefs in appearance.js), which already copes with blocked
     browser storage by keeping the choice for this tab. Customize › "Setup card" hides it for every project. */
  function prefs() { return window.CitebasePrefs || null; }
  function isHidden(slug) {
    try { var p = prefs(); return !!p && p.get().setupHidden.indexOf(slug) >= 0; } catch (_) { return false; }
  }
  function setHidden(slug) {
    try {
      var p = prefs(); if (!p) return false;
      var now = p.get();
      p.set(Object.assign({}, now, { setupHidden: now.setupHidden.filter(function (k) { return k !== slug; }).concat([slug]) }));
      return isHidden(slug);
    } catch (_) { return false; }
  }

  /* ---------- the card (browser only) ---------- */
  // ctx: {run: {checkSite, aiCheck}, where: 'side' | 'home'}
  function render(slug, d, ctx) {
    ctx = ctx || {};
    var st = state(d, CB.hasProjectWork);
    if (st.complete || isHidden(slug)) return null;
    var h = CB.h, run = ctx.run || {}, where = ctx.where === 'home' ? 'home' : 'side';
    function action(step, text, cls) {
      var w = step.where;
      if (w.run && run[w.run]) return h('button', { type: 'button', class: cls, text: text, onclick: run[w.run] });
      return h('a', { class: cls, href: CB.nav.href(slug, w.section || 'home'), text: text });
    }
    var fill = h('i', {});
    fill.style.setProperty('--cb-setup-done', String(st.done / st.total));
    var hide = h('button', { type: 'button', class: 'cb-setup-hide', text: 'Hide', 'aria-label': 'Hide the setup card for this project' });
    var list = h('ol', { class: 'cb-setup-list' }, st.steps.map(function (step) {
      if (step.done) return h('li', { class: 'is-done' }, h('span', { class: 'cb-setup-tick', 'aria-hidden': 'true', text: '✓' }),
        h('s', { text: step.label }), h('span', { class: 'sr-only', text: ' (done)' }));
      return h('li', {}, h('span', { class: 'cb-setup-tick', 'aria-hidden': 'true' }), action(step, step.label, 'cb-setup-step'));
    }));
    var chip = costChip(st.next);
    var card = h('section', { class: 'cb-setup is-' + where, 'aria-label': 'Project setup', 'data-project': slug },
      h('div', { class: 'cb-setup-top' }, h('h2', { text: 'Finish setting up' }), hide),
      h('p', { class: 'cb-setup-count' }, h('b', { text: String(st.done) }), ' of ' + st.total + ' done'),
      h('span', { class: 'cb-setup-bar', 'aria-hidden': 'true' }, fill),
      h('p', { class: 'cb-setup-next' }, h('span', { text: 'Next: ' }), h('b', { text: st.next.label })),
      chip ? h('p', { class: 'cb-setup-cost', text: chip }) : null,
      action(st.next, 'Continue', 'btn small cb-setup-go'),
      h('details', { class: 'cb-setup-more' }, h('summary', { text: 'See all ' + st.total + ' steps' }), list,
        CB.hasProjectWork ? h('p', { class: 'cb-setup-extra' }, 'Also helpful: ',
          h('a', { href: CB.nav.href(slug, 'connections'), text: 'Connect Google Search Console' }), ' to see real clicks.') : null));
    hide.addEventListener('click', function () {
      var saved = setHidden(slug);
      document.querySelectorAll('.cb-setup').forEach(function (el) { if (el.dataset.project === slug) el.remove(); });
      var where = CB.hasProjectWork ? ' You can still finish it in Settings › Project setup.' : '';
      if (CB.toast) CB.toast((saved ? 'Setup card hidden.' : 'Setup card hidden until you reload the page.') + where);
    });
    return card;
  }

  CB.setupCard = { STEPS: STEPS, state: state, render: render, isHidden: isHidden, setHidden: setHidden };
})();
