/* Citebase dashboard core: DOM helpers, charts, sign-in with Apify, and calls to Citebase.
   All text is set with textContent, never parsed as HTML, so saved data cannot inject markup.
   Hosted sign-in uses an encrypted HttpOnly cookie. Dashboard access tokens stay in memory. */
(function () {
  'use strict';
  var CFG = window.__CB || {}, OA = CFG.oauth || {}, API = (CFG.api || '').replace(/\/$/, '');
  var QS = new URLSearchParams(location.search);
  var CB = window.CB = { cfg: CFG, api: API, demo: QS.get('demo') === '1', qs: QS, token: '' };
  CB.hasProjectWork = CB.demo || CFG.projectWork !== false;
  var SVG = 'http://www.w3.org/2000/svg';

  /* ---------- DOM ---------- */
  function setAttrs(el, attrs) {
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
  }
  function add(el, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(function (k) { add(el, k); }); return; }
    el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
  }
  CB.h = function (tag, attrs) {
    var el = document.createElement(tag); setAttrs(el, attrs);
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  };
  CB.s = function (tag, attrs) {
    var el = document.createElementNS(SVG, tag); setAttrs(el, attrs);
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  };
  CB.clear = function (el) { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  var h = CB.h, s = CB.s;

  /* ---------- keep keyboard focus on the control that was used ----------
     Many lists are redrawn when a chip, select, sort header or "Show more" is used. The old control is thrown
     away, so focus would drop to the page start. We remember the control that was used, and when the redraw
     leaves focus on nothing, put it back on the matching new control. One place, so every list gets it. */
  (function () {
    var CONTROL = 'button, select, summary, [role="tab"], input[type="checkbox"], input[type="radio"]';
    var memo = null;
    function words(el) { return (el.getAttribute('aria-label') || el.textContent || '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim(); }
    function groupOf(el) { return el.closest('[role="group"], .record-toolbar, form, .card, table, section') || document.body; }
    function remember(el) {
      if (!el || !el.closest || !el.matches(CONTROL) || !el.closest('main, #app, .shell-body, body')) return;
      var group = groupOf(el), same = Array.prototype.filter.call(group.querySelectorAll(el.tagName), function (n) { return words(n) === words(el); });
      var chain = [], node = el.parentElement;
      while (node && node !== document.body) { chain.push(node); node = node.parentElement; }
      memo = { el: el, tag: el.tagName, name: words(el), cls: el.className, label: group.getAttribute('aria-label') || '', ordinal: same.indexOf(el), chain: chain, at: Date.now() };
      [0, 80, 300, 900].forEach(function (ms) { setTimeout(function () { restore(memo); }, ms); });
    }
    function lost() { var a = document.activeElement; return !a || a === document.body || a === document.documentElement; }
    function restore(m) {
      if (!m || m !== memo || !lost() || m.el.isConnected || Date.now() - m.at > 2500) return;
      if (document.querySelector('dialog[open]')) return;
      var root = null;
      for (var i = 0; i < m.chain.length; i++) if (m.chain[i].isConnected) { root = m.chain[i]; break; }
      if (!root) return;
      var found = Array.prototype.filter.call(root.querySelectorAll(m.tag), function (n) {
        return words(n) === m.name && n.className === m.cls && n.getClientRects().length;
      });
      if (!found.length) return;
      var pick = found[Math.min(Math.max(m.ordinal, 0), found.length - 1)];
      try { pick.focus({ preventScroll: true }); } catch (e) { pick.focus(); }
      if (document.activeElement === pick) memo = null;
    }
    document.addEventListener('click', function (e) { remember(e.target.closest && e.target.closest(CONTROL)); }, true);
    document.addEventListener('change', function (e) { remember(e.target); }, true);
    CB.keepFocus = { remember: remember };
  })();

  /* ---------- formatting (days and dates: days.js) ---------- */
  CB.pct = function (x) { return x == null || isNaN(x) ? '–' : x > 0 && x < 0.005 ? '<1%' : Math.round(x * 100) + '%'; };
  CB.num = function (x) { return x == null || isNaN(x) ? '–' : Math.round(Number(x)).toLocaleString('en-US'); };
  // Always beside a site score: 100 from one page is not 100 from thirty.
  CB.pagesRead = function (n) { return n + (n === 1 ? ' page read' : ' pages read'); };
  CB.host = function (u) { try { return new URL(u).host.replace(/^www\./, ''); } catch (e) { return u || ''; } };
  CB.safeUrl = function (u) { try { var x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch (e) { return null; } };
  // Engines keep one colour each everywhere (colour follows the engine, never its rank).
  CB.ENGINES = [['chatgpt', 'ChatGPT', 'e1'], ['google-aio', 'Google AI Overviews', 'e2'], ['perplexity', 'Perplexity', 'e3'],
    ['gemini', 'Gemini', 'e4'], ['claude', 'Claude', 'e5'], ['google-aimode', 'Google AI Mode', 'e6'],
    ['grok', 'Grok', 'e7'], ['deepseek', 'DeepSeek', 'e8']];
  function engineRow(k) { return CB.ENGINES.filter(function (x) { return x[0] === k; })[0]; }
  CB.engine = function (k) { var e = engineRow(k); return e ? e[1] : k; };
  CB.ecls = function (k) { var e = engineRow(k); return e ? e[2] : 'e7'; };
  // Saved AI checks keep the id "baseline" for the first one; people see "Starting point".
  // A check saved under a date code such as 2027-02 reads as its date ("Feb 14"); a name the person chose stays as it is.
  // "2026-12-24-2" is the second check of that day; "scheduled-…" was started by an automatic check.
  CB.roundName = function (x) {
    var name = String(x.snapshot || '');
    if (name === 'baseline') return 'Starting point';
    var again = /^(\d{4}-\d{2}-\d{2})-(\d{1,2})$/.exec(name);
    if (again) return CB.short(again[1]) + ' (' + again[2] + ')';
    if (/^scheduled-/.test(name)) return x.saved_on ? CB.short(CB.days.saved(x.saved_on)) + ' (automatic)' : 'Automatic check';
    return /^\d{4}-\d{2}(-\d{2})?$/.test(name) ? CB.short(CB.days.saved(x.saved_on || name)) : name;
  };
  // The same name where only the check's id is at hand: its saved date is looked up in the project's checks.
  CB.roundCalled = function (snapshots, name) {
    return CB.roundName((snapshots || []).filter(function (s) { return s.snapshot === name; })[0] || { snapshot: name });
  };
  CB.roundLabel = function (x) { return x.snapshot === 'baseline' ? 'Starting point' : CB.short(CB.days.saved(x.saved_on)) || x.snapshot; };


  /* ---------- tooltip and toast ---------- */
  var tipEl = document.getElementById('tip');
  CB.tip = function (e, title, lines) {
    CB.clear(tipEl); tipEl.appendChild(h('b', { text: title }));
    lines.forEach(function (l) { tipEl.appendChild(h('div', { text: l })); });
    tipEl.hidden = false;
    var x = e.clientX + 14, y = e.clientY + 14, w = tipEl.offsetWidth, hh = tipEl.offsetHeight;
    if (x + w > innerWidth - 8) x = e.clientX - w - 14;
    if (y + hh > innerHeight - 8) y = e.clientY - hh - 14;
    tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px';
  };
  CB.untip = function () { tipEl.hidden = true; };
  // CB.toast lives in feedback.js (stacked toasts with icons and actions).

  /* ---------- charts: inline SVG, hover tooltips, no libraries ---------- */
  // o: {labels, series:[{name, cls, vals}], breaks:[index the line starts anew at], band:{lo,hi}, max, fmt, width, height, aria, tipTitle(i), tipExtra(i), endLabels}
  // The chart is drawn at the width it is shown at, so its labels keep one size on a wide card and on a phone.
  CB.lineChart = function (o) {
    var H = o.height || 230, drawn = o.width || 460;
    var svg = s('svg', { class: 'chart', viewBox: '0 0 ' + drawn + ' ' + H, role: 'img', 'aria-label': o.aria });
    // The height follows from the width alone. If it followed from the drawing, each new drawing would move the page below.
    svg.style.aspectRatio = MIN_CHART_WIDTH + ' / ' + H;
    svg.style.maxHeight = H + 'px';
    paintLineChart(svg, o, drawn, H);
    watchWidth(svg, function (shown) {
      var fit = Math.max(shown, MIN_CHART_WIDTH);
      if (!shown || Math.abs(fit - drawn) < 8) return;
      drawn = fit;
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      svg.setAttribute('viewBox', '0 0 ' + drawn + ' ' + H);
      paintLineChart(svg, o, drawn, H);
    });
    return svg;
  };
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
    var hit = s('rect', { class: 'hit', x: L - 10, y: 0, width: W - L - R + 20, height: H });
    hit.addEventListener('mousemove', function (e) {
      var r = svg.getBoundingClientRect(), px = (e.clientX - r.left) * W / r.width;
      var i = n === 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round((px - L) / ((W - L - R) / (n - 1)))));
      hair.setAttribute('x1', x(i)); hair.setAttribute('x2', x(i)); hair.setAttribute('visibility', 'visible');
      CB.tip(e, o.tipTitle ? o.tipTitle(i) : o.labels[i], o.series.map(function (se) { return se.name + ': ' + fmt(se.vals[i]); })
        .concat(o.tipExtra ? o.tipExtra(i) : []));
    });
    hit.addEventListener('mouseleave', function () { CB.untip(); hair.setAttribute('visibility', 'hidden'); });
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
    return svg;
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
  // Sortable table. cols: [{key, label, num, render(row), sortValue(row), sortable}]
  CB.table = function (cols, rows, opts) {
    opts = opts || {};
    var sortKey = opts.sort || null, dir = opts.dir || -1;
    var wrap = h('div', { class: 'scroll' }), tbl = h('table', {}), body = h('tbody', {}), headRow = h('tr', {});
    cols.forEach(function (c) {
      var th = h('th', { class: c.num ? 'n' : null, scope: 'col' });
      if (c.sortable === false || opts.plain) th.textContent = c.label;
      else th.appendChild(h('button', { class: 'sorter', type: 'button', text: c.label, onclick: function () {
        dir = sortKey === c.key ? -dir : (c.num ? -1 : 1); sortKey = c.key; draw(); } }));
      headRow.appendChild(th);
    });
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
    }
    tbl.appendChild(h('thead', {}, headRow)); tbl.appendChild(body); wrap.appendChild(tbl); draw();
    wrap.redraw = function (newRows) { rows = newRows; draw(); };
    return wrap;
  };
  CB.csv = function (name, head, rows) {
    var esc = function (v) { v = v == null ? '' : String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var text = [head].concat(rows).map(function (r) { return r.map(esc).join(','); }).join('\n');
    var url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    var a = h('a', { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    if (CB.toast) CB.toast('Downloaded ' + name, { tone: 'info' });
  };

  /* ---------- sign-in with Apify (OAuth, PKCE) ---------- */
  var projectReads = new Map(), readFreshMs = 30000;
  var localHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  var session = 0, renewal = null, hosted = !(localHost && OA.session === false), broker = window.CitebaseSession;
  var remoteId = '', tokenVersion = 0, renewAfter = 0, canRefresh = false, verification = null, authReady = false;
  // The hour of a key is measured with the service's clock: clockAhead is how far it is ahead of this computer's.
  // From EARLY_MS before the end the next key is asked for beside the work, at most once a minute, so a renewal that
  // fails harms nobody while the present key still works.
  var EARLY_MS = 5 * 60 * 1000, EARLY_AGAIN_MS = 60 * 1000, DROPPED_WAIT_MS = 400;
  var clockAhead = 0, signInUntil = 0, earlyAsked = -Infinity, writing = 0;
  function serviceNow() { return Date.now() + clockAhead; }
  // Whose page this is, as an opaque mark (session.js): `mark` in this sign-in, `markBefore` in the one before it in
  // this tab. `place` is the page to return to, kept for that person only.
  var mark = '', markBefore = '', place = null;
  // fresh-sign-in:start
  // Apify can refuse an account's first requests for a short while right after it signs in. Only reads, and the site
  // audit that saves nothing, are asked again, only then, and a little later each time. Returns the wait in
  // milliseconds, or 0 to stop.
  var REFUSED_WAITS_MS = [2000, 5000, 10000, 20000], FRESH_SIGN_IN_MS = 120000;
  function refusalWait(at) {
    var fresh = at.status === 403 && (at.readOnly || at.savesNothing) && at.sinceSignIn <= FRESH_SIGN_IN_MS;
    return fresh ? REFUSED_WAITS_MS[at.tries] || 0 : 0;
  }
  // fresh-sign-in:end
  var WANTED_CHECK_MS = 1000, signedInAt = -Infinity, accountWaits = 0, waitListeners = new Set();
  // Any number of waiting requests is one wait for the page. feedback.js shows it.
  function countWait(by) {
    var before = accountWaits > 0;
    accountWaits += by;
    if ((accountWaits > 0) !== before) waitListeners.forEach(function (tell) { tell(accountWaits > 0); });
  }
  CB.accountWait = { text: 'Apify is still opening your account. Trying again.', active: function () { return accountWaits > 0; },
    onChange: function (listener) { waitListeners.add(listener); return function () { waitListeners.delete(listener); }; } };
  function store(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) {} }
  function stored(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function resetSession() { session++; renewal = null; verification = null; mark = ''; projectReads.clear(); }
  function requireSession(id) { if (id !== session) throw new Error('signed out'); }
  CB.sessionId = function () { return session; };
  CB.endedMessage = 'Your sign-in ended. Sign in again to continue.';
  CB.onSignedOut = function () {};
  function q(o) { return Object.keys(o).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&'); }
  function b64u(buf) { var t = '', a = new Uint8Array(buf); for (var i = 0; i < a.length; i++) t += String.fromCharCode(a[i]); return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function rnd(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return b64u(a); }
  function redirectUri() { return OA.redirectUri || (location.origin + location.pathname); }
  CB.signIn = function () {
    if (hosted) {
      // The visitor's own link, or the page of a sign-in that ended: that one is marked as its person's.
      if (goodPlace(location.hash)) store('cb.after', JSON.stringify({ to: location.hash, whose: stored('cb.whose') }));
      location.assign('/api/session/?start');
      return;
    }
    // Loopback static development can use a registered public client without a session function.
    var verifier = rnd(48), st = rnd(16); store('cb.v', verifier); store('cb.s', st);
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (d) {
      location.assign(OA.authorize + '?' + q({ response_type: 'code', client_id: OA.clientId, redirect_uri: redirectUri(),
        scope: OA.scope || 'full_api_access', state: st, code_challenge: b64u(d), code_challenge_method: 'S256' }));
    });
  };
  async function tokenCall(params, id) {
    params.client_id = OA.clientId;
    var response, tokens;
    try {
      response = await fetch(OA.token, { method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: q(params) });
      tokens = await response.json();
    } catch (_) { /* An interrupted response does not establish that the refresh credential expired. */ }
    requireSession(id);
    if (response && (response.status === 400 || response.status === 401) && tokens && tokens.error === 'invalid_grant') return false;
    if (!response || !response.ok || !tokens || typeof tokens.access_token !== 'string' || !tokens.access_token) {
      throw new Error('Could not renew your Apify sign-in. Check your connection and try again.');
    }
    CB.token = tokens.access_token;
    store('cb.t', CB.token);
    if (tokens.refresh_token) store('cb.r', tokens.refresh_token);
    return true;
  }
  // early: the present key still works, so nothing ends when this fails.
  async function renew(id, attemptedToken, early) {
    requireSession(id);
    if (CB.token !== attemptedToken) return; // Another request already renewed this session.
    var credential = hosted ? null : stored('cb.r');
    var renewed = false;
    if (hosted || credential) {
      if (!renewal) {
        var rotate = hosted ? broker.request('refresh', {sessionId:remoteId, version:tokenVersion, early:early === true}).then(function (result) {
          requireSession(id);
          if (!result.signedIn || result.sessionId !== remoteId) return signedOutOnPurpose(result) ? 'on purpose' : false;
          setHostedSession(result);
          return true;
        }) : tokenCall({ grant_type: 'refresh_token', refresh_token: credential }, id);
        var pending = rotate
          .finally(function () { if (renewal === pending) renewal = null; });
        renewal = pending;
      }
      renewed = await renewal;
      if (renewed === true) return;
    }
    requireSession(id);
    finish(renewed === 'on purpose' ? 'You are signed out.' : CB.endedMessage, renewed === 'on purpose');
    throw new Error('signed out');
  }
  function renewEarly(id) {
    var now = serviceNow();
    if (!hosted || !canRefresh || !renewAfter || writing || now < renewAfter - EARLY_MS || now - earlyAsked < EARLY_AGAIN_MS) return;
    earlyAsked = now;
    renew(id, CB.token, true).catch(function () { /* The present key goes on; asked again in a minute. */ });
  }
  // The credentials of a sign-in. What its person may come back to (cb.after, cb.whose, unsaved words) stays; see leaveNothing.
  CB.forget = function () {
    resetSession();
    CB.token = ''; remoteId = ''; tokenVersion = 0; renewAfter = 0; canRefresh = false; earlyAsked = -Infinity;
    ['cb.t', 'cb.r', 'cb.v', 'cb.s', 'cb.sid', 'cb.pending'].forEach(function (k) { store(k, null); });
  };
  /* A sign-in that ended by itself keeps the person's page and unsaved words for the next sign-in of the same person.
     Signing out on purpose, here or in another tab, leaves nothing for the next person at this computer. */
  function goodPlace(address) { return typeof address === 'string' && address.startsWith('#/') && address.length <= 2048; }
  function finish(message, onPurpose) {
    var whose = stored('cb.whose');
    if (onPurpose) leaveNothing();
    else if (whose && goodPlace(location.hash)) store('cb.after', JSON.stringify({ to: location.hash, whose: whose }));
    else if (!whose && markBefore) {
      // It ended again before the account's name was known: what was kept for the person before stays kept for them.
      store('cb.whose', markBefore);
      if (place) store('cb.after', JSON.stringify(place));
    }
    CB.onSignedOut(message);
  }
  function leaveNothing() {
    place = null; markBefore = '';
    if (CB.typed) CB.typed.forget(); else if (broker && broker.forgetTyped) broker.forgetTyped();
    ['cb.after', 'cb.whose'].forEach(function (k) { store(k, null); });
  }
  // The service says `ended` for a sign-in that was lost. Without it, somebody pressed Sign out, or the 90 days are over.
  function signedOutOnPurpose(result) {
    return !result.ended && !result.changed && !(signInUntil && serviceNow() >= signInUntil);
  }
  // For a tab without a sign-in that still keeps something for its person: did they sign out on purpose meanwhile?
  function signedOutElsewhere(result) {
    if (result.signedIn || result.ended || !stored('cb.whose')) return false;
    leaveNothing();
    return true;
  }
  // Reads the page to return to, once. An address kept by an older version of this page is a plain text.
  function takePlace() {
    var kept = stored('cb.after'), found = null;
    store('cb.after', null);
    try { found = kept.startsWith('#/') ? { to: kept, whose: '' } : JSON.parse(kept || 'null'); } catch (_) { /* Unreadable: no page to return to. */ }
    return found && goodPlace(found.to) ? found : null;
  }
  // Once the account's name is known: is it the same person as before in this tab?
  async function recognize(name, id) {
    if (!hosted || !broker || !broker.markOf) return;
    var account = String(name).toLowerCase(), now = await broker.markOf(account);
    if (id !== session) return;
    if (markBefore && markBefore !== now) await broker.forgetTypedOfOthers(account);
    if (id !== session) return;
    markBefore = ''; mark = now; store('cb.whose', now);
  }
  // Whether a page waits for its person, and that page, or null when somebody else signed in.
  CB.hasPlace = function () { return !!place; };
  CB.comeBack = async function () {
    var kept = place, id = session;
    if (!kept) return null;
    var name = await CB.whoami();
    if (id !== session || place !== kept) return null;
    place = null;
    if (name && mark) return mark === kept.whose ? kept.to : null;
    store('cb.after', JSON.stringify(kept)); // Nobody could say who this is: ask again when the page is opened next.
    return null;
  };
  CB.signOut = async function () {
    store('cb.out', null); // Retired marker from the old automatic Apify redirect.
    // Which app this tab was connecting is nobody else's business (connect-steps.js).
    ['cb.connect.return', 'cb.connect.page', 'cb.connect.problem'].forEach(function (k) { store(k, null); });
    var id = session;
    var result = hosted ? await broker.request('logout', {sessionId:remoteId}) : {};
    leaveNothing(); // Only now: after a sign-out that failed the person goes on writing.
    if (id === session) {
      CB.onSignedOut(result.changed ? 'The account in this browser changed.' : 'You are signed out.');
      if (result.changed) location.replace(location.pathname);
    }
  };
  // What a "Sign out" button does. label: where its words are, the button itself unless given.
  CB.signOutWith = async function (button, label) {
    label = label || button;
    var words = label.textContent;
    button.disabled = true; label.textContent = 'Signing out…';
    try { await CB.signOut(); }
    catch (_) {
      button.disabled = false; label.textContent = words;
      CB.toast('Could not sign out. Check your connection and try again.', true);
    }
  };
  function setHostedSession(result) {
    if (typeof result.accessToken !== 'string' || !result.accessToken || !result.sessionId) throw new Error('Sign-in unavailable.');
    if (stored('cb.sid') !== result.sessionId) {
      store('cb.pending', null);
      markBefore = stored('cb.whose'); store('cb.whose', null);
    }
    if (Number.isFinite(result.clockAhead)) clockAhead = result.clockAhead;
    signInUntil = 1000 * result.sessionUntil;
    if (remoteId !== result.sessionId) resetSession();
    remoteId = result.sessionId; tokenVersion = result.version; CB.token = result.accessToken;
    renewAfter = 1000 * Math.min(result.sessionUntil, result.expiresAt || result.sessionUntil);
    canRefresh = result.canRefresh === true;
    store('cb.sid', remoteId);
  }
  function verifyAccount(id) {
    requireSession(id);
    if (verification) return verification;
    var current = broker.request('verify', {sessionId:remoteId}).then(function (result) {
      requireSession(id);
      if (!result.signedIn || result.sessionId !== remoteId) {
        var onPurpose = signedOutOnPurpose(result);
        finish(result.changed ? 'The account in this browser changed.' : onPurpose ? 'You are signed out.' : CB.endedMessage, onPurpose);
        if (result.changed) location.replace(location.pathname);
        throw new Error('signed out');
      }
      setHostedSession(result);
    }).finally(function () { if (verification === current) verification = null; });
    verification = current;
    return current;
  }
  async function hostedAuth() {
    if (!broker) return 'unavailable';
    var code = QS.get('code'), reason = QS.get('error'), state = QS.get('state');
    var fromSignIn = QS.get('signin') === '1';
    if (code || reason || fromSignIn) history.replaceState(null, '', location.pathname + location.hash);
    var result;
    if (code || reason) {
      var fields = {code:code, state:state};
      if (state && state === stored('cb.s')) fields.legacyVerifier = stored('cb.v');
      store('cb.v', null); store('cb.s', null);
      try { result = await broker.request(reason ? 'cancel' : 'exchange', fields); }
      catch (_) { return 'failed'; }
      if (reason) return 'cancelled';
    } else {
      try { result = await broker.request('restore'); } catch (_) { return 'unavailable'; }
    }
    if (result.signedIn) {
      setHostedSession(result);
      CB.justSignedIn = Boolean(code);
      if (code) signedInAt = Date.now();
      var target = takePlace(), elsewhere = /^#\/./.test(location.hash);
      if (target && target.whose) place = elsewhere ? null : target;
      else if (target && code) history.replaceState(null, '', location.pathname + target.to); // the visitor's own link
      return 'in';
    }
    // `?signin=1` only comes from a Sign in click, so going on to Apify is what the visitor asked for.
    if (fromSignIn) { CB.signIn(); return 'redirecting'; }
    if (signedOutElsewhere(result)) history.replaceState(null, '', location.pathname);
    return result.ended ? 'ended' : 'out';
  }
  if (hosted && broker) {
    var wakeTimer;
    function reconcile() {
      if (CB.demo || !authReady) return;
      clearTimeout(wakeTimer);
      wakeTimer = setTimeout(function () {
        if (remoteId) verifyAccount(session).catch(function () { /* Offline: verify again before any write. */ });
        else broker.request('status').then(function (result) {
          if (!remoteId && (result.signedIn || signedOutElsewhere(result))) location.reload();
        }).catch(function () {});
      }, 40);
    }
    broker.onChange(function (event) {
      if (CB.demo) return;
      if (event.kind === 'check') { reconcile(); return; }
      if (!remoteId) { if (event.kind === 'in') location.reload(); else if (event.kind === 'out') reconcile(); return; }
      if (event.kind === 'out' && event.sessionId === remoteId) finish('You are signed out.', true);
      if (event.kind === 'ended' && event.sessionId === remoteId) finish(CB.endedMessage, false);
      if (event.kind === 'in' && event.sessionId !== remoteId) {
        finish('The account in this browser changed. Open the dashboard to continue.', false);
        location.reload();
      }
    });
    window.addEventListener('focus', reconcile);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) reconcile(); });
    window.addEventListener('pageshow', function (event) { if (event.persisted && !CB.demo) location.reload(); });
  }
  CB.startAuth = async function () {
    if (CB.demo) return 'demo';
    if (hosted && broker && broker.cookiesOff && broker.cookiesOff()) return 'cookies';
    if (hosted) { var state = await hostedAuth(); authReady = true; return state; }
    var savedToken = stored('cb.t');
    if (savedToken !== CB.token) {
      if (CB.token) store('cb.pending', null);
      resetSession();
      CB.token = savedToken;
    }
    if (QS.get('code')) {
      var ok = QS.get('state') && QS.get('state') === stored('cb.s'), ver = stored('cb.v'), code = QS.get('code');
      store('cb.v', null); store('cb.s', null);
      history.replaceState(null, '', location.pathname + location.hash);
      if (!ok || !ver) return 'failed';
      CB.forget();
      try {
        return await tokenCall({ grant_type: 'authorization_code', code: code, redirect_uri: redirectUri(), code_verifier: ver }, session) ? 'in' : 'failed';
      } catch (_) { return 'failed'; }
    }
    if (QS.get('error')) { history.replaceState(null, '', location.pathname + location.hash); return 'cancelled'; }
    if (!CB.token && QS.get('signin') === '1') {
      history.replaceState(null, '', location.pathname + location.hash);
      CB.signIn();
      return 'redirecting';
    }
    return CB.token ? 'in' : 'out';
  };
  // Asked once in each sign-in: the answer cannot change in it. No answer: asked again the next time.
  var asked = { id: null, name: null };
  CB.whoami = function () {
    if (CB.demo) return Promise.resolve(null);
    if (asked.id === session) return asked.name;
    var mine = asked = { id: session, name: nameOf(session) };
    mine.name.then(function (name) { if (!name && asked === mine) asked = { id: null, name: null }; });
    return mine.name;
  };
  function nameOf(id) {
    return apify('GET', 'users/me').then(function (user) { return (user && user.username) || null; })
      .then(function (name) { return name ? recognize(name, id).catch(function () {}).then(function () { return name; }) : null; })
      .catch(function () { return null; });
  }

  /* ---------- Citebase calls ---------- */
  var readTools = new Set(['get_history', 'quote_cost', 'next_steps', 'get_playbook', 'measure_recommendation_share',
    'check_ai_content', 'check_outreach_draft', 'dashboard_storage_review', 'dashboard_settings_read']);
  // Some list/get operations also create records or pause an expired schedule. Only replay known reads.
  var readWork = new Set(['project_focus', 'brief_get', 'opportunities_list', 'changes_list', 'runs_list', 'prospects_list',
    'onboarding_get', 'research_get', 'research_plan', 'outreach_prepare', 'outreach_status', 'alerts_list', 'assistant_tasks',
    'outreach_queue', 'drop_diagnosis', 'speed_get', 'speed_plan', 'replies_to_check', 'indexnow_status', 'content_drafts_list',
    'check_job_get', 'names_preview', 'share_get', 'project_export', 'business_get', 'waiting_counts']);
  // Everything that changes a project: afterwards its saved reads are loaded again. tests/work-operations.test.cjs
  // fails when an operation of the service is in neither list.
  var workWrites = new Set(['review_done', 'onboarding_suggest', 'onboarding_save', 'questions_update', 'research_import', 'citation_prospect_save', 'outreach_claim',
    'brief_save', 'action_save', 'action_recheck', 'schedule_apply', 'schedule_pause',
    'schedule_resume', 'prospect_save', 'draft_save', 'draft_approve', 'digest_save', 'offer_dismiss', 'offer_measure_record', 'speed_import', 'replies_import',
    'indexnow_setup', 'indexnow_verify', 'indexnow_submit',
    'content_draft_save', 'project_rename', 'project_delete', 'check_job_save', 'check_job_clear',
    'plays_import', 'outreach_settings', 'outreach_finish', 'dnc_save', 'doc_link_save', 'doc_import_save', 'doc_put_back',
    'outlook_replies_save', 'outreach_release', 'outreach_undo', 'contact_confirm', 'reply_decide', 'people_message', 'share_stop', 'business_save', 'project_restore']);
  function safeRead(tool, args) {
    return readTools.has(tool) || (tool === 'project_work' && readWork.has(args.operation))
      || (tool === 'save_results' && args.check_only === true);
  }
  // A site audit without a project only reads the website: nothing is saved, so a refused one may be asked again.
  // It runs on the person's account, so it is never sent again when the connection was lost and it may be running.
  function savesNothing(tool, args) { return tool === 'audit_site' && !args.project; }
  function changesProject(tool, args) {
    return args.project && ((tool === 'save_results' && args.check_only !== true) || tool === 'audit_site' || tool === 'scheduled_check'
      || (tool === 'import_ai_results' && args.save === true) || (tool === 'project_work' && workWrites.has(args.operation)));
  }
  // Work that runs on the person's own account. When Apify refuses it, the sentence is about a check, and only then.
  function startsRun(tool) { return tool === 'audit_site' || tool === 'scheduled_check'; }
  // Some questions also tidy up a little, such as a list that pauses an ended schedule. They are not sent twice after an
  // answer that was lost, but like every question they end when no answer comes.
  function doingOf(tool, args) {
    return safeRead(tool, args) || (tool === 'project_work' && !workWrites.has(args.operation)) ? 'read' : startsRun(tool) ? 'start' : 'save';
  }
  // What an error without words of its own says. doing: 'read', 'save' or 'start'.
  function troubleWords(service, status, doing) {
    var next = doing === 'read' ? 'Try again in a moment.' : 'Review the project or Activity to see whether the change went through.';
    if (status === 429) return service + ' is busy right now. Wait a minute, then try again.';
    if (status === 403) return 'Apify did not let Citebase do this. Wait a minute, then try again.';
    if (status >= 500) return service + ' is not answering right now. ' + next;
    return service + ' could not do that. ' + next;
  }
  function requestError(service, status, detail, doing) {
    const message = typeof detail === 'string' ? detail : detail && detail.message;
    const raw = typeof message === 'string' && message ? message : '';
    // A refusal can arrive with an error status too. It is worded for AI assistants, so the page shows the plain version.
    const plain = raw && CB.plainError ? CB.plainError(raw) : null;
    const error = new Error(plain ? CB.plainMessage(raw) : raw || troubleWords(service, status, doing));
    error.status = status;
    error.doing = doing;
    if (raw) error.raw = raw;
    if (plain) error.plain = plain;
    if (detail && typeof detail.type === 'string') error.type = detail.type;
    // Apify's own reasons speak about the person's plan or limits. Every screen shows the one plain sentence instead.
    const refused = CB.usage && CB.usage.refusal(error);
    if (refused) error.message = refused;
    return error;
  }
  var canonicalActorRun = 'https://khadinakbar--citebase.apify.actor/run';
  function trustedActorRun(url) {
    if (url === canonicalActorRun) return true;
    var origin = location.origin;
    return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin) && url === origin + '/run';
  }
  async function authenticatedJson(service, url, init, readOnly, repeatable, wanted, doing) {
    var wait = { on: false, limit: null, doing: doing || (readOnly ? 'read' : 'save') };
    if (!readOnly) writing++;
    try { return await sendSigned(service, url, init, readOnly, repeatable, wait, wanted); }
    finally { if (!readOnly) writing--; if (wait.on) countWait(-1); if (wait.limit) wait.limit.done(); }
  }
  // A read that gets no answer at all ends after a while, so no page waits for ever. A change is never cut off: it may
  // still be saved.
  var READ_LIMIT_MS = 120000;
  function readLimit() {
    var stop = new AbortController(), limit = { signal: stop.signal, late: false, done: function () { clearTimeout(timer); } };
    var timer = setTimeout(function () { limit.late = true; stop.abort(); }, READ_LIMIT_MS);
    return limit;
  }
  function tooLate(service) { return Object.assign(new Error(service + ' did not answer in time. Try again.'), { late: true }); }
  // wanted(): whether somebody still waits for this answer. Once it says no, nothing is sent any more.
  async function sendSigned(service, url, init, readOnly, repeatable, waiting, wanted) {
    var actor = service === 'Citebase';
    if (actor && !trustedActorRun(url)) throw new Error('The Citebase service address is not recognized.');
    var relay = actor && hosted && CB.hasProjectWork && url === canonicalActorRun;
    if (relay) {
      // The Standby gateway does not allow a browser preflight with the project's caller header.
      // No init.mode here: with 'same-origin' Safari sends "Origin: null" from this no-referrer page, and the relay refuses it.
      url = '/api/actor/';
      init.credentials = 'same-origin';
      init.cache = 'no-store';
      init.headers['X-Citebase-Session'] = '1';
    }
    var id = session;
    // The service itself renews a key that ran out, by its own clock, and only then.
    if (hosted && (!readOnly || (renewAfter && serviceNow() + 5000 >= renewAfter))) await verifyAccount(id);
    renewEarly(id);
    var asks = waiting.doing === 'read', advice = asks ? 'Check your connection and try again.' : 'Review the project or Activity to see whether the change went through.';
    var refusals = 0, dropped = false;
    for (var attempt = 0; attempt < 2; attempt++) {
      requireSession(id);
      if (wanted && !wanted()) throw new Error('Nobody waits for this any more, so it was not sent.');
      var token = CB.token;
      init.headers.Authorization = 'Bearer ' + token;
      if (actor && !relay && token && CB.hasProjectWork) {
        // An explicitly configured local Actor can authenticate the browser directly.
        init.headers['X-Apify-Authorization'] = init.headers.Authorization;
        init.headers['X-Citebase-Authorization'] = init.headers.Authorization;
      }
      let response;
      if (asks && typeof AbortController === 'function') {
        if (waiting.limit) waiting.limit.done();
        waiting.limit = readLimit(); init.signal = waiting.limit.signal;
      }
      try { response = await fetch(url, init); }
      catch (_) {
        requireSession(id);
        if (waiting.limit && waiting.limit.late) throw tooLate(service);
        // Hosted: the relay and Apify both say 401 in a way the page can read, so a dropped read is only asked again.
        // Without the relay an opaque gateway 401 and a lost response look the same.
        if (dropped || attempt || !readOnly || (!hosted && !stored('cb.r'))) throw new Error('Could not reach ' + service + '. ' + advice);
        if (hosted) {
          dropped = true; attempt--;
          await new Promise(function (resolve) { setTimeout(resolve, DROPPED_WAIT_MS); });
          continue;
        }
      }
      requireSession(id);
      if (relay && !readOnly && response && response.status === 401 &&
          (!response.headers || response.headers.get('X-Citebase-Not-Dispatched') !== '1')) {
        // Only the relay can confirm that a rejected write never reached the Actor.
        throw requestError(service, 401, 'Citebase could not confirm this change. ' + advice, waiting.doing);
      }
      if (!response || (response.status === 401 && !attempt)) {
        await renew(id, token);
        continue;
      }
      var wait = refusalWait({ status: response.status, readOnly: readOnly, savesNothing: repeatable === true, tries: refusals, sinceSignIn: Date.now() - signedInAt });
      if (wait) {
        refusals++; attempt--;
        if (!waiting.on) { waiting.on = true; countWait(1); }
        var step = wanted ? WANTED_CHECK_MS : wait;
        for (var left = wait; left > 0 && (!wanted || wanted()); left -= step) await new Promise(function (resolve) { setTimeout(resolve, Math.min(left, step)); });
        continue;
      }
      if (response.status === 204) return {response: response, json: null};
      var json = await response.json().catch(function () { return null; });
      requireSession(id);
      if (waiting.limit && waiting.limit.late && json === null) throw tooLate(service);
      if (!response.ok) throw requestError(service, response.status, json && json.error, waiting.doing);
      if (json === null) throw Object.assign(new Error(service + ' sent a reply this page could not read. ' + advice), { unread: true });
      return {response: response, json: json};
    }
  }
  async function call(tool, args = {}, wanted) {
    if (CB.demo) return window.CB_DEMO.call(tool, args);
    var id = session;
    var changedProject = changesProject(tool, args) ? args.project : null;
    try {
      var reply = await authenticatedJson('Citebase', API + '/run', { method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool: tool, arguments: args }) }, safeRead(tool, args), savesNothing(tool, args), wanted, doingOf(tool, args));
      var json = reply.json;
      if (!json || !json.ok) {
        // The reply is worded for AI assistants; the page shows the plain version and keeps the original for support.
        var raw = (json && json.error) || 'Citebase could not answer.', plain = CB.plainError ? CB.plainError(raw) : null;
        var failure = new Error(plain ? CB.plainMessage(raw) : raw);
        failure.raw = raw;
        if (plain) failure.plain = plain;
        throw failure;
      }
      return json.result;
    } finally {
      // A saved change can reach the server even if its confirmation never reaches this tab.
      if (id === session && changedProject) {
        projectReads.delete(changedProject);
        projectReads.delete('');
      }
    }
  }
  // wanted: optional, see sendSigned. For a call whose screen can be left while it still waits to be sent.
  CB.tool = function (tool, args, wanted) { return call(tool, args || {}, wanted); };
  // One answer for everybody who asks the same while it is on its way. A question without an answer for JOIN_MS is left
  // alone, so "Try again" really asks again. keep: the answer also serves whoever asks in the next readFreshMs.
  // fresh: something may just have changed, so only a question of the same moment is good enough.
  var JOIN_MS = 25000, FRESH_JOIN_MS = 1000;
  function cachedRead(project, key, fresh, keep, load) {
    var entries = projectReads.get(project);
    if (!entries) { entries = new Map(); projectReads.set(project, entries); }
    var entry = entries.get(key);
    var age = entry && Date.now() - entry.asked;
    if (entry && (entry.pending ? age < (fresh ? FRESH_JOIN_MS : JOIN_MS) : !fresh && Date.now() < entry.expires)) return entry.promise;
    var id = session;
    entry = {pending: true, asked: Date.now()};
    entries.set(key, entry);
    entry.promise = load().then(function (result) {
      requireSession(id);
      // Invalidation detaches these entries, so a late response cannot replace a newer read.
      entry.pending = false;
      entry.expires = Date.now() + readFreshMs;
      if (!keep && entries.get(key) === entry) entries.delete(key);
      return result;
    }, function (error) {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    });
    return entry.promise;
  }
  // The question as a text, whatever the order of its fields. null: it holds something that is no plain text.
  function questionKey(operation, data) {
    try { return operation + ':' + JSON.stringify(data, function (_, value) {
      if (value === undefined || typeof value === 'function') throw new Error('not plain');
      return value && typeof value === 'object' && !Array.isArray(value)
        ? Object.keys(value).sort().reduce(function (out, key) { out[key] = value[key]; return out; }, {}) : value;
    }); } catch (_) { return null; }
  }
  // Everybody gets a copy: what one page does with its answer is never seen by another page.
  function copyOf(answer) { return answer && typeof answer === 'object' ? JSON.parse(JSON.stringify(answer)) : answer; }
  CB.work = function (project, operation, data, fresh) {
    data = data || {};
    if (CB.demo) return Promise.resolve().then(function () { return CB.demoWork(project, operation, data); });
    if (!CB.hasProjectWork) return Promise.reject(new Error('Explore this workflow in the sample project.'));
    function load() {
      return call('project_work', { project: project, operation: operation, data: data })
        .then(function (reply) { return reply.result; });
    }
    // A change is always sent by itself. Only a question is shared, and only the queue of next steps is kept for a while.
    var key = workWrites.has(operation) ? null : questionKey(operation, data);
    return key === null ? load() : cachedRead(project, key, fresh, operation === 'project_focus', load).then(copyOf);
  };
  async function apify(method, path, body) {
    if (CB.demo) return window.CB_DEMO.apify(method, path, body);
    var init = { method: method, headers: {}, redirect: 'error' };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    var reply = await authenticatedJson('Apify', 'https://api.apify.com/v2/' + path, init, method === 'GET' || method === 'HEAD', false, null,
      method === 'POST' && /^acts\/[^/]+\/runs\b/.test(path) ? 'start' : null);
    var json = reply.json;
    return json && json.data !== undefined ? json.data : json;
  }
  CB.apify = apify;
  CB.history = function (project, fresh) {
    return cachedRead(project || '', 'history', fresh, true, function () {
      return call('get_history', project ? { project: project } : {});
    });
  };
  CB.saveTodo = function (project, items) {
    return call('save_results', { project: project, todo: items });
  };
  CB.refresh = function () { projectReads.clear(); };
})();
