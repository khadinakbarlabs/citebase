/* Bing Webmaster Tools in the dashboard: connection status (pure, tested), the connect /
   choose site / import panel, and the Bing section on the Search page. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB;
  // A connected Bing report refreshes itself when the dashboard opens and the last import is a week old or more.
  var SYNC_EVERY_DAYS = 7;
  var TOP_ROWS = 10;
  function ageDays(day) { return day ? (Date.now() - Date.parse(day + 'T00:00:00Z')) / 86400000 : Infinity; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  /* ---------- status for the Connections card (pure) ---------- */
  function status(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'Bing connections are not switched on for this Citebase website yet.' };
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'Bing');
    if (over) return over;
    if (state.error) return CB.connectionTrouble(state, 'Reconnect');
    if (!state.connected) return { tone: 'off', label: 'Not set up', detail: 'Connect to import a read-only report of the last 28 days from Bing.' };
    if (!state.site) return { tone: 'action', label: 'Needs action', signedIn: true,
      detail: 'Signed in to Bing. Choose site to pick the one that matches this website.' };
    var last = state.last_import, day = CB.day;
    return { tone: 'good', label: 'Connected', account: state.site,
      sync: last ? 'Last import ' + day(last.observed_at || last.end_date) + ' · covers ' + day(last.start_date) + ' to ' + day(last.end_date) +
          (isNum(last.count) ? ' · ' + last.count + (last.count === 1 ? ' search' : ' searches') : '')
        : 'No import yet. Choose Import 28 days.' };
  }
  // Plain help when no verified Bing site covers the project website.
  function emptyHelp(found) {
    var site = found.website || 'this project’s website', n = Number(found.checked) || 0, lines = [];
    lines.push(n ? 'Citebase checked ' + n + ' Bing ' + (n === 1 ? 'site' : 'sites') + ' this account can open. None of them covers ' + site + '.'
      : 'This Bing account has no sites yet, so nothing covers ' + site + '.');
    if ((found.unverified || []).length) lines.push(found.unverified.join(', ') + ' is added to Bing but not verified yet. Finish verification in Bing Webmaster Tools, then choose Check again.');
    else lines.push('What you need: in Bing Webmaster Tools, add ' + site + '. The quickest way is Import from Google Search Console, which verifies it for you.');
    if ((found.others || []).length) lines.push('Sites this account can open: ' + found.others.join(', ') + '.');
    lines.push('Signed in with a different Microsoft account? Choose Reconnect.');
    return lines;
  }

  /* ---------- server calls ---------- */
  async function call(project, action, extra) {
    var response = await fetch('/api/bing/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: action, project: project }, extra || {})) });
    var result = await response.json();
    if (!response.ok) { var error = Error(result.error || 'Bing reporting is unavailable.'); error.expired = result.expired === true; error.store = result.store; if (error.expired && CB.report) CB.report('ended'); throw error; }
    return result;
  }

  /* ---------- connect / choose site / import panel ---------- */
  // opts.onState(state) hears every status change; opts.returnTo picks the tab after Bing sign-in; opts.onImport runs after an import.
  function panel(project, opts) {
    opts = opts || {};
    var h = CB.h, S = CB.connectSteps, box = h('div', { class: 'google-service bing-service' });
    var statusLine = h('p', { 'aria-live': 'polite' }), steps = h('div', { class: 'cs-slot' }), note = h('p', { class: 'cs-note', 'aria-live': 'polite' });
    var help = h('div', { class: 'google-help' }), actions = h('div', { class: 'actions' });
    box.append(h('h4', { text: 'Bing Webmaster Tools' }), statusLine, steps, note, help, actions);
    var autoTried = false, recovering = false, chosen = null, known = {};
    function report(state) { if (opts.onState) opts.onState(state); }
    function connect() {
      return call(project, 'connect', opts.returnTo ? { return_to: opts.returnTo } : {}).then(function (r) { S.leave('bing', project); location.assign(r.url); });
    }
    // A failed step keeps its reason in view and offers the way out: try again, or sign in again when the sign-in ended.
    function failed(e) {
      if (e.store) return unread(e);
      if (e.expired) return ended(Object.assign({}, known, { access: 'ended' }));
      statusLine.textContent = e.message; report({ error: e.message });
      if (recovering) return;
      recovering = true;
      button('Retry', load); button('Reconnect', connect);
    }
    // Nothing else works after a sign-in that ended, so nothing else is offered.
    function ended(state) {
      actions.replaceChildren(); help.replaceChildren(); steps.replaceChildren(); note.textContent = ''; report(state);
      statusLine.textContent = opts.returnTo === 'connections' ? '' : S.trouble(state, 'Bing').detail;
      button('Sign in again', connect, true); button('Disconnect', disconnect);
    }
    // A check that failed says nothing about the sign-in: it only offers to check again.
    function unread(e) {
      var state = { error: e.message, store: e.store, unchecked: true };
      actions.replaceChildren(); report(state);
      if (opts.returnTo === 'connections') return; // the card around it says why
      statusLine.textContent = CB.checkFailed(state); button('Try again', function () { return load().catch(unread); });
    }
    function button(text, run, primary) {
      var b = h('button', { type: 'button', class: primary ? 'btn' : 'btn ghost', text: text });
      b.addEventListener('click', async function () {
        actions.inert = true;
        try { await run(); } catch (e) { failed(e); } finally { actions.inert = false; }
      });
      actions.append(b);
    }
    // The import is in. A check after it that gets no answer does not undo that.
    async function imported() { if (CB.refresh) CB.refresh(); if (opts.onImport) opts.onImport(); await call(project, 'status').then(report, function () {}); }
    // The chooser lists every Bing site the account holds; only a verified one that covers this website can be picked.
    function choosing(extra) {
      return Object.assign({ app: 'bing', title: 'Choose site', noun: 'site', nouns: 'sites', account: 'Microsoft account', current: chosen,
        load: function () { return call(project, 'sites'); }, save: function (id) { return call(project, 'select', { site: id }); },
        help: emptyHelp, switchAccount: connect,
        onSaved: async function (row) { await load().catch(unread); note.textContent = 'Connected: ' + row.label; } }, extra || {});
    }
    function choose() { S.choose(choosing()); }
    function disconnect() {
      S.confirmDisconnect('bing', async function () {
        await call(project, 'disconnect'); await load().catch(unread);
        statusLine.textContent = 'Disconnected from this project. You can also remove Citebase in Bing Webmaster Tools settings.';
      });
    }
    async function load() {
      var state = await call(project, 'status');
      actions.replaceChildren(); help.replaceChildren(); steps.replaceChildren(); note.textContent = ''; recovering = false; known = state; chosen = state.site || null;
      if (state.configured && S.over(state)) { S.arrived('bing', project); return ended(state); }
      report(state);
      statusLine.textContent = state.configured ? (state.site || (state.connected ? 'Choose a Bing site.' : 'Connect to import a read-only report.')) : state.error;
      if (!state.configured) return;
      if (!state.connected) { S.arrived('bing', project); button('Connect Bing', connect, true); return; }
      if (!state.site) {
        steps.append(S.indicator(2));
        button('Choose site', choose, true); button('Disconnect', disconnect);
        // Straight back from the sign-in: one match is picked and named, anything else opens the chooser.
        if (S.arrived('bing', project)) {
          try {
            await S.afterSignIn(choosing({ onPicked: async function (only) {
              await load(); note.textContent = 'Picked for you: ' + only.label; if (opts.onOpen) opts.onOpen(); S.picked(only.label, choose);
            } }));
          } catch (e) { failed(e); }
        }
        return;
      }
      button('Import 28 days', async function () {
        statusLine.textContent = 'Bringing in the last 28 days…';
        var r = await call(project, 'sync');
        statusLine.textContent = 'Imported ' + r.count + (r.count === 1 ? ' search' : ' searches') + ' from Bing · ' + CB.day(r.startDate) + ' to ' + CB.day(r.endDate) + '.';
        await imported();
      });
      if (!autoTried && ageDays(state.last_import && state.last_import.observed_at) >= SYNC_EVERY_DAYS) {
        autoTried = true;
        call(project, 'sync').then(function () { return imported(); }).catch(function (e) { if (e.expired) failed(e); }); // any other trouble: the button to import stays
      }
      button('Change', choose); button('Disconnect', disconnect);
    }
    if (CB.demo) { statusLine.textContent = 'Sign in to connect your own Bing account.'; return box; }
    load().catch(unread);
    return box;
  }

  /* ---------- Search page section ---------- */
  function totalsOf(report) {
    var t = report.totals;
    if (t && isNum(t.clicks)) return t;
    return CB.searchData ? CB.searchData.totals(report.rows || []) : { clicks: 0, impressions: 0, ctr: null, position: null };
  }
  function changeText(now, before, lowerIsBetter) {
    if (!isNum(now) || !isNum(before)) return '';
    var d = lowerIsBetter ? before - now : now - before;
    if (Math.abs(d) < 0.05) return 'Same as the 28 days before';
    var size = lowerIsBetter ? Math.abs(d).toFixed(1) + ' places' : before ? Math.round(Math.abs(d) / before * 100) + '%' : CB.num(Math.abs(d));
    return (d > 0 ? '▲ ' : '▼ ') + size + ' vs the 28 days before';
  }
  function tile(label, value, change, hint) {
    var h = CB.h;
    return h('div', { class: 'sr-kpi' }, h('span', { class: 'sr-k', text: label }), h('b', { class: 'sr-v', text: value }),
      change ? h('span', { class: 'sr-delta flat', text: change }) : null, hint ? h('span', { class: 'sr-hint', text: hint }) : null);
  }
  function table(cols, rows) {
    var h = CB.h;
    return h('div', { class: 'scroll' }, h('table', { class: 'gr-table sr-table' },
      h('thead', {}, h('tr', {}, cols.map(function (c) { return h('th', { scope: 'col', text: c[0] }); }))),
      h('tbody', {}, rows.map(function (r) { return h('tr', {}, cols.map(function (c) { return h('td', { text: c[1](r) }); })); }))));
  }
  function place(p) { return isNum(p) ? p.toFixed(1) : '–'; }
  function crawlLines(crawl) {
    if (!crawl) return [];
    var out = [];
    if (isNum(crawl.in_index)) out.push('Bing has ' + CB.num(crawl.in_index) + ' of your pages in its index.');
    if (crawl.crawled) out.push('Bing crawled ' + CB.num(crawl.crawled) + ' pages in these 28 days' + (crawl.errors ? ', with ' + CB.num(crawl.errors) + ' errors.' : ', with no errors.'));
    if (crawl.issue_count) out.push(crawl.issue_count + (crawl.issue_count === 1 ? ' page has' : ' pages have') + ' a crawl problem Bing reported. The list is below.');
    return out;
  }
  function reportCard(report) {
    var h = CB.h, t = totalsOf(report), prev = report.previous && report.previous.totals, rows = report.rows || [], pages = report.pages || [];
    var meta = [report.site, report.start_date ? CB.day(report.start_date) + ' to ' + CB.day(report.end_date) : null,
      report.observed_at ? 'Imported from Bing on ' + CB.day(report.observed_at) : null].filter(Boolean).join(' · ');
    var card = h('section', { class: 'card sr-card bing-report' },
      h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: 'Bing search' }), h('p', { class: 'sub', text: meta }))),
      h('p', { class: 'note', text: 'Bing also feeds Microsoft Copilot answers, so these searches hint at what Copilot users see.' }),
      h('div', { class: 'sr-kpis' },
        tile('Clicks', CB.num(t.clicks), prev && changeText(t.clicks, prev.clicks)),
        tile('Impressions', CB.num(t.impressions), prev && changeText(t.impressions, prev.impressions), 'Times Bing showed your site'),
        tile('Click rate', t.impressions ? (t.clicks / t.impressions * 100).toFixed(1) + '%' : '–'),
        tile('Average position', place(t.position), prev && changeText(t.position, prev.position, true), '1 is the top result')));
    crawlLines(report.crawl).forEach(function (line) { card.append(h('p', { class: 'note', text: line })); });
    if (rows.length) card.append(h('h4', { text: 'Top Bing searches' }), table([['Search', function (r) { return r.term; }],
      ['Clicks', function (r) { return CB.num(r.clicks); }], ['Impressions', function (r) { return CB.num(r.impressions); }],
      ['Position', function (r) { return place(r.position); }]], rows.slice(0, TOP_ROWS)));
    else card.append(h('p', { class: 'note', text: 'Bing listed no searches for these 28 days. New sites often take a few weeks to show up.' }));
    if (pages.length) card.append(h('h4', { text: 'Top pages on Bing' }), table([['Page', function (r) { return CB.searchData ? CB.searchData.pathOf(r.page) : r.page; }],
      ['Clicks', function (r) { return CB.num(r.clicks); }], ['Impressions', function (r) { return CB.num(r.impressions); }]], pages.slice(0, TOP_ROWS)));
    var issues = (report.crawl && report.crawl.issues) || [];
    if (issues.length) card.append(h('h4', { text: 'Pages Bing had trouble with' }), table([['Page', function (r) { return r.url; }],
      ['Problem', function (r) { return r.issues.join(', ') || 'Unknown'; }]], issues.slice(0, TOP_ROWS)));
    return card;
  }
  // The Bing part of the Search page: the latest import if there is one, and the connection panel.
  // opts.quiet: keep the connection panel out of the way until there is a Bing report to show.
  function searchSection(project, opts) {
    var h = CB.h, holder = h('div', { class: 'bing-search' }), quiet = !!(opts && opts.quiet);
    if (CB.demo) return holder;
    var slot = h('div', {}), manage = h('section', { class: 'card sr-card' }, h('div', { class: 'card-top' }, h('div', {},
      h('h3', { text: 'Bing Webmaster Tools' }), h('p', { class: 'sub', text: 'Read-only. Imports the last 28 days and the 28 days before.' }))));
    function show() {
      return call(project, 'report').then(function (r) {
        slot.replaceChildren();
        if (r.report) { slot.append(reportCard(r.report)); manage.hidden = false; }
      }).catch(function () { /* the panel below explains any problem */ });
    }
    // Switched off on this deployment: say nothing on the Search page. Connections explains it.
    manage.append(panel(project, { returnTo: 'search', onImport: show,
      onState: function (state) { holder.hidden = !!state && state.configured === false; } }));
    manage.hidden = quiet;
    holder.append(slot, manage);
    show();
    return holder;
  }

  CB.bingUI = { status: status, emptyHelp: emptyHelp, panel: panel, searchSection: searchSection, reportCard: reportCard };
})();
