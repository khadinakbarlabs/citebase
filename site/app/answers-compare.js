/* Compare two AI checks: what really moved on top, what stayed the same folded away. A change shows only where both
   checks asked the same way; green and red only when it is bigger than chance. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;

  function rate(v) { return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1; }
  function points(from, to) { return Math.round(to * 100) - Math.round(from * 100); }
  function toolCoverage(round, k) {
    var entry = (round.context || {})[k] || {}, by = (round.by_engine || {})[k];
    return [k, by && by.prompts, Object.keys(entry).sort().map(function (field) {
      return [field, Array.isArray(entry[field]) ? entry[field].slice().sort() : entry[field]];
    })];
  }
  function roundCoverage(round) {
    return JSON.stringify([round.prompts, (round.engines || Object.keys(round.by_engine || {})).slice().sort().map(function (k) { return toolCoverage(round, k); })]);
  }
  function share(r) { return r && r.judged !== 0 && rate(r.recommendation_share) ? r.recommendation_share : null; }
  // Bigger than chance: the likely ranges of the two checks do not touch.
  function apart(x, y) { return [x.rs_low, x.rs_high, y.rs_low, y.rs_high].every(rate) && (x.rs_low > y.rs_high || y.rs_low > x.rs_high); }

  // Why two checks cannot be compared as a whole, in a sentence; '' when they can.
  function caution(A, B) {
    if (A === B) return 'Choose two different AI checks.';
    if (A.older_metric || B.older_metric || A.metric_version !== B.metric_version) return 'These checks were counted in different ways, so their numbers stand side by side without a change.';
    if (!CB.compare.sameCounting(A, B)) return 'These checks did not read the same part of the answers, in full or only the start. Their recommendation rates are not compared.';
    if (A.judged === 0 || B.judged === 0) return 'Citebase cannot judge the wording of ' + (A.judged === B.judged ? 'these answers' : 'the answers in ' + CB.roundName(A.judged === 0 ? A : B)) + ', so there is no score to compare.';
    if (roundCoverage(A) !== roundCoverage(B)) return 'These checks asked different questions or AI tools, so the totals are not compared. A change shows only for an AI tool that was asked the same way in both.';
    return '';
  }
  // One row per measure: {tool, what, from, to, by, clear}. by is null where the two are not alike.
  function rows(A, B, tools) {
    var method = A !== B && !A.older_metric && !B.older_metric && A.metric_version === B.metric_version, out = [];
    function add(name, a, b, same, counting) {
      var x = share(a), y = share(b), n = a && a.mentioned_rate, m = b && b.mentioned_rate;
      out.push({ tool: name, what: 'Recommended', from: x, to: y, by: method && same && counting && x != null && y != null ? points(x, y) : null, clear: x != null && y != null && apart(a, b) });
      if (rate(n) || rate(m)) out.push({ tool: name, what: 'Named', from: rate(n) ? n : null, to: rate(m) ? m : null, by: method && same && rate(n) && rate(m) ? points(n, m) : null, clear: false });
    }
    add('All AI tools', A, B, roundCoverage(A) === roundCoverage(B), CB.compare.sameCounting(A, B));
    tools.forEach(function (k) {
      var a = (A.by_engine || {})[k], b = (B.by_engine || {})[k];
      if (a || b) add(CB.engine(k), a, b, JSON.stringify(toolCoverage(A, k)) === JSON.stringify(toolCoverage(B, k)), CB.compare.sameReading(a, b));
    });
    return out;
  }
  function table(list, A, B) {
    return h('div', { class: 'pa-scroll' }, h('table', { class: 'p-table' }, h('thead', {}, h('tr', {}, ['AI tool', 'Before', 'After', 'Change'].map(function (t, i) { return h('th', { scope: 'col', class: i ? 'is-number' : null, text: t }); }))),
      h('tbody', {}, list.map(function (r) {
        return h('tr', {}, h('th', { scope: 'row', text: r.tool + ', ' + r.what.toLowerCase() }), h('td', { class: 'is-number', text: CB.pct(r.from) }), h('td', { class: 'is-number', text: CB.pct(r.to) }),
          h('td', { class: 'is-number' }, r.by == null ? h('span', { class: 'p-change', text: A === B ? '–' : 'Not alike' }) : CB.competitorsPage.move(r.by, r.clear)));
      }))));
  }

  // null when there is nothing to compare: fewer than two checks, or only zeros.
  function body(d, tools) {
    var P = CB.parts, snaps = d.snapshots || [], any = snaps.some(function (x) {
      return [x].concat(Object.keys(x.by_engine || {}).map(function (k) { return x.by_engine[k]; })).some(function (r) { return r && (r.recommendation_share > 0 || r.mentioned_rate > 0); });
    });
    if (snaps.length < 2 || !any) return null;
    function select(label, at) {
      return h('select', { class: 'p-field', 'aria-label': label, onchange: draw }, snaps.map(function (x, i) {
        return h('option', { value: String(i), selected: i === at, text: x.snapshot === 'baseline' ? 'Starting point (' + CB.short(CB.days.saved(x.saved_on)) + ')' : CB.roundName(x) });
      }));
    }
    var a = select('First AI check', snaps.length - 2), b = select('Second AI check', snaps.length - 1), out = h('div', { class: 'p-more-body' });
    function draw() {
      var A = snaps[+a.value], B = snaps[+b.value], warn = caution(A, B), parts = CB.answersModels.splitMoves(rows(A, B, tools), function (r) { return r.by; }, function (r) { return r.clear; });
      CB.clear(out);
      if (warn) out.appendChild(h('p', { class: 'p-text', text: warn }));
      if (A === B) return;
      if (parts.moved.length) out.append(table(parts.moved, A, B), h('p', { class: 'p-note', text: 'Changes in points. A grey one can be chance.' }));
      else if (!warn) out.appendChild(h('p', { class: 'p-text', text: 'Nothing moved between these two checks.' }));
      if (parts.same.length) {
        var same = h('details', { class: 'p-more' }, h('summary', { class: 'p-more-top', text: P.plural(parts.same.length, 'number', 'numbers') + ' without a change' }), h('div', { class: 'p-more-body' }, table(parts.same, A, B)));
        out.appendChild(same);
      }
      if (CB.hasProjectWork) out.appendChild(P.button('See the questions behind it', CB.nav.href(d.project, 'evidence', 'view=changes'), { look: 'text' }));
    }
    draw();
    return h('div', {}, h('div', { class: 'pa-pickers' }, a, h('span', { class: 'p-note', text: 'and' }), b), out);
  }

  CB.answersCompare = { body: body, rows: rows, caution: caution };
})();
