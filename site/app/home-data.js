/* Home page numbers, built only from data the dashboard already loads. No DOM here, so tests can run it in Node.
   Every threshold the Home page uses lives in HOME_RULES. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  var HOME_RULES = {
    // AI recommends you: change in percentage points since the last comparable AI check.
    aiGrowingPts: 2, aiDroppingPts: -2,
    // Site health out of 100.
    siteGood: 80, siteFair: 60,
    // Google first page.
    topPosition: 10,
    // Ranking score for "Do this next". Higher shows first.
    score: { setup: 100, approve: 90, alert: 85, overdue: 75, siteFail: 70, due: 60, review: 55, open: 50,
      siteWarn: 40, opportunity: 35, again: 10 },
    nextCount: 3
  };
  var REPLIED = ['replied', 'declined', 'paid_offer', 'placement_verified'];

  function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
  function rate(v) { return finite(v) && v >= 0 && v <= 1; }
  function last(list) { return list && list.length ? list[list.length - 1] : null; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function sameEngines(a, b) { return (a.engines || []).slice().sort().join() === (b.engines || []).slice().sort().join(); }

  /* ---------- the three scores ---------- */
  function aiScore(d) {
    var rounds = (d.snapshots || []).filter(function (s) { return s.prompts !== 0 && !s.older_metric && rate(s.recommendation_share); });
    var cur = last(rounds), base = { key: 'ai', label: 'AI recommends you', unit: '%' };
    if (!cur) return Object.assign(base, { has: false, help: 'How often AI tools name you as the answer when buyers ask them for a recommendation.',
      empty: 'Shows up after your first AI check. You see the price before it runs.' });
    var prev = rounds.length > 1 ? rounds[rounds.length - 2] : null;
    var change = prev && sameEngines(prev, cur) ? Math.round((cur.recommendation_share - prev.recommendation_share) * 100) : null;
    var word = change == null ? ['First check', 'none'] : change >= HOME_RULES.aiGrowingPts ? ['Growing', 'good']
      : change <= HOME_RULES.aiDroppingPts ? ['Dropping', 'bad'] : ['Steady', 'warn'];
    return Object.assign(base, { has: true, value: Math.round(cur.recommendation_share * 100), word: word[0], tone: word[1],
      change: change, changeText: change == null ? 'First AI check, nothing to compare yet' : (change === 0 ? 'No change' : (change > 0 ? '▲ ' : '▼ ') + Math.abs(change) + ' pts') + ' since last check',
      trend: rounds.map(function (s) { return s.recommendation_share; }), max: 1, date: cur.saved_on,
      help: 'Out of ' + (finite(cur.prompts) ? cur.prompts + ' ' : 'the ') + 'buying questions you track, how often AI tools recommended you.' });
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
    if (!cur) return Object.assign(base, { has: false, help: 'How easy your site is for Google and AI tools to read, out of 100.',
      empty: 'Shows up after your first site check.' });
    var prev = audits.length > 1 ? audits[audits.length - 2] : null, change = prev ? cur.health_score - prev.health_score : null;
    var v = cur.health_score, word = v >= HOME_RULES.siteGood ? ['Good', 'good'] : v >= HOME_RULES.siteFair ? ['Fair', 'warn'] : ['Poor', 'bad'];
    var pages = finite(cur.pages_checked) ? plural(cur.pages_checked, 'page', 'pages') : '';
    var problems = siteProblems(d), left = problems.length ? ' · ' + plural(problems.length, 'fix', 'fixes') + ' left' : '';
    return Object.assign(base, { has: true, value: v, word: word[0], tone: word[1], change: change, pages: pages,
      changeText: (change == null ? 'First site check' : (change === 0 ? 'No change' : (change > 0 ? '▲ ' : '▼ ') + Math.abs(change)) + ' since last check') + (pages ? ' · from ' + pages : '') + left,
      trend: audits.map(function (a) { return a.health_score; }), max: 100, date: cur.date,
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
  function latestDate(d) {
    var dates = [(last(d.snapshots || []) || {}).saved_on, (last(d.audits || []) || {}).date, (d.ranks || {}).saved_on]
      .filter(function (x) { return typeof x === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x); }).sort();
    return last(dates);
  }
  function weekSentence(d, list) {
    list = list || scores(d);
    var ai = list[0], google = list[1], site = list[2], parts = [];
    if (ai.has) parts.push('AI tools recommend you in ' + ai.value + '% of buying questions' +
      (ai.change ? ', ' + (ai.change > 0 ? 'up ' : 'down ') + plural(Math.abs(ai.change), 'point', 'points') : '') + '.');
    if (site.has) parts.push('Your site health is ' + site.word.toLowerCase() + ' (' + site.value + ' of 100' + (site.pages ? ', from ' + site.pages : '') + ').');
    if (google.has) {
      var now = ' (' + google.value + ' of ' + google.total + ' now)';
      if (google.lost) parts.push(plural(google.lost, 'more search', 'more searches') + ' dropped off Google page one' + now + '.');
      else if (google.gained) parts.push(plural(google.gained, 'more search', 'more searches') + ' reached Google page one' + now + '.');
      else parts.push('You show on Google page one for ' + google.value + ' of ' + plural(google.total, 'search', 'searches') + '.');
    }
    return parts.length ? parts.join(' ') : 'Your first checks are not in yet. Start with the steps below and your numbers will show here.';
  }

  /* ---------- "Do this next": one ranked list from every next-step source ---------- */
  function item(o) { return o; }
  function setupItems(d, projectWork) {
    var out = [], questions = (d.questions || []).length || Number(d.panel_prompts) || 0, rounds = (d.snapshots || []).length;
    if (!questions && !rounds) out.push(item({ id: 'setup-questions', score: HOME_RULES.score.setup + 2, title: 'Add the questions your buyers ask AI tools',
      text: 'Citebase asks AI tools these questions to see who they recommend. 5 to 10 is enough to start.',
      help: 'Big help', time: '5 min', cost: CB.money.NONE, action: { label: 'Add questions', section: projectWork ? 'setup' : 'questions' } }));
    if (!(d.audits || []).length) out.push(item({ id: 'setup-site', score: HOME_RULES.score.setup + 1, title: 'Check your website',
      text: 'Get a score out of 100 and a list of what to fix so AI tools and Google can read your site.',
      help: 'Big help', time: '1 min', cost: CB.money.USAGE_CHIP, action: { label: 'Check my site', run: 'checkSite' } }));
    if (!rounds) out.push(item({ id: 'setup-ai', score: HOME_RULES.score.setup, title: 'Ask AI tools about your business',
      text: 'Run your questions through AI tools and see who they recommend.',
      help: 'Big help', time: '2 min', cost: CB.money.PRICED, action: { label: 'Run AI check', run: 'aiCheck' } }));
    return out;
  }
  function approvalItems(queue) {
    var n = queue && Array.isArray(queue.to_approve) ? queue.to_approve.length : 0;
    if (!n) return [];
    return [item({ id: 'approve', score: HOME_RULES.score.approve, title: 'Approve ' + plural(n, 'email', 'emails') + ' to sites that AI tools quote',
      text: 'The drafts are ready. Nothing is sent without your OK.', help: 'Big help', time: '2 min', cost: CB.money.NONE,
      action: { label: n === 1 ? 'Review email' : 'Review emails', section: 'outreach' } })];
  }
  var ALERT_SECTIONS = [[/rank|position/, 'search'], [/backlink|link/, 'traffic'], [/ai|recommend|answer/, 'evidence']];
  function alertItems(alerts) {
    return ((alerts && alerts.alerts) || []).filter(function (a) { return a && a.severity === 'high' && a.title; }).map(function (a, i) {
      var kind = String(a.kind || ''), match = ALERT_SECTIONS.find(function (m) { return m[0].test(kind); });
      var first = (a.items || [])[0];
      return item({ id: 'alert-' + i, score: HOME_RULES.score.alert - i, title: a.title,
        text: a.detail || (first ? String(first) : 'Something moved since the last check.'),
        help: 'Big help', time: '10 min', cost: CB.money.NONE, action: { label: 'See what changed', section: match ? match[1] : 'home', query: match && match[1] === 'evidence' ? 'view=changes' : '' } });
    });
  }
  function siteItems(d) {
    var problems = siteProblems(d);
    if (!problems.length) return [];
    var fails = problems.filter(function (p) { return p.level === 'fail'; }), main = fails[0] || problems[0];
    return [item({ id: 'site-fixes', score: fails.length ? HOME_RULES.score.siteFail : HOME_RULES.score.siteWarn,
      title: 'Fix ' + plural(problems.length, 'site problem', 'site problems') + ' Google and AI tools can see',
      text: main.detail || main.check || 'The latest site check found pages to fix.', help: fails.length ? 'Big help' : 'Some help',
      time: '15 min', cost: CB.money.NONE, action: { label: 'See fixes', section: 'site' } })];
  }
  var FOCUS = { review: ['review', 'Some help', '5 min'], overdue: ['overdue', 'Big help', '15 min'], open: ['open', 'Some help', '15 min'],
    opportunity: ['opportunity', 'Some help', '20 min'] };
  // skip: record ids the "Needs your yes" queue already lists.
  function focusItems(focus, skip) {
    skip = skip || [];
    return ((focus && focus.items) || []).filter(function (x) { return x && FOCUS[x.priority] && x.title && skip.indexOf(x.record_id) < 0; }).map(function (x, i) {
      var f = FOCUS[x.priority];
      return item({ id: 'focus-' + x.record_id, score: HOME_RULES.score[f[0]] - i * 0.01, title: x.title,
        text: x.next_step || x.reason || '', help: f[1], time: f[2], cost: CB.money.NONE,
        action: { label: x.kind === 'action' ? 'Open to-do' : 'Open', section: x.kind === 'action' ? 'todo' : 'evidence', query: 'record=' + encodeURIComponent(x.record_id) } });
    });
  }
  function todoItems(d) {
    // Projects without project work keep a simple to-do list in their history.
    return (d.todo || []).filter(function (t) { return t && t.status === 'open' && t.step; }).slice(0, 3).map(function (t, i) {
      return item({ id: 'todo-' + i, score: HOME_RULES.score.open - i * 0.01, title: t.step, text: t.evidence || 'Open your to-do list to work on it or mark it done.',
        help: 'Some help', time: '15 min', cost: CB.money.NONE, action: { label: 'Open to-do', section: 'todo' } });
    });
  }
  function dueItems(d) {
    return (d.due || []).slice(0, 1).map(function (message) {
      var ai = /\bAI\b|recommend/i.test(message);
      return item({ id: 'due', score: HOME_RULES.score.due, title: ai ? 'Your next AI check is due' : 'A check is due',
        text: message, help: 'Some help', time: '2 min', cost: ai ? CB.money.PRICED : CB.money.USAGE_CHIP,
        action: ai ? { label: 'Run AI check', run: 'aiCheck' } : { label: 'Check my site', run: 'checkSite' } });
    });
  }
  function againItem(d) {
    return item({ id: 'again', score: HOME_RULES.score.again, title: 'Keep a regular check schedule',
      text: 'A schedule checks again on its own, so changes show up here without you starting them.',
      help: 'Some help', time: '2 min', cost: CB.money.NONE, action: { label: 'Plan checks', section: 'schedules' } });
  }
  // sources: {projectWork, focus, queue, alerts, queued, queuedRecords}. Returns {top, total}.
  // queued: the "Needs your yes" queue (home-queue.js) already lists the emails to approve, so they are left out here,
  // and so are the to-dos whose record ids are in queuedRecords.
  function nextSteps(d, sources) {
    sources = sources || {};
    var all = [].concat(setupItems(d, sources.projectWork), sources.queued ? [] : approvalItems(sources.queue), alertItems(sources.alerts), siteItems(d),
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
      { key: 'won', label: 'Link won', value: prospects.filter(function (p) { return p && (p.outcome === 'placement_verified' || p.citationVerified); }).length }
    ];
  }

  /* ---------- plain-text update for an AI assistant ---------- */
  function copyText(name, d, list, next, waiting) {
    var lines = ['Citebase update for ' + name + (latestDate(d) ? ' (last check ' + latestDate(d) + ')' : ''), '', weekSentence(d, list), ''];
    list.forEach(function (sc) {
      lines.push('- ' + sc.label + ': ' + (sc.has ? sc.value + (sc.unit || '') + ' (' + sc.word + '). ' + sc.changeText + '.' : 'not measured yet.'));
    });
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

  CB.homeData = { RULES: HOME_RULES, scores: scores, weekSentence: weekSentence, latestDate: latestDate, nextSteps: nextSteps,
    rivals: rivals, pipeline: pipeline, copyText: copyText, siteProblems: siteProblems };
})();
