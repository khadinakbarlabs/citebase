/* Home page numbers, built only from data the dashboard already loads. No DOM here, so tests can run it in Node.
   Every threshold the Home page uses lives in HOME_RULES. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  var HOME_RULES = {
    // Site health out of 100.
    siteGood: 80, siteFair: 60,
    // Google first page.
    topPosition: 10,
    // Ranking score for "Do this next". Higher shows first.
    score: { setup: 100, approve: 90, alert: 85, overdue: 75, siteCritical: 95, siteFail: 70, due: 60, review: 55, open: 50,
      siteWarn: 40, opportunity: 35, again: 10 },
    nextCount: 3,
    // A big fall goes first on Home and stops "All done". Every number moves a little by itself, so each rule asks for a
    // fall that normal movement does not explain, and small samples need a bigger one.
    // AI: with about 20 questions, two checks of the same business can differ by 10 to 14 points by chance. The fall must
    // also be worth 3 questions, so 5 questions need about 60 points and 10 about 30: one changed answer is never an alarm.
    aiFallPts: 15, aiFallQuestions: 3,
    // Site health: one serious check failing costs about 5 points, so 15 is several of them or a site that stopped answering.
    siteFallPts: 15,
    // Google page one: a search often slips a place or two past 10. Count 3 searches or more, and 3 in 10 of those that were there.
    googleFallSearches: 3, googleFallShare: 0.3,
    // Google clicks against the same number of days before: under 10% is normal (drop_diagnosis.py). Count 3 in 10 or more,
    // and at least 30 clicks, because a site with 10 clicks can lose half of them in any quiet week.
    clicksFallShare: 0.3, clicksFallMin: 30, clicksNormalShare: 0.1
  };
  var REPLIED = ['replied', 'declined', 'paid_offer', 'placement_verified'];

  function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
  function rate(v) { return finite(v) && v >= 0 && v <= 1; }
  function last(list) { return list && list.length ? list[list.length - 1] : null; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  /* ---------- the three scores ---------- */
  // The number is the newest check's own. The change compares only the AI tools both checks have (compare.js).
  function aiScore(d) {
    var C = CB.compare, blank = C.unjudged(d.snapshots), rounds = C.scored(d.snapshots), cur = blank ? null : last(rounds);
    var base = { key: 'ai', label: 'AI recommends you', unit: '%' }, help = 'How often AI tools name you as the answer when buyers ask them for a recommendation.';
    if (blank) return Object.assign(base, { has: false, none: 'Not judged', help: help, empty: C.unjudgedText(blank) });
    if (!cur) return Object.assign(base, { has: false, help: help, empty: 'Shows up after your first AI check: how often AI tools recommend you.' });
    var moved = C.since(d.snapshots), change = moved ? moved.change : null;
    var word = !moved ? ['First check', 'none'] : change == null ? ['New check', 'none'] : !moved.clear ? ['No clear change', 'warn']
      : change > 0 ? ['Growing', 'good'] : ['Dropping', 'bad'];
    return Object.assign(base, { has: true, value: Math.round(cur.recommendation_share * 100), word: word[0], tone: word[1], change: change, clear: !!(moved && moved.clear),
      from: moved ? moved.from : null, to: moved ? moved.to : null, note: [moved && moved.text, C.unjudgedText(cur), C.silentText(cur), C.askedText(cur)].filter(Boolean).join(' '),
      changeText: !moved ? 'First AI check, nothing to compare yet' : change == null ? 'Not compared with the last check'
        : (change === 0 ? 'No change' : (change > 0 ? '▲ ' : '▼ ') + Math.abs(change) + ' pts') + ' since last check',
      // The line joins only checks that asked the same AI tools and were counted the same way as the newest one, or it would move for that reason alone.
      trend: rounds.filter(function (s) { return C.sameTools(s, cur) && C.sameCounting(s, cur); }).map(function (s) { return s.recommendation_share; }), max: 1, date: cur.saved_on,
      help: 'How often AI tools recommend you in their answers to the ' + (finite(cur.prompts) ? cur.prompts + ' ' : '') + 'buying questions you track.' });
  }
  function googleRows(ranks) {
    var rows = (ranks && ranks.positions) || [];
    var google = rows.filter(function (r) { return r.engine === 'google'; });
    return google.length ? google : rows.filter(function (r) { return !r.engine; });
  }
  function inTop(pos) { return finite(pos) && pos <= HOME_RULES.topPosition; }
  function googleScore(d) {
    var ranks = d.ranks, rows = googleRows(ranks), base = { key: 'google', label: 'Google top 10' };
    if (!rows.length) return Object.assign(base, { has: false, help: 'How many of your tracked searches show you on the first page of Google.',
      empty: 'Shows up after your first Google position check. Turn it on in a schedule.' });
    var top = rows.filter(function (r) { return inTop(r.now); }).length;
    var gained = rows.filter(function (r) { return r.checked_before && inTop(r.now) && !inTop(r.before); }).length;
    var lost = rows.filter(function (r) { return r.checked_before && inTop(r.before) && !inTop(r.now); }).length;
    var word = gained > lost ? ['Growing', 'good'] : lost > gained ? ['Dropping', 'bad'] : ['Steady', 'warn'];
    var hist = (ranks.history || {}), lines = (hist.lines || []).filter(function (l) { return !rows[0].engine || l.engine === 'google'; });
    var trend = (hist.dates || []).map(function (_, i) { return lines.filter(function (l) { return inTop((l.positions || [])[i]); }).length; });
    var parts = [];
    if (gained) parts.push('▲ ' + gained + ' new');
    if (lost) parts.push('▼ ' + lost + ' lost');
    return Object.assign(base, { has: true, value: top, word: word[0], tone: word[1], gained: gained, lost: lost, total: rows.length,
      changeText: (parts.length ? parts.join(' · ') : 'No change') + ' · of ' + plural(rows.length, 'search', 'searches'),
      trend: trend.length > 1 ? trend : [], max: Math.max(1, rows.length), date: ranks.saved_on,
      help: 'How many of your ' + plural(rows.length, 'tracked search', 'tracked searches') + ' show you on the first page of Google.' });
  }
  function siteScore(d) {
    var audits = (d.audits || []).filter(function (a) { return finite(a.health_score); }), cur = last(audits);
    var base = { key: 'site', label: 'Site health', unit: '/100' };
    var help = 'How easy your site is for Google and AI tools to read, out of 100.', unread = CB.siteFindings ? CB.siteFindings.unreadable(d.latest_audit) : null;
    // The newest check could not read the site: an older number would say it is fine.
    if (unread) return Object.assign(base, { has: false, none: 'Not read', help: help, empty: unread.title + '. ' + unread.next });
    if (!cur) return Object.assign(base, { has: false, help: help, empty: 'Shows up after your first site check.' });
    var checks = CB.compare.siteChecks(d), prev = checks.before, change = prev ? cur.health_score - prev.health_score : null;
    var v = cur.health_score, word = v >= HOME_RULES.siteGood ? ['Good', 'good'] : v >= HOME_RULES.siteFair ? ['Fair', 'warn'] : ['Poor', 'bad'];
    var pages = finite(cur.pages_checked) ? plural(cur.pages_checked, 'page', 'pages') : '';
    var problems = siteProblems(d), left = problems.length ? ' · ' + plural(problems.length, 'fix', 'fixes') + ' left' : '';
    return Object.assign(base, { has: true, value: v, word: word[0], tone: word[1], change: change, pages: pages,
      since: checks.since, changeText: (change == null ? CB.compare.sinceText(checks.since) || 'First site check' : (change === 0 ? 'No change' : (change > 0 ? '▲ ' : '▼ ') + Math.abs(change)) + ' since last check') + (pages ? ' · from ' + pages : '') + left,
      trend: checks.same.map(function (a) { return a.health_score; }), max: 100, date: cur.date,
      help: 'How easy your site is for Google and AI tools to read. ' + HOME_RULES.siteGood + ' or more is good.' +
        (cur.pages_checked === 1 ? ' A score from 1 page says little about a whole site.' : '') });
  }
  function siteProblems(d) {
    var audit = d.latest_audit, latest = last(d.audits || []);
    if (!audit || !Array.isArray(audit.problems) || (latest && audit.date && latest.date && audit.date !== latest.date)) return [];
    return audit.problems.filter(function (p) { return p && (p.level === 'fail' || p.level === 'warn'); });
  }
  function scores(d) { return [aiScore(d), googleScore(d), siteScore(d)]; }

  /* ---------- one sentence about the week ---------- */
  function latestDates(d) {
    return [['AI check', (last(d.snapshots || []) || {}).saved_on], ['site check', (last(d.audits || []) || {}).date], ['Google check', (d.ranks || {}).saved_on]]
      .filter(function (x) { return typeof x[1] === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x[1]); }).sort(function (a, b) { return a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0; });
  }
  function latestDate(d) { var newest = latestDates(d)[0]; return newest ? newest[1] : undefined; }
  // "Last site check Dec 26 · last AI check Dec 20": which check a date belongs to, so an old AI number never looks new.
  function lastChecks(d) {
    var days = latestDates(d).map(function (x) { return [x[0], CB.days.saved(x[1])]; });
    if (!days.length) return '';
    if (days.every(function (x) { return x[1] === days[0][1]; })) return 'Last check ' + CB.day(days[0][1]);
    return days.filter(function (x, i) { return i === 0 || x[0] === 'AI check'; }).map(function (x, i) { return (i ? 'last ' : 'Last ') + x[0] + ' ' + CB.day(x[1]); }).join(' · ');
  }
  function weekSentence(d, list) {
    list = list || scores(d);
    var ai = list[0], google = list[1], site = list[2], parts = [];
    if (ai.has) parts.push('AI tools recommend you in ' + ai.value + '% of their answers to buying questions' +
      (ai.change ? ', ' + (ai.change > 0 ? 'up ' : 'down ') + plural(Math.abs(ai.change), 'point', 'points') : '') + '.');
    else if (ai.none) parts.push('Your last AI check has no score, because Citebase cannot judge the wording of its answers.');
    if (site.has) parts.push('Your site health is ' + site.word.toLowerCase() + ' (' + site.value + ' of 100' + (site.pages ? ', from ' + site.pages : '') + ').');
    if (google.has) {
      var now = ' (' + google.value + ' of ' + google.total + ' now)';
      if (google.lost) parts.push(plural(google.lost, 'more search', 'more searches') + ' dropped off Google page one' + now + '.');
      else if (google.gained) parts.push(plural(google.gained, 'more search', 'more searches') + ' reached Google page one' + now + '.');
      else parts.push('You show on Google page one for ' + google.value + ' of ' + plural(google.total, 'search', 'searches') + '.');
    }
    return parts.length ? parts.join(' ') : 'Your first checks are not in yet. Start with the steps below and your numbers will show here.';
  }

  /* ---------- a big fall: first on Home, and never "All done" beside it (thresholds in HOME_RULES) ---------- */
  function aiFall(d) {
    var ai = aiScore(d), drop = finite(ai.change) ? -ai.change : 0;
    if (!ai.has || !ai.clear || drop < HOME_RULES.aiFallPts) return null;
    var round = last(CB.compare.scored(d.snapshots)), asked = round.since_last && finite(round.since_last.questions) ? round.since_last.questions : round.prompts;
    if (finite(asked) && Math.round(drop / 100 * asked) < HOME_RULES.aiFallQuestions) return null;
    return { key: 'ai', title: 'AI recommendations fell from ' + ai.from + '% to ' + ai.to + '%',
      text: 'That is ' + drop + ' points lower than the AI check before.' + (ai.note ? ' ' + ai.note : ''), date: ai.date, action: { label: 'See AI answers', section: 'answers' } };
  }
  // gsc: the saved Search Console report Home already reads, with the same number of days before it.
  function clicksFall(gsc) {
    if (!gsc || !CB.searchData) return null;
    var m = CB.searchData.prepare(gsc), now = m.totals.clicks, before = m.previous && m.previous.totals ? m.previous.totals.clicks : null;
    if (!finite(now) || !finite(before) || before - now < HOME_RULES.clicksFallMin || (before - now) / before < HOME_RULES.clicksFallShare) return null;
    return { key: 'clicks', title: 'Google clicks fell from ' + before.toLocaleString('en-US') + ' to ' + now.toLocaleString('en-US'),
      text: 'That is ' + Math.round((before - now) / before * 100) + '% fewer than in the ' + (m.daily.length || 28) + ' days before.', date: gsc.end_date, dated: 'Counted up to',
      action: { label: 'See Google clicks', section: 'search' } };
  }
  function siteFall(d) {
    var site = siteScore(d), drop = finite(site.change) ? -site.change : 0;
    if (!site.has || drop < HOME_RULES.siteFallPts) return null;
    return { key: 'site', title: 'Site health fell from ' + (site.value + drop) + ' to ' + site.value,
      text: 'That is ' + drop + ' points lower than the site check before.', date: site.date, action: { label: 'See site fixes', section: 'site' } };
  }
  // The same searches in both checks: a search added since then is not a fall.
  function googleFall(d) {
    var rows = googleRows(d.ranks).filter(function (r) { return r.checked_before; });
    var before = rows.filter(function (r) { return inTop(r.before); }).length, now = rows.filter(function (r) { return inTop(r.now); }).length;
    if (before - now < HOME_RULES.googleFallSearches || (before - now) / before < HOME_RULES.googleFallShare) return null;
    return { key: 'google', title: 'Searches on Google page one fell from ' + before + ' to ' + now,
      text: 'Counted over the ' + plural(rows.length, 'search', 'searches') + ' in both position checks.', date: d.ranks.saved_on,
      action: { label: 'See positions', section: 'traffic' } };
  }
  // Each fall: {key, title, text, date, dated (the words before the date, "Checked" when missing), action}.
  function bigFalls(d, gsc) { return [aiFall(d), clicksFall(gsc), siteFall(d), googleFall(d)].filter(Boolean); }

  // Everything that went down since the last check, big or small, one sentence each. "All done" never stands beside one.
  function drops(d, gsc, alerts) {
    var ai = aiScore(d), google = googleScore(d), site = siteScore(d), out = [], told = [];
    if (google.lost) { told.push(FALL_ALERTS.google); out.push(plural(google.lost, 'search', 'searches') + ' dropped off Google page one.'); }
    if (ai.change < 0) { told.push(FALL_ALERTS.ai); out.push('AI recommendations went down ' + plural(-ai.change, 'point', 'points') + (ai.to === ai.value ? ', to ' + ai.to + '%.' : '. ' + ai.note)); }
    if (site.change < 0) out.push('Site health went down ' + plural(-site.change, 'point', 'points') + ', to ' + site.value + '.');
    var m = gsc && CB.searchData ? CB.searchData.prepare(gsc) : null, was = m && m.previous && m.previous.totals ? m.previous.totals.clicks : null;
    var less = was && finite(m.totals.clicks) ? (was - m.totals.clicks) / was : 0;
    if (less >= HOME_RULES.clicksNormalShare) out.push('Google clicks went down ' + Math.round(less * 100) + '%.');
    return out.concat(((alerts && alerts.alerts) || []).filter(function (a) {
      return a && a.title && a.severity !== 'good' && !told.some(function (kind) { return kind.test(String(a.kind || '')); });
    }).map(function (a) { return a.title; }));
  }

  /* ---------- "Do this next": one ranked list from every next-step source ---------- */
  function item(o) { return o; }
  function setupItems(d, projectWork) {
    var out = [], questions = (d.questions || []).length || Number(d.panel_prompts) || 0, rounds = (d.snapshots || []).length;
    if (!questions && !rounds) out.push(item({ id: 'setup-questions', score: HOME_RULES.score.setup + 2, title: 'Add the questions your buyers ask AI tools',
      text: 'Citebase asks AI tools these questions to see who they recommend. 5 to 10 is enough to start.',
      help: 'Big help', time: '5 min', action: { label: 'Add questions', section: projectWork ? 'setup' : 'questions' } }));
    if (!(d.audits || []).length) out.push(item({ id: 'setup-site', score: HOME_RULES.score.setup + 1, title: 'Check your website',
      text: 'Get a score out of 100 and a list of what to fix so AI tools and Google can read your site.',
      help: 'Big help', time: '1 min', action: { label: 'Check my site', run: 'checkSite' } }));
    if (!rounds) out.push(item({ id: 'setup-ai', score: HOME_RULES.score.setup, title: 'Ask AI tools about your business',
      text: 'Run your questions through AI tools and see who they recommend.',
      help: 'Big help', time: '2 min', action: { label: 'Run AI check', run: 'aiCheck' } }));
    return out;
  }
  function approvalItems(queue) {
    var n = queue && Array.isArray(queue.to_approve) ? queue.to_approve.length : 0;
    if (!n) return [];
    return [item({ id: 'approve', score: HOME_RULES.score.approve, title: 'Approve ' + plural(n, 'email', 'emails') + ' to sites that AI tools quote',
      text: 'The drafts are ready. Every email waits for your yes, unless you turn on autopilot.', help: 'Big help', time: '2 min',
      action: { label: n === 1 ? 'Review email' : 'Review emails', section: 'outreach' } })];
  }
  var ALERT_SECTIONS = [[/^schedule/, 'schedules'], [/rank|position/, 'search'], [/backlink|link/, 'traffic'], [/ai|recommend|answer/, 'evidence']];
  // The alert about the same thing as a card that already leads the page.
  var FALL_ALERTS = { ai: /^ai/, google: /^rank/, schedule: /^schedule_/ };
  function alertItems(alerts, falls) {
    var told = (falls || []).map(function (f) { return FALL_ALERTS[f.key]; }).filter(Boolean);
    return ((alerts && alerts.alerts) || []).filter(function (a) {
      return a && a.severity === 'high' && a.title && !told.some(function (kind) { return kind.test(String(a.kind || '')); });
    }).map(function (a, i) {
      var kind = String(a.kind || ''), match = ALERT_SECTIONS.find(function (m) { return m[0].test(kind); });
      var first = (a.items || [])[0];
      return item({ id: 'alert-' + i, score: HOME_RULES.score.alert - i, title: a.title,
        text: a.detail || (first ? String(first) : 'Something moved since the last check.'),
        help: 'Big help', time: '10 min', action: { label: 'See what changed', section: match ? match[1] : 'home', query: match && match[1] === 'evidence' ? 'view=changes' : '' } });
    });
  }
  function siteItems(d) {
    var audit = d.latest_audit, F = CB.siteFindings, problems = siteProblems(d);
    if (!problems.length) return [];
    var unread = F.unreadable(audit), main = F.list(Object.assign({}, audit, { problems: problems }))[0], points = HOME_RULES.score;
    if (unread || main.critical) return [item({ id: 'site-fixes', score: points.siteCritical, title: unread ? unread.title : main.title,
      text: unread ? unread.next : main.fix, help: 'Big help', time: '', action: { label: unread ? 'See the site check' : 'See fixes', section: 'site' } })];
    return [item({ id: 'site-fixes', score: main.first ? points.siteFail : points.siteWarn, title: 'Fix ' + plural(problems.length, 'site problem', 'site problems') + ' Google and AI tools can see',
      text: 'First: ' + main.title + '.' + (main.fix ? ' ' + main.fix : ''), help: main.first ? 'Big help' : 'Some help', time: '', action: { label: 'See fixes', section: 'site' } })];
  }
  // No time beside these: nobody measured how long somebody's own to-do takes.
  var FOCUS = { review: ['review', 'Some help'], overdue: ['overdue', 'Big help'], open: ['open', 'Some help'], opportunity: ['opportunity', 'Some help'] };
  // skip: record ids the "Needs your yes" queue already lists.
  function focusItems(focus, skip) {
    skip = skip || [];
    return ((focus && focus.items) || []).filter(function (x) { return x && FOCUS[x.priority] && x.title && skip.indexOf(x.record_id) < 0; }).map(function (x, i) {
      var f = FOCUS[x.priority];
      return item({ id: 'focus-' + x.record_id, score: HOME_RULES.score[f[0]] - i * 0.01, title: x.title,
        text: x.next_step || x.reason || '', help: f[1], time: '',
        action: { label: x.kind === 'action' ? 'Open to-do' : 'Open', section: x.kind === 'action' ? 'todo' : 'evidence', query: 'record=' + encodeURIComponent(x.record_id) } });
    });
  }
  function todoItems(d) {
    // Projects without project work keep a simple to-do list in their history.
    return (d.todo || []).filter(function (t) { return t && t.status === 'open' && t.step; }).slice(0, 3).map(function (t, i) {
      return item({ id: 'todo-' + i, score: HOME_RULES.score.open - i * 0.01, title: t.step, text: t.evidence || 'Open your to-do list to work on it or mark it done.',
        help: 'Some help', time: '', action: { label: 'Open to-do', section: 'todo' } });
    });
  }
  function dueItems(d) {
    return (d.due || []).slice(0, 1).map(function (message) {
      var ai = /\bAI\b|recommend/i.test(message);
      return item({ id: 'due', score: HOME_RULES.score.due, title: ai ? 'Your next AI check is due' : 'A check is due',
        text: message, help: 'Some help', time: '2 min',
        action: ai ? { label: 'Run AI check', run: 'aiCheck' } : { label: 'Check my site', run: 'checkSite' } });
    });
  }
  function againItem(d) {
    return item({ id: 'again', score: HOME_RULES.score.again, title: 'Keep a regular check schedule',
      text: 'A schedule checks again on its own, so changes show up here without you starting them.',
      help: 'Some help', time: '2 min', action: { label: 'Plan checks', section: 'schedules' } });
  }
  // sources: {projectWork, focus, queue, alerts, falls, queued, queuedRecords}. Returns {top, total}.
  // queued: the "Needs your yes" queue (home-queue.js) already lists the emails to approve, so they are left out here,
  // and so are the to-dos whose record ids are in queuedRecords.
  function nextSteps(d, sources) {
    sources = sources || {};
    var all = [].concat(setupItems(d, sources.projectWork), sources.queued ? [] : approvalItems(sources.queue), alertItems(sources.alerts, sources.falls), siteItems(d),
      sources.projectWork ? focusItems(sources.focus, sources.queued ? sources.queuedRecords : null) : todoItems(d), dueItems(d));
    if (!all.length) all.push(againItem(d));
    var seen = {};
    all = all.filter(function (x) { var k = x.title.toLowerCase(); if (seen[k]) return false; seen[k] = true; return true; })
      .sort(function (a, b) { return b.score - a.score; });
    return { top: all.slice(0, HOME_RULES.nextCount), total: all.length };
  }

  /* ---------- rivals and outreach ---------- */
  function rivals(d) {
    var rv = d.rivals, brands = rv && Array.isArray(rv.brands) ? rv.brands.filter(function (b) { return b && b.name && rate(b.share); }) : [];
    if (!brands.length) return null;
    brands = brands.slice().sort(function (a, b) { return b.share - a.share; });
    var shown = brands.slice(0, 4), you = brands.find(function (b) { return b.you; });
    if (you && shown.indexOf(you) < 0) shown[shown.length - 1] = you;
    return { round: rv.round, rows: shown.map(function (b) { return { name: b.name, share: b.share, you: !!b.you }; }) };
  }
  function pipeline(prospects, queue) {
    if (!Array.isArray(prospects)) return null;
    var sent = prospects.filter(function (p) { return p && p.outcome && p.outcome !== 'new'; });
    return [
      { key: 'found', label: 'Found', value: prospects.length },
      { key: 'approve', label: 'Need your OK', value: queue && Array.isArray(queue.to_approve) ? queue.to_approve.length : 0, hot: true },
      { key: 'sent', label: 'Sent', value: sent.length },
      { key: 'replied', label: 'Replied', value: sent.filter(function (p) { return REPLIED.indexOf(p.outcome) >= 0; }).length },
      { key: 'won', label: 'Link won', value: prospects.filter(function (p) { return p && p.outcome === 'placement_verified'; }).length }
    ];
  }

  /* ---------- plain-text update for an AI assistant ---------- */
  // One score as a sentence somebody can forward: no arrows, no short forms.
  function scoreSentence(sc) {
    if (!sc.has) return sc.label + ': ' + (sc.none ? sc.none.toLowerCase() + '. ' + sc.empty : 'not measured yet.');
    var moved = !sc.change ? (sc.change === 0 ? ' The same as the check before.' : '')
      : ' ' + (sc.change > 0 ? 'Up ' : 'Down ') + plural(Math.abs(sc.change), 'point', 'points') + ' since the check before' + (sc.clear === false ? ', which can be chance.' : '.');
    if (sc.key === 'google') return sc.label + ': ' + sc.value + ' of ' + plural(sc.total, 'search', 'searches') + '.' +
      (sc.gained || sc.lost ? ' ' + [sc.gained ? sc.gained + ' new' : '', sc.lost ? sc.lost + ' lost' : ''].filter(Boolean).join(' and ') + ' since the check before.' : '');
    if (sc.key === 'site') return sc.label + ': ' + sc.value + ' out of 100, ' + sc.word.toLowerCase() + '.' + (moved || (sc.since ? ' ' + CB.compare.sinceText(sc.since) + '.' : ''));
    return sc.label + ': in ' + sc.value + '% of answers.' + moved;
  }
  function copyText(name, d, list, next, waiting) {
    var lines = ['Citebase update for ' + name + (latestDate(d) ? '. ' + lastChecks(d).replace(' · ', ', ') + '.' : ''), '', weekSentence(d, list), ''];
    list.forEach(function (sc) { lines.push('- ' + scoreSentence(sc)); });
    if (waiting && waiting.total) {
      lines.push('', 'Needs my yes (' + waiting.total + '):');
      waiting.groups.forEach(function (g) { g.items.forEach(function (x) { lines.push('- ' + x.title + (x.where ? ' (' + x.where + ')' : '')); }); });
    }
    if (next && next.top.length) {
      lines.push('', 'Suggested next:');
      next.top.forEach(function (x, i) { lines.push((i + 1) + '. ' + x.title + (x.text ? ' ' + x.text : '')); });
    }
    return lines.join('\n');
  }

  CB.homeData = { RULES: HOME_RULES, scores: scores, weekSentence: weekSentence, latestDate: latestDate, lastChecks: lastChecks, bigFalls: bigFalls, drops: drops, nextSteps: nextSteps,
    rivals: rivals, pipeline: pipeline, copyText: copyText, siteProblems: siteProblems };
})();
