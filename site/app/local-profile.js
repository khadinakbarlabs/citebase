/* Traffic tab "Local" card: the latest Google Business Profile import for local businesses.
   Reads the import summary that /api/google/ keeps with the connection, so it needs no extra storage read.
   Stays hidden when Business Profile is not switched on for this website. Uses window.CB from core.js. */
(function () {
  'use strict';
  var CB = window.CB;
  var plural = function (n, one, many) { return CB.num(n) + ' ' + (n === 1 ? one : many); };

  /* ---------- pure parts (covered by tests/browser/local_profile.test.cjs) ---------- */
  // The four numbers a local business owner cares about, from the last 28 days.
  function facts(summary) {
    var t = (summary && summary.totals) || {};
    return [['Views on Google', t.views], ['Calls', t.calls], ['Website clicks', t.website_clicks], ['Direction requests', t.direction_requests]]
      .map(function (f) { return { label: f[0], value: typeof f[1] === 'number' ? f[1] : null }; });
  }
  function reviewLine(summary) {
    var r = summary && summary.reviews;
    if (!r) return 'Reviews could not be read this time.';
    if (!r.total) return 'No Google reviews yet. Ask happy customers to leave one.';
    var line = (typeof r.average === 'number' ? r.average.toFixed(1) + ' stars from ' : '') + plural(r.total, 'review', 'reviews') + '.';
    if (r.unanswered) line += ' ' + plural(r.unanswered, 'recent review is', 'recent reviews are') + ' waiting for your reply.';
    return line;
  }
  function fixes(summary) {
    var c = summary && summary.completeness;
    return c && Array.isArray(c.missing) ? c.missing.map(function (m) { return m.fix; }).filter(Boolean) : [];
  }
  // What to show for a status reply: nothing, a nudge to connect, a nudge to import, or the latest import.
  function mode(state) {
    if (!state || state.configured === false || state.error) return 'hidden';
    if (!state.connected || !state.property) return 'connect';
    return state.last_import && state.last_import.summary ? 'report' : 'import';
  }

  /* ---------- card ---------- */
  function render(box, state, connectionsUrl) {
    var h = CB.h, m = mode(state);
    box.hidden = m === 'hidden';
    box.replaceChildren();
    if (m === 'hidden') return;
    box.append(h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: 'Local: Google Business Profile' }),
      h('p', { class: 'sub', text: m === 'report' ? 'Last 28 days, ' + CB.day(state.last_import.start_date) + ' to ' + CB.day(state.last_import.end_date) + '.'
        : 'How people find and contact your business on Google Search and Maps.' }))));
    var link = h('a', { href: connectionsUrl, text: 'Open Connections' });
    if (m === 'connect') { box.append(h('p', { class: 'note' }, 'Have a local business? Connect your Google Business Profile to see calls, direction requests and reviews here. ', link)); return; }
    if (m === 'import') { box.append(h('p', { class: 'note' }, 'Your profile is connected. Choose Import 28 days to fill this card. ', link)); return; }
    var s = state.last_import.summary;
    box.append(h('p', { class: 'note', text: (s.name || 'Your business') + (s.category ? ' · ' + s.category : '') }));
    box.append(h('dl', { class: 'local-facts' }, facts(s).map(function (f) {
      return h('div', {}, h('dt', { text: f.label }), h('dd', { text: f.value === null ? '–' : CB.num(f.value) }));
    })));
    box.append(h('p', { text: reviewLine(s) }));
    if (s.reviews && s.reviews.unanswered) box.append(h('p', { class: 'note',
      text: 'Ask Citebase in a chat to draft replies to these reviews. You check each one, then post it in Google Business Profile yourself.' }));
    var todo = fixes(s);
    var score = s.completeness && typeof s.completeness.score === 'number' ? s.completeness.score : null;
    box.append(h('h4', { text: score === null ? 'Profile check' : 'Profile check: ' + score + '% complete' }));
    box.append(todo.length ? h('ul', {}, todo.map(function (t) { return h('li', { text: t }); }))
      : h('p', { class: 'note', text: 'Your profile has every basic detail filled in.' }));
  }
  function card(slug, connectionsUrl) {
    var box = CB.h('section', { class: 'card local-profile', 'aria-label': 'Local: Google Business Profile' });
    box.hidden = true;
    if (CB.demo) return box;
    fetch('/api/google/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status', project: slug, service: 'gbp' }) })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (state) { render(box, state, connectionsUrl); })
      .catch(function () { box.hidden = true; });
    return box;
  }

  CB.localProfile = { card: card, render: render, facts: facts, reviewLine: reviewLine, fixes: fixes, mode: mode };
})();
