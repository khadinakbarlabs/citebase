/* Home "Needs your yes": one queue of things waiting for the person, plus the small story blocks beside it
   (yardstick against the leader, "What worked", "This week" and prompts for the person's AI assistant).
   Built only from data the dashboard already loads. No DOM here, so tests can run it in Node.
   Nothing in this file approves, sends or publishes: each row only says where the real screen is. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  var QUEUE_RULES = {
    reviewAllFrom: 2,      // a group shows "Review all N" from this many rows
    weekDays: 7, weekRows: 6, stripDays: 14,
    promptCount: 4
  };
  // key, label, icon, the menu page whose badge shows the count, one / many for the count's spoken label.
  var GROUPS = [
    ['emails', 'Emails', 'mail', 'outreach', 'email', 'emails'],
    ['fixes', 'Fixes', 'wrench', 'site', 'fix', 'fixes'],
    ['connections', 'Connections', 'plug', 'settings', 'connection', 'connections']
  ];
  var MAIL_NAMES = { gmail: 'Gmail', outlook: 'Outlook' };
  var CAUTION = 'A number moving after a change does not prove the change caused it. Other changes and normal swings also move it.';
  var DAY_MS = 86400000;

  function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
  function rate(v) { return finite(v) && v >= 0 && v <= 1; }
  function list(v) { return Array.isArray(v) ? v : []; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function hostOf(url) {
    return String(url || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '');
  }
  function pageOf(url) {
    var host = hostOf(url);
    if (!host) return '';
    var path = String(url).replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/[?#].*$/, '');
    return host + (path && path !== '/' ? path : '');
  }

  /* ---------- the queue ---------- */
  // "Quoted in N AI answers": only when the cited-sources data names this site.
  function citedAnswers(d, host) {
    if (!host) return 0;
    var sites = list(d && d.citation_gap && d.citation_gap.sites);
    var hit = sites.find(function (s) { var site = hostOf(s && s.site); return site && (host === site || host.slice(-site.length - 1) === '.' + site); });
    return hit && finite(hit.answers_citing_it) && hit.answers_citing_it > 0 ? hit.answers_citing_it : 0;
  }
  function emailItems(d, src) {
    var queue = src.queue || {}, byId = {};
    list(src.prospects).forEach(function (p) { if (p && p.id) byId[p.id] = p; });
    function one(row, kind) {
      var p = byId[row.prospectId] || {}, draft = p.draft || {};
      var host = hostOf(row.sourceUrl || p.sourceUrl), name = host || row.email || p.email || 'a site', cited = citedAnswers(d, host);
      return { id: kind + '-' + row.prospectId, group: 'emails', kind: kind, site: name,
        title: kind === 'approve' ? 'Email to ' + name : 'Send the approved email to ' + name,
        where: [draft.subject, row.email || p.email].filter(Boolean).join(' · '),
        gain: cited ? 'Quoted in ' + plural(cited, 'AI answer', 'AI answers') : '',
        who: '', when: draft.updated || '',
        action: { label: kind === 'approve' ? 'Read and approve' : 'Review and send', section: 'outreach',
          query: 'open=' + encodeURIComponent(row.prospectId) } };
    }
    function rows(name, kind) { return list(queue[name]).filter(function (r) { return r && r.prospectId; }).map(function (r) { return one(r, kind); }); }
    // Drafts to read come first; approved drafts that still have to be sent follow.
    return rows('to_approve', 'approve').concat(rows('to_send', 'send'));
  }
  function hasCopy(a) { return !!(a.after_title || a.after_description); }
  function fixItems(src) {
    var actions = list(src.actions).filter(function (a) { return a && a.id && a.title; });
    function one(a, kind) {
      return { id: 'fix-' + a.id, record: a.id, group: 'fixes', kind: kind, title: a.title, where: pageOf(a.page_url), gain: '',
        who: a.owner || '', when: CB.days.local(a.updated_at || a.updated),
        action: { label: kind === 'publish' ? 'Review and publish' : 'Review fix', section: 'todo', query: 'record=' + encodeURIComponent(a.id) } };
    }
    // Ready to publish: the same rule the publish buttons use (approved, with a page and new copy).
    var ready = actions.filter(function (a) { return a.status === 'approved' && a.page_url && hasCopy(a); });
    var waiting = actions.filter(function (a) { return (a.status === 'open' || a.status === 'in_progress') && hasCopy(a); });
    return ready.map(function (a) { return one(a, 'publish'); }).concat(waiting.map(function (a) { return one(a, 'approve-fix'); }));
  }
  // mail: {gmail, outlook} with true (connected), false (not connected) or null (unknown or switched off).
  // gscEmpty: true only when the Google page was read, has nothing to show and Search Console is not connected.
  function connectionItems(src, emails) {
    var out = [], toSend = emails.filter(function (e) { return e.kind === 'send'; }).length, mail = src.mail || {};
    var keys = Object.keys(MAIL_NAMES), open = keys.filter(function (k) { return mail[k] === false; });
    if (toSend && open.length && !keys.some(function (k) { return mail[k] === true; })) {
      out.push({ id: 'conn-mail', group: 'connections', kind: 'connect', logo: open[0],
        title: 'Connect ' + open.map(function (k) { return MAIL_NAMES[k]; }).join(' or '),
        where: 'Needed to send ' + plural(toSend, 'approved email', 'approved emails') + ' from your own address.',
        gain: '', who: '', when: '', action: { label: 'Connect', section: 'connections' } });
    }
    if (src.gscEmpty === true) {
      out.push({ id: 'conn-gsc', group: 'connections', kind: 'connect', logo: 'gsc', title: 'Connect Google Search Console',
        where: 'Connect to fill your Google page. Read-only.', gain: '', who: '', when: '',
        action: { label: 'Connect', section: 'connections' } });
    }
    return out;
  }
  // src: {queue, prospects, actions, mail, gscEmpty}. Returns {groups, total, counts}; counts are keyed by menu page.
  function queue(d, src) {
    src = src || {};
    var emails = emailItems(d || {}, src);
    var byGroup = { emails: emails, fixes: fixItems(src), connections: connectionItems(src, emails) };
    var groups = GROUPS.filter(function (g) { return byGroup[g[0]].length; }).map(function (g, gi) {
      // One strong button on the page: the first row of the first group. Every other button is quiet.
      var items = byGroup[g[0]].map(function (item, i) { return Object.assign({}, item, { strong: gi === 0 && i === 0 }); });
      return { key: g[0], label: g[1], icon: g[2], page: g[3], count: items.length, countLabel: plural(items.length, g[4], g[5]) + ' waiting',
        items: items,
        // Opens the first row. It never approves, sends or publishes in bulk.
        reviewAll: items.length >= QUEUE_RULES.reviewAllFrom ? { label: 'Review all ' + items.length, action: items[0].action } : null };
    });
    var counts = {};
    GROUPS.forEach(function (g) { counts[g[3]] = byGroup[g[0]].length; });
    return { groups: groups, total: groups.reduce(function (n, g) { return n + g.count; }, 0), counts: counts,
      records: byGroup.fixes.map(function (item) { return item.record; }) };
  }

  /* ---------- yardstick: you against the most-named brand ---------- */
  function yardstick(d) {
    var rv = d && d.rivals, brands = list(rv && rv.brands).filter(function (b) { return b && b.name && rate(b.share); });
    var me = brands.find(function (b) { return b.you; });
    if (!me || brands.length < 2) return null;
    var sorted = brands.slice().sort(function (a, b) { return b.share - a.share; });
    var pct = function (b) { return Math.round(b.share * 100); };
    var top = sorted[0] === me ? sorted[1] : sorted[0], lead = sorted[0] === me, gap = Math.abs(pct(me) - pct(top));
    var text = lead ? (gap ? 'You lead by ' + plural(gap, 'point', 'points') + '. ' + top.name + ' is next at ' + pct(top) + '%.' : 'Level with ' + top.name + ' at ' + pct(top) + '%.')
      : gap ? 'Leader ' + top.name + ' ' + pct(top) + '% · ' + plural(gap, 'point', 'points') + ' to catch up' : 'Level with ' + top.name + ' at ' + pct(top) + '%.';
    return { lead: lead, gap: gap, you: pct(me), other: pct(top), name: top.name, text: text,
      label: 'Named in AI answers: you ' + pct(me) + '%, ' + (lead ? 'next brand ' : 'leader ') + top.name + ' ' + pct(top) + '%' };
  }

  /* ---------- "What worked": dated changes that sit between the last two AI checks ---------- */
  function worked(d, actions) {
    if (!CB.proof || !d) return null;
    var rounds = CB.compare.scored(d.snapshots), gap = rounds.length - 2, moved = CB.compare.since(d.snapshots);
    if (!moved || moved.change == null || CB.compare.unjudged(d.snapshots)) return null;
    var placed = CB.proof.place(CB.proof.changes(d, actions), rounds.map(function (s) { return s.saved_on; }));
    var marks = placed.filter(function (m) { return m.where === 'chart' && m.gap === gap; });
    if (!marks.length) return null;
    var from = moved.from, to = moved.to, delta = moved.change;
    var what = marks.length === 1 ? '“' + marks[0].text + '”' : marks.length + ' changes you logged';
    var said = delta ? (delta > 0 ? 'rose ' : 'fell ') + plural(Math.abs(delta), 'point', 'points') + ' by the next check (' + from + '% → ' + to + '%)'
      : 'did not move by the next check (' + to + '%)';
    return { tone: !moved.clear ? 'flat' : delta > 0 ? 'up' : 'down', label: delta > 0 && moved.clear ? 'What worked' : 'What changed', delta: delta, from: from, to: to,
      text: 'After ' + what + ', AI recommendations ' + said + '.' + (delta && !moved.clear ? ' A move this small can be chance.' : '') + (moved.text ? ' ' + moved.text : ''), caution: CAUTION,
      marks: marks.map(function (m) { return { text: m.text, date: m.date }; }) };
  }

  /* ---------- "This week": dated records of this project, newest first ---------- */
  var RUN_WORDS = { SUCCEEDED: 'finished', RUNNING: 'is running', READY: 'is starting', FAILED: 'failed', 'TIMED-OUT': 'timed out', ABORTED: 'was stopped' };
  // A run belongs to the project when the project's own records name it.
  function runBelongs(run, d) {
    var attributed = (d && d.attributed_runs) || {}, parent = (run.meta || {}).actorRunId;
    var has = function (id) { return !!id && Object.prototype.hasOwnProperty.call(attributed, id); };
    return has(run.id) || has(parent) || (!!run.defaultDatasetId && list(d && d.imported_dataset_ids).indexOf(run.defaultDatasetId) >= 0);
  }
  function stamp(value) {
    var text = String(value || ''), t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text) ? text + 'T12:00:00Z' : text);
    return Number.isFinite(t) ? t : null;
  }
  // src: {runs, actions, project}. project: this project's row in the projects list, which names its runs.
  // now: milliseconds. Returns up to weekRows rows {at, day, text, who, tone}.
  // Every dated record of this project, newest first (no date window, no row limit).
  function weekRecords(d, src) {
    d = d || {}; src = src || {};
    var rows = [], owner = src.project || d;
    function add(at, text, who, tone) {
      var t = stamp(at);
      if (t != null && text) rows.push({ at: t, day: CB.days.saved(at), text: text, who: who || '', tone: tone || '' });
    }
    list(src.runs).filter(function (r) { return r && r.startedAt && runBelongs(r, owner); }).forEach(function (r) {
      // Who started it shows only when the run record says so.
      add(r.finishedAt || r.startedAt, (r.actorTitle || 'A check') + ' run ' + (RUN_WORDS[r.status] || 'ran'),
        (r.meta || {}).origin === 'SCHEDULER' ? 'Citebase' : '', /FAILED|TIMED-OUT|ABORTED/.test(r.status) ? 'bad' : '');
    });
    // Newest first, so of two checks saved on one day the later one stays on top.
    list(d.snapshots).slice().reverse().forEach(function (s) {
      if (s && s.judged === 0) add(s.saved_on, 'AI check saved, without a score');
      else if (s && rate(s.recommendation_share)) add(s.saved_on, 'AI check saved: recommended in ' + Math.round(s.recommendation_share * 100) + '% of answers to buying questions');
    });
    list(d.audits).forEach(function (a) { if (a && finite(a.health_score)) add(a.date, 'Site check saved: ' + a.health_score + ' of 100'); });
    if (CB.proof) CB.proof.changes(d, src.actions).forEach(function (c) { add(c.date, 'Change logged: ' + c.text); });
    return rows.sort(function (a, b) { return b.at - a.at; });
  }
  // src: {runs, actions, project}. project: this project's row in the projects list, which names its runs.
  // now: milliseconds. Returns up to weekRows rows {at, day, text, who, tone}.
  function week(d, src, now) {
    var from = now - QUEUE_RULES.weekDays * DAY_MS;
    return weekRecords(d, src).filter(function (r) { return r.at >= from && r.at <= now + DAY_MS; }).slice(0, QUEUE_RULES.weekRows);
  }
  // One block per day for the last stripDays days, oldest first: 'bad' (a run failed), 'ok' (something was saved) or 'none'.
  // Each block carries a plain-words label for people who cannot see the colour.
  function strip(d, src, now, days) {
    days = days || QUEUE_RULES.stripDays;
    var seen = {};
    weekRecords(d, src).forEach(function (r) {
      var cur = seen[r.day];
      if (r.tone === 'bad') seen[r.day] = 'bad'; else if (!cur) seen[r.day] = 'ok';
    });
    return CB.days.last(days, now).map(function (day) {
      var state = seen[day] || 'none';
      return { day: day, state: state, label: state === 'bad' ? 'a check failed' : state === 'ok' ? 'saved' : 'nothing saved' };
    });
  }
  // One calm sentence for the all-done state, or '' when nothing is known.
  function weekSummary(rows) {
    var checks = rows.filter(function (r) { return !/^Change logged/.test(r.text) && r.tone !== 'bad'; }).length;
    var changes = rows.filter(function (r) { return /^Change logged/.test(r.text); }).length;
    var parts = [];
    if (changes) parts.push(plural(changes, 'change was logged', 'changes were logged'));
    if (checks) parts.push(plural(checks, 'check finished', 'checks finished'));
    return parts.length ? 'This week ' + parts.join(' and ') + '.' : '';
  }

  /* ---------- ready prompts for the person's AI assistant ---------- */
  // state: {name, site, update, queue, yard}. Returns up to promptCount rows {key, icon, title, prompt}.
  function prompts(state) {
    state = state || {};
    var name = state.name || 'my business', site = state.site || name, out = [];
    var items = state.queue ? state.queue.groups.reduce(function (all, g) { return all.concat(g.items); }, []) : [];
    var email = items.find(function (i) { return i.kind === 'approve'; }), fix = items.find(function (i) { return i.group === 'fixes'; });
    if (state.update) out.push({ key: 'update', icon: 'chart', title: 'Share this week’s update', prompt: state.update });
    if (email) out.push({ key: 'email', icon: 'mail', title: 'Shorten the email to ' + email.site,
      prompt: 'Using Citebase, open my project for ' + site + ' and rewrite the outreach email to ' + email.site +
        '. Make it shorter and friendlier, and keep the link. Show me the new draft. Do not send it.' });
    if (fix) out.push({ key: 'fix', icon: 'wrench', title: 'Explain this fix in plain words',
      prompt: 'Using Citebase, open my project for ' + site + ' and look at this fix: "' + fix.title +
        '". Explain it in plain words and tell me what changes on the page. Do not publish anything.' });
    if (state.yard && !state.yard.lead && state.yard.gap) out.push({ key: 'leader', icon: 'trend', title: 'How to catch up with ' + state.yard.name,
      prompt: 'Using Citebase, open my project for ' + site + '. ' + state.yard.name + ' is named in ' + state.yard.other + '% of AI answers and ' +
        name + ' in ' + state.yard.you + '%. Explain why in plain words and give me the 3 most useful things to do about it.' });
    out.push({ key: 'today', icon: 'spark', title: 'What should I do today?',
      prompt: 'Open my Citebase project for ' + site + '. Tell me the 3 most useful things to do today and why, in plain words.' });
    return out.slice(0, QUEUE_RULES.promptCount);
  }

  /* What the queue card says when nothing waits for a yes. setup: the 5 setup steps from CB.setupCard.state().
     'setup' wins: a project that cannot run an AI check yet must never read "All done".
     trouble: {missed, falls, drops}. 'unread': a read failed, so nobody knows that nothing waits. 'fell': a big fall leads the page.
     'dropped': something went down a little. That is said, and never called "All done". */
  function emptyState(d, setup, trouble) {
    if (setup && !setup.complete && setup.next) return 'setup';
    if (trouble && list(trouble.missed).length) return 'unread';
    if (trouble && list(trouble.falls).length) return 'fell';
    if (trouble && list(trouble.drops).length) return 'dropped';
    var has = function (list) { return Array.isArray(list) && list.length > 0; };
    return !has((d || {}).snapshots) && !has((d || {}).audits) ? 'fresh' : 'done';
  }

  /* ---------- reads that failed ---------- */
  // Every read behind the queue and the next steps, in the order they are named, with the words used on screen.
  var READS = { outreach_queue: 'outreach emails', prospects_list: 'email details', actions_list: 'to-dos', research_get: 'Google numbers',
    project_focus: 'suggested steps', alerts_list: 'alerts', schedule_list: 'automatic checks' };
  var MOST_NAMED = 3; // more than this and the list says less than "your saved work"
  function unreadText(missed) {
    var names = Object.keys(READS).filter(function (op) { return list(missed).indexOf(op) >= 0; }).map(function (op) { return READS[op]; });
    var what = !names.length || names.length > MOST_NAMED ? 'saved work'
      : names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
    return 'Couldn’t load your ' + what + '. Something may be waiting for you.';
  }

  // The reads that fill the queue itself: without one of them its number is only "at least".
  var FEEDS = ['outreach_queue', 'prospects_list', 'actions_list', 'research_get'];

  CB.homeQueue = { RULES: QUEUE_RULES, FEEDS: FEEDS, CAUTION: CAUTION, READS: READS, unreadText: unreadText, queue: queue, yardstick: yardstick, worked: worked, week: week, strip: strip, weekSummary: weekSummary, emptyState: emptyState,
    prompts: prompts, runBelongs: runBelongs, hostOf: hostOf };
})();
