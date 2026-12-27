/* AI answers over time: one line for you in the accent colour, grey ones for the rivals named most, on a scale that starts
   at 0 and ends at the next fifth above the highest number, with the same numbers as a table. Below it the changes you made between two checks (proof.js). Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var METRICS = [['recommendation_share', 'Recommended'], ['mentioned_rate', 'Named'], ['cited_rate', 'Linked']];
  var SAYS = { recommendation_share: 'How often answers to buying questions recommend you.', mentioned_rate: 'How often answers to buying questions name you.', cited_rate: 'How often answers to buying questions link to your website.' };
  var NARROW = 600, CHART_HEIGHT = 240;

  function measured(v) { return typeof v === 'number' && Number.isFinite(v); }
  function rate(v) { return measured(v) && v >= 0 && v <= 1; }
  function saved(round) { return CB.day(CB.days.saved(round.saved_on)); }
  // The move between the last two of these checks, when they are the two the other pages compare. null otherwise.
  function latestMove(snaps) {
    var moved = CB.compare.since(snaps), end = snaps.length - 1;
    return moved && moved.now === snaps[end] && moved.before === snaps[end - 1] ? moved : null;
  }
  function read(metric, round, record) {
    if (!record || record.prompts === 0 || (metric === 'recommendation_share' && (round.older_metric || record.judged === 0)) || !rate(record[metric])) return null;
    return record[metric];
  }
  // A line per brand from the service (rivals.trend), on the checks shown. null when a check is missing in it: an older service.
  function brandLines(d, snaps) {
    var trend = d.rivals && d.rivals.trend;
    if (!Array.isArray(trend)) return null;
    var by = snaps.map(function (s) { return trend.find(function (t) { return t.round === s.snapshot; }); });
    if (by.some(function (t) { return !t; })) return null;
    var last = by[by.length - 1], names = Object.keys(last.rivals || {});
    return [{ name: 'You', cls: 'is-you', vals: by.map(function (t) { return rate(t.you) ? t.you : null; }) }].concat(names.map(function (n) {
      return { name: n, cls: 'is-rival', vals: by.map(function (t) { return t.rivals && rate(t.rivals[n]) ? t.rivals[n] : null; }) };
    }));
  }
  // The lines of the chart. tool: the key of one AI tool, or null for all of them.
  function lines(d, metric, tool) {
    var snaps = d.snapshots || [], brands = metric === 'mentioned_rate' && !tool ? brandLines(d, snaps) : null;
    return brands || [{ name: tool ? CB.engine(tool) : 'You', cls: 'is-you', vals: snaps.map(function (x) { return read(metric, x, tool ? x.by_engine && x.by_engine[tool] : x); }) }];
  }
  // The end of the scale: the next fifth above everything drawn, so a small share is not a line on the floor.
  function scaleOf(values) { var most = Math.max.apply(null, values.concat(0)); return Math.min(1, Math.ceil(Math.round(most * 1000) / 200) / 5 || 1); }
  function short(name, most) { return name.length > most ? name.slice(0, most - 1).trim() + '…' : name; }

  // view: {metric}. tool() gives the AI tool chosen on the page; actions() the finished to-dos. Returns {node, draw}.
  function card(d, view, tool, actions) {
    var P = CB.parts, host = h('div', { class: 'pa-trend' }), changes = h('div', {}), asTable = false;
    var pick = h('select', { class: 'p-field', 'aria-label': 'What the chart shows', onchange: function () { view.metric = pick.value; draw(); } },
      METRICS.map(function (m) { return h('option', { value: m[0], selected: m[0] === view.metric, text: m[1] }); }));
    var flip = P.button('Show as table', function () { asTable = !asTable; flip.textContent = asTable ? 'Show as chart' : 'Show as table'; draw(); }, { look: 'text' });
    var node = P.card({ title: 'Over time', action: pick }, host);

    function draw() {
      var snaps = d.snapshots || [], metric = view.metric, engine = tool(), recommendation = metric === 'recommendation_share', series = lines(d, metric, engine), only = engine ? [engine] : null;
      var name = METRICS.find(function (m) { return m[0] === metric; })[1], notes = [SAYS[metric] + (engine ? ' Only ' + CB.engine(engine) + '.' : '')];
      var breaks = recommendation ? snaps.map(function (x, i) { return i; }).filter(function (i) { return i && !CB.compare.sameCounting(snaps[i - 1], snaps[i], only); }) : [];
      var placed = CB.proof.place(CB.proof.changes(d, actions()), snaps.map(function (x) { return x.saved_on; })), marks = CB.proof.chartMarks(placed);
      var readings = [].concat.apply([], series.map(function (se) { return se.vals; })).filter(function (v) { return v != null; });
      function hasRange(s) { return read(metric, s, s) != null && rate(s.rs_low) && rate(s.rs_high) && s.rs_low <= s.rs_high; }
      var ranged = recommendation && !engine && !breaks.length && snaps.every(hasRange);
      CB.clear(host); CB.clear(changes);
      // One check is a point, and only zeros are a flat line: a sentence says both better than a chart.
      if (snaps.length < 2) { host.appendChild(h('p', { class: 'p-text', text: 'The line starts with your second AI check. The first one is your starting point.' })); return; }
      if (readings.length && readings.every(function (v) { return v === 0; })) {
        host.appendChild(h('p', { class: 'p-text', text: name + ': 0% in all ' + snaps.length + ' checks so far. The line appears once a check is above zero.' })); return;
      }
      if (recommendation && snaps.some(function (x) { return x.older_metric; })) notes.push('Checks counted in an older way are left out.');
      if (breaks.length) notes.push('The line starts anew where the answers were read another way: in full, or only at their start. Full answers show more recommendations.');
      // One line over checks with different AI tools moves for that reason alone, so the page says it.
      if (!engine && snaps.some(function (x) { return (x.engines || []).slice().sort().join() !== (snaps[0].engines || []).slice().sort().join(); })) notes.push('Not every check asked the same AI tools. Choose one AI tool to compare like with like.');
      if (marks.length && !asTable) notes.push('Changes you made: ' + marks.map(function (m) { return m.n + ', ' + m.tip[0]; }).join('; ') + '.');
      var narrow = window.innerWidth < NARROW, tall = scaleOf(readings.concat(ranged ? snaps.map(function (x) { return x.rs_high; }) : []));
      if (!asTable && tall < 1) notes.push('The scale goes from 0 to ' + Math.round(tall * 100) + '%.');
      host.append(asTable ? table(snaps, series, recommendation) : CB.lineChart({ labels: snaps.map(function (x) { return CB.short(CB.days.saved(x.saved_on)) || CB.roundLabel(x); }), max: tall, height: CHART_HEIGHT, width: 520, breaks: breaks, marks: marks,
        aria: name + ' by AI check. ' + series.map(function (se) { return se.name + ': ' + se.vals.map(CB.pct).join(', '); }).join('. '),
        series: series.map(function (se) { return Object.assign({}, se, { name: short(se.name, narrow ? 8 : 16) }); }), endLabels: true,
        band: ranged ? { lo: snaps.map(function (x) { return x.rs_low; }), hi: snaps.map(function (x) { return x.rs_high; }) } : null,
        tipTitle: function (i) { return CB.roundName(snaps[i]) + ' · ' + saved(snaps[i]); },
        tipExtra: function (i) { var x = snaps[i]; return (ranged ? [CB.parts.range(x.rs_low * 100, x.rs_high * 100)] : []).concat(measured(x.prompts) ? [CB.num(x.prompts) + ' buying questions'] : []); } }),
      h('p', { class: 'p-note', text: notes.join(' ') }), flip);
      var list = series.length === 1 ? CB.proof.changeList(placed, series[0].vals, CB.pct, recommendation && !engine ? latestMove(snaps) : null, breaks) : null;
      if (list) changes.appendChild(list);
      else changes.appendChild(h('p', { class: 'p-text', text: placed.length ? 'Choose “Recommended” in the chart to see what happened after each change.' : 'No changes yet. Finished to-dos and changes you log show up here.' }));
    }
    function table(snaps, series, recommendation) {
      return h('div', { class: 'pa-scroll' }, h('table', { class: 'p-table' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'AI check' }), series.map(function (se) { return h('th', { scope: 'col', class: 'is-number', text: se.name }); }))),
        h('tbody', {}, snaps.map(function (x, i) {
          return h('tr', {}, h('th', { scope: 'row', text: (x.snapshot === 'baseline' ? 'Starting point, ' : '') + saved(x) + (recommendation && x.older_metric ? ' (older way of counting)' : '') }),
            series.map(function (se) { return h('td', { class: 'is-number', text: CB.pct(se.vals[i]) }); }));
        }).reverse())));   // the newest check first
    }
    draw();
    return { node: node, draw: draw, changes: changes };
  }

  CB.answersTrend = { card: card, lines: lines, scaleOf: scaleOf };
})();
