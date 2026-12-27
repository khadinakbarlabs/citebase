/* Full view screens (wave C5), for people who run many projects: the projects table, the cross-project inbox,
   "compare with a rival" and the Simple / Full switch. Numbers come from CB.fullData (full-data.js).
   Every button here only links to, or opens, a screen that already exists: nothing is approved, sent or published
   from this file. Uses window.CB and window.CitebasePrefs. Text is always set with textContent. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, FD = CB.fullData;
  var store = window.CitebasePrefs;
  var EMPTY = function (session) { return { session: session, rows: {}, waiting: null }; };
  var cache = EMPTY(null), lastTotal = 0;
  var comparePick = {};

  function prefs() { return store ? store.get() : { view: 'simple', density: 'comfortable', viewAsked: false }; }
  function isFull() { return prefs().view === 'full'; }
  function setPrefs(patch) { if (store) store.set(Object.assign(store.get(), patch)); }
  function dash(row, why) {
    var loading = row && !row.loaded;
    return h('span', { class: 'fv-dash' }, h('span', { 'aria-hidden': 'true', text: '–' }), h('span', { class: 'sr-only', text: why || (loading ? 'Not loaded yet' : 'Not saved yet') }));
  }
  function change(n, clear) {
    if (n == null) return null;
    if (!n) return h('span', { class: 'flat', text: 'No change' });
    return h('span', { class: !clear ? 'flat' : 'delta ' + (n > 0 ? 'up' : 'down'), text: (n > 0 ? '▲ ' : '▼ ') + Math.abs(n) + ' pts' });
  }

  /* ---------- reading the projects (shared by the table, the inbox and the sidebar count) ---------- */
  // rows: each project's saved history, for the table. waiting: what waits for a yes in every project, from one answer.
  function fresh() { if (cache.session !== CB.sessionId()) { cache = EMPTY(CB.sessionId()); lastTotal = 0; } }
  var baseRefresh = CB.refresh;
  CB.refresh = function () { cache = EMPTY(cache.session); return baseRefresh.apply(this, arguments); };

  function readOne(p) {
    var hit = cache.rows[p.project];
    if (hit && hit.ok && Date.now() - hit.at < FD.RULES.cacheMs) return Promise.resolve(hit);
    return CB.history(p.project).then(function (d) { return { ok: true, d: d, at: Date.now() }; });
  }
  // Reads every project of the list, a few at a time. onEach fires after each one, so the table fills in row by row.
  function read(list, onEach) {
    fresh();
    return FD.pool(list, FD.RULES.loadAtOnce, readOne, function (result) {
      cache.rows[result.item.project] = result.ok ? result.value : { ok: false, at: Date.now(), error: result.error };
      if (onEach) onEach(result);
    });
  }

  /* what waits for a yes: { at, open, by: {slug: queue}, more } or { error } */
  function queueOf(row, mail) {
    var hit = cache.rows[row.project];
    return CB.homeQueue.queue(hit && hit.ok ? hit.d : {}, { queue: row, actions: row.actions, mail: mail,
      prospects: row.to_approve.concat(row.to_send).map(function (r) { return { id: r.prospectId, email: r.email, sourceUrl: r.sourceUrl, draft: { subject: r.subject, updated: r.updated } }; }),
      gscEmpty: CB.googleUI ? !row.google_report : undefined });
  }
  // One question for all projects, so the sixtieth is read like the first. The sample is asked project by project.
  function askWaiting(list) {
    if (CB.demo) return Promise.all(list.map(function (p) {
      return CB.history(p.project).then(function (d) { return CB.homeUI.queueFor(p.project, d); }).then(function (q) { return [p.project, q]; });
    })).then(function (pairs) { return { by: Object.fromEntries(pairs), more: Promise.resolve() }; });
    return CB.work(list[0].project, 'waiting_counts', {}).then(function (answer) {
      if (!answer || !Array.isArray(answer.projects)) throw new Error('What waits for your yes could not be read.');
      var by = {}, unsent = answer.projects.filter(function (row) { return row.to_send.length; });
      answer.projects.forEach(function (row) { by[row.project] = queueOf(row, null); });
      // Is there a mailbox to send from? Asked only where an approved email waits. Nobody waits for that answer.
      return { by: by, more: FD.pool(unsent, FD.RULES.loadAtOnce, function (row) {
        return CB.homeUI.mailState(row.project, row).then(function (mail) { by[row.project] = queueOf(row, mail); });
      }) };
    });
  }
  function readWaiting(list, again) {
    fresh();
    var kept = cache.waiting, mine;
    if (kept && !kept.error && (kept.open || (!again && Date.now() - kept.at < FD.RULES.cacheMs))) return kept.promise;
    if (!list.length) return Promise.resolve();
    // What was read before stays on the page until the new answer is there.
    mine = cache.waiting = { open: true, at: Date.now(), by: kept && kept.by };
    mine.promise = askWaiting(list).then(function (found) {
      mine.open = false; mine.at = Date.now(); mine.by = found.by; mine.more = found.more;
      if (cache.waiting === mine) updateBadge(list);
      mine.more.then(function () { if (cache.waiting === mine) updateBadge(list); });
    }, function (error) { mine.open = false; mine.error = error; throw error; });
    return mine.promise;
  }
  function queueFor(slug) { var w = cache.waiting; return (w && w.by && w.by[slug]) || null; }
  // failed: the answer is here and this project is not in it.
  function entry(p) {
    var w = cache.waiting, queue = queueFor(p.project);
    return { slug: p.project, name: p.label || p.brand || p.project, site: CB.host(p.site || '') || p.project,
      queue: queue, failed: !queue && !!w && (!!w.error || (!!w.by && !w.open)) };
  }
  // While it is not known, the last known number stays.
  function updateBadge(list) {
    if (!CB.shell || !CB.shell.setInbox) return;
    fresh();
    var known = cache.waiting && cache.waiting.by;
    if (known) lastTotal = FD.inbox(list.map(entry)).total;
    CB.shell.setInbox(known ? lastTotal : null, lastTotal);
  }
  var warming = null;
  // Called on every page while the Full view is on, so the sidebar count is there before the inbox is opened.
  function warm() {
    if (!isFull() || warming) return;
    warming = CB.history().then(function (r) { return readWaiting(r.projects || []); }).then(function () { warming = null; }, function () { warming = null; });
  }

  /* ---------- the Simple / Full switch ---------- */
  function viewSwitch() {
    var now = prefs().view;
    var group = h('div', { class: 'seg fv-switch', role: 'group', 'aria-label': 'Dashboard view' });
    [['simple', 'Simple view'], ['full', 'Full view']].forEach(function (o) {
      group.appendChild(h('button', { type: 'button', 'data-view': o[0], 'aria-pressed': String(now === o[0]), text: o[1], onclick: function () {
        if (prefs().view === o[0]) return;
        setPrefs({ view: o[0], viewAsked: true });
        CB.fullUI.changed();
      } }));
    });
    return group;
  }
  // Shown once on the Projects page, only on the Simple view, when the account has 3 or more projects.
  function suggestion(count) {
    if (!FD.suggest(count, prefs())) return null;
    var box = h('section', { class: 'card fv-suggest', 'aria-label': 'Try the Full view' },
      h('div', {}, h('h2', { text: 'You have ' + count + ' projects' }),
        h('p', { class: 'muted', text: 'The Full view puts them in one sortable table and gathers everything that needs your yes into one inbox. You can switch back any time.' })),
      h('div', { class: 'fv-suggest-go' },
        h('button', { type: 'button', class: 'btn small', text: 'Try the Full view', onclick: function () { setPrefs({ view: 'full', viewAsked: true }); CB.fullUI.changed(); } }),
        h('button', { type: 'button', class: 'btn small ghost', text: 'No thanks', onclick: function () { setPrefs({ viewAsked: true }); box.remove(); } })));
    return box;
  }
  function densitySwitch() {
    var now = prefs().density, group = h('div', { class: 'seg fv-density', role: 'group', 'aria-label': 'Row spacing' });
    [['comfortable', 'Comfortable'], ['compact', 'Compact']].forEach(function (o) {
      group.appendChild(h('button', { type: 'button', 'data-density': o[0], 'aria-pressed': String(now === o[0]), text: o[1], onclick: function () {
        setPrefs({ density: o[0] });
        Array.from(group.children).forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.density === o[0])); });
      } }));
    });
    return group;
  }

  /* ---------- Projects table ---------- */
  var COLS = [['name', 'Project'], ['ai', 'AI recommends you'], ['change', 'Since last check'], ['place', 'Place among rivals'],
    ['health', 'Site health'], ['waiting', 'Needs your yes'], ['last', 'Last check']];
  var view = { session: null, sort: 'name', dir: 1, q: '', filter: 'all' };

  function directory(list, ctx) {
    if (view.session !== CB.sessionId()) view = { session: CB.sessionId(), sort: 'name', dir: 1, q: '', filter: 'all' };
    var body = h('tbody', {}), tiles = h('div', { class: 'fv-tiles' }), status = h('p', { class: 'fv-status muted', role: 'status', 'aria-live': 'polite' });
    var busy = true, trouble = h('div', { class: 'read-failed fv-trouble', role: 'alert', hidden: true });
    var pills = h('div', { class: 'fv-pills', role: 'group', 'aria-label': 'Filter projects' });
    var count = h('span', { class: 'fv-count muted', role: 'status' });
    var none = h('div', { class: 'portfolio-no-results', hidden: true }, h('strong', { text: 'No matching projects' }),
      h('button', { type: 'button', class: 'btn small ghost', text: 'Clear filters', onclick: function () { view.q = ''; view.filter = 'all'; search.value = ''; draw(); } }));
    var search = h('input', { type: 'search', placeholder: 'Search projects', 'aria-label': 'Search projects', value: view.q, autocomplete: 'off' });
    var sortSel = h('select', { class: 'fv-sortsel', 'aria-label': 'Sort projects by' }, COLS.map(function (c) {
      return h('option', { value: c[0], selected: view.sort === c[0], text: 'Sort by: ' + c[1] });
    }));
    var heads = COLS.map(function (c) {
      var btn = h('button', { type: 'button', class: 'fv-sort', 'data-sort': c[0], onclick: function () { sortBy(c[0]); } }, c[1], CB.icon('updown'));
      return h('th', { scope: 'col', 'aria-sort': 'none' }, btn);
    });
    var table = h('table', { class: 'fv-table', 'aria-label': 'All projects' },
      h('thead', {}, h('tr', {}, heads, h('th', { scope: 'col' }, h('span', { class: 'sr-only', text: 'Actions' })))), body);

    function sortBy(key) {
      // First click: names and places A to Z / best first, numbers and dates biggest first. A second click flips it.
      if (view.sort === key) view.dir = -view.dir; else { view.sort = key; view.dir = key === 'name' || key === 'place' ? 1 : -1; }
      draw();
    }
    function rowsNow() {
      fresh();
      return list.map(function (p) { var hit = cache.rows[p.project]; return FD.row(p, hit && hit.ok ? hit.d : null, queueFor(p.project)); });
    }
    function tr(r) {
      var url = ctx.projectUrl(r.slug, 'home');
      var needs = r.waiting == null ? dash(r) : r.waiting ? h('a', { class: 'pill fv-need', href: '#/inbox?project=' + encodeURIComponent(r.slug), text: r.waiting + (r.waiting === 1 ? ' needs you' : ' need you') })
        // Home shows the fall first, so this table never says "All done" over it.
        : r.fell ? h('a', { class: 'pill fv-need', href: url, text: 'Big fall' }) : r.dropped ? h('span', { class: 'muted', text: 'Nothing' }) : h('span', { class: 'pill fv-done', text: 'All done' });
      function td(label, content) { return h('td', { 'data-label': label }, h('span', { class: 'portfolio-cell-label', 'aria-hidden': 'true', text: label }), content); }
      return h('tr', { 'data-project': r.slug },
        h('th', { scope: 'row' }, h('span', { class: 'fv-name' }, CB.journey.badge(r.name, 'sm'),
          h('span', {}, h('a', { href: url, class: 'fv-open', text: r.name }), h('span', { class: 'portfolio-domain', text: r.site })))),
        td('AI recommends you', r.ai ? h('b', { class: 'num', text: r.ai.value + '%' }) : r.aiNone ? h('span', { class: 'muted', title: 'Citebase cannot judge the wording of these answers', text: r.aiNone }) : dash(r)),
        td('Since last check', r.ai && r.ai.change != null ? change(r.ai.change, r.ai.clear) : dash(r, r.loaded ? 'Nothing to compare yet' : null)),
        td('Place among rivals', r.place ? h('span', { class: 'num', text: r.place.text }) : dash(r)),
        td('Site health', r.health == null ? dash(r, 'No site check saved') : h('span', {}, h('b', { class: 'num', text: String(r.health) }), h('span', { class: 'muted', text: '/100' }),
          r.pages == null ? null : h('small', { class: 'portfolio-pages', text: CB.pagesRead(r.pages) }))),
        td('Needs your yes', needs),
        td('Last check', r.last ? h('time', { datetime: r.last, text: CB.short(r.last), title: CB.day(r.last) }) : dash(r, 'No check saved')),
        h('td', { class: 'fv-act' }, h('button', { type: 'button', class: 'btn tiny ghost fv-share', 'aria-label': 'Share report for ' + r.name,
          onclick: function () { CB.flows.report(r.slug, false, r.name); } }, CB.icon('share'), h('span', { text: 'Share' })),
          h('a', { class: 'btn tiny ghost', href: url, 'aria-label': 'Open ' + r.name, text: 'Open' })));
    }
    function draw() {
      var all = rowsNow(), sum = FD.summary(all), unread = lost().length, waitingLost = !!(cache.waiting && cache.waiting.error);
      var failed = list.filter(function (p) { return isLost(p) || (!waitingLost && entry(p).failed); }).length;
      var rows = FD.sort(FD.filter(FD.search(all, view.q), view.filter), view.sort, view.dir);
      CB.clear(body); rows.forEach(function (r) { body.appendChild(tr(r)); });
      table.hidden = !rows.length; none.hidden = !!rows.length;
      heads.forEach(function (th, i) {
        var on = COLS[i][0] === view.sort;
        th.setAttribute('aria-sort', on ? (view.dir === 1 ? 'ascending' : 'descending') : 'none');
        th.querySelector('.ic').replaceWith(CB.icon(on ? (view.dir === 1 ? 'asc' : 'desc') : 'updown'));
      });
      sortSel.value = view.sort; // the phone's sort menu; its change handler sets a first-click direction too
      CB.clear(pills);
      [['all', 'All', sum.projects], ['needs', 'Needs you', sum.needing], ['drop', 'Dropping', sum.dropping]].forEach(function (f) {
        pills.appendChild(h('button', { type: 'button', class: 'fv-pill', 'data-filter': f[0], 'aria-pressed': String(view.filter === f[0]), onclick: function () { view.filter = f[0]; draw(); } },
          f[1], h('span', { class: 'n', text: String(f[2]) })));
      });
      CB.clear(tiles).append(
        tile('Projects', String(sum.projects), sum.loaded + unread < sum.projects ? 'Reading details…' : failed ? (sum.projects - failed) + ' of ' + sum.projects + ' read' : 'All read'),
        tile('Waiting for your yes', sum.queuesKnown ? some(sum.things, sum.queuesKnown < sum.projects) : '–', sum.queuesKnown ? 'in ' + sum.needing + (sum.needing === 1 ? ' project' : ' projects') : waitingLost ? 'Could not read' : 'Reading…'),
        tile('Dropping since last check', sum.loaded ? some(sum.dropping, unread) : '–', sum.loaded ? 'Clear drop in the AI score' : unread === sum.projects ? 'Could not read' : 'Reading…'));
      count.textContent = rows.length === all.length ? '' : rows.length + ' of ' + all.length + ' shown';
      status.textContent = sum.loaded + unread < list.length ? 'Reading details for ' + (sum.loaded + unread) + ' of ' + list.length + ' projects…' : '';
      CB.clear(trouble);
      var parts = [failed ? failed + (failed === 1 ? ' project' : ' projects') + ' could not be read. Their cells show a dash.' : '',
        waitingLost ? 'What waits for your yes could not be read.' : ''].filter(Boolean);
      if (parts.length && !busy) { trouble.append(h('p', { text: parts.join(' ') }), CB.retry.button(again)); CB.retry.watch(trouble, again); }
      trouble.hidden = !parts.length || busy;
    }
    function some(n, partly) { return partly ? 'At least ' + n : String(n); }
    function isLost(p) { var hit = cache.rows[p.project]; return !!hit && !hit.ok; }
    function lost() { return list.filter(isLost); }
    function waitingParts() { return list.some(function (p) { return entry(p).failed; }); }
    // Only what is missing is asked again. It fails again when something is still missing, so the page keeps trying.
    function again() {
      return Promise.all([read(lost(), update), readWaiting(list, waitingParts()).then(update, update)]).then(function () {
        update();
        if (lost().length || waitingParts()) throw new Error('Some projects could not be read.');
      });
    }
    function update() { if (node.isConnected) draw(); }
    function tile(k, v, note) {
      return h('div', { class: 'fv-tile' }, h('span', { class: 'fv-tile-k', text: k }), h('b', { class: 'fv-tile-v', text: v }), h('span', { class: 'fv-tile-n muted', text: note }));
    }
    search.addEventListener('input', function () { view.q = search.value; draw(); });
    sortSel.addEventListener('change', function () { view.sort = sortSel.value; view.dir = view.sort === 'name' || view.sort === 'place' ? 1 : -1; draw(); });
    draw();
    var node = h('section', { class: 'fv-directory', 'aria-label': 'Project directory' }, tiles,
      h('div', { class: 'card fv-card' },
        h('div', { class: 'fv-tools' }, pills, h('label', { class: 'fv-search' }, CB.icon('search'), search), sortSel, densitySwitch(), count),
        status, trouble, table, none));
    Promise.all([read(list, update), readWaiting(list).then(function () { update(); if (cache.waiting && cache.waiting.more) cache.waiting.more.then(update); }, update)])
      .then(function () { busy = false; update(); });
    return node;
  }

  /* ---------- Inbox ---------- */
  // One line per item: tile, title, a chip for the kind, one button. The longer facts wait behind a tap (the title's hover text)
  // and are read out by screen readers.
  var KIND = { emails: ['Email', 'mail'], fixes: ['Fix', 'wrench'], connections: ['Connect', 'plug'] };
  function itemRow(item, slug, strong) {
    var mark = item.site && CB.journey ? CB.journey.badge(item.site, 'hq')
      : h('span', { class: 'hq-ic' + (item.logo ? ' has-logo' : ''), 'aria-hidden': 'true' }, item.logo && CB.logoTile ? CB.logoTile(item.logo, 'sm') : CB.icon('check'));
    var meta = [item.who ? 'Owner: ' + item.who : '', item.when ? (item.group === 'emails' ? 'Draft saved ' : 'Updated ') + CB.short(item.when) : ''].filter(Boolean).join(' · ');
    var more = [item.where, item.gain, meta].filter(Boolean).join('. '), kind = KIND[item.group];
    var count = item.gain && /\d+/.exec(item.gain);
    var id = 'fv-more-' + String(item.id).replace(/[^a-z0-9_-]/gi, '');
    return h('li', { class: 'hq-item fv-line', 'data-queue-item': item.id },
      mark,
      h('div', { class: 'hq-body' }, h('p', { class: 'hq-title', title: more || null, 'aria-describedby': more ? id : null, text: item.title }),
        more ? h('span', { id: id, hidden: true, text: more }) : null),
      kind ? h('span', { class: 'fv-chip', 'data-kind': item.group }, CB.icon(kind[1], 'ic'), h('span', { text: kind[0] })) : null,
      count ? h('span', { class: 'fv-trend', title: item.gain }, CB.icon('trend', 'ic'), h('b', { text: count[0] })) : null,
      h('a', { class: 'btn small hq-go' + (strong ? '' : ' ghost'),
        // A "Connect" button opens Connections at that service's own card (?card=…, see connections.js).
        href: CB.nav.href(slug, item.action.section, item.action.query || (item.group === 'connections' && item.logo ? 'card=' + encodeURIComponent(item.logo) : '')),
        'aria-label': item.action.label + ': ' + item.title + ' (' + slug + ')', text: item.action.label }));
  }
  function inboxPage(main, list, url) {
    var filter = 'all', only = new URLSearchParams((location.hash.split('?')[1] || '')).get('project') || '';
    var holder = h('div', { class: 'fv-ib' }), pills = h('div', { class: 'fv-pills', role: 'group', 'aria-label': 'Filter by kind' });
    var title = h('h1', { 'aria-describedby': 'fv-safety', text: 'Inbox: needs your yes' }), lead = h('p', { class: 'fv-lead' });
    // The projects that are missing in the answer: asked again by the button and by the page itself.
    function again() { return readWaiting(list, true).then(draw); }
    function draw() {
      fresh();
      var entries = list.map(entry);
      if (only) entries = entries.filter(function (e) { return e.slug === only; });
      var full = FD.inbox(entries), m = FD.inboxFilter(full, filter);
      // The count follows the chosen filter, not the total of every kind. The number leads; the safety line is the heading's hover text.
      var safety = 'Every project in one place. Each button opens that project at the right screen. Nothing is sent or published until you click yes there.';
      title.title = safety;
      CB.clear(lead);
      lead.append(h('b', { class: 'fv-bignum', text: full.failed.length ? 'At least ' + m.total : String(m.total) }), h('span', { text: full.total && !m.total ? ' of this kind' : m.total === 1 && !full.failed.length ? ' needs your yes' : ' need your yes' }));
      lead.append(h('span', { hidden: true, id: 'fv-safety', text: safety }));
      CB.clear(pills);
      [['all', 'All', full.total], ['emails', 'Emails', full.kinds.emails], ['fixes', 'Fixes', full.kinds.fixes], ['connections', 'Connections', full.kinds.connections]].forEach(function (f) {
        pills.appendChild(h('button', { type: 'button', class: 'fv-pill', 'data-filter': f[0], 'aria-pressed': String(filter === f[0]), onclick: function () { filter = f[0]; draw(); } },
          KIND[f[0]] ? CB.icon(KIND[f[0]][1], 'ic') : null, f[1], h('span', { class: 'n', text: String(f[2]) })));
      });
      CB.clear(holder);
      if (only) holder.appendChild(h('p', { class: 'fv-only' }, 'Showing one project. ', h('a', { href: '#/inbox', text: 'Show all projects' })));
      if (full.failed.length) holder.appendChild(h('section', { class: 'card fv-failed', role: 'alert' },
        h('p', {}, h('b', { text: 'Could not read ' + full.failed.length + (full.failed.length === 1 ? ' project: ' : ' projects: ') }), full.failed.map(function (p, i) {
          return [i ? ', ' : '', h('a', { href: url(p.slug, 'home'), text: p.name })];
        })), CB.retry.button(again)));
      var seen = false;
      m.projects.forEach(function (p) {
        var head = h('div', { class: 'fv-ib-head' }, CB.journey.badge(p.name, 'sm'),
          h('div', { class: 'fv-ib-name' }, h('h2', { text: p.name }), h('span', { class: 'muted', text: p.site })),
          h('span', { class: 'hq-cnt', 'aria-label': p.count + ' waiting for your yes', text: String(p.count) }),
          h('a', { class: 'btn tiny ghost', href: url(p.slug, 'home'), 'aria-label': 'Open project ' + p.name, text: 'Open project' }));
        var groups = p.groups.map(function (g) {
          return h('section', { class: 'hq-group fv-group', 'data-queue-group': g.key, 'aria-label': p.name + ' ' + g.label },
            h('ul', { class: 'hq-list', 'aria-label': p.name + ' ' + g.label + ' (' + g.count + ')' }, g.items.map(function (item) { var strong = !seen; seen = true; return itemRow(item, p.slug, strong); })));
        });
        holder.appendChild(h('section', { class: 'card fv-ib-card', 'data-inbox-project': p.slug, 'aria-label': p.name }, head, groups));
      });
      if (!m.projects.length && !full.failed.length) holder.appendChild(h('section', { class: 'card hq-done is-done fv-ib-empty' },
        h('span', { class: 'hq-done-mark', 'aria-hidden': 'true' }, CB.icon('check')),
        h('h2', { text: full.total ? 'Nothing of this kind' : 'All caught up' })));
      if (full.failed.length) CB.retry.watch(holder, again);
      updateBadge(list);
    }
    main.appendChild(h('header', { class: 'portfolio-head fv-head' }, h('div', {}, title, lead), h('div', { class: 'portfolio-head-actions' }, densitySwitch())));
    main.appendChild(pills); main.appendChild(holder);
    CB.retry.load(holder, { what: 'what waits for your yes', ask: function (more) { return readWaiting(list, more); }, draw: function () {
      draw();
      if (cache.waiting && cache.waiting.more) cache.waiting.more.then(function () { if (holder.isConnected) draw(); });
    } });
  }

  /* ---------- Compare with a rival (project Home, Full view) ---------- */
  function compare(d, slug) {
    var names = FD.rivalNames(d);
    if (!isFull() || !names.length) return null;
    var out = h('div', { class: 'fv-cmp-out', 'aria-live': 'polite' });
    var select = h('select', { class: 'fv-cmp-sel', id: 'fv-cmp-' + slug, 'data-compare': slug }, h('option', { value: '', text: 'No one' }),
      names.map(function (n) { return h('option', { value: n, selected: comparePick[slug] === n, text: n }); }));
    function bar(side, mine) {
      var fill = h('span', { class: 'home-bar-fill' }); fill.style.width = CB.compare.barWidth(side.share);
      return h('li', { class: 'home-bar' + (mine ? ' me' : '') },
        h('span', { class: 'home-bar-name', text: side.name }), h('span', { class: 'home-bar-track', 'aria-hidden': 'true' }, fill),
        h('span', { class: 'home-bar-val', text: side.pct + '%' }));
    }
    function draw() {
      CB.clear(out);
      var m = select.value ? FD.compare(d, select.value) : null;
      comparePick[slug] = select.value;
      if (!m) return;
      out.append(h('p', { class: 'fv-cmp-text', 'data-state': m.state, text: m.text }),
        h('ul', { class: 'home-bars', 'aria-label': 'Share of AI answers naming each brand' }, bar(m.you, true), bar(m.rival, false)),
        h('dl', { class: 'fv-cmp-facts' },
          h('div', {}, h('dt', { text: m.you.name }), h('dd', {}, m.you.answers != null && m.total ? 'Named in ' + m.you.answers + ' of ' + m.total + ' answers' : m.you.pct + '% of answers', ' ', change(m.you.change))),
          h('div', {}, h('dt', { text: m.rival.name }), h('dd', {}, m.rival.answers != null && m.total ? 'Named in ' + m.rival.answers + ' of ' + m.total + ' answers' : m.rival.pct + '% of answers', ' ', change(m.rival.change)))),
        m.since ? h('p', { class: 'fv-cmp-since', text: m.since + (m.previous ? ' (' + CB.short(m.previous) + ' to ' + CB.short(m.round) + ')' : '') }) : h('p', { class: 'fv-cmp-since muted', text: 'There is no earlier check to compare with yet.' }),
        h('p', { class: 'fv-cmp-note muted', text: 'This compares all AI tools together. How often each rival is named by each AI tool is not saved.' }));
    }
    select.addEventListener('change', draw);
    draw();
    return h('div', { class: 'fv-compare' }, h('label', { class: 'fv-cmp-pick', for: select.id }, h('span', { text: 'Compare with' }), select), out);
  }

  CB.fullUI = { isFull: isFull, viewSwitch: viewSwitch, suggestion: suggestion, directory: directory, inboxPage: inboxPage, compare: compare, warm: warm,
    changed: function () {}, densitySwitch: densitySwitch };
})();
