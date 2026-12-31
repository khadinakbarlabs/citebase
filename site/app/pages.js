/* Citebase dashboard pages built on Apify's API: Activity (runs), Schedules, Account, and the getting-started
   checklist. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, F = CB.flows;
  var P = CB.pages = {};
  var OWNER = 'khadinakbar';
  var IMPORTABLE = ['ai-search-brand-monitor', 'google-ai-overviews-scraper', 'google-ai-mode-scraper', 'ai-search-visibility-tracker', 'ai-citations-tracker'];
  var actorCache = {};
  // Written by the build from the connector's code. Missing on an older config: then the AI checks and Citebase itself count.
  var ENGINE = 'citebase', DATA_TOOLS = Array.isArray((window.__CB || {}).dataTools) ? window.__CB.dataTools : IMPORTABLE.concat(ENGINE);
  var MAX_SQUARES = 5;   // squares that fit in one day's column; busier charts switch to scaled bars
  function isCitebaseActor(a) { return !!a && a.username === OWNER && DATA_TOOLS.indexOf(a.name) >= 0; }
  // The engine also runs every time a page reads or saves something. Only the runs its own schedule started are checks.
  function isCheck(r, a) { return isCitebaseActor(a) && (a.name !== ENGINE || (r.meta || {}).origin === 'SCHEDULER'); }

  function card(title, sub, body, tools) {
    return h('section', { class: 'card' }, h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: title }), sub ? h('p', { class: 'sub', text: sub }) : null),
      tools ? h('div', { class: 'tools' }, tools) : null), body);
  }
  function head(title, sub, tools) { return h('div', { class: 'head' }, h('div', {}, h('h1', { text: title }), sub ? h('p', { text: sub }) : null), tools ? h('div', { class: 'tools' }, tools) : null); }
  function stat(k, v, tone) { return h('div', { class: 'stat' + (tone ? ' ' + tone : '') }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: v })); }
  P.ago = function (iso) {
    if (!iso) return '–';
    var s = (Date.now() - new Date(iso).getTime()) / 1000, f = Math.abs(s);
    var t = f < 90 ? 'a minute' : f < 3600 ? Math.round(f / 60) + ' min' : f < 86400 ? Math.round(f / 3600) + ' h' : (Math.round(f / 86400) === 1 ? '1 day' : Math.round(f / 86400) + ' days');
    return s < 0 ? 'in ' + t : (f < 90 ? 'just now' : t + ' ago');
  };
  function dur(r) {
    if (!r.startedAt) return '–';
    if (!r.finishedAt) return 'Running…';
    var s = ((r.finishedAt ? new Date(r.finishedAt) : new Date()) - new Date(r.startedAt)) / 1000;
    return s < 60 ? Math.round(s) + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
  }
  P.badge = function (status) {
    var tone = status === 'SUCCEEDED' ? 'good' : /RUNNING|READY/.test(status) ? 'run' : 'bad';
    var text = { SUCCEEDED: 'Done', RUNNING: 'Running', READY: 'Starting', FAILED: 'Failed', ABORTED: 'Stopped', 'TIMED-OUT': 'Timed out', ABORTING: 'Stopping', 'TIMING-OUT': 'Timing out' }[status] || status;
    return h('span', { class: 'badge-s ' + tone, text: text });
  };
  function actor(id) {
    if (actorCache[id]) return Promise.resolve(actorCache[id]);
    return CB.apify('GET', 'acts/' + encodeURIComponent(id)).then(function (a) { actorCache[id] = a; return a; },
      function (e) {
        if (!e || e.status !== 404) throw e; // could not check: its runs must not be missing from the list without a word
        return actorCache[id] = { id: id, name: id, username: '' };
      });
  }
  P.citebaseRuns = function (limit) {
    return CB.apify('GET', 'actor-runs?desc=1&limit=' + (limit || 200)).then(function (page) {
      var runs = page.items || [];
      var ids = runs.map(function (r) { return r.actId; }).filter(function (x, i, all) { return all.indexOf(x) === i; }).slice(0, 40);
      return Promise.all(ids.map(actor)).then(function () {
        return runs.filter(function (r) { return isCheck(r, actorCache[r.actId]); })
          .map(function (r) { var a = actorCache[r.actId]; return Object.assign({}, r, { actorName: a.name, actorTitle: a.name === ENGINE ? 'Automatic check' : a.title || a.name }); });
      });
    });
  };

  P.importState = function (run, projects) {
    if (run.status !== 'SUCCEEDED' || !run.defaultDatasetId || IMPORTABLE.indexOf(run.actorName) < 0) {
      return { status: 'unrelated', projects: [] };
    }
    var imported = projects.filter(function (p) { return (p.imported_dataset_ids || []).indexOf(run.defaultDatasetId) >= 0; });
    var parent = (run.meta || {}).actorRunId;
    var assigned = projects.filter(function (p) { return parent && Object.hasOwn(p.attributed_runs || {}, parent); });
    if (assigned.length === 1) return { status: imported.includes(assigned[0]) ? 'imported' : 'awaiting_import', projects: [assigned[0].project] };
    if (imported.length) return { status: 'imported', projects: imported.map(function (p) { return p.project; }) };
    return { status: 'unassigned', projects: [] };
  };

  P.waiting = function (projects) {
    var box = h('div', {});
    if (!projects.length || CB.demo) return box;
    CB.retry.load(box, { what: 'your recent checks', quiet: true, ask: function () { return P.citebaseRuns(100); }, draw: function (runs) {
      var states = runs.map(function (r) { return P.importState(r, projects); });
      var ready = states.filter(function (s) { return s.status === 'awaiting_import'; }).length;
      var unassigned = states.filter(function (s) { return s.status === 'unassigned'; }).length;
      if (ready || unassigned) box.appendChild(h('div', { class: 'livebox' }, h('div', {}, h('b', { text: 'Recent AI checks to review' }),
        h('span', { text: ready + ' linked to a project and awaiting import · ' + unassigned + ' without a recorded project match' })),
        h('a', { class: 'btn small ghost', href: '#/activity', text: 'Review in Activity' })));
    } });
    return box;
  };

  /* ---------- activity ---------- */
  // 14 days as columns of squares. Shape and colour both carry the status; the text alternative lists every day.
  function dayStrip(days, tally) {
    var most = Math.max(3, Math.max.apply(null, days.map(function (d) { var t = tally[d]; return t.done + t.run + t.bad; })));
    var say = days.map(function (d) {
      var t = tally[d], parts = [t.done ? t.done + ' done' : '', t.run ? t.run + ' running' : '', t.bad ? t.bad + ' failed' : ''].filter(Boolean);
      return CB.short(d) + ': ' + (parts.length ? parts.join(', ') : 'no checks');
    });
    var dense = most > MAX_SQUARES;
    var cols = days.map(function (d, i) {
      var t = tally[d], cells = [], total = t.done + t.run + t.bad;
      ['done', 'bad', 'run'].forEach(function (k) {
        // A busy day cannot fit one square per check, so each status becomes one segment sized by its count.
        if (dense) { if (t[k]) { var seg = h('span', { class: 'act-cell ' + k }); seg.style.setProperty('flex-grow', String(t[k])); cells.push(seg); } }
        else for (var n = 0; n < t[k]; n++) cells.push(h('span', { class: 'act-cell ' + k }));
      });
      var stack = h('span', { class: 'act-stack' + (dense ? ' is-dense' : '') }, cells);
      if (dense) stack.style.setProperty('height', (total ? Math.max(8, total / most * 100) : 0) + '%');
      return h('li', { class: 'act-day', title: say[i] }, stack);
    });
    return h('div', { class: 'act-strip-wrap' }, h('ul', { class: 'act-strip', role: 'img', 'aria-label': 'Checks per day, last 14 days. ' + say.join('. ') }, cols),
      h('p', { class: 'act-axis', 'aria-hidden': 'true' }, h('span', { text: CB.short(days[0]) }), h('span', { text: CB.short(days[days.length - 1]) })));
  }
  P.activity = function (main, projects) {
    var lede = 'The checks Citebase ran in your Apify account.';
    main.appendChild(h('div', { class: 'head' }, h('div', {}, h('h1', { title: lede, 'aria-describedby': 'act-lede', text: 'Activity' }), h('p', { id: 'act-lede', hidden: true, text: lede }))));
    // Projects an AI assistant set up that nobody has checked yet: said once, on top, with or without checks below.
    var waiting = CB.assistant.waitingLine(projects), body = h('div', {});
    if (waiting) main.appendChild(waiting);
    main.appendChild(body);
    CB.retry.load(body, { what: 'your checks', shape: 'activity-body', ask: function () { return P.citebaseRuns(200); }, draw: function (runs) {
      if (!runs.length) { body.appendChild(CB.journey.emptyState({ compact: true, icon: 'clock', title: 'No checks yet',
        actions: [{ label: 'Open a project', run: function () { location.hash = '#/'; } }] })); return; }
      var running = runs.filter(function (r) { return /RUNNING|READY/.test(r.status); }).length;
      var failed = runs.filter(function (r) { return /FAILED|TIMED-OUT|ABORTED/.test(r.status); }).length;
      body.appendChild(h('div', { class: 'stats' }, stat('Checks', String(runs.length)), stat('Running', String(running), running ? 'warn' : null),
        stat('Done', String(runs.length - running - failed), 'good'), stat('Failed', String(failed), failed ? 'bad' : null)));
      var days = CB.days.last(14), tally = {};
      days.forEach(function (dd) { tally[dd] = { done: 0, run: 0, bad: 0 }; });
      runs.forEach(function (r) {
        var k = CB.days.local(r.startedAt);
        if (k in tally) tally[k][/RUNNING|READY/.test(r.status) ? 'run' : r.status === 'SUCCEEDED' ? 'done' : 'bad']++;
      });
      body.appendChild(card('Checks per day', 'The last 14 days. Filled green is done, striped red is failed or stopped, an empty ring is still running.', dayStrip(days, tally)));
      var chosen = {};
      var importBtn = h('button', { type: 'button', class: 'btn tiny', text: 'Import selected', disabled: true });
      importBtn.addEventListener('click', function () {
        if (!projects.length) { CB.toast('Create a project first.', true); return; }
        var selected = runs.filter(function (r) { return chosen[r.id]; });
        var assigned = selected.map(function (r) { return P.importState(r, projects); }).filter(function (s) { return s.status === 'awaiting_import'; });
        var choices = projects.filter(function (p) { return assigned.every(function (s) { return s.projects[0] === p.project; }); });
        if (!choices.length) { CB.toast('Import runs for one project at a time.', true); return; }
        F.importRuns(selected, choices, function (p) { location.hash = '#/p/' + encodeURIComponent(p) + '/answers'; });
      });
      function refreshBtn() {
        var n = Object.keys(chosen).filter(function (k) { return chosen[k]; }).length;
        importBtn.disabled = !n; importBtn.textContent = n ? 'Import ' + n + ' selected' : 'Import selected';
      }
      var tbl = CB.table([
        { key: 'pick', label: '', sortable: false, render: function (r) {
          var state = P.importState(r, projects);
          if (state.status === 'imported' || state.status === 'unrelated') return h('span', {});
          var c = h('input', { type: 'checkbox', 'aria-label': 'Select this run for import' });
          c.checked = !!chosen[r.id]; // the list is drawn again when it is filtered: a tick stays a tick
          c.addEventListener('change', function () { chosen[r.id] = c.checked; refreshBtn(); });
          return c; } },
        { key: 'actorTitle', label: 'Check', render: function (r) {
          var s = P.importState(r, projects), note = s.status === 'imported' ? 'Imported · ' + s.projects.join(', ') : s.status === 'awaiting_import' ? 'Awaiting import · ' + s.projects[0]
            : s.status === 'unassigned' ? 'Unassigned: finished, but not saved to a project yet' : '';
          // Who started it, as far as the run's record says. Left out when the name of the check says it already.
          var by = CB.assistant.starter(r, projects).label;
          return [h('span', { class: 'act-what' }, r.actorTitle, note ? h('span', { class: 'act-imp', role: 'img', 'data-state': s.status, 'aria-label': note, title: note },
            CB.icon(s.status === 'imported' ? 'check' : s.status === 'awaiting_import' ? 'clock' : 'plug', 'ic')) : null),
            by && by !== r.actorTitle ? h('span', { class: 'as-by', text: by }) : null];
        } },
        { key: 'status', label: 'Status', render: function (r) { return P.badge(r.status); } },
        { key: 'startedAt', label: 'Started', render: function (r) { return P.ago(r.startedAt); } },
        { key: 'dur', label: 'Took', num: true, sortValue: function (r) { return r.finishedAt ? new Date(r.finishedAt) - new Date(r.startedAt) : null; }, render: function (r) { return [h('span', { class: 'act-took', text: r.finishedAt ? 'took ' : '' }), dur(r)]; } },
        { key: 'open', label: '', sortable: false, render: function (r) {
          return h('a', { class: 'ext', href: 'https://console.apify.com/view/runs/' + encodeURIComponent(r.id), target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Open ' + r.actorTitle + ' in Apify', title: 'Open in Apify' }, CB.icon('arrow', 'ic')); } }],
        runs, { sort: 'startedAt', dir: -1, empty: 'No checks were started this way.' });
      tbl.classList.add('act-table');
      var chips = CB.assistant.chips(function (group) { tbl.redraw(CB.assistant.startedBy(runs, projects, group)); });
      body.appendChild(card('Recent checks', 'Tick finished AI checks to import them into a project. A plug icon means not saved to a project yet.',
        h('div', { class: 'as-activity' }, chips, tbl), importBtn));
    } });
  };

  /* ---------- schedules ---------- */
  P.schedules = function (main, projects) {
    if (!CB.hasProjectWork) return CB.historyUI.schedules(main, projects);
    // The existing page builds into a spare box; its title and project picker stay up top, the facts become one glance line
    // and the full details (with every button) wait inside "Details". Nothing is removed.
    var spare = h('div', {});
    CB.workUI.schedules(spare, projects);
    var kids = Array.prototype.slice.call(spare.children);
    if (kids.length !== 3 || !kids[1].querySelector || !kids[1].querySelector('select')) { kids.forEach(function (k) { main.appendChild(k); }); return; }
    var picker = kids[1].querySelector('select'), glance = h('div', { class: 'sched-glance-host' });
    var more = h('details', { class: 'sched-more' }, h('summary', { text: 'Details' }), kids[2]);
    main.append(kids[0], kids[1], glance, more);
    var shown = 0, slow = null;
    function draw() {
      var ticket = ++shown;
      if (slow) slow.stop();
      slow = CB.retry.slowly(glance, draw);
      return CB.work(picker.value, 'schedule_list', {}).then(function (r) {
        if (ticket !== shown || !glance.isConnected) return;
        var entry = ((r && r.schedules) || [])[0], g = CB.pageModels.scheduleGlance(entry);
        CB.clear(glance);
        more.open = !g || g.open; // everything about a check that went wrong is written inside
        if (!g) return;
        var next = g.next ? new Date(g.next) : null, nextText = next && !isNaN(next) ? CB.short(g.next, g.zone) : '';
        glance.appendChild(h('div', { class: 'sched-glance', 'data-tone': g.tone, 'aria-label': 'Schedule at a glance' },
          h('span', { class: 'sched-state' }, h('span', { class: 'sched-dot', 'aria-hidden': 'true' }), g.state),
          h('span', { class: 'sched-chip', title: g.rule + (g.zone ? ' · ' + g.zone : '') }, CB.icon('calendar', 'ic'), g.rule),
          nextText ? h('span', { class: 'sched-chip', title: 'Next check: ' + next.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: g.zone || undefined }) }, CB.icon('arrow', 'ic'), nextText) : null,
          g.text ? h('span', { class: 'sched-left' },
            h('span', { class: 'sched-pips', 'aria-hidden': 'true' }, Array.from({ length: Math.min(g.total, 12) }, function (_, i) { return h('span', { class: 'sched-pip' + (i < g.left ? ' on' : '') }); })),
            h('span', { text: g.text })) : null));
        if (g.reason) glance.appendChild(h('p', { class: 'sched-why', text: g.reason }));
        // The details below are read again together with this line, so the two never disagree.
        var fix = CB.scheduleHealth.buttons(picker.value, entry, { reload: function () { if (glance.isConnected) picker.dispatchEvent(new Event('change')); } });
        if (fix.length) glance.appendChild(h('div', { class: 'sched-acts' }, fix));
      }, function () {
        // The details below say what could not be read.
        if (ticket === shown) slow.stop();
        if (ticket === shown && glance.isConnected) { more.open = true; CB.retry.watch(glance, draw); }
      });
    }
    picker.addEventListener('change', draw);
    draw();
  };

  /* ---------- account ---------- */
  // Drawn in settings-ui.js: who is signed in, sign out, where projects are saved and the assistant link.
  P.account = function (main) { return CB.settingsUI.account(main); };
})();
