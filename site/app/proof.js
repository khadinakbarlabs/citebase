/* Proof of results: dated change markers for trend charts and the brand leaderboard.
   Everything here is derived from data the dashboard already loads; nothing is saved. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var h = CB.h;

  function time(value) {
    var t = Date.parse(String(value || '').slice(0, 10) + 'T00:00:00Z');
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
      var item = { date: String(date).slice(0, 10), t: t, text: String(text).trim() };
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
  function changeList(placed, vals, fmt, delta) {
    if (!placed.length) return null;
    return h('div', { class: 'proof-list' },
      h('p', { class: 'proof-head', text: 'Changes on this chart' }),
      h('ol', {}, placed.map(function (m) {
        var tone = '';
        if (m.where === 'chart' && vals[m.gap] != null && vals[m.gap + 1] != null) {
          var dlt = delta(vals[m.gap + 1] - vals[m.gap]);
          tone = !Math.round(dlt) ? ' flat' : dlt > 0 ? ' up' : ' down';
        }
        return h('li', { class: 'proof-item' + (m.where === 'chart' ? '' : ' off') },
          h('span', { class: 'proof-num', text: m.where === 'chart' ? String(m.n) : '·' }),
          h('span', { class: 'proof-what' }, h('b', { text: m.text }), h('small', { text: label(m.date) })),
          proofEffect(tone, effect(m, vals, fmt, placed)));
      })),
      h('details', { class: 'proof-why' }, h('summary', { text: 'Is this proof?' }),
        h('p', { class: 'proof-note', text: 'A line moving after a change does not prove the change caused it. Other changes and normal swings also move it.' })));
  }

  /* ---------- brand leaderboard ---------- */
  function leaderboard(rv, pct, arrow) {
    var brands = (rv.brands || []).slice().sort(function (a, b) { return b.share - a.share || (a.you ? -1 : 1); });
    var top = Math.max.apply(null, brands.map(function (b) { return b.share; }).concat([1e-9]));
    var meAt = brands.findIndex(function (b) { return b.you; }), me = brands[meAt];
    var head = me ? h('p', { class: 'board-head' },
      h('b', { text: '#' + (meAt + 1) }), ' of ' + brands.length + ' brands · ',
      h('b', { text: pct(me.share) }), ' of buying answers name you',
      me.before != null ? h('span', {}, ' · ', arrow((me.share - me.before) * 100, ' pts'), ' since the check before') : null) : null;
    var rows = brands.map(function (b, i) {
      var bar = h('span', { class: 'board-bar' + (b.you ? ' you' : '') }); bar.style.width = Math.max(2, b.share / top * 100) + '%';
      return h('tr', { class: b.you ? 'is-you' : null },
        h('td', { class: 'board-rank', text: '#' + (i + 1) }),
        h('th', { scope: 'row', class: 'board-name' }, h('span', { text: b.name }), b.you ? h('span', { class: 'you-tag', text: 'You' }) : null),
        h('td', { class: 'board-share' }, h('span', { class: 'board-track' }, bar), h('span', { class: 'board-val', text: pct(b.share) })),
        h('td', { class: 'n', text: String(b.answers) }),
        h('td', { class: 'n' }, b.before == null ? h('span', { class: 'flat', text: '–' }) : arrow((b.share - b.before) * 100, ' pts')));
    });
    var table = h('div', { class: 'scroll' }, h('table', { class: 'board' },
      h('thead', {}, h('tr', {}, ['Rank', 'Brand', 'Named in answers', 'Answers', 'Named, since last check'].map(function (t, i) {
        return h('th', { scope: 'col', class: i >= 3 ? 'n' : null, text: t });
      }))),
      h('tbody', {}, rows)));
    return h('div', { class: 'leaderboard' }, head, table);
  }

  CB.proof = { time: time, doneDate: doneDate, changes: changes, place: place, chartMarks: chartMarks, changeList: changeList, leaderboard: leaderboard };
})();
