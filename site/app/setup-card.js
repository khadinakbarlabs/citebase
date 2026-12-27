/* "Your first week": one checklist card per project (the Intercom, Wix and Searchable pattern):
   "2 of 9 done. Next: Add your rivals". It holds links and no button of its own: the button of
   the step is on Home (page-home.js). It grew out of the setup card: the same 5 setup steps come
   first, then the follow-on steps of a first week (approve an email, publish a fix, connect Search Console,
   turn on automatic checks). Every step ticks from saved project data, never from a click on the card.
   It shows in the project sidebar on wide screens and on Home after the "Needs your yes" queue on phones,
   until every step is done or the user hides it for that project. Each step opens in place (site check and
   AI check open their own window) or links to the exact page.
   state() and week() have no DOM, so Node tests can run them. Load after journey.js. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  var STEPS = [
    { key: 'website', label: 'Add your website', hint: 'Citebase reads it to learn what you sell.' },
    { key: 'questions', label: 'Pick the questions buyers ask AI', hint: 'Citebase asks AI tools these questions and counts how often they recommend you.' },
    { key: 'rivals', label: 'Add your rivals', hint: 'See who AI tools name instead of you.' },
    { key: 'site', label: 'Check your site', hint: 'A score out of 100 and what to fix first.' },
    { key: 'ai', label: 'Run your first AI check', hint: 'See who AI tools recommend when buyers ask.' }
  ];
  // Follow-on steps. Each one shows only when the dashboard could read its state, and an email or a fix only when one is ready.
  var WEEK = [
    { key: 'email', label: 'Approve your first email', hint: 'Read one drafted email and say yes.', section: 'outreach' },
    { key: 'fix', label: 'Publish your first fix', hint: 'Review one ready fix and put it live.', section: 'todo' },
    { key: 'gsc', label: 'Connect Search Console', hint: 'See real Google clicks next to your AI results. Read-only.', section: 'connections' },
    { key: 'schedule', label: 'Turn on automatic checks', hint: 'Citebase checks again by itself, for example every week.', section: 'schedules' }
  ];
  // Outreach lists that only hold emails the person already approved.
  var APPROVED_LISTS = ['to_send', 'waiting_mail_app', 'waiting_reply', 'follow_up_due', 'to_reply'];

  function count(list) { return Array.isArray(list) ? list.length : 0; }
  // Rivals count when they are saved on the project, measured in the latest AI check, or named in the answers.
  function hasRivals(d, brand) {
    if (count(brand.competitors) > 0) return true;
    var measured = d.rivals && Array.isArray(d.rivals.brands) ? d.rivals.brands : [];
    if (measured.some(function (b) { return b && b.name && !b.you; })) return true;
    var sites = d.citation_gap && Array.isArray(d.citation_gap.sites) ? d.citation_gap.sites : [];
    return sites.some(function (s) { return !!s && count(s.rivals_named) > 0; });
  }
  // Questions, site check and AI check use the journey rules (journey.js), so the card and the project cards agree.
  function doneMap(d) {
    var brand = d.brand || {}, p = CB.journey && CB.journey.progress ? CB.journey.progress(d) : null;
    var questions = count(d.questions) || Number(d.panel_prompts) || 0, rounds = count(d.snapshots);
    return {
      website: !!(brand.site || brand.domain),
      questions: p ? !!p.done.setup : questions > 0 || rounds > 0,
      rivals: hasRivals(d, brand),
      site: p ? !!p.done.site : count(d.audits) > 0,
      ai: p ? !!p.done.ai : rounds > 0
    };
  }
  // Where each step goes. run: opens in place. section: the exact page (older tab keys work, see nav-map.js).
  // With project work on, Settings › Project setup reads the site and suggests rivals (Track or skip each one),
  // search terms and questions, so the website and question steps go there; the rivals step opens Competitors.
  function target(key, projectWork) {
    return {
      website: { section: projectWork ? 'setup' : 'home' },
      questions: { section: projectWork ? 'setup' : 'questions' },
      rivals: { section: projectWork ? 'competitors' : 'answers' },
      site: { run: 'checkSite' },
      ai: { run: 'aiCheck' }
    }[key];
  }
  /* Follow-on steps from what Home already read. src: {projectWork, queue, prospects, actions, gscEmpty, schedules}.
     true = done, false = not yet, null = not known (the step is then left out, never guessed). */
  function weekDone(src) {
    src = src || {};
    var queue = src.queue, prospects = Array.isArray(src.prospects) ? src.prospects : null, known = !!queue || !!prospects;
    var approved = (!!queue && APPROVED_LISTS.some(function (name) { return count(queue[name]) > 0; })) ||
      (!!prospects && prospects.some(function (p) {
        return !!p && ((!!p.draft && p.draft.approved === true) || !!p.closedDraftVersion || (!!p.outcome && p.outcome !== 'new'));
      }));
    var actions = Array.isArray(src.actions) ? src.actions : null;
    // Turned on, also when something went wrong since: Home says that in its own card.
    var on = ['active', 'changed', 'unknown', 'allowance_reached', 'allowance_unverified'];
    var schedules = Array.isArray(src.schedules) ? src.schedules : null;
    return {
      email: src.projectWork && known ? approved : null,
      fix: actions ? actions.some(function (a) { return !!a && a.status === 'done'; }) : null,
      gsc: src.gscEmpty === false ? true : src.gscEmpty === true ? false : null,
      schedule: schedules ? schedules.some(function (s) { return !!s && s.enabled !== false && on.indexOf(s.check_status) >= 0; }) : null
    };
  }
  // A fix that can be read and published now: it has new words for a page (the rule of the "Needs your yes" list).
  function readyFix(src) {
    return (Array.isArray(src && src.actions) ? src.actions : []).find(function (a) {
      return !!a && /^(open|in_progress|approved)$/.test(a.status) && !!(a.after_title || a.after_description);
    }) || null;
  }
  function week(src) {
    var done = weekDone(src), queue = (src && src.queue) || {}, first = count(queue.to_approve) ? queue.to_approve[0] : null, fix = readyFix(src);
    function possible(key) { return done[key] === true || (key === 'email' ? !!first : key === 'fix' ? !!fix : done[key] === false); }
    return WEEK.filter(function (item) { return possible(item.key); }).map(function (item) {
      var where = { section: item.section };
      if (item.key === 'fix' && fix && fix.id) where.query = 'record=' + encodeURIComponent(fix.id);
      // The email step opens the first draft that waits for a yes, in the same window the Home queue uses.
      if (item.key === 'email' && first && first.prospectId) where.query = 'open=' + encodeURIComponent(first.prospectId);
      return { key: item.key, label: item.label, hint: item.hint, week: true, done: done[item.key] === true, where: where };
    });
  }
  // src is optional: without it the card holds the 5 setup steps only.
  function state(d, projectWork, src) {
    var done = doneMap(d || {});
    var steps = STEPS.map(function (st) {
      return Object.assign({}, st, { done: !!done[st.key], where: target(st.key, projectWork) });
    }).concat(src ? week(src) : []);
    var doneCount = steps.filter(function (st) { return st.done; }).length;
    var next = steps.find(function (st) { return !st.done; }) || null;
    return { steps: steps, done: doneCount, total: steps.length, next: next, complete: !next,
      summary: doneCount + ' of ' + steps.length + ' done' };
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
  // ctx: {run: {checkSite, aiCheck}, where: 'side' | 'home', src: what Home read (see week())}
  function render(slug, d, ctx) {
    ctx = ctx || {};
    var st = state(d, CB.hasProjectWork, ctx.src);
    if (st.complete || isHidden(slug)) return null;
    var h = CB.h, run = ctx.run || {}, atHome = ctx.where === 'home', done = Math.round(st.done / st.total * 100);
    function link(step, cls) {
      var w = step.where;
      if (w.run && run[w.run]) return h('button', { type: 'button', class: cls, text: step.label, onclick: run[w.run] });
      return h('a', { class: cls, href: CB.nav.href(slug, w.section || 'home', w.query), text: step.label });
    }
    var progress = { role: 'progressbar', 'aria-label': 'First week progress', 'aria-valuemin': '0', 'aria-valuemax': String(st.total), 'aria-valuenow': String(st.done) };
    var hide, card, more = 'See all ' + st.total + ' steps', P = CB.parts;
    if (atHome) {
      hide = P.button('Hide', null, { look: 'text', attrs: { 'aria-label': 'Hide the first week card for this project' } });
      card = P.card({ title: 'Your first week', sub: st.summary, action: hide }, h('div', progress, P.bar(done, true)),
        P.fold(more, P.rows(st.steps, function (step) { return step.done ? [h('s', { text: step.label }), h('span', { class: 'sr-only', text: ' (done)' })] : link(step, 'p-btn is-text'); })));
    } else {
      var fill = h('i', {});
      fill.style.setProperty('--cb-setup-done', String(st.done / st.total));
      hide = h('button', { type: 'button', class: 'cb-setup-hide', text: 'Hide', 'aria-label': 'Hide the first week card for this project' });
      card = h('section', { class: 'cb-setup', 'aria-label': 'Your first week' },
        h('div', { class: 'cb-setup-top' }, h('h2', { text: 'Your first week' }), hide),
        h('p', { class: 'cb-setup-count', text: st.summary }), h('span', Object.assign({ class: 'cb-setup-bar' }, progress), fill),
        h('p', { class: 'cb-setup-next' }, 'Next: ', link(st.next, 'cb-setup-step')),
        h('details', { class: 'cb-setup-more' }, h('summary', { text: more }), h('ol', { class: 'cb-setup-list' }, st.steps.map(function (step) {
          return h('li', { class: step.done ? 'is-done' : null }, h('span', { class: 'cb-setup-tick', 'aria-hidden': 'true' }, step.done ? CB.icon('check') : null),
            step.done ? [h('s', { text: step.label }), h('span', { class: 'sr-only', text: ' (done)' })] : link(step, 'cb-setup-step'));
        }))));
    }
    card.setAttribute('data-first-week', slug);
    hide.addEventListener('click', function () {
      var saved = setHidden(slug);
      document.querySelectorAll('[data-first-week]').forEach(function (el) { if (el.getAttribute('data-first-week') === slug) el.remove(); });
      var place = CB.hasProjectWork ? ' You can still finish setup in Settings › Project setup.' : '';
      // The card with the focused button is gone: keep keyboard users on the page, not at its start.
      var anchor = document.querySelector('main h1, main [role="heading"]') || document.querySelector('main');
      if (anchor) { if (!anchor.hasAttribute('tabindex')) anchor.setAttribute('tabindex', '-1'); anchor.focus({ preventScroll: true }); }
      if (CB.toast) CB.toast((saved ? 'First week card hidden.' : 'First week card hidden until you reload the page.') + place);
    });
    return card;
  }

  CB.setupCard = { STEPS: STEPS, WEEK: WEEK, state: state, week: week, weekDone: weekDone, render: render, isHidden: isHidden, setHidden: setHidden };
})();
