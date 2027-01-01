/* The Traffic page of a project: AI bots, visits, searches, positions, backlinks and rival snapshots. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, num = CB.num, day = CB.day, short = CB.short;
  var card, legend, arrow, tableToggle, fold, measured, projectUrl;
  function niceMax(vals) { var m = Math.max.apply(null, vals.concat([1])), p = Math.pow(10, Math.floor(Math.log10(m))); return Math.ceil(m / p) * p; }
  function googleEntry(slug, reports) {
    if (!CB.googleUI) return null;
    var has = { gsc: !!(reports && reports.gsc), ga4: !!(reports && reports.ga4) };
    if (has.gsc || has.ga4) {
      function state(key, label, mark) {
        return h('span', { class: 'gm-state' + (has[key] ? '' : ' is-off') }, CB.journey.icon(mark, 'g-logo sm'), ' ' + label + (has[key] ? ' connected' : ': no numbers yet'));
      }
      var manage = h('details', { class: 'google-manage' }, h('summary', {}, h('span', { text: 'Google connections' }),
        state('gsc', 'Search Console', 'logo-gsc'), state('ga4', 'Google Analytics', 'logo-ga')));
      manage.addEventListener('toggle', function () { if (manage.open && manage.children.length === 1) manage.appendChild(CB.googleUI.panel(slug)); });
      if (!has.gsc || !has.ga4) { manage.open = true; manage.appendChild(CB.googleUI.panel(slug)); }
      return manage;
    }
    var heard = {}, panel = CB.googleUI.panel(slug, { heard: function (service, state) { heard[service] = CB.googleUI.asks(state); say(); } });
    panel.classList.add('google-entry');
    var title = panel.querySelector('h3');
    // "Connect" only after a look at both services found one that is not connected. A failed look is not that.
    function say() {
      var asks = [heard.gsc, heard.ga4], known = asks.every(Boolean);
      if (title) title.textContent = known && asks.indexOf('connect') >= 0 ? 'Connect Google to see your real traffic' : 'Your real traffic from Google';
    }
    say();
    if (title) title.insertAdjacentElement('afterend', h('p', { class: 'sub', text: 'Read-only. Citebase imports the last 28 days from Search Console and Google Analytics for this website. You can disconnect any time.' }));
    return panel;
  }
  // tools: the shared pieces of app.js.
  function render(body, d, slug, tools) {
    card = tools.card; legend = tools.legend; arrow = tools.arrow; tableToggle = tools.tableToggle; fold = tools.fold; measured = tools.measured; projectUrl = tools.projectUrl;
    if (CB.hasProjectWork && !CB.demo) {
      var googleReports = h('div', {class:'setup-work'}), googleSlot = h('div', { class: 'google-slot', id: 'google-connect' });
      body.appendChild(googleSlot); body.appendChild(googleReports);
      if (CB.localProfile) body.appendChild(CB.localProfile.card(slug, projectUrl(slug, 'connections')));
      // Until Google's numbers are read, nothing here says "connect Google".
      CB.retry.load(googleReports, { what: 'your Google numbers', ask: function () { return CB.work(slug, 'research_get', {}); }, draw: function (research) {
        CB.clear(googleSlot);
        [aiEmpty, searchEmpty].forEach(function (el) { if (el) el.hidden = false; });
        var fp = research.first_party || {}, synced = function (r) { return r && r.provenance === 'google_sync' ? r : null; };
        CB.renderGoogleReports(googleReports, { ga4: fp.ga4 }, true);
        fromGoogle(fp);
        var entry = googleEntry(slug, synced(fp.gsc) || synced(fp.ga4) ? { gsc: synced(fp.gsc), ga4: synced(fp.ga4) } : null);
        if (entry) googleSlot.appendChild(entry);
        if (synced(fp.gsc) && CB.siteHealth) googleReports.appendChild(CB.siteHealth.drop(slug));
        googleSlot.appendChild(h('p', { class: 'note' }, h('a', { href: projectUrl(slug, 'connections'), text: 'See every connection for this project' })));
      } });
    }
    var row = h('div', { class: 'grid2 even' }), bots = d.ai_bot_visits, tr = d.ai_traffic, aiEmpty = null, searchEmpty = null, unknown = CB.hasProjectWork && !CB.demo;
    // With Google connected and no uploaded export, fill these two sections from the Google sync instead of asking to connect.
    function fromGoogle(firstParty) {
      var ga = firstParty && firstParty.ga4, gsc = firstParty && firstParty.gsc;
      if (aiEmpty && aiEmpty.isConnected && ga && ga.provenance === 'google_sync' && (ga.rows || []).length) {
        var gaCard = googleAiCard(ga);
        if (gaCard) aiEmpty.replaceWith(gaCard);
      }
      if (searchEmpty && searchEmpty.isConnected && gsc && gsc.provenance === 'google_sync' && (gsc.rows || []).length) {
        var link = h('a', { href: projectUrl(slug, 'search'), text: 'Open the Search tab' });
        searchEmpty.replaceWith(card('What people search on Google', 'From Search Console, ' + day(gsc.start_date) + ' to ' + day(gsc.end_date) + '.',
          h('p', { class: 'note' }, num(gsc.rows.length) + ' searches showed your site. Trends, positions, pages and quick wins are on the Search tab. ', link)));
      }
    }
    // Visits AI assistants sent, from the Google Analytics sync (server totals, or counted here when the server has none).
    function googleAiCard(ga) {
      var rows = ga.rows || [], label = CB.trafficSources ? CB.trafficSources.label : function () { return {}; };
      var total = typeof ga.all_visits === 'number' ? ga.all_visits : rows.reduce(function (n, r) { return n + (Number(r.sessions) || 0); }, 0);
      var byAssistant = {};
      rows.forEach(function (r) { var a = label(r).assistant; if (a) byAssistant[a] = (byAssistant[a] || 0) + (Number(r.sessions) || 0); });
      var assistants = Array.isArray(ga.assistants) && ga.assistants.length ? ga.assistants : Object.keys(byAssistant)
        .map(function (a) { return { assistant: a, visits: byAssistant[a] }; }).sort(function (x, y) { return y.visits - x.visits; });
      var visits = typeof ga.ai_visits === 'number' ? ga.ai_visits : assistants.reduce(function (n, a) { return n + a.visits; }, 0);
      if (!total) return null;
      return card('Visits from AI assistants', 'From Google Analytics, ' + day(ga.start_date) + ' to ' + day(ga.end_date) + '.', h('div', {},
        h('div', { class: 'bignum' }, h('b', { text: num(visits) }), h('span', { text: ' visits, ' + (visits / total * 100).toFixed(1) + '% of all' })),
        assistants.length > 1 ? CB.barChart({ aria: 'Visits by assistant', labelWidth: 110, items: assistants.map(function (a) { return { label: a.assistant, value: a.visits }; }) })
          : assistants.length ? h('p', { class: 'note', text: 'All from ' + assistants[0].assistant + '.' }) : h('p', { class: 'note', text: 'No visits from AI assistants in this period.' }),
        fold('Why real visits are higher', 'People who read an AI answer without clicking are not counted.')));
    }
    function toGoogle() {
      var slot = document.getElementById('google-connect');
      if (!slot || !slot.firstChild) { location.hash = projectUrl(slug, 'connections'); return; }
      slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
      var first = slot.querySelector('button, summary'); if (first) first.focus({ preventScroll: true });
    }
    var googleAction = CB.hasProjectWork && !CB.demo ? [{ label: 'Use Google’s numbers', icon: 'logo-google', run: toGoogle }] : [];
    // Each empty block gets one way forward: the matching card in Settings › Connections.
    function connectLink(item, label) { return [{ label: label, quiet: true, run: function () { location.hash = projectUrl(slug, 'connections') + '?item=' + item; } }]; }
    // The two things only the person has: a log and an export. Chosen here, checked, then saved (file-upload.js).
    function pick(kind) { return function () { CB.fileUpload.open(slug, kind, tools.reload); }; }
    function fromFile(kind) { return [{ label: 'Choose a file', run: pick(kind) }]; }
    function newer(kind) { return h('div', { class: 'up-row' }, CB.parts.button('Add a newer file', pick(kind), { small: true })); }
    if (bots && bots.bots && bots.bots.length) {
      var chart = CB.barChart({ aria: 'AI bot requests', labelWidth: 140, items: bots.bots.slice(0, 10).map(function (b) {
        var refused = b.requests && b.blocked / b.requests >= .5;
        return { label: b.bot, value: b.requests, cls: refused ? 'badbar' : b.kind === 'training' ? 'dim' : '',
          tip: [b.owner + ' · ' + (b.kind === 'answer' ? 'fetches pages to answer questions' : 'collects training data'), num(b.requests) + ' requests, ' + num(b.blocked) + ' refused', num(b.pages) + ' pages read'] }; }) });
      var t = tableToggle(chart, CB.table([{ key: 'bot', label: 'Bot' }, { key: 'owner', label: 'Owner' }, { key: 'kind', label: 'Kind' },
        { key: 'requests', label: 'Requests', num: true }, { key: 'blocked', label: 'Refused', num: true }], bots.bots, { sort: 'requests' }));
      row.appendChild(card('AI bot visits', 'From your server log, ' + day(bots.period && bots.period.from) + ' to ' + day(bots.period && bots.period.to) + '.',
        h('div', {}, legend([['Answers questions', 'cb'], ['Training only', 'dimk'], ['Mostly refused', 'badk']]), t.body,
          bots.findings && bots.findings.length ? h('ul', { class: 'story compact' }, bots.findings.slice(0, 4).map(function (f) { return h('li', { class: 'warn', text: f }); })) : null, newer('bots')), t.button));
    } else row.appendChild(CB.journey.emptyState({ compact: true, icon: 'activity', title: 'AI bot visits',
      text: 'See which AI bots read your site. Choose your website’s access log and Citebase counts them.', actions: fromFile('bots') }));
    if (tr && ((tr.by_month && tr.by_month.length) || (tr.assistants && tr.assistants.length))) {
      var months = (tr.by_month || []).slice(-12);
      row.appendChild(card('Visits from AI assistants', 'From your analytics export.', h('div', {},
        h('div', { class: 'bignum' }, h('b', { text: num(tr.ai_visits) }), h('span', { text: ' visits' + (tr.ai_share != null ? ', ' + (tr.ai_share * 100).toFixed(1) + '% of all' : '') })),
        months.length > 1 ? CB.lineChart({ labels: months.map(function (m) { return short(m.month); }), max: niceMax(months.map(function (m) { return m.ai_visits; })), height: 180,
          fmt: function (v) { return v == null ? '–' : num(v); }, aria: 'AI visits by month', series: [{ name: 'Visits from AI', cls: 'cb', vals: months.map(function (m) { return m.ai_visits; }) }],
          tipTitle: function (i) { return months[i].month; }, tipExtra: function (i) { return [num(months[i].all_visits) + ' visits in all']; } }) : null,
        tr.assistants && tr.assistants.length ? CB.barChart({ aria: 'Visits by assistant', labelWidth: 110, items: tr.assistants.map(function (a) { return { label: a.assistant, value: a.visits }; }) }) : null,
        fold('Why real visits are higher', 'People who read an AI answer without clicking are not counted.'), newer('traffic'))));
    } else row.appendChild(aiEmpty = CB.journey.emptyState({ compact: true, icon: 'traffic', title: 'Visits from AI assistants',
      text: 'People who click through from ChatGPT, Perplexity and others. Comes from Google Analytics, or from a file you export.', actions: (googleAction.length ? googleAction : connectLink('ga4', 'See how to connect')).concat(fromFile('traffic')) }));
    if (aiEmpty) aiEmpty.hidden = unknown;
    body.appendChild(row);
    var sd = d.search_demand;
    if (sd && (sd.gaps || sd.top_questions)) {
      var list = (sd.gaps && sd.gaps.length) ? sd.gaps : (sd.top_questions || []);
      body.appendChild(card('What people search on Google', num(sd.clicks) + ' clicks from ' + num(sd.impressions) + ' views' + (sd.period ? ' (' + sd.period + ')' : ' in the Search Console report saved with this project. The Google page shows the latest 28 days, so its numbers can differ.') + (sd.gaps && sd.gaps.length ? ' These searches see you but rarely pick you: write a page that answers each one.' : ''),
        h('div', {}, CB.table([{ key: 'query', label: 'Search' }, { key: 'impressions', label: 'Views', num: true, render: function (x) { return num(x.impressions); } },
          { key: 'clicks', label: 'Clicks', num: true, render: function (x) { return num(x.clicks); } }, { key: 'ctr', label: 'Click rate', num: true, render: function (x) { return (x.ctr * 100).toFixed(1) + '%'; } },
          { key: 'position', label: 'Position', num: true }], list, { sort: 'impressions' }),
          sd.test_in_ai && sd.test_in_ai.length ? h('div', { class: 'testlist' }, h('p', { class: 'note', text: 'Add to your AI questions' }),
            h('div', { class: 'chipline' }, sd.test_in_ai.slice(0, 12).map(function (t) { return h('span', { class: 'chip', text: t }); }))) : null)));
    } else body.appendChild(searchEmpty = CB.journey.emptyState({ compact: true, icon: 'search', title: 'What people search on Google',
      text: 'The searches that show your site, with views and clicks. Comes from Search Console.', actions: googleAction.length ? googleAction : connectLink('gsc', 'See how to connect') }));
    if (searchEmpty) searchEmpty.hidden = unknown;
    var rk = d.ranks;
    // The same Google count as Home. Bing, when it is checked, is counted on its own.
    function topTen(r) {
      var g = CB.homeData.scores({ ranks: r })[1], bing = r.positions.filter(function (m) { return m.engine === 'bing'; });
      var inTop = bing.filter(function (m) { return m.now != null && m.now <= 10; }).length;
      return [g.has ? 'Google top 10: ' + g.value + ' of ' + g.total + ' tracked searches' : '', bing.length ? 'Bing top 10: ' + inTop + ' of ' + bing.length : ''].filter(Boolean).join(' · ');
    }
    if (rk && rk.positions && rk.positions.length) {
      body.appendChild(card('Search positions', topTen(rk) + ' · ' + day(rk.saved_on) + (rk.previous_date ? ' vs ' + day(rk.previous_date) : ''),
        h('div', {}, rankBuckets(rk), CB.table([{ key: 'keyword', label: 'Keyword' }, { key: 'engine', label: 'Where', render: function (m) { return m.engine === 'bing' ? 'Bing' : m.engine === 'google' ? 'Google' : m.engine; } },
          { key: 'now', label: 'Now', num: true, render: function (m) { return m.now == null ? 'not found' : String(m.now); } },
          { key: 'before', label: 'Before', num: true, render: function (m) { return m.checked_before ? (m.before == null ? 'not found' : String(m.before)) : 'new'; } },
          { key: 'moved_up_by', label: 'Move', num: true, render: function (m) { return m.moved_up_by ? arrow(m.moved_up_by) : '–'; } }], rk.positions, { sort: 'moved_up_by' }))));
      var past = rankHistory(rk);
      if (past) body.appendChild(past);
    }
    if (d.backlinks) body.appendChild(backlinksCard(d.backlinks));
    if (d.rival_snapshot) body.appendChild(rivalCard(d.rival_snapshot));
    if (!(rk && rk.positions && rk.positions.length) || !d.backlinks) {
      body.appendChild(h('p', { class: 'note tracking-hint' }, (rk && rk.positions && rk.positions.length ? 'Backlinks' : d.backlinks ? 'Google positions' : 'Google positions and backlinks') +
        ' appear here after a scheduled tracking check. ', h('a', { href: '#/schedules?project=' + encodeURIComponent(slug), text: 'Set up tracking' })));
    }
  }

  // Keywords in the top 3, 10, 20 and 100, with how many entered or left each group since the check before.
  function rankBuckets(rk) {
    var compare = !!rk.previous_date, google = rk.positions.filter(function (m) { return m.engine === 'google'; });
    if (!google.length) return null; // Bing alone is counted in the line above the table.
    function inTop(pos, n) { return pos != null && pos <= n; }
    return h('div', { class: 'rank-buckets', role: 'list', 'aria-label': 'Keywords by Google position' }, [3, 10, 20, 100].map(function (n) {
      var count = 0, entered = 0, left = 0;
      google.forEach(function (m) {
        var was = m.checked_before && inTop(m.before, n), is = inTop(m.now, n);
        if (is) count++;
        if (is && !was) entered++;
        if (was && !is) left++;
      });
      return h('div', { class: 'rank-bucket', role: 'listitem' }, h('span', { class: 'rank-bucket-k', text: 'Top ' + n }), h('strong', { text: num(count) }),
        compare ? h('span', { class: 'rank-bucket-moves' }, h('span', { class: entered ? 'delta up' : 'flat', text: '+' + entered + ' new' }), ' · ',
          h('span', { class: left ? 'delta down' : 'flat', text: left + ' lost' })) : null);
    }));
  }

  // Position per search and engine over the last checks, newest first: a phone shows the first columns. Blank: not checked that day.
  function rankHistory(rk) {
    var past = rk.history;
    if (!past || !past.dates || past.dates.length < 2 || !(past.lines || []).length) return null;
    var cols = [{ key: 'keyword', label: 'Search' }, { key: 'engine', label: 'Where', render: function (x) { return x.engine === 'bing' ? 'Bing' : x.engine === 'google' ? 'Google' : x.engine; } }];
    past.dates.map(function (date, i) { return [date, i]; }).reverse().forEach(function (column) {
      var date = column[0], i = column[1];
      cols.push({ key: 'p' + i, label: day(date), num: true, sortValue: function (x) { return x.positions[i]; }, render: function (x) {
        return x.checked[i] ? (x.positions[i] == null ? 'not found' : String(x.positions[i])) : ''; } });
    });
    return card('Position history', 'Where you showed in each of the last ' + past.dates.length + ' checks. Lower is better; "not found" means not in the results checked.',
      CB.table(cols, past.lines.slice(0, 60)));
  }

  // Monthly rival snapshot: you and each rival side by side, then each rival's top searches and pages.
  function rivalCard(rs) {
    var rows = [rs.site].concat(rs.rivals || []);
    function value(x, key) { return measured(x[key]) ? num(x[key]) : 'not measured'; }
    var side = CB.table([
      { key: 'domain', label: 'Site', render: function (x) { return x.domain === rs.site.domain ? x.domain + ' (you)' : x.domain; } },
      { key: 'traffic', label: 'Search visits a month (estimate)', num: true, render: function (x) { return value(x, 'traffic'); } },
      { key: 'referring_domains', label: 'Linking sites', num: true, render: function (x) { return value(x, 'referring_domains'); } },
      { key: 'domain_rank', label: 'Site strength', num: true, render: function (x) { return measured(x.domain_rank) ? num(x.domain_rank) + '/100' : '–'; } }], rows);
    var trend = (rs.trend || []).filter(function (t) { return t.points.length > 1; });
    var months = trend.length ? trend[0].points.map(function (p) { return p.month; }) : [];
    var top = Math.max(1, Math.max.apply(null, trend.map(function (t) { return Math.max.apply(null, t.points.map(function (p) { return p.traffic || 0; })); })));
    var step = Math.pow(10, Math.floor(Math.log10(top))) / 2, ceiling = Math.ceil(top * 1.05 / step) * step;
    var chart = months.length > 1 ? h('div', { class: 'rival-trend' }, legend(trend.map(function (t, i) { return [t.domain, 'e' + (i + 1)]; })),
      CB.lineChart({ aria: 'Estimated search visits per month', labels: months.map(function (m) { return CB.short(m); }), width: 760, height: 220, max: ceiling,
        fmt: function (v) { return v == null ? '–' : num(Math.round(v)); },
        series: trend.map(function (t, i) { return { name: t.domain, cls: 'e' + (i + 1), vals: t.points.map(function (p) { return p.traffic; }) }; }) })) : null;
    var details = (rs.rivals || []).map(function (r) {
      return h('div', { class: 'rival-detail' }, h('h4', { text: r.domain }),
        r.top_searches && r.top_searches.length ? CB.table([{ key: 'keyword', label: 'Search' }, { key: 'position', label: 'Position', num: true },
          { key: 'traffic', label: 'Visits (estimate)', num: true, render: function (x) { return measured(x.traffic) ? num(x.traffic) : '–'; } },
          { key: 'url', label: 'Page', render: function (x) { var u = CB.safeUrl(x.url); return u ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: x.url.replace(/^https?:\/\//, '') }) : x.url; } }],
          r.top_searches.slice(0, 10)) : h('p', { class: 'note', text: r.measured_searches ? 'No ranking searches found in this market.' : 'Top searches were not measured this month.' }));
    });
    return card('Rivals', 'Monthly snapshot · ' + day(rs.saved_on) + (rs.previous_date ? ' vs ' + day(rs.previous_date) : ''),
      h('div', {}, side, chart, fold('About these numbers', 'Visits and linking sites are estimates from search data providers, good for comparing sites, not exact counts.'), details));
  }

  function backlinksCard(bl) {
    var ch = bl.changes || {}, fresh = ch['new'] || [], gone = ch.lost || [];
    var rows = h('div', { class: 'rank-buckets' },
      h('div', { class: 'rank-bucket' }, h('span', { class: 'rank-bucket-k', text: 'Linking sites' }), h('strong', { text: measured(bl.referring_domains) ? num(bl.referring_domains) : '–' }),
        measured(ch.referring_domains_change) ? h('span', { class: 'rank-bucket-moves' }, arrow(ch.referring_domains_change), ' since last check') : null),
      h('div', { class: 'rank-bucket' }, h('span', { class: 'rank-bucket-k', text: 'Links' }), h('strong', { text: measured(bl.backlinks) ? num(bl.backlinks) : '–' })),
      measured(bl.domain_rank) ? h('div', { class: 'rank-bucket' }, h('span', { class: 'rank-bucket-k', text: 'Site strength' }), h('strong', {}, num(bl.domain_rank), h('small', { text: '/100' }))) : null);
    function list(label, items, cls) {
      return items.length ? h('div', { class: 'link-moves' }, h('b', { class: cls, text: label + ' (' + items.length + ')' }),
        h('div', { class: 'chipline' }, items.slice(0, 12).map(function (x) { return h('span', { class: 'chip', text: x }); }))) : null;
    }
    var moved = fresh.length || gone.length;
    return card('Backlinks', 'Sites that link to you · ' + day(bl.saved_on) + (bl.previous_date ? ' vs ' + day(bl.previous_date) : ''),
      h('div', {}, rows, list('New linking sites', fresh, 'delta up'), list('Lost linking sites', gone, 'delta down'),
        fold('About new and lost', moved ? 'New and lost cover the strongest ' + num(bl.tracked_sites || ch.tracked_rows || 0) + ' sites tracked, not every link.'
          : bl.previous_date ? 'No strong linking site was won or lost since the last check.' : 'New and lost sites show from the second check.')));
  }
  CB.trafficPage = { render: render };
})();
