/* Proof of results: dated change markers for trend charts, and your place among the brands.
   Everything here is derived from data the dashboard already loads; nothing is saved. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var h = CB.h;

  function time(value) {
    var t = Date.parse(CB.days.local(value).slice(0, 10) + 'T00:00:00Z');
    return Number.isFinite(t) ? t : null;
  }
  function label(value) {
    var t = time(value);
    return t == null ? '' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }

  // Day an action was marked done: the first save of its latest unbroken run of "done" versions.
  function doneDate(action) {
    if (!action || action.status !== 'done') return null;
    var versions = (action.history || []).concat([action]), when = null;
    for (var i = versions.length - 1; i >= 0 && versions[i] && versions[i].status === 'done'; i--) {
      when = versions[i].updated_at || versions[i].updated || when;
    }
    return when;
  }

  function words(text) {
    return new Set(String(text || '').toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean));
  }
  // Same-day entries that share most of their words describe one change (a logged change and its finished to-do).
  function sameChange(a, b) {
    if (a.t !== b.t) return false;
    var x = words(a.text), y = words(b.text), shared = 0;
    x.forEach(function (w) { if (y.has(w)) shared++; });
    return shared / (x.size + y.size - shared || 1) >= 0.5;
  }

  // Every dated change we know about: logged changes, finished to-dos and finished actions.
  // Logged wording wins; the same text, or a near-copy on the same day, counts once.
  function changes(d, actions) {
    var seen = new Set(), out = [];
    function add(date, text) {
      var t = time(date), key = String(text || '').trim().toLowerCase();
      if (t == null || !key || seen.has(key)) return;
      var item = { date: CB.days.local(date).slice(0, 10), t: t, text: String(text).trim() };
      if (out.some(function (o) { return sameChange(o, item); })) return;
      seen.add(key);
      out.push(item);
    }
    ((d && d.experiments) || []).forEach(function (e) { add(e.date, e.action); });
    ((d && d.todo) || []).forEach(function (t) { if (t.status === 'done') add(t.updated, t.step); });
    (actions || []).forEach(function (a) { add(doneDate(a), a.title); });
    return out.sort(function (a, b) { return a.t - b.t; });
  }

  // Place each change between the saved rounds (dates in round order). gap = index of the round before the change.
  // A change before the first round is "before"; one on or after the last round waits for the next round.
  function place(list, dates) {
    var stamps = dates.map(time);
    return list.map(function (c, i) {
      var item = Object.assign({ n: i + 1 }, c), last = stamps.length - 1;
      if (last < 0 || stamps[0] == null || c.t < stamps[0]) return Object.assign(item, { where: 'before' });
      if (c.t >= stamps[last]) return Object.assign(item, { where: 'pending' });
      for (var g = 0; g < last; g++) {
        if (c.t >= stamps[g] && c.t < stamps[g + 1]) {
          return Object.assign(item, { where: 'chart', gap: g, at: g + (c.t - stamps[g]) / ((stamps[g + 1] - stamps[g]) || 1) });
        }
      }
      return Object.assign(item, { where: 'pending' });
    });
  }

  function chartMarks(placed) {
    return placed.filter(function (m) { return m.where === 'chart'; }).map(function (m) {
      return { at: m.at, n: m.n, title: 'Change ' + m.n + ', ' + label(m.date) + ': ' + m.text, tipTitle: 'Change logged ' + label(m.date), tip: [m.text] };
    });
  }

  // What the line did across the gap a change sits in. Not a claim that the change caused it.
  function effect(m, vals, fmt, placed) {
    if (m.where === 'before') return 'Before tracking started';
    if (m.where === 'pending') return 'Waiting for the next check';
    var a = vals[m.gap], b = vals[m.gap + 1];
    if (a == null || b == null) return 'No reading on one side of this change';
    var shared = placed.filter(function (o) { return o.where === 'chart' && o.gap === m.gap && o !== m; }).length;
    return fmt(a) + ' → ' + fmt(b) + ' by the next check' + (shared ? ' (' + shared + ' other change' + (shared > 1 ? 's' : '') + ' in the same gap)' : '');
  }
  // Every change with what the line did by the next check. The numbers are the ones on the chart.
  // latest: the comparison of the last two checks as the other pages show it (compare.js since), for the last gap only.
  // Green and red need a move bigger than chance, which only that comparison can tell.
  // breaks: the checks from which the score is counted another way; the line on both sides of one is not one line.
  function changeList(placed, vals, fmt, latest, breaks) {
    if (!placed.length) return null;
    var items = h('ol', { class: 'p-rows' }, placed.map(function (m) {
      var tone = '', pair = vals, told = latest && m.gap === vals.length - 2,
        apart = !told && m.where === 'chart' && (breaks || []).indexOf(m.gap + 1) >= 0;
      if (m.where === 'chart' && vals[m.gap] != null && vals[m.gap + 1] != null) {
        tone = '';
        if (told) {
          pair = vals.slice(0, -2).concat([latest.from == null ? null : latest.from / 100, latest.to == null ? null : latest.to / 100]);
          if (latest.clear) tone = latest.change > 0 ? ' is-good' : ' is-bad';
        }
      }
      return h('li', { class: 'p-row proof-item' }, h('span', { class: 'p-note', text: (m.where === 'chart' ? m.n + '. ' : '') + label(m.date) }), h('span', { text: m.text }),
        h('span', { class: 'p-change proof-effect' + (apart ? '' : tone), text: apart ? 'Counted another way by the next check' : effect(m, pair, fmt, placed) }));
    }));
    return h('div', { class: 'pa-changes' }, items,
      h('p', { class: 'p-note proof-note', text: 'A line that moves after a change does not prove that the change caused it. Other changes and normal swings also move it.' }));
  }

  /* ---------- small pure helpers the pages draw from ---------- */
  // Your place now and at the check before, on the AI tools both checks asked. delta > 0: you moved up.
  // null when there is no check before, or any brand has no earlier number.
  function placeShift(rv) {
    var spot = CB.compare.place(rv);
    if (!spot) return null;
    if (spot.told) return spot.before == null || spot.now == null ? null : { rank: spot.rank, before: spot.before, delta: spot.before - spot.now };
    if (!spot.brands.every(function (b) { return Number.isFinite(b.before); })) return null;
    var then = spot.brands.slice().sort(function (a, b) { return b.before - a.before || (a.you ? -1 : b.you ? 1 : 0); });
    var before = then.findIndex(function (b) { return b.you; }) + 1;
    return { rank: spot.rank, before: before, delta: before - spot.rank };
  }
  // Squares for "3 of 3 answers recommended you": at most `max` squares, filled in proportion.
  function squares(done, total, max) {
    var n = Math.min(Math.max(0, Math.round(total) || 0), max || 5);
    if (!n) return [];
    var filled = total > n ? Math.round(done / total * n) : Math.min(n, Math.max(0, Math.round(done) || 0));
    var out = [];
    for (var i = 0; i < n; i++) out.push(i < filled);
    return out;
  }
  // Parts of one stacked bar. Zero-size parts are left out; the shares add up to 100.
  function stackParts(parts) {
    var sum = parts.reduce(function (n, p) { return n + (p.count > 0 ? p.count : 0); }, 0);
    if (!sum) return [];
    return parts.filter(function (p) { return p.count > 0; }).map(function (p) {
      return { key: p.key, count: p.count, pct: p.count / sum * 100 };
    });
  }

  /* ---------- for the pages drawn the earlier way (answers-classic.js) ---------- */
  // On screen only the numbers; the rest stays for screen readers and a hover tip.
  function effectShort(text) {
    var cut = text.indexOf(' by the next check');
    return cut > 0 ? text.slice(0, cut) : text;
  }
  function proofEffect(tone, text) {
    var short = effectShort(text);
    if (short === text) return h('span', { class: 'proof-effect' + tone, text: text });
    return h('span', { class: 'proof-effect' + tone, title: text }, short, h('span', { class: 'sr-only', text: text.slice(short.length) }));
  }
  // The same list as changeList, as one "5 changes" row until it is opened; the numbered marks on the chart stay as they were.
  function changeFold(placed, vals, fmt, latest, breaks) {
    if (!placed.length) return null;
    var items = h('ol', {}, placed.map(function (m) {
      var tone = '', pair = vals, told = latest && m.gap === vals.length - 2,
        apart = !told && m.where === 'chart' && (breaks || []).indexOf(m.gap + 1) >= 0;
      if (m.where === 'chart' && vals[m.gap] != null && vals[m.gap + 1] != null) {
        tone = ' flat';
        if (told) {
          pair = vals.slice(0, -2).concat([latest.from == null ? null : latest.from / 100, latest.to == null ? null : latest.to / 100]);
          if (latest.clear) tone = latest.change > 0 ? ' up' : ' down';
        }
      }
      return h('li', { class: 'proof-item' + (m.where === 'chart' ? '' : ' off') },
        h('span', { class: 'proof-num', text: m.where === 'chart' ? String(m.n) : '·' }),
        h('span', { class: 'proof-what' }, h('b', { text: m.text }), h('small', { text: label(m.date) })),
        proofEffect(apart ? '' : tone, apart ? 'Counted another way by the next check' : effect(m, pair, fmt, placed)));
    }));
    return h('div', { class: 'proof-list' },
      h('details', { class: 'proof-all' },
        h('summary', {}, h('span', { text: placed.length + (placed.length === 1 ? ' change' : ' changes') }), h('span', { class: 'sr-only', text: ' on this chart. Open to read them.' })),
        items),
      h('details', { class: 'proof-why' }, h('summary', { text: 'Is this proof?' }),
        h('p', { class: 'proof-note', text: 'A line moving after a change does not prove the change caused it. Other changes and normal swings also move it.' })));
  }
  // Where a number sits on a 1..of scale, as 0..100 (1 = left end). Out-of-range values stick to the ends.
  function scalePos(value, of) {
    var n = Math.max(2, Math.round(of || 5));
    if (!Number.isFinite(value)) return null;
    return Math.round((Math.min(n, Math.max(1, value)) - 1) / (n - 1) * 10000) / 100;
  }
  // The brands as a table, for a list of brands without you in it (the table with your place is in answers-page.js).
  function leaderboard(rv, pct, arrow) {
    var spot = CB.compare.place(rv), brands = spot ? spot.brands : (rv.brands || []);
    var me = spot && brands.find(function (b) { return b.you; });
    function moved(b) { var n = CB.compare.shareMove(b); return n == null ? null : arrow(n, ' pts'); }
    var head = me ? h('p', { class: 'board-head' },
      h('b', { text: '#' + spot.rank }), ' of ' + spot.of + ' brands · ',
      h('b', { text: pct(me.share) }), ' of buying answers name you',
      me.before != null ? h('span', {}, ' · ', moved(me), ' since the check before') : null) : null;
    var rows = brands.map(function (b, i) {
      var bar = h('span', { class: 'board-bar' + (b.you ? ' you' : '') }); bar.style.width = CB.compare.barWidth(b.share);
      return h('tr', { class: b.you ? 'is-you' : null },
        h('td', { class: 'board-rank', text: '#' + (spot ? spot.rankOf(b, i) : b.rank || i + 1) }),
        h('th', { scope: 'row', class: 'board-name' }, h('span', { text: b.name }), b.you ? h('span', { class: 'you-tag', text: 'You' }) : null),
        h('td', { class: 'board-share' }, h('span', { class: 'board-track' }, bar), h('span', { class: 'board-val', text: pct(b.share) })),
        h('td', { class: 'n', text: String(b.answers) }),
        h('td', { class: 'n' }, moved(b) || h('span', { class: 'flat', text: '–' })));
    });
    var table = h('div', { class: 'scroll' }, h('table', { class: 'board' },
      h('thead', {}, h('tr', {}, ['Rank', 'Brand', 'Named in answers', 'Answers', 'Named, since last check'].map(function (t, i) {
        return h('th', { scope: 'col', class: i >= 3 ? 'n' : null, text: t });
      }))),
      h('tbody', {}, rows)));
    return h('div', { class: 'leaderboard' }, head, table);
  }

  CB.proof = { time: time, doneDate: doneDate, changes: changes, place: place, chartMarks: chartMarks, changeList: changeList,
    placeShift: placeShift, squares: squares, stackParts: stackParts, changeFold: changeFold, scalePos: scalePos, leaderboard: leaderboard };
})();
