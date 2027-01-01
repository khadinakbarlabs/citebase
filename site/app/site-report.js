/* The Site fixes page: the score of the last website check, what Citebase noticed while reading, and every problem with
   its advice, its pages and what was found on them. The pages list is also used by the setup report. The findings are
   plain data from site-findings.js. Text from a website is only ever set with textContent. Load after compare.js,
   business-card.js and setup-report-model.js. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, day = CB.day;
  var AREAS = { 'ai search': 'AI search', 'on page': 'On the page', technical: 'Technical', content: 'Content' };

  function areaName(key) {
    var text = String(key || '').replace(/[-_]/g, ' ');
    return AREAS[text] || text.charAt(0).toUpperCase() + text.slice(1);
  }
  function count(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  /* ---------- the pages of one problem ---------- */
  // An address the way people read it: the name as typed, letters of other alphabets instead of their codes.
  function addressText(url) {
    var u = new URL(url), rest = u.pathname + u.search;
    try { rest = decodeURI(rest); } catch (_) { /* Not made of letters after all: shown as it is. */ }
    return CB.hostName.shown(u.host) + rest;
  }
  function pages(f) {
    if (!f.rows.length) return null;
    return h('div', { class: 'sf-pages' }, h('ul', {}, f.rows.map(function (row) {
      return h('li', {}, row.url ? h('a', { href: row.url, target: '_blank', rel: 'noopener noreferrer' }, addressText(row.url), h('span', { class: 'sr-only', text: ' (opens in a new tab)' })) : null,
        row.text ? h('p', { class: 'sf-found' }, h('span', { class: 'sr-only', text: 'Found there: ' }), row.text) : null);
    })), f.more ? h('p', { class: 'sf-more', text: f.more }) : null);
  }
  function notes(list) { return list.length ? h('div', { class: 'sf-notes' }, list.map(function (n) { return h('p', { text: n.text }); })) : null; }

  /* ---------- to-dos ---------- */
  // The saved to-dos. When they cannot be read nothing is said about them, and the page asks again by itself.
  function savedTodos(project, d) {
    var plain = (d.todo || []).map(function (t) { return { title: t.step, finding_id: t.finding_id, status: t.status }; });
    if (CB.demo || !CB.hasProjectWork) return Promise.resolve(plain);
    return CB.work(project, 'actions_list').then(function (r) { return (r && r.actions) || []; });
  }
  function save(project, f, todo) {
    if (!CB.hasProjectWork) return CB.saveTodo(project, [{ step: f.title.slice(0, 200), status: 'open' }]);
    // A finding becomes a to-do only once, so a finished one is opened again instead.
    return CB.work(project, 'action_save', todo ? { id: todo.id, expected_revision: todo.revision, status: 'open' } : CB.siteFindings.todo(f));
  }
  function todoLink(project) { return h('a', { class: 'ext', href: CB.nav.href(project, 'todo'), text: 'In your to-dos' }); }
  // What can be done with one problem: add it, open the to-do it has, or open a finished one again.
  function todoControl(project, f, todos) {
    var box = h('div', { class: 'sf-todo' });
    function draw(list) {
      var todo = CB.siteFindings.todoFor(f.check, list || []), closed = !!todo && (todo.status === 'done' || todo.status === 'skipped');
      if (todo && !closed) { box.replaceChildren(todoLink(project)); return; }
      var again = closed && CB.hasProjectWork && todo.id ? todo : null;
      var add = h('button', { type: 'button', class: 'btn tiny', text: again ? 'Open the to-do again' : 'Add to your To-do' });
      add.addEventListener('click', function () {
        if (CB.demo) { CB.toast('Sign in with Apify to save to-dos. The sample is read-only.', { tone: 'info' }); return; }
        add.disabled = true;
        save(project, f, again).then(function () {
          box.replaceChildren(todoLink(project));
          // The list is drawn again when it was read: the focus stays on this problem.
          return todos.reload().then(function () { box.querySelector('a,button').focus(); });
        }, function (e) { add.disabled = false; CB.toast(e.message, true); });
      });
      box.replaceChildren.apply(box, [closed ? h('p', { class: 'note', text: todo.status === 'done' ? 'You marked this as done, but the last check still found it.' : 'You skipped this one.' }) : null, add].filter(Boolean));
    }
    draw(null); todos.watch(draw);
    return box;
  }
  // One read of the to-dos for the whole page; everyone who watches hears of it, also after one was added.
  function todoList(project, d) {
    var heard = [], known = null;
    function read() { return savedTodos(project, d).then(function (list) { known = list; heard.forEach(function (tell) { tell(list); }); }, function () { CB.retry.watch(document.getElementById('main'), read); }); }
    read();
    return { watch: function (tell) { heard.push(tell); if (known) tell(known); }, reload: read };
  }

  /* ---------- the problems ---------- */
  function advice(f) {
    return [f.fix ? h('p', {}, h('b', { text: 'How to fix it: ' }), f.fix) : null, f.detail ? h('p', { text: f.detail }) : null].filter(Boolean);
  }
  // The one problem an address asks for: site?problem=<the check's name>.
  function asked() { return new URLSearchParams(location.hash.split('?')[1] || '').get('problem') || ''; }
  // It is open, in sight and has the focus. A problem the newest check no longer finds is said to be gone.
  function showAsked(body, list) {
    var check = asked(), at = list.findIndex(function (f) { return f.check === check; });
    if (!check) return;
    if (at < 0) { body.prepend(h('p', { class: 'record-notice', role: 'status', text: 'Your latest site check no longer finds this problem.' })); return; }
    requestAnimationFrame(function () {
      var line = body.querySelectorAll('.audit-finding > summary')[at];
      if (line && line.isConnected) { line.focus({ preventScroll: true }); line.scrollIntoView({ block: 'center' }); }
    });
  }
  function row(project, f, todos) {
    return h('details', { class: 'audit-finding' + (f.critical ? ' is-critical' : ''), open: f.check === asked() || null },
      h('summary', {}, h('span', { class: 'sev-dot ' + (f.first ? 'high' : 'warn') }, h('i', { 'aria-hidden': 'true' }), h('span', { class: 'sr-only', text: f.when })),
        h('strong', {}, f.title, f.money ? h('span', { class: 'audit-money', text: 'Buyer page' }) : null),
        h('small', { text: [f.critical ? 'Fix now' : '', f.where, areaName(f.area)].filter(Boolean).join(' · ') })),
      h('div', { class: 'audit-detail' }, advice(f), pages(f), todoControl(project, f, todos)));
  }
  function findings(audit, project, todos, stackedBar) {
    var list = CB.siteFindings.list(audit), counts = audit.counts || {}, critical = list.filter(function (f) { return f.critical; }).length;
    var passed = (audit.passed || []).map(CB.auditWords.passed).filter(function (t, i, all) { return t && all.indexOf(t) === i; });
    var first = list.filter(function (f) { return f.first; }).length, box = h('div', { class: 'audit-finding-list' }), said = h('p', { class: 'audit-counts', role: 'status' });
    var filter = h('select', { 'aria-label': 'Filter findings' }, h('option', { value: 'all', text: 'All findings' }), h('option', { value: 'fail', text: 'Fix first' }), h('option', { value: 'warn', text: 'Fix soon' }));
    function show() {
      var rows = list.filter(function (f) { return filter.value === 'all' || f.level === filter.value; });
      var total = filter.value === 'all' ? (Number.isInteger(counts.fail) && Number.isInteger(counts.warn) ? counts.fail + counts.warn : null) : counts[filter.value];
      said.textContent = total > rows.length ? 'Showing ' + rows.length + ' of ' + total + ' findings.'
        : count(rows.length, 'finding', 'findings') + (critical && filter.value !== 'warn' ? ' · ' + critical + ' to fix now' : '') + (Number.isInteger(counts.pass) ? ' · ' + count(counts.pass, 'check', 'checks') + ' passed' : '');
      box.replaceChildren.apply(box, rows.length ? rows.map(function (f) { return row(project, f, todos); })
        : [h('p', { class: 'audit-quiet', text: total > 0 ? 'Individual findings were not included in this saved check.' : filter.value === 'all' ? 'No problems were found on the pages Citebase read.' : 'Nothing here.' })]);
    }
    filter.addEventListener('change', show); show();
    var bar = stackedBar([{ key: 'high', count: first, label: 'to fix first' }, { key: 'warn', count: list.length - first, label: 'to fix soon' }, { key: 'good', count: passed.length || counts.pass || 0, label: 'passed' }], 'sev-stack');
    return h('section', { class: 'audit-findings', 'aria-label': 'Audit findings' },
      h('header', { class: 'audit-findings-head' }, h('div', {}, h('h3', { text: 'Audit findings' }), said, bar),
        list.length ? h('div', { class: 'audit-finding-tools' }, filter) : null),
      box, passed.length ? h('details', { class: 'audit-passed' }, h('summary', { text: 'Passed checks (' + passed.length + ')' }), h('ul', {}, passed.map(function (t) { return h('li', { text: t }); }))) : null);
  }

  /* ---------- the score ---------- */
  function finite(v) { return typeof v === 'number' && isFinite(v); }
  function summary(audit, d, ui) {
    var sub = audit.subscores || {}, checks = CB.compare.siteChecks(d), before = checks.before, was = (before && before.subscores) || {};
    var keys = Object.keys(sub).filter(function (k) { return finite(sub[k]); }).sort(function (a, b) { return sub[a] - sub[b]; });
    var score = finite(audit.health_score) ? audit.health_score : null, old = before ? 'Previous score ' + before.health_score : CB.compare.sinceText(checks.since);
    return h('section', { class: 'audit-summary', 'aria-label': 'Site health and area scores' },
      h('div', { class: 'audit-score' }, CB.ring(score, 'Site health ' + (score == null ? 'not checked' : score + ' of 100')), h('div', {}, h('h3', { text: 'Site health' }), h('p', { text: score === null ? 'Score unavailable' : 'Score out of 100' }), old ? h('small', { text: old }) : null)),
      keys.length ? h('dl', { class: 'audit-areas' }, keys.map(function (k) {
        return h('div', {}, h('dt', { text: areaName(k) }), h('dd', {}, h('meter', { min: 0, max: 100, low: 60, high: 80, optimum: 100, value: String(sub[k]), 'aria-hidden': 'true' }), h('b', { text: String(sub[k]) }),
          finite(was[k]) ? h('span', { class: 'sub-chg' }, ui.arrow(sub[k] - was[k], ''), h('span', { class: 'sr-only', text: ' since the check before' })) : null));
      })) : null, notes(CB.siteFindings.notes(audit)));
  }
  function unreadable(said) { return h('section', { class: 'audit-first', 'aria-label': 'Site could not be read' }, h('h3', { text: said.title }), h('p', { text: said.next })); }

  /* ---------- what changed, and earlier checks ---------- */
  function changes(d, ui) {
    var found = d.site_changes, checks = CB.compare.siteChecks(d);
    // A new way of counting finds other problems on the same website, so nothing was fixed or broken by that. The score
    // says since when it is counted the new way.
    if (!found || (!checks.before && checks.since)) return null;
    function group(title, items, tone) {
      var names = (items || []).map(function (x) { return CB.siteCheckName(String(x).replace(/_/g, ' ')); });
      return h('details', { class: 'change ' + tone + (names.length ? '' : ' is-empty') }, h('summary', {}, h('span', { class: 'change-t', text: title }), h('span', { class: 'count', text: String(names.length) })),
        names.length ? h('ul', {}, names.map(function (x) { return h('li', { text: x }); })) : h('p', { class: 'note', text: 'None.' }));
    }
    var fixed = (found.fixed || []).map(CB.auditWords.passed);
    return ui.card('Changes since ' + day(CB.days.saved(found.since)), found.note || null, h('div', { class: 'changes' }, group('Fixed', fixed, 'good'), group('New problems', found['new'], 'bad'), group('Still open', found.still_open, 'warn')));
  }
  function history(d, ui) {
    var audits = d.audits || [], checks = CB.compare.siteChecks(d), same = checks.same;
    var keys = Object.keys(audits.reduce(function (all, a) { return Object.assign(all, a.subscores || {}); }, {}));
    var trend = same.length > 1 ? CB.lineChart({ labels: same.map(function (a) { return CB.short(a.date); }), max: 100, height: 150, fmt: function (v) { return finite(v) ? String(Math.round(v)) : '–'; }, aria: 'Site health by audit',
      series: [{ name: 'Site health', cls: 'cb', vals: same.map(function (a) { return a.health_score; }) }], tipTitle: function (i) { return day(CB.days.saved(same[i].date)); } }) : null;
    function mark(a) { return checks.since && checks.same.indexOf(a) < 0 && checks.all.indexOf(a) >= 0 ? ' (counted the older way)' : ''; }
    return ui.card('Audit history', checks.since ? CB.compare.sinceText(checks.since) + '. Older scores do not compare with newer ones.' : null, h('div', { class: 'audit-history' }, trend,
      CB.table([{ key: 'date', label: 'Checked', render: function (a) { return day(CB.days.saved(a.date)) + mark(a); } }, { key: 'health_score', label: 'Score', num: true, render: function (a) { return finite(a.health_score) ? String(a.health_score) : 'Not read'; } }]
        .concat(keys.map(function (k) { return { key: k, label: areaName(k), num: true, render: function (a) { return a.subscores && a.subscores[k] != null ? String(a.subscores[k]) : '–'; } }; })), audits.slice().reverse(), { plain: true })));
  }

  // ui: what the page shares with the rest of the dashboard: {ring, arrow, card, stackedBar, refresh}.
  function tab(body, d, project, ui) {
    var brand = d.brand || {}, website = brand.site || (brand.domain ? 'https://' + brand.domain : ''), audits = d.audits || [], audit = d.latest_audit || audits[audits.length - 1];
    var stopped = CB.siteFindings.unread(d), seen = stopped && stopped.date || audit && audit.date;
    var read = !stopped && audit && Number.isInteger(audit.pages_checked) && audit.pages_checked > 0 ? ' · ' + count(audit.pages_checked, 'page', 'pages') + ' checked' : '';
    body.appendChild(h('header', { class: 'audit-heading' }, h('div', {}, h('h2', { text: 'Site audit' }), h('p', { text: seen ? 'Last checked ' + day(CB.days.saved(seen)) + read : 'Check how search engines and AI assistants can read your website.' })),
      h('button', { type: 'button', class: 'btn', text: 'Run site audit', onclick: function () { CB.flows.checkSite(project, website, ui.refresh); } })));
    var extras = CB.hasProjectWork ? [CB.workUI.pageReview(project, website)].concat(!CB.demo && CB.siteHealth && audit ? [CB.siteHealth.speed(project)] : []) : [];
    function add(parts) { parts.filter(Boolean).forEach(function (part) { body.appendChild(part); }); }
    if (!audit) {
      add([stopped ? unreadable(stopped) : h('section', { class: 'audit-first' }, h('h3', { text: 'No site audit yet' }), h('p', { text: 'Your first audit gives you a health score and the pages behind each finding.' }))].concat(extras));
      return;
    }
    var unread = CB.siteFindings.unreadable(audit);
    if (unread) { add([unreadable(unread)].concat(extras, audits.length ? history(d, ui) : null)); return; }
    if (stopped) add([unreadable(stopped), h('p', { class: 'audit-coverage', text: 'What follows is from ' + day(CB.days.saved(audit.date)) + ', the last check that could read your site.' })]);
    var partial = audit.status === 'partial' ? h('p', { class: 'audit-coverage' }, h('b', { text: 'Partial coverage' }), ' Reading stopped at the time limit. These results cover the pages Citebase could read.') : null;
    var problems = Array.isArray(audit.problems) ? findings(audit, project, todoList(project, d), ui.stackedBar) : ui.card('Site findings', 'This older check was saved without its problems. The jobs it led to are in your to-dos.', null,
      h('a', { class: 'btn ghost small', href: CB.nav.href(project, 'todo'), text: 'Open your to-dos' }));
    add([summary(audit, d, ui), partial, problems, changes(d, ui)].concat(extras, history(d, ui)));
    showAsked(body, CB.siteFindings.list(audit));
  }

  CB.siteReport = { tab: tab, pages: pages, notes: notes, areaName: areaName, addressText: addressText };
})();
