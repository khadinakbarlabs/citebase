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
    // Ranking score inside CB.jobs. Higher shows first; falls, trouble and setup steps stand before everything else there.
    score: { fall: 90, unread: 60, trouble: 50, setup: 40, siteCritical: 95, waiting: 90, alert: 85, overdue: 75, siteFail: 70, due: 60, review: 55,
      open: 50, siteWarn: 40, opportunity: 35, again: 10 },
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
    // The line joins only checks that asked the same AI tools and were counted the same way as the newest one, or it would move for that reason alone.
    var line = rounds.filter(function (s) { return C.sameTools(s, cur) && C.sameCounting(s, cur); });
    return Object.assign(base, { has: true, value: Math.round(cur.recommendation_share * 100), share: cur.recommendation_share, had: C.everRecommended(d.snapshots), word: word[0], tone: word[1], change: change, clear: !!(moved && moved.clear),
      from: moved ? moved.from : null, to: moved ? moved.to : null, note: [moved && moved.text, C.unjudgedText(cur), C.silentText(cur), C.askedText(cur)].filter(Boolean).join(' '),
      changeText: !moved ? 'First AI check, nothing to compare yet' : change == null ? 'Not compared with the last check'
        : (change === 0 ? 'No change' : (change > 0 ? '▲ ' : '▼ ') + Math.abs(change) + ' pts') + ' since last check',
      trend: line.map(function (s) { return s.recommendation_share; }), trendDates: line.map(function (s) { return s.saved_on; }), max: 1, date: cur.saved_on,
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
      trend: trend.length > 1 ? trend : [], trendDates: hist.dates || [], max: Math.max(1, rows.length), date: ranks.saved_on,
      help: 'How many of your ' + plural(rows.length, 'tracked search', 'tracked searches') + ' show you on the first page of Google.' });
  }
  function unreadSite(d) { return CB.siteFindings ? CB.siteFindings.unread(d) : null; }
  function siteScore(d) {
    var audits = (d.audits || []).filter(function (a) { return finite(a.health_score); }), cur = last(audits);
    var base = { key: 'site', label: 'Site health', unit: '/100' };
    var help = 'How easy your site is for Google and AI tools to read, out of 100.', unread = unreadSite(d);
    // The newest check could not read the site: an older number would say it is fine.
    if (unread) return Object.assign(base, { has: false, none: 'Not read', help: help, empty: unread.title + '. ' + unread.next });
    if (!cur) return Object.assign(base, { has: false, help: help, empty: 'Shows up after your first site check.' });
    var checks = CB.compare.siteChecks(d), prev = checks.before, change = prev ? cur.health_score - prev.health_score : null;
    var v = cur.health_score, word = v >= HOME_RULES.siteGood ? ['Good', 'good'] : v >= HOME_RULES.siteFair ? ['Fair', 'warn'] : ['Poor', 'bad'];
    var pages = finite(cur.pages_checked) ? plural(cur.pages_checked, 'page', 'pages') : '';
    var problems = siteProblems(d), left = problems.length ? ' · ' + plural(problems.length, 'fix', 'fixes') + ' left' : '';
    return Object.assign(base, { has: true, value: v, word: word[0], tone: word[1], change: change, pages: pages,
      since: checks.since, changeText: (change == null ? CB.compare.sinceText(checks.since) || 'First site check' : (change === 0 ? 'No change' : (change > 0 ? '▲ ' : '▼ ') + Math.abs(change)) + ' since last check') + (pages ? ' · from ' + pages : '') + left,
      trend: checks.same.map(function (a) { return a.health_score; }), trendDates: checks.same.map(function (a) { return a.date; }), max: 100, date: cur.date,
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
  function pct(v) { return CB.compare.point(v); }
  // Who AI names most, and where you stand. '' when there is nobody to compare with.
  function namedSentence(d) {
    var brands = ranking(d), you = brands.find(function (b) { return b.you; }), others = brands.filter(function (b) { return !b.you; }), top = others[0];
    if (!top || !pct(brands[0].share)) return '';
    var theirs = pct(top.share), mine = you ? pct(you.share) : -1, in_ = function (n) { return ', in ' + CB.compare.pointWords(n); };
    if (mine > theirs) return 'You are named most' + in_(mine) + ' of answers. ' + (theirs ? top.name + ' is next' + in_(theirs) + '.' : '');
    var level = others.filter(function (b) { return pct(b.share) === theirs; }).length;
    if (mine === theirs) return 'You and ' + (level === 1 ? top.name : level + ' rivals') + ' are named most' + in_(theirs) + ' of answers.';
    return (level === 1 ? top.name + ' is' : level + ' rivals are') + ' named most' + in_(theirs) + ' of answers.' + (you && !mine ? ' You are not named.' : '');
  }
  // How often you are named when somebody else is named more: said in one breath with how often you are recommended,
  // so nobody holds your 14% against the 42% of a rival. '' when namedSentence says it already.
  function namedToo(d) {
    var brands = ranking(d), you = brands.find(function (b) { return b.you; }), top = brands.find(function (b) { return !b.you; }), mine = you ? pct(you.share) : 0;
    return top && mine > 0 && pct(top.share) > mine ? ' and name you in ' + CB.compare.pointWords(mine) : '';
  }
  // What fell, after the AI number: the first fall in full, the others by name.
  var FALL_NAMES = { clicks: 'Google clicks', site: 'site health', google: 'searches on Google page one' };
  function fallSentence(falls, told) {
    var rest = told ? falls : falls.slice(1), names = rest.map(function (f) { return FALL_NAMES[f.key]; }).filter(Boolean);
    var said = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0] || '';
    return [told || !falls.length ? '' : falls[0].title + '.', said ? said.charAt(0).toUpperCase() + said.slice(1) + ' fell too.' : ''].filter(Boolean).join(' ');
  }
  function aiSentence(ai, named) {
    var by = ai.clear && ai.change ? ', ' + (ai.change > 0 ? 'up ' : 'down ') + plural(Math.abs(ai.change), 'point', 'points') + ' since the check before' : '';
    if (ai.share > 0) return 'AI tools recommend you in ' + CB.compare.shareWords(ai.share) + ' of their answers to buying questions' + (by || named) + '.';
    return by ? 'AI tools do not recommend you in any of their answers to buying questions now' + by + '.' : 'AI tools do not recommend you in any of their answers to buying questions ' + (ai.had ? 'any more.' : 'yet.');
  }
  /* The verdict: how am I doing, in one to three short sentences. The first is about AI, the next about what matters most now:
     a big fall, a site nobody can read, stopped checks, or else who AI names most.
     seen: {falls: bigFalls(), trouble: the health of the automatic checks when it is not good, checking: the first AI check runs now}. */
  function weekSentence(d, list, seen) {
    list = list || scores(d); seen = seen || {};
    var ai = list[0], google = list[1], site = list[2], falls = seen.falls || [], parts = [];
    var aiFell = falls.find(function (f) { return f.key === 'ai'; }), others = falls.filter(function (f) { return f !== aiFell; });
    if (aiFell) parts.push(aiFell.title + '.');
    else if (ai.has) parts.push(aiSentence(ai, others.length || seen.trouble || site.none ? '' : namedToo(d)));
    else if (ai.none) parts.push('Your last AI check has no score, because Citebase cannot judge the wording of its answers.');
    else if (seen.checking) parts.push('Your first AI check is running.');
    var known = parts.length, more = [fallSentence(others, !!aiFell)];
    if (site.none) more.push('Citebase could not read your site at the last check.');
    if (seen.trouble) more.push('Automatic checks: ' + String(seen.trouble.label).replace(/[.]+$/, '') + '.');
    more = more.filter(Boolean);
    if (!more.length && known) more.push(ai.has ? namedSentence(d) : '');
    if (!ai.has && !others.length) {
      if (site.has) more.unshift('Your site health is ' + site.word.toLowerCase() + ' (' + site.value + ' of 100' + (site.pages ? ', from ' + site.pages : '') + ').');
      else if (google.has) more.unshift('You show on Google page one for ' + google.value + ' of ' + plural(google.total, 'search', 'searches') + '.');
      if (more.length && !known) more.push('You have no AI check yet.');
    }
    parts = parts.concat(more.filter(Boolean));
    return parts.length ? parts.join(' ') : 'Your first checks are not in yet. Start with the step below and your numbers will show here.';
  }
  // The day of the number the verdict opens with: the AI check, else the site check, else the Google check.
  var SAID = [['AI check', function (d) { return (last(d.snapshots || []) || {}).saved_on; }], ['Site check', function (d) { return (last(d.audits || []) || {}).date; }],
    ['Google check', function (d) { return (d.ranks || {}).saved_on; }]];
  function verdictDay(d) {
    var hit = SAID.map(function (x) { return [x[0], x[1](d)]; }).find(function (x) { return typeof x[1] === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x[1]); });
    return hit ? { what: hit[0], day: CB.days.saved(hit[1]) } : null;
  }
  function verdictNote(d, now) {
    var x = verdictDay(d), age = x ? CB.days.ago(x.day, now) : '';
    return x ? x.what + ' of ' + CB.day(x.day) + (age ? ', ' + age : '') : '';
  }

  /* ---------- the four numbers under the verdict ---------- */
  function dated(d, date) {
    var x = verdictDay(d), day = date ? CB.days.saved(date) : '';
    return day && x && day !== x.day ? 'Checked ' + CB.short(day) : '';
  }
  function notes(list) { return list.filter(Boolean).join('. '); }
  /* {key, label, value, of, move: {by, clear} or null, note, section}. of: what the number counts. A number that is not there is "–", never 0.
     seen: {actions: the saved to-dos (null: could not be read, undefined: still reading), projectWork, checking, today}. */
  function tiles(d, seen) {
    seen = seen || {};
    var list = scores(d), ai = list[0], google = list[1], site = list[2], none = '–';
    var out = [{ key: 'ai', label: ai.label, section: 'answers', value: ai.has ? (pct(ai.share) === 0.5 ? '<1' : ai.value) + '%' : ai.none || none, of: ai.has ? 'of answers' : '',
      move: ai.has && (ai.change != null || ai.word === 'First check') ? { by: ai.change, clear: ai.clear } : null,
      note: ai.has ? ai.word === 'New check' ? 'Not compared with the check before' : '' : ai.none ? 'The wording could not be judged' : seen.checking ? 'Your first AI check is running' : 'Shows after your first AI check' }];
    var turned = [google.gained ? google.gained + ' new' : '', google.lost ? google.lost + ' lost' : ''].filter(Boolean).join(', ');
    out.push({ key: 'google', label: 'On Google page one', section: 'traffic', value: google.has ? String(google.value) : none, of: google.has ? 'of the ' + plural(google.total, 'search', 'searches') + ' you track' : '', move: null,
      note: google.has ? notes([turned ? turned + ' since the check before' : '', dated(d, google.date)]) : 'Shows after your first Google position check' });
    out.push({ key: 'site', label: site.label, section: 'site', value: site.has ? String(site.value) : site.none || none, of: site.has ? 'of 100' : '',
      move: site.has && site.change != null ? { by: site.change, clear: true } : null,
      note: site.has ? notes([CB.compare.sinceText(site.since), site.pages ? 'From ' + site.pages : '', dated(d, site.date)]) : site.none ? notes([unreadSite(d).title, dated(d, unreadSite(d).date)]) : 'Shows after your first site check' });
    out.push(todoTile(d, seen));
    return out;
  }
  function todoTile(d, seen) {
    var tile = { key: 'todo', label: 'Open to-dos', section: 'todo', value: '–', of: '', move: null };
    var saved = seen.projectWork === false ? (d.todo || []).filter(function (t) { return t && t.status === 'open'; }) : Array.isArray(seen.actions) ? CB.jobs.open(seen.actions) : seen.actions;
    if (!saved) return Object.assign(tile, { note: saved === null ? 'Your to-dos could not be read' : 'Counting your to-dos' });
    var today = seen.today || CB.days.today(), late = saved.filter(function (a) { return a.due_date && a.due_date < today; }).length;
    return Object.assign(tile, { value: String(saved.length), note: late ? late + (late === 1 ? ' is late' : ' are late') : saved.length ? 'Saved and not finished yet' : 'Nothing saved to do' });
  }

  /* ---------- what changed since the check before, one sentence each ---------- */
  function turnedSentence(google) {
    var up = google.gained, down = google.lost;
    if (up && down) return plural(up, 'search', 'searches') + ' reached Google page one and ' + down + ' dropped off.';
    return plural(up || down, 'search', 'searches') + (up ? ' reached' : ' dropped off') + ' Google page one.';
  }
  // {moved: [{key, text, tone}], same: [text]}. tone: 'good' or 'bad' only for a move that chance does not explain.
  function changes(d, gsc) {
    var list = scores(d), ai = list[0], google = list[1], site = list[2], moved = [], same = [];
    function went(by) { return (by > 0 ? ' went up ' : ' went down ') + plural(Math.abs(by), 'point', 'points'); }
    function add(key, text, by, sure) { moved.push({ key: key, text: text, tone: !sure ? '' : by > 0 ? 'good' : 'bad' }); }
    if (ai.has && ai.change) add('ai', 'AI recommendations' + went(ai.change) + (ai.to === ai.value ? ', to ' + ai.to + '%.' : '. ' + ai.note) + (ai.clear ? '' : ' A move this small can be chance.'), ai.change, ai.clear);
    else if (ai.has && ai.change === 0) same.push('AI recommendations are the same as at the check before.');
    if (google.has && (google.gained || google.lost)) add('google', turnedSentence(google), -1, !!googleFall(d));
    else if (google.has && googleRows(d.ranks).some(function (r) { return r.checked_before; })) same.push('The same searches show you on Google page one.');
    if (site.has && site.change) add('site', 'Site health' + went(site.change) + ', to ' + site.value + '.', site.change, true);
    else if (site.has && site.change === 0) same.push('Site health is the same as at the check before.');
    var m = gsc && CB.searchData ? CB.searchData.prepare(gsc) : null, was = m && m.previous && m.previous.totals ? m.previous.totals.clicks : null;
    if (was && finite(m.totals.clicks)) {
      var by = m.totals.clicks - was, share = Math.abs(by) / was;
      if (share < HOME_RULES.clicksNormalShare) same.push('Google clicks are about the same as in the days before.');
      else add('clicks', 'Google clicks went ' + (by > 0 ? 'up ' : 'down ') + Math.round(share * 100) + '%.', by, share >= HOME_RULES.clicksFallShare && Math.abs(by) >= HOME_RULES.clicksFallMin);
    }
    return { moved: moved, same: same };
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

  /* ---------- the work of this project, one job each: CB.jobs puts it in order (jobs.js) ---------- */
  var POINTS = HOME_RULES.score;
  // A proof link leads to a web page or to a place in Citebase, nowhere else.
  function safeLink(url) { return /^(https?:\/\/|#\/)/.test(String(url || '')) ? url : ''; }
  // [{label, text, url}] of the service as [[label, text, link or '']].
  function proofOf(x) {
    return (Array.isArray(x && x.proof) ? x.proof : []).filter(function (p) { return p && p.label && p.text; }).slice(0, 4).map(function (p) { return [String(p.label), CB.days.spoken(p.text), safeLink(p.url)]; });
  }
  function toRecord(section, id) { return { section: section, query: 'record=' + encodeURIComponent(id) }; }
  function fallJobs(falls) {
    return (falls || []).filter(function (f) { return f.title; }).map(function (f, i) {
      return { id: 'fall-' + f.key, kind: 'alarm', score: POINTS.fall - i, title: f.title,
        why: f.text + (f.date ? ' ' + (f.dated || 'Checked') + ' ' + CB.short(CB.days.saved(f.date)) + '.' : ''), action: f.action };
    });
  }
  // trouble: what CB.settingsModels.health() says of the automatic checks. Home draws its buttons (schedule-health.js).
  function troubleJobs(trouble) {
    return !trouble ? [] : [{ id: 'schedule', kind: 'alarm', score: POINTS.trouble, title: 'Automatic checks: ' + trouble.label, why: trouble.reason || '',
      action: { label: trouble.button || 'See automatic checks', section: 'schedules' } }];
  }
  function unreadJobs(d) {
    var unread = unreadSite(d);
    return !unread ? [] : [{ id: 'site-fixes', kind: 'alarm', score: POINTS.unread, title: unread.title, why: unread.next, action: { label: 'Check my site again', run: 'checkSite' } }];
  }
  // One setup step at a time: the first open one of the first-week card (setup-card.js), so both always agree.
  var SETUP_WORDS = { website: 'Add website', questions: 'Pick questions', rivals: 'Add rivals', site: 'Check my site', ai: 'Run AI check' };
  function setupJobs(d, sources) {
    var unread = !!unreadSite(d), measured = (d.snapshots || []).length > 0;
    var steps = CB.setupCard.state(d, sources.projectWork).steps.filter(function (st) {
      return !st.done && !(st.key === 'site' && unread) && !(st.key === 'ai' && sources.checking) && !(st.key === 'rivals' && measured);
    });
    return steps.slice(0, 1).map(function (st) {
      return { id: 'setup-' + st.key, kind: 'setup', score: POINTS.setup, title: st.label, why: st.hint || '', action: Object.assign({ label: SETUP_WORDS[st.key] }, st.where) };
    });
  }
  var ALERT_SECTIONS = [[/^schedule/, 'schedules'], [/rank|position/, 'search'], [/backlink|link/, 'traffic'], [/ai|recommend|answer/, 'evidence']];
  // The alert about the same thing as a fall that already leads the page.
  var FALL_ALERTS = { ai: /^ai/, google: /^rank/, schedule: /^schedule_/ };
  function alertJobs(alerts, falls, trouble) {
    var told = (falls || []).concat(trouble ? { key: 'schedule' } : []).map(function (f) { return FALL_ALERTS[f.key]; }).filter(Boolean);
    return ((alerts && alerts.alerts) || []).filter(function (a) {
      return a && a.severity === 'high' && a.title && !told.some(function (kind) { return kind.test(String(a.kind || '')); });
    }).map(function (a, i) {
      var kind = String(a.kind || ''), match = ALERT_SECTIONS.find(function (m) { return m[0].test(kind); }), first = (a.items || [])[0];
      return { id: 'alert-' + i, kind: 'idea', score: POINTS.alert - i, title: a.title, why: CB.days.spoken(first || a.detail || 'Something moved since the last check.'),
        action: { label: 'See what changed', section: match ? match[1] : 'home', query: match && match[1] === 'evidence' ? 'view=changes' : '' } };
    });
  }
  // The worst site problem without a to-do. Site fixes holds the others.
  function siteJobs(d, sources) {
    var F = CB.siteFindings, problems = siteProblems(d);
    if (!problems.length || unreadSite(d)) return [];
    var main = F.list(Object.assign({}, d.latest_audit, { problems: problems })).find(function (f) { return !F.todoFor(f.check, sources.actions || []); });
    if (!main) return [];
    var known = focusRows(sources).find(function (x) { return x.check === main.check; });
    return [{ id: 'site-fixes', kind: 'idea', score: main.critical ? POINTS.siteCritical : main.first ? POINTS.siteFail : POINTS.siteWarn, title: main.title, why: main.fix || main.detail,
      proof: known ? proofOf(known) : main.where ? [['Where', main.where, '']] : [], check: main.check, action: { label: 'See the fix', section: 'site', query: 'problem=' + encodeURIComponent(main.check) } }];
  }
  var FOCUS = { review: 'review', overdue: 'overdue', open: 'open', opportunity: 'opportunity' };
  // queuedRecords: ids the "Needs your yes" list already holds.
  function focusRows(sources) {
    var skip = sources.queuedRecords || [];
    return ((sources.focus && sources.focus.items) || []).filter(function (x) { return x && FOCUS[x.priority] && x.title && skip.indexOf(x.record_id) < 0; });
  }
  function focusJobs(sources) {
    return focusRows(sources).map(function (x, i) {
      var mine = x.kind === 'action';
      return { id: 'focus-' + x.record_id, record: x.record_id, finding: x.finding_id, check: x.check, prompt: x.prompt_id, kind: mine ? 'todo' : 'idea', score: POINTS[FOCUS[x.priority]] - i * 0.01,
        title: x.title, why: CB.days.spoken(x.reason || x.next_step), proof: proofOf(x),
        action: mine ? Object.assign({ label: 'Open to-do' }, toRecord('todo', x.record_id))
          : x.check ? { label: 'See the fix', section: 'site', query: 'problem=' + encodeURIComponent(x.check) }
          : x.prompt_id ? { label: 'Read the answers', section: 'answers', query: 'question=' + encodeURIComponent(x.prompt_id) } : Object.assign({ label: 'See the finding' }, toRecord('evidence', x.record_id)) };
    });
  }
  // Projects without project work keep a simple to-do list in their history.
  function todoJobs(d) {
    return (d.todo || []).filter(function (t) { return t && t.status === 'open' && t.step; }).map(function (t, i) {
      return { id: 'todo-' + i, kind: 'todo', score: POINTS.open - i * 0.01, title: t.step, why: t.evidence || '', action: { label: 'Open to-do', section: 'todo' } };
    });
  }
  function isAi(message) { return /\bAI\b|recommend/i.test(message); }
  function dueJobs(d, running) {
    return (d.due || []).filter(function (message) { return !(running && isAi(message)); }).slice(0, 1).map(function (message) {
      var ai = isAi(message), last = /\d{4}-\d{2}-\d{2}/.exec(message);
      return { id: 'due', kind: 'idea', score: POINTS.due, title: ai ? 'Your next AI check is due' : 'Your next site check is due',
        why: (last ? 'The last one was on ' + CB.short(last[0]) + '. ' : '') + 'A new one shows whether your numbers moved.',
        action: ai ? { label: 'Run AI check', run: 'aiCheck' } : { label: 'Check my site', run: 'checkSite' } };
    });
  }
  // Nothing else to do: what waits for a yes, or a schedule when none runs. Offered only when every read worked.
  function lastJobs(d, sources) {
    var waiting = sources.waiting, n = waiting ? waiting.total : 0;
    if (n) {
      var first = waiting.groups[0].items[0];
      return [{ id: 'yes', kind: 'idea', score: POINTS.waiting, title: n === 1 ? '1 thing needs your yes' : n + ' things need your yes', why: waiting.groups.every(function (g) { return g.key === 'emails'; }) ? 'Every email waits for your yes, unless you turn on autopilot.' : n === 1 ? first.title + (first.where ? ' (' + first.where + ')' : '') + '.' : 'Citebase does nothing with them until you decide.', action: first.action }];
    }
    // After an AI check nothing waits for the list of rivals any more, but it is still the one step left of the setup.
    var left = CB.setupCard.state(d, sources.projectWork).steps.find(function (st) { return st.key === 'rivals' && !st.done; });
    if (left && (d.snapshots || []).length) return [{ id: 'rivals', kind: 'idea', score: POINTS.again, title: left.label, why: left.hint || '', action: Object.assign({ label: SETUP_WORDS.rivals }, left.where) }];
    if ((sources.missed || []).length || CB.setupCard.weekDone(sources).schedule) return [];
    return [{ id: 'again', kind: 'idea', score: POINTS.again, title: 'Keep a regular check schedule', why: 'A schedule checks again on its own, so changes show up here without you starting them.',
      action: { label: 'Plan checks', section: 'schedules' } }];
  }
  /* sources: what Home read (home.js load) with {projectWork, falls, trouble, checking: the first AI check runs now, running: any AI check runs now, waiting: the "Needs your yes" list, queuedRecords}.
     Returns what CB.jobs.plan() does, {next, rest, todos, ideas}, with all: every job in order. next is null when there is nothing to do. */
  function nextSteps(d, sources) {
    sources = sources || {};
    var jobs = [].concat(fallJobs(sources.falls), troubleJobs(sources.trouble), unreadJobs(d), setupJobs(d, sources), alertJobs(sources.alerts, sources.falls, sources.trouble),
      siteJobs(d, sources), sources.projectWork ? focusJobs(sources) : todoJobs(d), dueJobs(d, sources.running));
    var plan = CB.jobs.plan(jobs.length ? jobs : lastJobs(d, sources), sources.actions);
    return Object.assign(plan, { all: plan.next ? [plan.next].concat(plan.rest) : [] });
  }

  /* ---------- rivals ---------- */
  // Every brand of the last AI check, the most named first.
  function ranking(d) {
    var rv = d.rivals, brands = rv && Array.isArray(rv.brands) ? rv.brands.filter(function (b) { return b && b.name && rate(b.share); }) : [];
    return brands.slice().sort(function (a, b) { return b.share - a.share; });
  }
  function rivals(d) {
    var brands = ranking(d), shown = brands.slice(0, 4), you = brands.find(function (b) { return b.you; });
    if (!brands.length) return null;
    if (you && shown.indexOf(you) < 0) shown[shown.length - 1] = you;
    return { round: d.rivals.round, rows: shown.map(function (b) { return { name: b.name, share: b.share, you: !!b.you }; }) };
  }
  /* ---------- plain-text update for an AI assistant ---------- */
  // One score as a sentence somebody can forward: no arrows, no short forms. How it moved is said once, in changes().
  function scoreSentence(sc) {
    if (!sc.has) return sc.label + ': ' + (sc.none ? sc.none.toLowerCase() + '. ' + sc.empty : 'not measured yet.');
    if (sc.key === 'google') return 'On Google page one: ' + sc.value + ' of the ' + plural(sc.total, 'search', 'searches') + ' you track.';
    if (sc.key === 'site') return sc.label + ': ' + sc.value + ' out of 100, ' + sc.word.toLowerCase() + '.' + (sc.since ? ' ' + CB.compare.sinceText(sc.since) + '.' : '');
    return sc.label + ': in ' + sc.value + '% of answers.';
  }
  function told(job) { return job.title + (/[.?!]$/.test(job.title) ? '' : '.') + (job.why ? ' ' + job.why : ''); }
  // The same sentences as the page. plan: nextSteps(). seen: what weekSentence() takes, with gsc: the Search Console report.
  function copyText(name, d, list, plan, waiting, seen) {
    var since = changes(d, seen && seen.gsc), moved = since.moved.map(function (x) { return x.text; }).concat(since.same);
    var lines = ['Citebase update for ' + name + (latestDate(d) ? '. ' + lastChecks(d).replace(' · ', ', ') + '.' : ''), '', weekSentence(d, list, seen), ''];
    list.forEach(function (sc) { lines.push('- ' + scoreSentence(sc)); });
    if (moved.length) lines.push('', 'Since the check before:'), moved.forEach(function (x) { lines.push('- ' + x); });
    if (waiting && waiting.total) {
      lines.push('', 'Needs my yes (' + waiting.total + '):');
      waiting.groups.forEach(function (g) { g.items.forEach(function (x) { lines.push('- ' + x.title + (x.where ? ' (' + x.where + ')' : '')); }); });
    }
    if (plan && plan.next) lines.push('', 'Next step: ' + told(plan.next));
    if (plan && plan.rest.length) lines.push('', 'After that:'), plan.rest.slice(0, 3).forEach(function (x, i) { lines.push((i + 1) + '. ' + told(x)); });
    return lines.join('\n');
  }

  CB.homeData = { RULES: HOME_RULES, scores: scores, weekSentence: weekSentence, verdictNote: verdictNote, tiles: tiles, changes: changes, latestDate: latestDate, lastChecks: lastChecks, bigFalls: bigFalls, drops: drops, nextSteps: nextSteps,
    rivals: rivals, copyText: copyText, siteProblems: siteProblems };
})();
