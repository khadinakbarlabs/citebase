/* Citebase dashboard charts: one set for every page. Inline SVG, hover tooltips, no libraries.
   Line (CB.lineChart), bars (CB.barChart), tiny line (CB.spark), ring (CB.ring), plain bar (CB.bar), grid cell
   (CB.heatCell), the faded shape of a chart to come (CB.chartShape), and the tables that become rows on a phone
   (CB.table, CB.phoneRows). A page gives the numbers and the words; nothing is counted, rounded or blended here.
   Uses window.CB from core.js (h, s, clear, tip, untip) and is loaded right after it. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, s = CB.s;

  // o: {labels, series:[{name, cls, vals}], breaks:[index the line starts anew at], band:{lo,hi}, max, fmt, width, height, aria, tipTitle(i), tipExtra(i), endLabels,
  //     still: true for a picture nobody reads a value from}
  // The chart is drawn at the width it is shown at, so its labels keep one size on a wide card and on a phone.
  // A value is read point by point: with the pointer, with a finger dragged along the chart, and with the arrow keys
  // once the chart has focus. What is shown is the value the page gave, in the page's own words.
  /* A chart draws in the first time it comes into sight, once: not again when its page is drawn again (motion.css has
     the movement). One that is in sight when it is put on the page starts before it is first painted, so it never
     shows whole and then blank; one further down waits, whole, for the watcher. A browser that cannot watch and a
     person who asked for less motion see the chart without any of this. */
  var seenCharts = {}, watcher = null, sizes = null;
  function calm() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return true; } }
  function begin(svg) { seenCharts[svg.getAttribute('data-draw')] = true; svg.classList.add('is-drawing'); }
  // The browser tells a chart's first size once the page is laid out and before it is painted, also for a chart that
  // was built first and put on the page later. Every new chart is measured once, all of them before any is changed.
  function placed(entries) {
    var tall = window.innerHeight || 0, list = entries.map(function (entry) { return entry.target; });
    var inSight = list.map(function (svg) { var box = svg.getBoundingClientRect(); return box.bottom > 0 && box.top < tall; });
    list.forEach(function (svg, i) { sizes.unobserve(svg); if (inSight[i]) begin(svg); else watcher.observe(svg); });
  }
  function drawIn(svg, name) {
    var Watcher = window.IntersectionObserver, Sizes = window.ResizeObserver, key = ((window.location && window.location.hash) || '').split('?')[0] + ' ' + name;
    if (seenCharts[key] || typeof Watcher !== 'function' || calm()) return svg;
    if (!watcher) watcher = new Watcher(function (seen) {
      seen.forEach(function (one) { if (one.isIntersecting) { watcher.unobserve(one.target); begin(one.target); } });
    });
    svg.setAttribute('data-draw', key);
    if (typeof Sizes !== 'function') { watcher.observe(svg); return svg; }
    if (!sizes) sizes = new Sizes(placed);
    sizes.observe(svg);
    return svg;
  }
  CB.lineChart = function (o) {
    var H = o.height || 230, drawn = o.width || 460, read = !o.still && o.labels.length > 0, at = null;
    var svg = s('svg', { class: 'chart', viewBox: '0 0 ' + drawn + ' ' + H, role: 'img', 'aria-label': o.aria, tabindex: read ? '0' : null,
      'aria-keyshortcuts': read ? 'ArrowLeft ArrowRight Home End' : null });
    // The height follows from the width alone. If it followed from the drawing, each new drawing would move the page below.
    svg.style.aspectRatio = MIN_CHART_WIDTH + ' / ' + H;
    svg.style.maxHeight = H + 'px';
    var reader = paintLineChart(svg, o, drawn, H);
    watchWidth(svg, function (shown) {
      var fit = Math.max(shown, MIN_CHART_WIDTH);
      if (!shown || Math.abs(fit - drawn) < 8) return;
      drawn = fit;
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      svg.setAttribute('viewBox', '0 0 ' + drawn + ' ' + H);
      reader = paintLineChart(svg, o, drawn, H);
    });
    drawIn(svg, o.aria);
    if (!read) return svg;
    svg.addEventListener('keydown', function (e) {
      var last = o.labels.length - 1, next = stepTo(e.key, at, last);
      if (e.key === 'Escape') { at = null; reader.hide(); return; }
      if (next == null) return;
      e.preventDefault(); at = next; reader.show(at);
    });
    svg.addEventListener('blur', function () { at = null; reader.hide(); });
    return svg;
  };
  // Where an arrow key leads from the point being read (null: none yet). The first press reads the latest point.
  function stepTo(key, at, last) {
    if (key === 'Home') return 0;
    if (key === 'End') return last;
    if (key === 'ArrowLeft') return at == null ? last : Math.max(0, at - 1);
    if (key === 'ArrowRight') return at == null ? last : Math.min(last, at + 1);
    return null;
  }
  // One watcher for every chart. A chart of a page that was left is let go, so long use leaves nothing behind.
  var charts = new Map(), pagesLeft = 0, widths = typeof ResizeObserver === 'function' ? new ResizeObserver(function (entries) {
    entries.forEach(function (entry) { var chart = charts.get(entry.target); if (chart) chart.shown(Math.round(entry.contentRect.width)); });
  }) : null;
  function watchWidth(svg, shown) {
    if (!widths) return;
    charts.set(svg, { shown: shown, madeOn: pagesLeft }); widths.observe(svg);
  }
  if (widths) window.addEventListener('hashchange', function () {
    pagesLeft++;
    setTimeout(function () {
      charts.forEach(function (chart, svg) { if (chart.madeOn < pagesLeft && !svg.isConnected) { widths.unobserve(svg); charts.delete(svg); } });
    }, 1500);
  });
  var MIN_CHART_WIDTH = 220, END_LABEL_CHAR = 6.4;
  function paintLineChart(svg, o, W, H) {
    var max = o.max || 1, fmt = o.fmt || CB.pct, n = o.labels.length;
    // Room on the right for the longest end label, so none is cut off by the card edge.
    var longest = o.endLabels ? Math.max.apply(null, o.series.map(function (se) { var v = se.vals.filter(function (x) { return x != null; }).pop(); return (se.name + ' ' + fmt(v)).length; }).concat(0)) : 0;
    var widest = Math.max.apply(null, [0, .25, .5, .75, 1].map(function (f) { return String(fmt(f * max)).length; }));
    var L = Math.max(40, 12 + widest * END_LABEL_CHAR), R = o.endLabels ? Math.min(W * .4, Math.max(104, 18 + longest * END_LABEL_CHAR)) : 18, T = 14, B = 30;
    var x = function (i) { return n === 1 ? L + (W - L - R) / 2 : L + i * (W - L - R) / (n - 1); };
    var y = function (v) { return T + (1 - Math.max(0, Math.min(max, v)) / max) * (H - T - B); };
    [0, .25, .5, .75, 1].forEach(function (f) {
      var t = f * max;
      svg.appendChild(s('line', { class: 'gl', x1: L, x2: W - R, y1: y(t), y2: y(t) }));
      svg.appendChild(s('text', { class: 'ax', x: L - 8, y: y(t) + 4, 'text-anchor': 'end', text: fmt(t) }));
    });
    var every = Math.ceil(n / Math.max(2, Math.min(7, Math.floor((W - L - R) / 72))));
    o.labels.forEach(function (lab, i) {
      if (i % every && i !== n - 1) return;
      if (i !== n - 1 && n - 1 - i < every * 0.6) return; // too close to the last label
      var anchor = n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
      svg.appendChild(s('text', { class: 'ax', x: x(i), y: H - 8, 'text-anchor': anchor, text: lab }));
    });
    if (o.band) {
      var top = [], bot = [];
      o.band.hi.forEach(function (v, i) { if (v != null) top.push(x(i) + ' ' + y(v)); });
      o.band.lo.forEach(function (v, i) { if (v != null) bot.unshift(x(i) + ' ' + y(v)); });
      if (n > 1 && top.length) svg.appendChild(s('path', { class: 'band', d: 'M' + top.concat(bot).join(' L') + ' Z' }));
      else if (top.length) svg.appendChild(s('rect', { class: 'band', x: x(0) - 14, width: 28, y: y(o.band.hi[0]), height: Math.max(2, y(o.band.lo[0]) - y(o.band.hi[0])), rx: 4 }));
    }
    // o.marks: [{at: fractional round index, n, title, tipTitle, tip}] for dated changes between rounds
    var markX = function (at) { return n === 1 ? x(0) : L + at * (W - L - R) / (n - 1); };
    (o.marks || []).forEach(function (m) {
      svg.appendChild(s('line', { class: 'mark-ln', x1: markX(m.at), x2: markX(m.at), y1: T, y2: H - B }));
    });
    var ends = [];
    o.series.forEach(function (se) {
      var d = '', pen = 'M', lastI = -1;
      se.vals.forEach(function (v, i) { if (v == null) { pen = 'M'; return; } if (o.breaks && o.breaks.indexOf(i) >= 0) pen = 'M'; d += pen + x(i) + ' ' + y(v) + ' '; pen = 'L'; lastI = i; });
      if (n > 1) svg.appendChild(s('path', { class: 'ln ' + se.cls, d: d }));
      se.vals.forEach(function (v, i) { if (v != null) svg.appendChild(s('circle', { class: 'pt ' + se.cls, cx: x(i), cy: y(v), r: i === n - 1 ? 5 : 4 })); });
      if (o.endLabels && lastI >= 0) ends.push({ y: y(se.vals[lastI]), x: x(lastI), text: se.name + ' ' + fmt(se.vals[lastI]) });
    });
    // direct labels at the line ends, nudged apart so they never overlap
    ends.sort(function (a, b) { return a.y - b.y; });
    for (var k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
    ends.forEach(function (e) { svg.appendChild(s('text', { class: 'endlbl', x: e.x + 10, y: e.y + 4, text: e.text })); });
    var hair = s('line', { class: 'hair', y1: T, y2: H - B, x1: 0, x2: 0, visibility: 'hidden' });
    svg.appendChild(hair);
    // One point of the chart, said the same way for a pointer, a finger and the arrow keys. where: the pointer, or
    // nothing for a key: the note then stands beside the point itself.
    function show(i, where) {
      var r = svg.getBoundingClientRect ? svg.getBoundingClientRect() : { left: 0, top: 0, width: W, height: H };
      hair.setAttribute('x1', x(i)); hair.setAttribute('x2', x(i)); hair.setAttribute('visibility', 'visible');
      CB.tip(where || { clientX: r.left + x(i) * r.width / W, clientY: r.top + T * r.height / H },
        o.tipTitle ? o.tipTitle(i) : o.labels[i], o.series.map(function (se) { return se.name + ': ' + fmt(se.vals[i]); })
          .concat(o.tipExtra ? o.tipExtra(i) : []));
    }
    function hide() { CB.untip(); hair.setAttribute('visibility', 'hidden'); }
    if (o.still) return { show: show, hide: hide };
    function pointAt(e) {
      var r = svg.getBoundingClientRect(), px = (e.clientX - r.left) * W / r.width;
      return n === 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round((px - L) / ((W - L - R) / (n - 1)))));
    }
    function follow(e) { show(pointAt(e), e); }
    // A finger that lifts leaves its value on the page until the next touch somewhere else.
    function elsewhere(e) { if (!svg.contains(e.target)) { hide(); document.removeEventListener('pointerdown', elsewhere, true); } }
    var hit = s('rect', { class: 'hit', x: L - 10, y: 0, width: W - L - R + 20, height: H });
    hit.addEventListener('pointermove', follow);
    hit.addEventListener('pointerdown', function (e) {
      follow(e);
      if (e.pointerType === 'touch') document.addEventListener('pointerdown', elsewhere, true);
    });
    hit.addEventListener('pointerleave', function (e) { if (e.pointerType !== 'touch') hide(); });
    hit.addEventListener('pointercancel', hide);   // the page scrolls instead
    svg.appendChild(hit);
    var lastFlag = null;
    (o.marks || []).forEach(function (m) {
      var mx = markX(m.at), row = lastFlag && mx - lastFlag.x < 18 ? lastFlag.row + 1 : 0, cy = T + 2 + row * 18;
      lastFlag = { x: mx, row: row };
      var flag = s('g', { class: 'mark', tabindex: '0', role: 'img', 'aria-label': m.title });
      flag.appendChild(s('circle', { class: 'mark-dot', cx: mx, cy: cy, r: 8 }));
      flag.appendChild(s('text', { class: 'mark-num', x: mx, y: cy + 3.5, 'text-anchor': 'middle', text: String(m.n) }));
      flag.addEventListener('mousemove', function (e) { CB.tip(e, m.tipTitle, m.tip); });
      flag.addEventListener('mouseleave', CB.untip);
      svg.appendChild(flag);
    });
    return { show: show, hide: hide };
  }
  // Horizontal bars. o: {items:[{label, value, cls, tip, onclick}], max, fmt, width, labelWidth, aria}
  CB.barChart = function (o) {
    // A phone draws the picture smaller, and the words with it, so there it is made as narrow as the phone.
    var phone = window.innerWidth <= 600, items = o.items, W = Math.min(o.width || 460, phone ? 300 : Infinity), row = 30, L = Math.min(o.labelWidth || 150, phone ? 116 : Infinity), R = 56, H = items.length * row + 6;
    var max = Math.max.apply(null, items.map(function (it) { return it.value; }).concat([o.max || 0, 1e-9]));
    var fmt = o.fmt || CB.num;
    var svg = s('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.aria });
    items.forEach(function (it, i) {
      var y = i * row + 4, w = Math.max(3, (W - L - R) * it.value / max), cut = Math.floor(L / 7.2);
      var lbl = it.label.length > cut ? it.label.slice(0, cut - 1) + '…' : it.label;
      svg.appendChild(s('text', { class: 'lbl', x: L - 10, y: y + 15, 'text-anchor': 'end', text: lbl }));
      svg.appendChild(s('rect', { class: 'track', x: L, y: y + 4, width: W - L - R, height: row - 12, rx: 4 }));
      svg.appendChild(s('rect', { class: 'bar ' + (it.cls || ''), x: L, y: y + 4, width: w, height: row - 12, rx: 4 }));
      svg.appendChild(s('text', { class: 'val', x: L + w + 8, y: y + 15, text: fmt(it.value) }));
      var hit = s('rect', { class: 'hit' + (it.onclick ? ' click' : ''), x: 0, y: y, width: W, height: row });
      hit.addEventListener('mousemove', function (e) { CB.tip(e, it.label, it.tip || [fmt(it.value)]); });
      hit.addEventListener('mouseleave', CB.untip);
      if (it.onclick) hit.addEventListener('click', it.onclick);
      svg.appendChild(hit);
    });
    return drawIn(svg, o.aria);
  };
  // Tiny trend line for stat tiles.
  CB.spark = function (vals, max) {
    var pts = vals.filter(function (v) { return v != null; });
    if (pts.length < 2) return null;
    var W = 120, H = 34, top = max || Math.max.apply(null, pts.concat([1e-9])), lo = max ? 0 : Math.min.apply(null, pts.concat([0]));
    var x = function (i) { return 2 + i * (W - 4) / (pts.length - 1); };
    var y = function (v) { return H - 3 - (v - lo) / ((top - lo) || 1) * (H - 6); };
    var d = pts.map(function (v, i) { return (i ? 'L' : 'M') + x(i) + ' ' + y(v); }).join(' ');
    return s('svg', { class: 'spark', viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      s('path', { class: 'sparkarea', d: d + ' L' + x(pts.length - 1) + ' ' + H + ' L' + x(0) + ' ' + H + ' Z' }),
      s('path', { class: 'sparkline', d: d }), s('circle', { class: 'sparkdot', cx: x(pts.length - 1), cy: y(pts[pts.length - 1]), r: 3 }));
  };
  /* One plain bar: a track with one fill. The page names the classes its sheet draws (cls, fillCls, fillTag) and gives
     the length one of three ways: percent (0 to 100) or width (a length the page has ready) set the width of the fill;
     share (0 to 1) with `as` hands the sheet a custom property in its place. A number is held inside the track and is
     not rounded here. The length goes through the CSSOM (the page's policy blocks style attributes). The bar is hidden
     from a screen reader, because the number stands beside it; hidden: false leaves that to the page. */
  function held(value, most) { return Math.max(0, Math.min(most, Number(value) || 0)); }
  CB.bar = function (o) {
    var fill = h(o.fillTag || 'span', { class: o.fillCls || null });
    if (o.width != null) fill.style.width = o.width;
    else if (o.percent != null) fill.style.width = held(o.percent, 100) + '%';
    else fill.style.setProperty(o.as, String(held(o.share, 1)));
    return h('span', { class: o.cls, 'aria-hidden': o.hidden === false ? null : 'true' }, fill);
  };
  /* A ring for one score from 0 to 100 with the number in its middle; null draws an empty ring and a dash. The page
     gives the words of its title. Green from 80, amber from 60: the same steps as the area scores beside it. */
  var RING_R = 22, RING_GOOD = 80, RING_WARN = 60;
  CB.ring = function (score, title) {
    var c = 2 * Math.PI * RING_R, v = score == null ? 0 : score;
    var tone = score == null ? 'none' : v >= RING_GOOD ? 'good' : v >= RING_WARN ? 'warn' : 'bad';
    var arc = s('circle', { class: 'rv', cx: 28, cy: 28, r: RING_R, 'stroke-dasharray': (c * v / 100) + ' ' + c, transform: 'rotate(-90 28 28)' });
    arc.style.setProperty('--ring-len', String(c * v / 100)); // the ring draws in once from empty to this length (motion.css)
    return h('div', { class: 'ring ' + tone, title: title || null },
      s('svg', { viewBox: '0 0 56 56', 'aria-hidden': 'true' }, s('circle', { class: 'rt', cx: 28, cy: 28, r: RING_R }), arc),
      h('span', { text: score == null ? '–' : String(v) }));
  };
  // Sortable table. cols: [{key, label, num, render(row), sortValue(row), sortable, main}]
  // On a phone it is drawn as rows (CB.phoneRows): the first ten, then "Show all", and a "Sort by" box in the place of
  // the column heads. main: the column whose number stands beside the name of a row there.
  var PHONE_ROWS = 10;
  CB.table = function (cols, rows, opts) {
    opts = opts || {};
    var sortKey = opts.sort || null, dir = opts.dir || -1;
    var wrap = h('div', { class: 'scroll t-box' }), tbl = h('table', {}), body = h('tbody', {}), headRow = h('tr', {});
    var mainAt = cols.map(function (c) { return !!c.main; }).indexOf(true);
    var sortable = opts.plain ? [] : cols.filter(function (c) { return c.sortable !== false; });
    function sortBy(key) {
      var col = cols.filter(function (c) { return c.key === key; })[0];
      dir = sortKey === key ? -dir : (col && col.num ? -1 : 1); sortKey = key; draw();
    }
    cols.forEach(function (c) {
      var th = h('th', { class: c.num ? 'n' : null, scope: 'col' });
      if (c.sortable === false || opts.plain) th.textContent = c.label;
      else th.appendChild(h('button', { class: 'sorter', type: 'button', text: c.label, onclick: function () { sortBy(c.key); } }));
      headRow.appendChild(th);
    });
    // The column heads are not drawn on a phone, so the order is chosen in a box there.
    var pick = sortable.length > 1 ? h('select', { 'aria-label': 'Sort by' }, sortable.map(function (c) { return h('option', { value: c.key, text: c.label }); })) : null;
    if (pick) pick.addEventListener('change', function () { if (pick.value !== sortKey) sortBy(pick.value); });
    var more = h('button', { class: 'btn ghost small t-more', type: 'button', hidden: true, onclick: function () { wrap.classList.add('is-all'); more.hidden = true; } });
    function val(r, c) { return c.sortValue ? c.sortValue(r) : r[c.key]; }
    function draw() {
      CB.clear(body);
      var list = rows.slice();
      if (sortKey) {
        var col = cols.filter(function (c) { return c.key === sortKey; })[0];
        list.sort(function (a, b) {
          var x = val(a, col), y = val(b, col);
          if (x == null) return 1;
          if (y == null) return -1;
          return (x > y ? 1 : x < y ? -1 : 0) * dir;
        });
      }
      Array.prototype.forEach.call(headRow.children, function (th, i) {
        th.setAttribute('aria-sort', cols[i].key === sortKey ? (dir > 0 ? 'ascending' : 'descending') : 'none');
      });
      if (!list.length) body.appendChild(h('tr', {}, h('td', { colspan: cols.length, class: 'none', text: opts.empty || 'Nothing to show.' })));
      list.forEach(function (r) {
        body.appendChild(h('tr', {}, cols.map(function (c) {
          var v = c.render ? c.render(r) : r[c.key];
          return h('td', { class: c.num ? 'n' : null }, v == null || v === '' ? '–' : v);
        })));
      });
      CB.phoneRows(tbl, mainAt >= 0 ? { main: mainAt } : null);
      if (pick && sortKey) pick.value = sortKey;
      more.textContent = 'Show all ' + list.length;
      more.hidden = list.length <= PHONE_ROWS || wrap.classList.contains('is-all');
    }
    tbl.appendChild(h('thead', {}, headRow)); tbl.appendChild(body);
    if (pick) wrap.appendChild(h('label', { class: 't-sort' }, h('span', { text: 'Sort by' }), pick));
    wrap.appendChild(tbl); wrap.appendChild(more); draw();
    wrap.redraw = function (newRows) { rows = newRows; draw(); };
    return wrap;
  };
  /* A table that becomes rows on a phone. page-rows.css draws each row as a block under 640px: the name of the row, its
     main number beside it, and the other cells below, each under the name of its column. Nothing is copied or counted
     again: these are the same cells. A browser forgets that a row drawn as a block is a row of a table, so the roles
     are written out for screen readers. opts.main: the column of the main number (the first number column when not
     given; -1 for none). Safe to call again after the rows were drawn again. */
  function tagOf(el) { return String(el.tagName || el.tag || '').toLowerCase(); }
  function kids(el, names) { return Array.prototype.filter.call(el.children, function (c) { return names.indexOf(tagOf(c)) >= 0; }); }
  function isNumber(cell) { return cell.classList.contains('n') || cell.classList.contains('is-number') || cell.classList.contains('num'); }
  CB.phoneRows = function (table, opts) {
    var head = kids(table, ['thead'])[0], bodies = kids(table, ['tbody']);
    var heads = head ? kids(kids(head, ['tr'])[0] || head, ['th', 'td']) : [];
    var names = heads.map(function (th) { return String(th.textContent || '').trim(); });
    var firstNumber = heads.map(function (th, i) { return i > 0 && isNumber(th); }).indexOf(true);
    var main = opts && opts.main != null ? opts.main : firstNumber >= 0 ? firstNumber : 1;
    table.classList.add('t-rows'); table.setAttribute('role', 'table');
    [head].concat(bodies).forEach(function (group) { if (group) group.setAttribute('role', 'rowgroup'); });
    if (head) kids(head, ['tr']).forEach(function (tr) { tr.setAttribute('role', 'row'); });
    heads.forEach(function (th) { th.setAttribute('role', 'columnheader'); });
    bodies.forEach(function (body) {
      kids(body, ['tr']).forEach(function (tr) {
        var cells = kids(tr, ['th', 'td']);
        tr.setAttribute('role', 'row');
        cells.forEach(function (cell, i) {
          cell.setAttribute('role', tagOf(cell) === 'th' ? 'rowheader' : 'cell');
          // One cell over the whole row ("Nothing to show") has no column to name.
          if (cells.length === 1 && names.length > 1) { cell.classList.add('t-wide'); return; }
          if (names[i] && !cell.getAttribute('data-label')) cell.setAttribute('data-label', names[i]);
          if (i === 0) cell.classList.add('t-name'); else if (i === main) cell.classList.add('t-main');
        });
      });
    });
    return table;
  };
  /* One cell of a grid, such as a question by an AI tool. The number is always written in the cell; the colour only says
     it again: one colour, stronger for a higher share, so the grid reads without colour too.
     o: {share: 0 to 1 (null: nothing to weigh, such as "not asked"), text: what is written, said: the words a screen
     reader gets in its place, title} */
  var HEAT_STEPS = 4;
  CB.heatCell = function (o) {
    var level = o.share == null ? 'none' : o.share <= 0 ? 0 : Math.min(HEAT_STEPS, Math.ceil(o.share * HEAT_STEPS));
    return h('span', { class: 'heat is-' + level, title: o.title || null },
      h('span', { 'aria-hidden': o.said ? 'true' : null, text: o.text }), o.said ? h('span', { class: 'sr-only', text: o.said }) : null);
  };
  /* The faded shape of a chart that is still to come, on a page with nothing to show yet: a line or bars, no numbers,
     no words, and not for screen readers. The shape is fixed: it is nobody's numbers. shapeUnder puts it at the end of
     an empty state (journey.js). */
  var SHAPE = [18, 21, 20, 24, 23, 27, 26, 30, 29, 33, 35, 34, 38, 41], SHAPE_BARS = [0.9, 0.7, 0.55, 0.4, 0.25];
  CB.chartShape = function (kind) {
    var W = 320, H = 96, n = SHAPE.length;
    var svg = s('svg', { class: 'chart-shape', viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true', focusable: 'false', preserveAspectRatio: 'none' });
    if (kind === 'bars') {
      SHAPE_BARS.forEach(function (v, i) { svg.appendChild(s('rect', { x: 0, y: 4 + i * 18, width: (v * W).toFixed(1), height: 10, rx: 5 })); });
      return svg;
    }
    var d = SHAPE.map(function (v, i) { return (i ? 'L' : 'M') + (i * W / (n - 1)).toFixed(1) + ' ' + (H - 4 - v / 50 * (H - 8)).toFixed(1); }).join(' ');
    svg.appendChild(s('path', { class: 'chart-shape-area', d: d + ' L' + W + ' ' + H + ' L0 ' + H + ' Z' }));
    svg.appendChild(s('path', { class: 'chart-shape-line', d: d }));
    return svg;
  };
  CB.shapeUnder = function (empty, kind) { (empty.lastElementChild || empty).appendChild(CB.chartShape(kind)); return empty; };
})();
