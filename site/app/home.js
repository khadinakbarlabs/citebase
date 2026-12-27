/* Project Home, top to bottom: how it goes in one or two sentences, four numbers, the one thing to do, what needs a yes, the next
   jobs, what explains the result and what changed. This file reads the project and puts the cards in order; page-home.js draws
   them, home-data.js holds the sentences and numbers, home-queue.js the "Needs your yes" list and jobs.js the order of the work.
   "All done" needs every read to work, no number that went down and no job to offer. Every button only opens the screen that does
   the real work: nothing is approved, sent or published from here.
   ctx from app.js: {run: {checkSite, aiCheck}, badges(counts), week(src), notice}. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, HD = CB.homeData, HQ = CB.homeQueue, PH = CB.pageHome;

  // An AI check of this project runs now.
  function checking(slug) {
    try { return !!(CB.flows && CB.flows.pending && CB.flows.pending().some(function (x) { return x.project === slug; })); }
    catch (_) { return false; }
  }

  /* ---------- "Ask your assistant": ready prompts to copy ---------- */
  function askSheet(list) {
    var body = h('div', {}, h('p', { class: 'sub', text: 'Pick one to copy it, then paste it into your AI assistant.' }),
      h('ul', { class: 'home-ask-list' }, list.map(function (p) {
        var row = h('button', { type: 'button', class: 'home-ask-row', 'data-prompt': p.key },
          h('span', { class: 'hq-ic', 'aria-hidden': 'true' }, CB.icon(p.icon)),
          h('span', { class: 'home-ask-body' }, h('span', { class: 'home-ask-title', text: p.title }), h('span', { class: 'home-ask-text', text: p.prompt })),
          h('span', { class: 'home-ask-copy' }, CB.icon('copy'), h('span', { text: 'Copy' })));
        row.addEventListener('click', function () { CB.flows.copy(p.prompt, null, 'Copied. Paste it into your AI assistant.'); });
        return h('li', {}, row);
      })),
      h('p', { class: 'note', text: 'A prompt only prepares things. Every email waits for your yes, unless you turn on autopilot.' }));
    CB.flows.dialog('Ask your assistant', body, [{ label: 'Close', ghost: true }]);
  }

  /* ---------- loading: every read is soft, so one missing source never blanks Home ---------- */
  // The list each answer must hold. An answer without it counts as a failed read.
  var HOLDS = { outreach_queue: 'to_approve', prospects_list: 'prospects', actions_list: 'actions', project_focus: 'items', alerts_list: 'alerts', schedule_list: 'schedules' };
  // null always means "could not read", never "nothing there": the caller keeps the name of the read that failed.
  function soft(slug, op, data) {
    return CB.work(slug, op, data || {}).then(function (r) { return r && (!HOLDS[op] || Array.isArray(r[HOLDS[op]])) ? r : null; }, function () { return null; });
  }
  function connected(read) {
    if (!read) return Promise.resolve(null);
    return Promise.resolve().then(read).then(function (st) { return st && st.configured !== false && !st.error ? !!st.connected : null; }, function () { return null; });
  }
  // Asked only when an approved email is waiting to be sent. The sample project has no mail connection.
  function mailState(slug, queue) {
    if (!queue || !Array.isArray(queue.to_send) || !queue.to_send.length) return Promise.resolve(null);
    if (CB.demo) return Promise.resolve({ gmail: false, outlook: false });
    var gmail = CB.googleUI && CB.googleUI.gmail, outlook = CB.outlookUI;
    return Promise.all([connected(gmail && function () { return gmail.status(slug); }), connected(outlook && function () { return outlook.state(slug); })])
      .then(function (r) { return { gmail: r[0], outlook: r[1] }; });
  }
  // The saved Search Console report, or null. undefined when it is not known.
  function searchReport(d, research) {
    if (CB.demo) return CB.searchSample ? CB.searchSample(d) : undefined;
    return research ? (research.first_party && research.first_party.gsc) || null : undefined;
  }
  function hasSearchData(report) { return !!report && ((report.rows || []).length > 0 || (report.daily || []).length > 0 || report.clicks != null); }
  var GSC = { empty: 'Search Console is connected. Google has no searches for your site yet.', coming: 'Search Console is connected. Its first numbers are not here yet.',
    pick: 'Search Console is connected. Pick your website in Settings, Connections to see its numbers.', file: 'The Search Console file you imported has no searches in it.',
    unknown: 'Citebase could not check your Search Console connection.' };
  /* Where Search Console stands: {gscEmpty, gscNote}. gscEmpty is true only when nothing fills the Google page and it is really not
     connected, false when it is, undefined when nobody knows: Home then never says "Connect". The connection is asked for only when no
     report answers it. */
  function searchConsole(slug, gsc) {
    var ui = CB.googleUI, file = gsc ? GSC.file : '';
    if (!ui || gsc === undefined) return Promise.resolve({ gscEmpty: undefined });
    if (hasSearchData(gsc)) return Promise.resolve({ gscEmpty: false });
    if (gsc && gsc.provenance === 'google_sync') return Promise.resolve({ gscEmpty: false, gscNote: GSC.empty });
    if (CB.demo || !ui.report) return Promise.resolve({ gscEmpty: true, gscNote: file });
    return Promise.resolve().then(function () { return ui.report(slug, 'gsc'); }).then(function (st) {
      if (st && st.configured === false) return { gscEmpty: undefined, gscNote: file };
      if (!st || st.error) return { gscEmpty: undefined, gscNote: GSC.unknown };
      if (!st.connected || st.expired || st.access === 'ended') return { gscEmpty: true, gscNote: file };
      return st.property ? { gscEmpty: false, gscNote: file || GSC.coming } : { gscEmpty: undefined, gscNote: GSC.pick };
    }, function () { return { gscEmpty: undefined, gscNote: GSC.unknown }; });
  }
  // The reads the queue is built from. lean: skip the prospect details (enough for the menu counts).
  // missed: the reads that failed, so a screen can say so instead of "nothing waiting".
  function loadQueue(slug, d, lean) {
    if (!CB.hasProjectWork) return Promise.resolve({ projectWork: false, missed: [] });
    var ops = ['outreach_queue', 'actions_list', 'research_get'].concat(lean ? [] : ['prospects_list']);
    return Promise.all(ops.map(function (op) { return soft(slug, op); })).then(function (r) {
      var got = {};
      ops.forEach(function (op, i) { got[op] = r[i]; });
      var gsc = searchReport(d, got.research_get);
      return Promise.all([mailState(slug, got.outreach_queue), searchConsole(slug, gsc)]).then(function (known) {
        return { projectWork: true, queue: got.outreach_queue, prospects: got.prospects_list ? got.prospects_list.prospects : null,
          actions: got.actions_list ? got.actions_list.actions : null, research: got.research_get, mail: known[0], gsc: gsc, gscEmpty: known[1].gscEmpty, gscNote: known[1].gscNote,
          missed: ops.filter(function (op) { return !got[op]; }) };
      });
    });
  }
  function runs() {
    if (!CB.pages || !CB.pages.citebaseRuns) return Promise.resolve(null);
    return Promise.resolve().then(function () { return CB.pages.citebaseRuns(100); }).catch(function () { return null; });
  }
  // Saved automatic checks, for the first-week card. null when the list cannot be read.
  function schedules(slug) {
    if (!CB.hasProjectWork) return Promise.resolve(null);
    return soft(slug, 'schedule_list').then(function (r) { return r ? r.schedules : null; });
  }
  function load(slug, d) {
    var extra = CB.hasProjectWork ? [soft(slug, 'project_focus', { limit: 20 }), soft(slug, 'alerts_list')] : [null, null];
    // The projects list (already loaded for the project switcher) says which runs belong to this project.
    var row = CB.history().then(function (r) { return (r.projects || []).find(function (p) { return p.project === slug; }) || null; }, function () { return null; });
    return Promise.all([loadQueue(slug, d), extra[0], extra[1], runs(), row, schedules(slug)]).then(function (r) {
      var missed = r[0].missed.concat(!CB.hasProjectWork ? [] : (r[1] ? [] : ['project_focus']).concat(r[2] ? [] : ['alerts_list']).concat(r[5] ? [] : ['schedule_list']));
      return Object.assign({}, r[0], { focus: r[1], alerts: r[2], runs: r[3], project: r[4], schedules: r[5],
        missed: Object.keys(HQ.READS).filter(function (op) { return missed.indexOf(op) >= 0; }) });
    });
  }
  // Menu counts for pages other than Home (app.js asks once per opened project).
  function counts(slug, d) { return loadQueue(slug, d, true).then(function (src) { return HQ.queue(d, src).counts; }); }
  // The same for the sidebar on pages other than Home: the menu counts plus what the first-week card needs.
  function side(slug, d) {
    return Promise.all([loadQueue(slug, d, true), schedules(slug)]).then(function (r) {
      var src = Object.assign({}, r[0], { schedules: r[1] });
      return { counts: HQ.queue(d, src).counts, src: src };
    });
  }

  // The sample projects are dated in the future, so their week ends at noon of their own latest check.
  function today(d) {
    var latest = CB.demo ? Date.parse((HD.latestDate(d) || '') + 'T12:00:00') : NaN;
    return Number.isFinite(latest) ? Math.max(Date.now(), latest) : Date.now();
  }
  // The project on Home now and a promise of what went down, so the alerts line lower down never says "No alerts" beside one.
  var onScreen = null;
  function fallsOf(slug) { return onScreen && onScreen.slug === slug ? onScreen.falls : Promise.resolve([]); }
  function render(body, d, slug, ctx) {
    ctx = Object.assign({ slug: slug, run: {} }, ctx || {});
    var scores = HD.scores(d), now = today(d), running = checking(slug), first = running && !scores[0].has, work = CB.hasProjectWork;
    var name = (d.brand && d.brand.name) || slug, state = { queue: null, plan: null, seen: {} };
    function openAsk() {
      var site = (d.brand && (d.brand.domain || HQ.hostOf(d.brand.site))) || name;
      askSheet(HQ.prompts({ name: name, site: site, queue: state.queue, yard: HQ.yardstick(d), update: HD.copyText(name, d, scores, state.plan, state.queue, state.seen) }));
    }
    var page = body.appendChild(h('div', { class: 'p-page home-page' }));
    // Each place keeps its spot; what stands in it is drawn again when the reads are in.
    function place(cls) { return page.appendChild(h('div', { class: cls, hidden: true })); }
    var top = place('home-verdict'), numbers = place('home-numbers'), step = place('home-step'), queueEl = place('home-queue'), week = place('home-firstweek'), jobs = place('home-jobs'), why = place('home-why p-pair'), since = place('home-changes');
    function put(el, nodes) { nodes = [].concat(nodes || []).filter(Boolean); CB.clear(el); nodes.forEach(function (n) { el.appendChild(n); }); el.hidden = !nodes.length; }
    queueEl.setAttribute('aria-busy', 'true');
    function lead(seen) {
      state.seen = seen;
      put(top, PH.verdict(d, scores, seen, now));
      put(numbers, PH.numbers(d, Object.assign({ projectWork: work, today: CB.days.today(now) }, seen), slug));
    }
    // The page has one "Run AI check": the one of the step, or the quiet one in the header.
    function showStep(job, fixes) {
      var main = document.getElementById('main');
      if (main) { if (job && job.action.run === 'aiCheck') main.dataset.ownRun = '1'; else delete main.dataset.ownRun; }
      put(step, job ? PH.nextStep(job, ctx, fixes) : null);
    }
    // What the project itself says is on the page at once. A fall or a setup step cannot be overtaken by anything the reads bring.
    var known = HD.nextSteps(d, { projectWork: work, falls: HD.bigFalls(d, null), checking: first, running: running }), early = known.next && /^(alarm|setup)$/.test(known.next.kind) ? known.next : null;
    lead({ falls: HD.bigFalls(d, null), checking: first });
    if (early) showStep(early); else put(step, PH.stepWaiting());
    put(queueEl, h('p', { class: 'p-text', text: 'Checking what is waiting for you…' }));
    put(why, [PH.tools(d, slug, scores[0]), PH.named(d, slug)]);
    why.classList.toggle('p-pair', why.children.length > 1);

    // again: "Try again" was pressed. Its button is gone after the redraw, so the keyboard stays in this card.
    function show(src, again) {
      var entry = CB.scheduleHealth && CB.scheduleHealth.trouble(src.schedules), trouble = entry ? CB.settingsModels.health(entry) : null;
      var falls = HD.bigFalls(d, src.gsc), drops = HD.drops(d, src.gsc, src.alerts), rows = HQ.week(d, src, now);
      state.queue = HQ.queue(d, src);
      var plan = state.plan = HD.nextSteps(d, Object.assign({}, src, { falls: falls, trouble: trouble, checking: first, running: running, waiting: state.queue, queuedRecords: state.queue.records }));
      lead({ falls: falls, trouble: trouble, checking: first, gsc: src.gsc, actions: src.actions });
      showStep(plan.next, plan.next && plan.next.id === 'schedule' ? CB.scheduleHealth.buttons(slug, entry, { questions: d.questions || [], parts: true, reload: again_ }) : null);
      put(queueEl, PH.needsYes({ q: state.queue, d: d, slug: slug, rows: rows, missed: src.missed, falls: trouble ? falls.concat({ key: 'schedule' }) : falls, drops: drops, next: plan.next, retry: again_, google: src.gscNote }));
      queueEl.setAttribute('aria-busy', 'false');
      if (src.missed.length) CB.retry.watch(queueEl, repair); else CB.retry.forget(queueEl);
      if (again && (document.activeElement === document.body || queueEl.contains(document.activeElement))) { queueEl.tabIndex = -1; queueEl.focus({ preventScroll: true }); }
      put(week, ctx.week ? ctx.week(src) : null);
      put(jobs, PH.after(plan, ctx));
      if (!CB.redraw || !CB.redraw.typedIn(since)) put(since, PH.since({ changes: HD.changes(d, src.gsc), worked: HQ.worked(d, src.actions), rows: rows, alerts: ctx.alerts ? ctx.alerts() : null, ask: openAsk }));
      if (ctx.badges) ctx.badges(state.queue.counts);
      return falls.concat(trouble ? { key: 'schedule' } : [], drops);
    }
    function again_() { return read(true); }
    // The same without a press: nobody loses the place of their cursor.
    function repair() { return read(false); }
    var asked = 0, shown = 0, slow = null;
    function read(again) {
      var mine = ++asked;
      var falls = load(slug, d).then(function (src) {
        if (!queueEl.isConnected || mine < shown) return []; // a newer answer is on the page
        shown = mine; slow.stop();
        return show(src, again);
      });
      onScreen = { slug: slug, falls: falls };
      return falls;
    }
    slow = CB.retry.slowly(queueEl, repair);
    read();
  }

  // The whole "Needs your yes" queue of one project, for the Full view's cross-project inbox and projects table.
  // An empty list that could not be read in full is refused, so those screens say "could not read" and not "nothing waiting".
  function queueFor(slug, d) {
    return loadQueue(slug, d).then(function (src) {
      var q = HQ.queue(d, src);
      if (!q.total && src.missed.length) throw new Error(HQ.unreadText(src.missed));
      return Object.assign({}, q, { missed: src.missed });
    });
  }

  CB.homeUI = { render: render, load: load, counts: counts, side: side, queueFor: queueFor, mailState: mailState, falls: fallsOf };
})();
