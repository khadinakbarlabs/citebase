/* Full view numbers (wave C5): the projects table, the cross-project inbox and the "compare with a rival" model.
   Built only from data the dashboard already loads (the projects list, each project's saved history and the same
   "Needs your yes" queue Home uses). No DOM here, so tests can run it in Node. A number that is not loaded or not
   saved is null: the screen shows a dash, never a made-up value. Nothing here approves, sends or publishes. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  var RULES = {
    suggestFrom: 3,     // the Full view is suggested once when the account has this many projects
    loadAtOnce: 4,      // projects read at the same time
    cacheMs: 60000      // how long a read project stays fresh before the inbox asks again
  };
  var SORTS = ['name', 'ai', 'change', 'place', 'health', 'waiting', 'last'];

  function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
  function rate(v) { return finite(v) && v >= 0 && v <= 1; }
  function list(v) { return Array.isArray(v) ? v : []; }
  function hostOf(url) { return String(url || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, ''); }
  function ordinal(n) {
    var rest = n % 100, one = n % 10;
    return n + (rest >= 11 && rest <= 13 ? 'th' : one === 1 ? 'st' : one === 2 ? 'nd' : one === 3 ? 'rd' : 'th');
  }
  function stamp(v) { return /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? CB.days.saved(v).slice(0, 10) : null; }

  /* ---------- one table row ---------- */
  function brandsOf(d) {
    var rv = d && d.rivals;
    return list(rv && rv.brands).filter(function (b) { return b && b.name && rate(b.share); });
  }
  // Your place when AI tools name brands: 1 is the most named. Only when your brand and one other are in the data.
  function place(d) {
    var spot = CB.compare.place(d && d.rivals);
    return spot ? { rank: spot.rank, total: spot.of, text: ordinal(spot.rank) + ' of ' + spot.of } : null;
  }
  function ai(d) {
    var HD = CB.homeData, sc = HD && d ? HD.scores(d)[0] : null;
    return sc && sc.has ? { value: sc.value, change: finite(sc.change) ? sc.change : null, clear: !!sc.clear } : null;
  }
  // Why a saved AI check has no number, in two words ('' when it has one or there is no check).
  function aiNone(d) { var sc = CB.homeData && d ? CB.homeData.scores(d)[0] : null; return (sc && sc.none) || ''; }
  function health(p, d) {
    if (finite(p && p.health_score) && p.health_score >= 0 && p.health_score <= 100) return p.health_score;
    var HD = CB.homeData, sc = HD && d ? HD.scores(d)[2] : null;
    return sc && sc.has ? sc.value : null;
  }
  // Pages behind the site score, so 100 from one page never looks like 100 from thirty.
  function pages(p, d) {
    if (finite(p && p.pages_checked)) return p.pages_checked;
    var audits = (d && d.audits) || [], cur = audits[audits.length - 1];
    return cur && finite(cur.pages_checked) ? cur.pages_checked : null;
  }
  function lastCheck(p, d) {
    var dates = [p && p.last_round_saved, p && p.last_site_check, d && CB.homeData ? CB.homeData.latestDate(d) : null].map(stamp).filter(Boolean).sort();
    return dates.length ? dates[dates.length - 1] : null;
  }
  // p: the project's row in the projects list. d: its saved history, q: its queue (home-queue.js), both null until read.
  function row(p, d, q) {
    return { slug: p.project, name: p.label || p.brand || p.project, site: hostOf(p.site) || p.project, loaded: !!d,
      ai: ai(d), aiNone: aiNone(d), fell: !!(d && CB.homeData) && CB.homeData.bigFalls(d).length > 0, dropped: !!(d && CB.homeData) && CB.homeData.drops(d).length > 0, place: d ? place(d) : null, health: health(p, d), pages: pages(p, d), waiting: q ? q.total : null, last: lastCheck(p, d) };
  }

  /* ---------- sort, search, filter ---------- */
  function sortValue(r, key) {
    switch (key) {
      case 'name': return r.name.toLowerCase();
      case 'ai': return r.ai ? r.ai.value : null;
      case 'change': return r.ai && finite(r.ai.change) ? r.ai.change : null;
      case 'place': return r.place ? r.place.rank : null;
      case 'health': return r.health;
      case 'waiting': return r.waiting;
      case 'last': return r.last;
      default: return null;
    }
  }
  // dir: 1 ascending, -1 descending. A missing value always goes last, whichever way the column is sorted.
  function sort(rows, key, dir) {
    var d = dir === -1 ? -1 : 1, k = SORTS.indexOf(key) >= 0 ? key : 'name';
    return rows.slice().sort(function (a, b) {
      var x = sortValue(a, k), y = sortValue(b, k);
      if (x == null && y == null) return a.name.localeCompare(b.name);
      if (x == null) return 1;
      if (y == null) return -1;
      var c = x < y ? -1 : x > y ? 1 : 0;
      return c * d || a.name.localeCompare(b.name);
    });
  }
  function search(rows, term) {
    var t = String(term || '').trim().toLowerCase();
    return t ? rows.filter(function (r) { return [r.name, r.slug, r.site].join(' ').toLowerCase().indexOf(t) >= 0; }) : rows.slice();
  }
  var FILTERS = {
    all: function () { return true; },
    needs: function (r) { return r.waiting > 0; },
    drop: function (r) { return !!r.ai && r.ai.clear && r.ai.change < 0; }
  };
  function filter(rows, kind) { return rows.filter(FILTERS[kind] || FILTERS.all); }
  function summary(rows) {
    var known = rows.filter(function (r) { return r.waiting != null; });
    return { projects: rows.length, loaded: rows.filter(function (r) { return r.loaded; }).length,
      needing: filter(rows, 'needs').length, things: known.reduce(function (n, r) { return n + r.waiting; }, 0),
      dropping: filter(rows, 'drop').length, queuesKnown: known.length };
  }
  // The summary as plain words: only what is above zero. unread: projects whose details could not be read, so a number
  // may be too low and says "At least".
  function line(sum, unread) {
    function some(n, partly) { return partly ? 'At least ' + n : String(n); }
    var parts = [];
    if (sum.queuesKnown && sum.things) parts.push(some(sum.things, sum.queuesKnown < sum.projects) + ' waiting for your yes in ' + sum.needing + (sum.needing === 1 ? ' project' : ' projects'));
    if (sum.loaded && sum.dropping) parts.push(some(sum.dropping, unread) + ' dropping since the last check');
    return parts;
  }

  /* ---------- the cross-project inbox ---------- */
  // entries: [{slug, name, site, queue, failed}]. queue is home-queue.js's {groups, total}. null while it is not read.
  function inbox(entries) {
    var projects = [], failed = [], waiting = 0;
    list(entries).forEach(function (e) {
      if (!e) return;
      if (e.failed) { failed.push({ slug: e.slug, name: e.name }); return; }
      if (!e.queue) { waiting++; return; }
      if (!e.queue.total) return;
      projects.push({ slug: e.slug, name: e.name, site: e.site || '', count: e.queue.total,
        groups: e.queue.groups.map(function (g) { return { key: g.key, label: g.label, icon: g.icon, count: g.count, items: g.items.map(function (i) { return Object.assign({}, i, { strong: false }); }) }; }) });
    });
    projects.sort(function (a, b) { return b.count - a.count || a.name.localeCompare(b.name); });
    var kinds = { emails: 0, fixes: 0, connections: 0 };
    projects.forEach(function (p) { p.groups.forEach(function (g) { kinds[g.key] = (kinds[g.key] || 0) + g.count; }); });
    return { projects: projects, total: projects.reduce(function (n, p) { return n + p.count; }, 0), kinds: kinds, failed: failed, loading: waiting };
  }
  // Keep only one kind of item (emails, fixes or connections). 'all' keeps everything.
  function inboxFilter(model, kind) {
    if (!kind || kind === 'all') return model;
    var projects = model.projects.map(function (p) {
      var groups = p.groups.filter(function (g) { return g.key === kind; });
      return Object.assign({}, p, { groups: groups, count: groups.reduce(function (n, g) { return n + g.count; }, 0) });
    }).filter(function (p) { return p.count; });
    return Object.assign({}, model, { projects: projects, total: projects.reduce(function (n, p) { return n + p.count; }, 0) });
  }

  /* ---------- compare with one rival ---------- */
  function rivalNames(d) {
    return brandsOf(d).filter(function (b) { return !b.you; }).sort(function (a, b) { return b.share - a.share; }).map(function (b) { return b.name; });
  }
  function side(b, hadBefore) {
    var before = hadBefore && rate(b.before) ? b.before : null;
    return { name: b.name, share: b.share, pct: Math.round(b.share * 100), answers: finite(b.answers) ? b.answers : null,
      before: before, change: before == null ? null : CB.compare.shareMove(b) };
  }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n) + ' pts'; }
  // You against one named rival, from the latest saved AI check. Their share per AI tool is not saved, so there is none here.
  function compare(d, name) {
    var brands = brandsOf(d), me = brands.find(function (b) { return b.you; });
    var them = brands.find(function (b) { return !b.you && String(b.name).toLowerCase() === String(name || '').toLowerCase(); });
    if (!me || !them) return null;
    var rv = d.rivals, had = !!rv.previous_round;
    var a = side(me, had), b = side(them, had), gap = a.pct - b.pct;
    var state = gap > 0 ? 'ahead' : gap < 0 ? 'behind' : 'level';
    var text = state === 'level' ? 'You and ' + b.name + ' are level at ' + a.pct + '%.'
      : state === 'ahead' ? 'You are ahead of ' + b.name + ' by ' + gap + ' ' + (gap === 1 ? 'point' : 'points') + '.'
      : b.name + ' is ahead of you by ' + (-gap) + ' ' + (gap === -1 ? 'point' : 'points') + '.';
    var since = a.change == null || b.change == null ? ''
      : 'Since the check before: you ' + signed(a.change) + ', ' + b.name + ' ' + signed(b.change) + '.';
    return { you: a, rival: b, gap: gap, state: state, text: text, since: since, round: rv.round || '', previous: rv.previous_round || '',
      total: finite(rv.answers) ? rv.answers : null };
  }

  /* ---------- the view switch ---------- */
  // Suggested once: 3 or more projects, still on the Simple view, and not answered before.
  function suggest(count, prefs) {
    prefs = prefs || {};
    return count >= RULES.suggestFrom && prefs.view !== 'full' && prefs.viewAsked !== true;
  }

  /* ---------- reading many projects without flooding the account ---------- */
  // Runs worker(item) for every item, at most `limit` at a time. Always resolves: each result is {item, ok, value|error}.
  // onEach(result, index) fires as soon as one finishes, so a table can fill in row by row.
  function pool(items, limit, worker, onEach) {
    var out = new Array(items.length), next = 0, running = 0;
    return new Promise(function (resolve) {
      if (!items.length) { resolve(out); return; }
      function fill() {
        while (running < limit && next < items.length) start(next++);
        if (!running && next >= items.length) resolve(out);
      }
      function start(i) {
        running++;
        var done = function (result) {
          out[i] = result; running--;
          if (onEach) { try { onEach(result, i); } catch (_) { /* a drawing error must not stop the reads */ } }
          fill();
        };
        var run;
        try { run = Promise.resolve(worker(items[i])); } catch (e) { run = Promise.reject(e); }
        run.then(function (value) { done({ item: items[i], ok: true, value: value }); }, function (error) { done({ item: items[i], ok: false, error: error }); });
      }
      fill();
    });
  }

  CB.fullData = { RULES: RULES, SORTS: SORTS, place: place, row: row, sort: sort, search: search, filter: filter, summary: summary, line: line,
    inbox: inbox, inboxFilter: inboxFilter, rivalNames: rivalNames, compare: compare, suggest: suggest, pool: pool, ordinal: ordinal };
})();
