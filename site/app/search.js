/* Search tab: the Google Search Console report with insights, trend, positions,
   brand split, pages, countries, devices, quick wins and every query. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, num = CB.num, day = CB.day, D = CB.searchData;
  var PAGE_ROWS = 5, QUERY_ROWS = 5;
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  // replaceChildren would print "null" for a missing optional node.
  function put(el) { el.replaceChildren.apply(el, Array.prototype.slice.call(arguments, 1).filter(Boolean)); }
  function card(title, sub, cls) {
    var top = h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: title }), sub ? h('p', { class: 'sub', text: sub }) : null));
    return h('section', { class: 'card sr-card' + (cls ? ' ' + cls : '') }, top);
  }
  function rate(clicks, impressions) { return isNum(impressions) && impressions ? ((clicks || 0) / impressions * 100).toFixed(1) + '%' : '–'; }
  function place(p) { return isNum(p) ? p.toFixed(1) : '–'; }
  function niceMax(vals) { var m = Math.max.apply(null, vals.concat([1])), p = Math.pow(10, Math.floor(Math.log10(m))); return Math.ceil(m / p) * p; }
  // A change line under a number. Lower is better for position.
  function delta(now, before, kind, period) {
    if (!isNum(now) || !isNum(before)) return null;
    var d, text;
    if (kind === 'position') { d = before - now; text = Math.abs(d).toFixed(1) + (Math.abs(d).toFixed(1) === '1.0' ? ' place' : ' places'); }
    else if (kind === 'rate') { d = (now - before) * 100; text = Math.abs(d).toFixed(1) + ' pts'; }
    else { d = now - before; text = before ? Math.round(Math.abs(d) / before * 100) + '%' : num(Math.abs(d)); }
    if (Math.abs(d) < (kind === 'count' ? 0.5 : 0.05) || text === '0%') return h('span', { class: 'sr-delta flat', title: 'Same as ' + period, text: '＝ same' });
    return h('span', { class: 'sr-delta delta ' + (d > 0 ? 'up' : 'down'), title: (d > 0 ? 'Up' : 'Down') + ' ' + text + ' vs ' + period, text: (d > 0 ? '▲ ' : '▼ ') + text });
  }
  // A tile is a button when its measure has daily data: pressing it swaps the "Every day" chart.
  function tile(label, value, change, hint, series, key, state) {
    var kids = [h('span', { class: 'sr-k', text: label }), h('b', { class: 'sr-v', text: value }), change || null, series ? CB.spark(series) : null];
    if (!key) return h('div', { class: 'sr-kpi', title: hint || null, 'aria-label': hint ? label + ' ' + value + '. ' + hint : null }, kids);
    var btn = h('button', { type: 'button', class: 'sr-kpi is-switch', 'data-metric': key, 'aria-pressed': String(state.metric === key),
      title: hint || ('Show ' + label.toLowerCase() + ' every day'), 'aria-label': label + ' ' + value + (hint ? '. ' + hint : '') + '. Show it every day' }, kids);
    btn.addEventListener('click', function () { state.metric = key; state.onmetric(); });
    return btn;
  }
  function dayCtr(d) { return d.impressions ? d.clicks / d.impressions : null; }
  function ctrOf(t) { return t ? (isNum(t.ctr) ? t.ctr : t.impressions ? t.clicks / t.impressions : null) : null; }
  function kpis(slot, r, state) {
    var t = r.totals, p = r.prevTotals, period = 'previous ' + (r.days || 28) + ' days';
    var dl = r.daily || [], show = dl.length > 1, k = show ? function (key) { return key; } : function () { return null; };
    put(slot, tile('Clicks', num(t.clicks), p && delta(t.clicks, p.clicks, 'count', period), null, show && dl.map(function (d) { return d.clicks; }), k('clicks'), state),
      tile('Impressions', num(t.impressions), p && delta(t.impressions, p.impressions, 'count', period), 'Times Google showed your site', show && dl.map(function (d) { return d.impressions; }), k('impressions'), state),
      tile('Click rate', isNum(ctrOf(t)) ? (ctrOf(t) * 100).toFixed(1) + '%' : '–', p && delta(ctrOf(t), ctrOf(p), 'rate', period), null, show && dl.map(dayCtr), k('ctr'), state),
      tile('Average position', place(t.position), p && delta(t.position, p.position, 'position', period), '1 is the top result',
        show && dl.map(function (d) { return isNum(d.position) ? -d.position : null; }), show && dl.some(function (d) { return isNum(d.position); }) ? 'position' : null, state));
    return p ? '▲▼ vs ' + period : r.comparedFrom ? 'Google has too few days of your site to compare yet. Your first full comparison comes on ' + CB.day(r.comparedFrom) + '.' : null;
  }
  var METRICS = {
    clicks: { name: 'Clicks', get: function (d) { return d.clicks; }, fmt: function (v) { return v == null ? '–' : num(v); } },
    impressions: { name: 'Impressions', get: function (d) { return d.impressions; }, fmt: function (v) { return v == null ? '–' : num(v); } },
    ctr: { name: 'Click rate', get: function (d) { var c = dayCtr(d); return c == null ? null : Math.round(c * 1000) / 10; }, fmt: function (v) { return v == null ? '–' : v.toFixed(1) + '%'; } },
    position: { name: 'Average position', get: function (d) { return isNum(d.position) ? d.position : null; }, fmt: function (v) { return v == null ? '–' : v.toFixed(1); } }
  };
  function trend(slot, r, metric) {
    var daily = r.daily, prev = r.prevDaily || [], off = prev.length - daily.length, M = METRICS[metric] || METRICS.clicks;
    if (daily.length < 2) { put(slot, h('p', { class: 'note', text: 'Too few days for a trend.' })); return; }
    var vals = daily.map(M.get);
    var before = prev.length ? daily.map(function (_, i) { var x = prev[i + off]; return x ? M.get(x) : null; }) : null;
    var series = [{ name: 'This period', cls: 'cb', vals: vals }];
    if (before) series.push({ name: 'Period before', cls: 'sr-prev', vals: before });
    put(slot, CB.lineChart({ labels: daily.map(function (d) { return CB.short(d.date); }), height: 210, width: 640,
      max: niceMax(vals.concat((before || []).filter(isNum)).filter(isNum)), fmt: M.fmt,
      aria: M.name + ' per day' + (metric === 'position' ? ' (1 is the top result)' : ''), series: series,
      tipTitle: function (i) { return day(daily[i].date); },
      tipExtra: function (i) { var d = daily[i]; return ['Click rate ' + rate(d.clicks, d.impressions), 'Average position ' + place(d.position)]; } }),
      before ? h('div', { class: 'legend sr-legend' }, h('span', {}, h('i', { class: 'sr-prevk' }), 'Previous')) : null);
  }
  function seg(options, value, onpick, label) {
    var group = h('div', { class: 'seg', role: 'group', 'aria-label': label });
    options.forEach(function (o) {
      var button = h('button', { type: 'button', 'aria-pressed': String(o[0] === value), text: o[1] });
      button.addEventListener('click', function () {
        Array.prototype.forEach.call(group.children, function (b) { b.setAttribute('aria-pressed', String(b === button)); });
        onpick(o[0]);
      });
      group.append(button);
    });
    return group;
  }
  function insightList(model, days) {
    var list = D.insights(model, days);
    if (!list.length) return null;
    var c = card('What changed', 'Worked out from your Search Console numbers. Tap a row, or hover it, for the full sentence.', 'sr-insights');
    c.append(h('ul', { class: 'sr-says' }, list.map(function (i) {
      return h('li', { class: 'is-' + i.tone, title: i.text, 'aria-label': i.big + ' ' + i.label + '. ' + i.text }, h('b', { class: 'sr-big', text: i.big }), h('span', { class: 'sr-lbl', text: i.label }));
    })));
    return c;
  }
  function meterBar(part) {
    var fill = h('i', {});
    fill.style.setProperty('--w', String(Math.max(0, Math.min(1, part || 0))));
    return h('span', { class: 'sr-bar', 'aria-hidden': 'true' }, fill);
  }
  function days(model) { return model.daily.length || 28; }
  function positionCard(model) {
    var now = D.bands(model.rows), before = model.previous && model.previous.rows.length ? D.bands(model.previous.rows) : null;
    var total = now.reduce(function (n, b) { return n + b.count; }, 0);
    var c = card('Where you rank', 'Searches by average position, last ' + days(model) + ' days.');
    c.append(h('ol', { class: 'sr-bands' }, now.map(function (b, i) {
      return h('li', { class: 'sr-band is-' + b.key }, h('span', { class: 'sr-k', text: b.label }), h('b', { text: num(b.count) }),
        meterBar(total ? b.count / total : 0),
        h('span', { class: 'sr-hint', title: (before ? 'Was ' + num(before[i].count) + ' searches before. ' : '') + num(b.clicks) + ' clicks', 'aria-label': num(b.clicks) + ' clicks', text: num(b.clicks) }));
    })));
    return c;
  }
  function brandCard(model) {
    var c = card('Brand and other searches', 'Clicks from people who searched your name, and from everyone else, last ' + days(model) + ' days.');
    if (!model.terms.length) { c.append(h('p', { class: 'note', text: 'Add your brand name in setup to split these.' })); return c; }
    var brand = model.rows.filter(function (r) { return D.isBranded(r.term, model.terms); });
    var other = model.rows.filter(function (r) { return !D.isBranded(r.term, model.terms); });
    var clicks = D.totals(model.rows).clicks;
    c.append(h('div', { class: 'sr-split' }, [['Your name', brand, 'Searched your name'], ['Other', other, 'Did not search your name']].map(function (g) {
      var t = D.totals(g[1]);
      return h('div', { class: 'sr-split-row', title: g[2] + ': ' + num(t.clicks) + ' clicks' }, h('span', { class: 'sr-k', text: g[0] }), h('b', { text: num(t.clicks), 'aria-label': g[2] + ': ' + num(t.clicks) + ' clicks' }),
        meterBar(clicks ? t.clicks / clicks : 0), h('span', { class: 'sr-hint', text: num(g[1].length) + ' searches' }));
    })), h('details', { class: 'sr-fold' }, h('summary', { text: 'How this is counted' }),
      h('p', { class: 'note', text: 'Brand searches contain ' + model.terms.map(function (t) { return '“' + t + '”'; }).join(' or ') + '.' }), hiddenNote(model)));
    return c;
  }
  // Why the search list adds up to fewer clicks than the headline total.
  function hiddenNote(model) {
    var gap = D.hiddenClicks(model);
    if (!gap) return null;
    return h('p', { class: 'note sr-hidden', text: 'Your ' + num(gap.all) + ' clicks include ' + num(gap.hidden) +
      ' from searches Google does not list' + (gap.capped ? ': ones it keeps private, and any past the first 1,000' : ', because they are very rare or personal') +
      '. So the searches here add up to ' + num(gap.listed) + ' clicks.' });
  }
  // A thin bar under a number, sized against the biggest value in the list. Hidden from screen readers: the number is the text.
  function miniBar(part) { var fill = h('i', {}); fill.style.setProperty('--w', String(Math.max(0, Math.min(1, part || 0)))); return h('span', { class: 'sr-mini', 'aria-hidden': 'true' }, fill); }
  function moreButton(left, onclick) { return h('button', { type: 'button', class: 'btn ghost small sr-more', 'aria-label': 'Show ' + left + ' more', text: 'More', onclick: onclick }); }
  function signed(d) {
    if (!isNum(d) || !Math.round(d)) return h('span', { class: 'sr-delta flat', text: '0' });
    return h('span', { class: 'delta ' + (d > 0 ? 'up' : 'down'), text: (d > 0 ? '+' : '−') + num(Math.abs(d)) });
  }
  function pagesCard(model) {
    if (!model.pages.length) return null;
    var c = card('Top pages', 'Pages Google sent people to, last ' + days(model) + ' days.'), shown = PAGE_ROWS, slot = h('div', { class: 'gr-rows' });
    var hasPrev = !!(model.previous && model.previous.pages.length);
    var head = ['Page', 'Clicks'].concat(hasPrev ? ['Change'] : [], ['Impressions', 'Click rate', 'Position']);
    function draw() {
      var top = Math.max.apply(null, model.pages.map(function (x) { return x.clicks || 0; }));
      var rows = model.pages.slice(0, shown).map(function (p) {
        var link = CB.safeUrl(p.page), b = model.prevByPage[p.page], path = D.pathOf(p.page);
        var name = link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer', text: path, title: p.page }) : h('span', { text: path });
        // data-label lets a phone show each number with its name (the row stacks, see search.css).
        return h('tr', {}, h('td', { class: 'sr-path' }, name), h('td', { class: 'n sr-bn', 'data-label': 'Clicks' }, h('span', { text: num(p.clicks) }), miniBar(top ? p.clicks / top : 0)),
          hasPrev ? h('td', { class: 'n', 'data-label': 'Change' }, b ? signed((p.clicks || 0) - (b.clicks || 0)) : h('span', { class: 'sr-new', text: 'new' })) : null,
          h('td', { class: 'n', 'data-label': 'Impressions', text: num(p.impressions) }), h('td', { class: 'n', 'data-label': 'Click rate', text: rate(p.clicks, p.impressions) }),
          h('td', { class: 'n', 'data-label': 'Position', text: place(p.position) }));
      });
      put(slot, h('div', { class: 'scroll' }, h('table', { class: 'gr-table sr-stack' },
        h('thead', {}, h('tr', {}, head.map(function (t, i) { return h('th', { scope: 'col', class: i ? 'n' : null, text: t }); }))), h('tbody', {}, rows))),
        shown < model.pages.length ? moreButton(Math.min(PAGE_ROWS, model.pages.length - shown), function () { shown += PAGE_ROWS; draw(); }) : null);
    }
    draw(); c.append(slot);
    return c;
  }
  function placesCard(model) {
    if (!model.countries.length && !model.devices.length) return null;
    var row = h('div', { class: 'grid2 even sr-places' });
    if (model.countries.length) {
      var top = model.countries.slice(0, 8), useClicks = top.some(function (x) { return x.clicks > 0; });
      var c = card('Countries', (useClicks ? 'Clicks' : 'Impressions') + ' by country, last ' + days(model) + ' days.');
      c.append(CB.barChart({ aria: (useClicks ? 'Clicks' : 'Impressions') + ' by country', labelWidth: 130, width: 460,
        items: top.map(function (x) { return { label: D.countryName(x.country), value: (useClicks ? x.clicks : x.impressions) || 0,
          tip: [num(x.clicks) + ' clicks', num(x.impressions) + ' impressions', 'Average position ' + place(x.position)] }; }) }));
      row.append(c);
    }
    if (model.devices.length) {
      var all = model.devices.reduce(function (n, x) { return n + (x.clicks || 0); }, 0), d = card('Devices', 'Share of clicks by device.');
      d.append(h('div', { class: 'sr-split' }, model.devices.map(function (x) {
        return h('div', { class: 'sr-split-row' }, h('span', { class: 'sr-k', text: D.deviceName(x.device) }),
          h('b', { text: all ? Math.round((x.clicks || 0) / all * 100) + '%' : num(x.clicks) }), meterBar(all ? (x.clicks || 0) / all : 0),
          h('span', { class: 'sr-hint', title: num(x.impressions) + ' impressions · position ' + place(x.position) + ' · ' + num(x.clicks) + ' clicks', 'aria-label': num(x.clicks) + ' clicks', text: num(x.clicks) }));
      })));
      row.append(d);
    }
    return row;
  }
  function winsCard(model) {
    var wins = model.rows.filter(D.quickWin).sort(function (a, b) { return b.impressions - a.impressions; }).slice(0, 5);
    if (!wins.length) return null;
    var c = card('Quick wins', 'People see you for these searches but rarely click. Put the exact words in the page title, main heading and first lines, or build a page that answers the search.', 'sr-wins');
    var topShown = Math.max.apply(null, wins.map(function (x) { return x.impressions || 0; }));
    c.append(h('ul', { class: 'sr-winlist sr-winbars' }, wins.map(function (r) {
      return h('li', {}, h('b', { text: r.term }), h('span', { class: 'sr-bn', title: 'Position ' + place(r.position) + ' · ' + num(r.clicks) + ' clicks', 'aria-label': num(r.impressions) + ' shown, ' + num(r.clicks) + ' clicks, position ' + place(r.position) },
        h('span', { text: num(r.impressions) }), miniBar(topShown ? r.impressions / topShown : 0)));
    })));
    return c;
  }
  var FILTERS = [['all', 'All'], ['wins', 'Quick wins'], ['top10', 'Position 1 to 10'], ['brand', 'Brand'], ['other', 'Not brand']];
  var COLUMNS = [['term', 'Search'], ['clicks', 'Clicks'], ['impressions', 'Impressions'], ['ctr', 'Click rate'], ['position', 'Position'], ['move', 'Change']];
  function queriesCard(model, slug) {
    var hasPrev = !!(model.previous && model.previous.rows.length);
    var c = card('All searches', num(model.rows.length) + ' searches showed your site.' + (hasPrev ? ' Change: ▲ moved up toward the top, ▼ down, against the period before.' : ''), 'sr-queries');
    var state = { filter: 'all', text: '', sort: 'clicks', dir: -1, shown: QUERY_ROWS }, slot = h('div', { class: 'gr-rows' });
    var cols = COLUMNS.filter(function (col) { return hasPrev || col[0] !== 'move'; });
    function move(r) { var b = model.prevByTerm[r.term]; return b && isNum(b.position) && isNum(r.position) ? b.position - r.position : null; }
    function value(r, key) { return key === 'ctr' ? (r.impressions ? (r.clicks || 0) / r.impressions : null) : key === 'move' ? move(r) : r[key]; }
    var tests = { all: function () { return true; }, wins: D.quickWin, top10: function (r) { return isNum(r.position) && r.position <= 10; },
      brand: function (r) { return D.isBranded(r.term, model.terms); }, other: function (r) { return !D.isBranded(r.term, model.terms); } };
    function matches() {
      var q = state.text.trim().toLowerCase();
      return model.rows.filter(function (r) { return tests[state.filter](r) && String(r.term).toLowerCase().indexOf(q) >= 0; }).sort(function (a, b) {
        var x = value(a, state.sort), y = value(b, state.sort);
        if (x == null) return y == null ? 0 : 1;
        if (y == null) return -1;
        return (x > y ? 1 : x < y ? -1 : 0) * state.dir;
      });
    }
    function header(col) {
      var on = state.sort === col[0];
      return h('th', { scope: 'col', class: col[0] === 'term' ? null : 'n', 'aria-sort': on ? (state.dir > 0 ? 'ascending' : 'descending') : 'none' },
        h('button', { type: 'button', class: 'sorter', text: col[1], onclick: function () {
          state.dir = on ? -state.dir : (col[0] === 'term' || col[0] === 'position' ? 1 : -1); state.sort = col[0]; draw(); } }));
    }
    function moveCell(r) {
      var m = move(r), b = model.prevByTerm[r.term];
      if (m == null) return h('span', { class: b ? 'sr-delta flat' : 'sr-new', text: b ? '–' : 'new' });
      if (Math.abs(m) < 0.05) return h('span', { class: 'sr-delta flat', text: '0' });
      return h('span', { class: 'delta ' + (m > 0 ? 'up' : 'down'), text: (m > 0 ? '▲ ' : '▼ ') + Math.abs(m).toFixed(1) });
    }
    var topClicks = Math.max.apply(null, model.rows.map(function (x) { return x.clicks || 0; }));
    function line(r) {
      var tags = [D.quickWin(r) ? 'Quick win' : null, model.terms.length && D.isBranded(r.term, model.terms) ? 'Brand' : null].filter(Boolean);
      return h('tr', {}, h('td', {}, h('span', { text: r.term }), tags.map(function (t) { return [' ', h('span', { class: 'gr-tag' + (t === 'Brand' ? ' is-ai' : ''), text: t })]; })),
        h('td', { class: 'n sr-bn' }, h('span', { text: num(r.clicks) }), miniBar(topClicks ? (r.clicks || 0) / topClicks : 0)), h('td', { class: 'n', text: num(r.impressions) }), h('td', { class: 'n', text: rate(r.clicks, r.impressions) }),
        h('td', { class: 'n', text: place(r.position) }), hasPrev ? h('td', { class: 'n' }, moveCell(r)) : null);
    }
    function draw() {
      var list = matches();
      put(slot, h('small', { class: 'sr-count', text: Math.min(state.shown, list.length) + ' of ' + num(list.length ? list.length : model.rows.length) }),
        list.length ? h('div', { class: 'scroll' }, h('table', { class: 'gr-table sr-table' }, h('thead', {}, h('tr', {}, cols.map(header))),
          h('tbody', {}, list.slice(0, state.shown).map(line)))) : h('p', { class: 'note', text: 'No searches match.' }),
        state.shown < list.length ? moreButton(Math.min(QUERY_ROWS, list.length - state.shown), function () { state.shown += QUERY_ROWS; draw(); }) : null);
    }
    var find = h('input', { type: 'search', 'aria-label': 'Filter Google searches', placeholder: 'Find a search' });
    find.addEventListener('input', function () { state.text = find.value; state.shown = QUERY_ROWS; draw(); });
    var csv = h('button', { type: 'button', class: 'btn ghost small', text: 'Download CSV', onclick: function () {
      CB.csv((slug || 'project') + '-google-searches.csv', ['Search', 'Clicks', 'Impressions', 'Click rate', 'Position'].concat(hasPrev ? ['Position before'] : []),
        matches().map(function (r) { var b = model.prevByTerm[r.term]; return [r.term, r.clicks, r.impressions, rate(r.clicks, r.impressions), place(r.position)].concat(hasPrev ? [b ? place(b.position) : ''] : []); }));
    } });
    var filters = seg(FILTERS.filter(function (f) { return model.terms.length || (f[0] !== 'brand' && f[0] !== 'other'); }), 'all',
      function (f) { state.filter = f; state.shown = QUERY_ROWS; draw(); }, 'Show searches');
    c.append(h('div', { class: 'sr-tools' }, find, filters, csv), slot);
    draw();
    return c;
  }
  function connection(slug) {
    if (CB.demo || !CB.googleUI) return null;
    var box = h('details', { class: 'google-manage sr-connection' }, h('summary', {}, h('span', { text: 'Search Console connection and sync' })));
    box.addEventListener('toggle', function () { if (box.open && box.children.length === 1) box.append(CB.googleUI.panel(slug, { only: 'gsc' })); });
    return box;
  }
  // onperiod: called with the days picked, so "What changed" speaks of the same days.
  function overviewCard(model, onperiod) {
    var periods = D.ranges(model), current = periods.length ? periods[periods.length - 1] : 0;
    var state = { metric: 'clicks', onmetric: function () { redraw(); } };
    var kpiSlot = h('div', { class: 'sr-kpis' }), noteSlot = h('p', { class: 'sr-vsnote' }), trendSlot = h('div', { class: 'sr-trend' });
    var head = h('h4', { text: 'Every day' });
    function redraw() {
      var r = D.range(model, current), note = kpis(kpiSlot, r, state), hasDaily = model.daily.length > 1;
      if (hasDaily && !kpiSlot.querySelector('[data-metric="' + state.metric + '"]')) state.metric = 'clicks';
      if (hasDaily) { Array.prototype.forEach.call(kpiSlot.querySelectorAll('[data-metric]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-metric') === state.metric)); }); }
      noteSlot.textContent = note || ''; noteSlot.hidden = !note;
      if (model.daily.length) { head.textContent = 'Every day'; trend(trendSlot, r, state.metric); }
    }
    var overview = card('Search performance', model.daily.length ? null : 'Totals of the searches Google listed for this period.', 'sr-overview');
    if (periods.length > 1) overview.querySelector('.card-top').append(h('div', { class: 'tools' },
      seg(periods.map(function (n) { return [n, 'Last ' + n + ' days']; }), current, function (n) { current = n; redraw(); onperiod(n); }, 'Date range')));
    overview.append(kpiSlot, noteSlot);
    if (model.daily.length) overview.append(h('div', { class: 'sr-trend-head' }, head), trendSlot);
    redraw();
    return overview;
  }
  function draw(body, report, d, slug) {
    var model = D.prepare(report, d.brand), synced = report.provenance === 'google_sync';
    var shortMeta = [report.start_date && report.end_date ? CB.short(report.start_date) + ' to ' + CB.short(report.end_date) : null,
      report.provenance === 'sample' ? 'Sample' : synced ? 'Synced' : 'Saved export'].filter(Boolean).join(' · ');
    var meta = [report.property, report.start_date && report.end_date ? day(report.start_date) + ' to ' + day(report.end_date) : null,
      synced ? 'Synced from Google' + (report.observed_at ? ' on ' + day(report.observed_at) : '') :
        report.provenance === 'sample' ? 'Fictional sample numbers' : 'From a saved export'].filter(Boolean).join(' · ');
    body.append(h('header', { class: 'sr-head' }, h('div', {}, h('h2', { text: 'Google Search' }), h('p', { class: 'sub', title: meta, text: shortMeta }))));
    if (synced && !model.daily.length) body.append(h('p', { class: 'sr-resync' }, h('b', { text: 'More is ready. ' }),
      'Sync again to add trend, pages, countries and devices.'));
    var long = CB.searchHistory || {};
    var says = h('div', {});
    function say(days) { says.replaceChildren.apply(says, [insightList(model, days)].filter(Boolean)); }
    say();
    [says, overviewCard(model, say), long.historyCard ? long.historyCard(report) : null,
      model.rows.length ? h('div', { class: 'grid2 even' }, positionCard(model), brandCard(model)) : null,
      long.hiddenCard ? long.hiddenCard(report) : null, pagesCard(model), placesCard(model), winsCard(model), model.rows.length ? queriesCard(model, slug) : null, connection(slug)]
      .forEach(function (node) { if (node) body.append(node); });
  }
  // Not connected: one main card with the single Connect button over a soft chart labelled "Sample",
  // then the other connections as quiet rows. The sample chart is a fixed shape, not anyone's numbers.
  var SAMPLE_SHAPE = [18, 21, 20, 24, 23, 27, 26, 30, 29, 33, 35, 34, 38, 41];
  var MORE = [['ga4', 'Google Analytics 4', 'Count the visits that come from ChatGPT and other AI tools.'],
    ['gbp', 'Google Business Profile', 'See your stars and reviews from Google Maps.'],
    ['bing', 'Bing Webmaster Tools', 'Add Bing searches. Bing also feeds some AI tools.']];
  // imported: the last import from Search Console came in without a single search.
  function empty(body, slug, imported) {
    body.append(h('header', { class: 'sr-head' }, h('div', {}, h('h2', { text: 'Google Search' }),
      h('p', { class: 'sub', text: 'Clicks, positions, pages and searches from your own Search Console.' }))));
    var action;
    if (CB.googleUI && !CB.demo) action = CB.googleUI.panel(slug, { only: 'gsc', returnTo: 'search' });
    else action = h('button', { type: 'button', class: 'btn c4-connect', onclick: function () {
      if (CB.toast) CB.toast(CB.demo ? 'This is the sample. Sign in with Apify to connect your own Search Console.' : 'Search Console is not available here yet.');
    } }, CB.logo && CB.logo('gsc', 16, 'g-logo sm'), h('span', { text: 'Connect Search Console' }));
    var chart = CB.lineChart({ labels: SAMPLE_SHAPE.map(function () { return ''; }), height: 230, width: 820, max: 50,
      aria: 'Sample chart', series: [{ name: 'Sample', cls: 'cb', vals: SAMPLE_SHAPE }], fmt: function () { return ''; } });
    body.append(h('section', { class: 'card sr-card c4-hero c4-gsc-empty', 'aria-label': imported ? 'Search Console' : 'Connect Search Console' },
      h('div', { class: 'c4-sample', 'aria-hidden': 'true' }, chart),
      h('span', { class: 'c4-pill sample c4-sample-tag', text: 'Sample' }),
      h('div', { class: 'c4-empty-over' }, (CB.logoTile && CB.logoTile('gsc', 'xl')) || null,
        imported ? h('h3', { text: 'The last import found no Google searches yet' })
          : h('h3', { text: 'Connect Search Console to fill this page', title: 'See which Google searches bring people to you. Citebase only reads your numbers and cannot change anything in Google. Disconnect any time.' }),
        action)));
    var href = CB.nav ? CB.nav.href(slug, 'connections') : null;
    body.append(h('details', { class: 'card sr-card c4-more sr-fold', 'aria-label': 'More numbers you can add' },
      h('summary', { text: 'More numbers you can add' }),
      h('ul', { class: 'c4-mini' }, MORE.map(function (m) {
        return h('li', { 'data-conn': m[0] }, (CB.logoTile && CB.logoTile(m[0])) || null,
          h('div', { class: 'c4-mini-text' }, h('b', { text: m[1] }), h('small', { text: m[2] })),
          href ? h('a', { class: 'btn ghost small', href: href + (href.indexOf('?') < 0 ? '?' : '&') + 'item=' + m[0], 'aria-label': 'Set up ' + m[1] + ' in Connections', text: 'Set up' }) : null);
      }))));
  }
  function hasData(report) { return !!report && ((report.rows || []).length > 0 || (report.daily || []).length > 0 || report.clicks != null); }
  CB.searchUI = {
    render: function (body, d, slug) {
      var holder = h('div', { class: 'sr-page' }, h('p', { class: 'note', role: 'status', text: 'Loading your Google Search report…' }));
      body.append(holder);
      var load = CB.demo ? Promise.resolve(CB.searchSample ? CB.searchSample(d || {}) : null) :
        CB.work(slug, 'research_get', {}).then(function (r) { return r && r.first_party ? r.first_party.gsc : null; });
      return load.then(function (report) {
        if (!holder.isConnected) return;
        holder.replaceChildren();
        var filled = hasData(report);
        if (filled) draw(holder, report, d || {}, slug); else empty(holder, slug, !!report && report.provenance === 'google_sync');
        // While the page is empty, Bing stays a quiet row unless it already has a report to show.
        if (CB.bingUI) holder.append(CB.bingUI.searchSection(slug, { quiet: !filled }));
      }).catch(function () {
        if (holder.isConnected) put(holder, h('p', { class: 'note', text: 'Your Google Search report could not be loaded. Try again in a moment.' }));
      });
    },
    draw: draw
  };
  /* ---------- fictional sample for the demo project ---------- */
  function seeded(seed) { return function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }
  function iso(t) { return new Date(t).toISOString().slice(0, 10); }
  CB.searchSample = function (d) {
    // A sample project marked sample_search: false has no Search Console connected, so its Google page shows the empty state.
    if (d && d.sample_search === false) return null;
    var brand = d.brand || {}, site = brand.site || 'https://example.com', name = String(brand.name || 'Example').toLowerCase();
    var host = CB.host(site) || 'example.com', rnd = seeded(name.length * 7919 + 17), DAY = 86400000;
    var end = Date.now() - 3 * DAY, start = end - 27 * DAY;
    var seeds = ((d.search_demand && d.search_demand.gaps) || []).map(function (g) { return [g.query, g.impressions, g.position]; })
      .concat(((d.ranks && d.ranks.positions) || []).map(function (r) { return [r.keyword, 900 + Math.round(rnd() * 1500), r.now || 30]; }));
    var words = seeds.length ? seeds[0][0].split(' ').filter(function (w) { return w.length > 3 && ['best', 'what', 'cheap', 'free', 'with'].indexOf(w) < 0; })[0] || 'service' : 'service';
    [[name, 2600, 1.2], [name + ' login', 1400, 1.1], [name + ' pricing', 800, 1.6], [name + ' reviews', 520, 2.4],
      ['what is ' + words, 2400, 8.4], [words + ' near me', 1800, 6.1], ['cheap ' + words, 1500, 12.6], ['best ' + words + ' 2026', 2900, 11.2],
      [words + ' comparison', 1300, 7.4], [words + ' guide', 700, 4.2], ['free ' + words, 3200, 24.5], [words + ' tips', 610, 16.1]]
      .forEach(function (x) { seeds.push(x); });
    function ctr(p) { return p <= 1.5 ? 0.32 : p <= 3 ? 0.14 : p <= 10 ? 0.035 : p <= 20 ? 0.009 : 0.002; }
    var rows = seeds.map(function (x) {
      var impressions = Math.round(x[1] * (0.5 + rnd() * 0.3)), position = Math.round(x[2] * 10) / 10;
      return { term: x[0], impressions: impressions, position: position, clicks: Math.round(impressions * ctr(position) * (0.7 + rnd() * 0.6)) };
    });
    var before = rows.map(function (r, i) {
      var position = Math.round(Math.max(1, r.position + (i % 3 === 0 ? 3.5 : i % 5 === 0 ? -2.2 : 0.6)) * 10) / 10;
      return { term: r.term, impressions: Math.round(r.impressions * 0.86), position: position, clicks: Math.round(r.impressions * 0.86 * ctr(position)) };
    });
    var shown = rows.reduce(function (n, r) { return n + r.impressions; }, 0), clickRate = rows.reduce(function (n, r) { return n + r.clicks; }, 0) / shown;
    function series(from, scale) {
      var out = [];
      for (var i = 0; i < 28; i++) {
        var t = from + i * DAY, weekend = [0, 6].indexOf(new Date(t).getUTCDay()) >= 0 ? 0.72 : 1;
        var impressions = Math.round(shown * 1.4 / 28 * scale * weekend * (0.85 + rnd() * 0.3) * (0.92 + i / 180));
        out.push({ date: iso(t), impressions: impressions, clicks: Math.round(impressions * clickRate * (0.85 + rnd() * 0.3)), position: Math.round((8.6 - i / 40 + rnd()) * 100) / 100 });
      }
      return out;
    }
    var daily = series(start, 1), clicks = daily.reduce(function (n, x) { return n + x.clicks; }, 0), seen = daily.reduce(function (n, x) { return n + x.impressions; }, 0);
    var pages = ['/', '/pricing', '/blog/' + words.replace(/ /g, '-') + '-guide', '/compare', '/features', '/blog/how-to-choose'].map(function (path, i) {
      var part = [0.36, 0.22, 0.14, 0.1, 0.07, 0.05][i];
      return { page: site.replace(/\/$/, '') + path, impressions: Math.round(seen * part * (0.8 + rnd() * 0.4)), clicks: Math.round(clicks * part),
        position: Math.round((3 + i * 2.4 + rnd()) * 10) / 10 };
    });
    var pagesBefore = pages.map(function (p, i) { return { page: p.page, impressions: Math.round(p.impressions * 0.9), clicks: Math.round(p.clicks * (i === 2 ? 0.45 : 0.95)), position: p.position + 1 }; });
    function split(list) { return list.map(function (c) { return { key: c[0], clicks: Math.round(clicks * c[1]), impressions: Math.round(seen * c[1]), position: Math.round((5 + rnd() * 8) * 10) / 10 }; }); }
    var out = { service: 'gsc', source: 'Fictional Search Console sample', provenance: 'sample', property: 'sc-domain:' + host, website: host,
      start_date: iso(start), end_date: iso(end), observed_at: iso(end + 3 * DAY), rows: rows, daily: daily, pages: pages,
      countries: split([['usa', 0.46], ['gbr', 0.18], ['can', 0.11], ['ind', 0.09], ['aus', 0.07], ['deu', 0.04]]).map(function (c) {
        return { country: c.key, clicks: c.clicks, impressions: c.impressions, position: c.position }; }),
      devices: split([['MOBILE', 0.58], ['DESKTOP', 0.38], ['TABLET', 0.04]]).map(function (c) {
        return { device: c.key, clicks: c.clicks, impressions: c.impressions, position: c.position }; }),
      previous: { start_date: iso(start - 28 * DAY), end_date: iso(start - DAY), daily: series(start - 28 * DAY, 0.86), rows: before, pages: pagesBefore } };
    return CB.searchHistory ? CB.searchHistory.withSample(out, (D.nameShare(D.prepare(out, brand)) || {}).share) : out;
  };
})();
