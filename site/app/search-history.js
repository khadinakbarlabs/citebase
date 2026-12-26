/* Search tab, long view: whole months saved from Search Console (kept after Google drops them),
   brand and other clicks by month, each month's top searches and pages, and the pages where Google
   hides most searches. Reads research_get first_party.gsc.history and .hidden_searches. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, num = CB.num;
  var TOP_ROWS = 3, HIDDEN_ROWS = 3;
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function put(el) { el.replaceChildren.apply(el, Array.prototype.slice.call(arguments, 1).filter(Boolean)); }
  function card(title, sub, cls) {
    var top = h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: title }), sub ? h('p', { class: 'sub', text: sub }) : null));
    return h('section', { class: 'card sr-card' + (cls ? ' ' + cls : '') }, top);
  }
  function niceMax(vals) { var m = Math.max.apply(null, vals.filter(isNum).concat([1])), p = Math.pow(10, Math.floor(Math.log10(m))); return Math.ceil(m / p) * p; }
  function yearBefore(month) { return (Number(month.slice(0, 4)) - 1) + month.slice(4); }
  function pathOf(url) { return CB.searchData ? CB.searchData.pathOf(url) : String(url || ''); }
  function pct(part, all) { return all ? Math.round(part / all * 100) + '%' : '–'; }
  // Saved months first; before the first sync that saves them, Google's own 16 months (whole months only).
  function monthsOf(report) {
    var hist = report.history;
    if (hist && Array.isArray(hist.months) && hist.months.length) return { list: hist.months, hist: hist };
    var raw = (report.history_monthly || []).filter(function (m) { return m && typeof m.month === 'string' && isNum(m.clicks); });
    return raw.length > 3 ? { list: raw.slice(1, -1), hist: null } : null;
  }
  function kpis(list) {
    var last = list[list.length - 1], before = list.filter(function (m) { return m.month === yearBefore(last.month); })[0];
    var row = h('div', { class: 'sr-kpis' }, h('div', { class: 'sr-kpi' }, h('span', { class: 'sr-k', text: CB.short(last.month) }),
      h('b', { class: 'sr-v', text: num(last.clicks) }), h('span', { class: 'sr-hint', text: 'clicks' })));
    if (before && isNum(before.clicks)) {
      var d = (last.clicks || 0) - before.clicks, up = d >= 0;
      row.append(h('div', { class: 'sr-kpi' }, h('span', { class: 'sr-k', text: 'Year before' }), h('b', { class: 'sr-v', text: num(before.clicks) }),
        h('span', { class: 'sr-delta delta ' + (up ? 'up' : 'down'), text: (up ? '▲ ' : '▼ ') + (before.clicks ? Math.round(Math.abs(d) / before.clicks * 100) + '%' : num(Math.abs(d))) })));
    }
    return row;
  }
  // Two-colour bar: brand clicks and everything else, with labels. Colour is never the only signal.
  function splitBar(last) {
    if (!isNum(last.brand_clicks) || !last.clicks) return null;
    var brand = Math.max(0, Math.min(1, last.brand_clicks / last.clicks)), other = 1 - brand;
    function seg(cls, share) { var i = h('i', { class: cls }); if (i.style) i.style.setProperty('--w', String(share)); return i; }
    var note = 'Share of ' + CB.short(last.month) + ' clicks from searches with your name, and from everything else (whole month, not the last 28 days). Google hides some searches, so the first is the least it can be';
    return h('div', { class: 'sr-split2', title: note, role: 'img', 'aria-label': note + ': your name at least ' + pct(last.brand_clicks, last.clicks) + ', everything else up to ' + pct(last.other_clicks, last.clicks) },
      h('div', { class: 'sr-split2-bar', 'aria-hidden': 'true' }, seg('is-brand', brand), seg('is-other', other)),
      h('div', { class: 'sr-split2-key', 'aria-hidden': 'true' }, h('span', { class: 'is-brand', text: 'Searched your name: at least ' + pct(last.brand_clicks, last.clicks) }),
        h('span', { class: 'is-other', text: 'Everything else: up to ' + pct(last.other_clicks, last.clicks) })));
  }
  function topsBlock(tops) {
    if (!Array.isArray(tops) || !tops.length) return null;
    var slot = h('div', { class: 'sr-tops' }), pick = h('select', { 'aria-label': 'Month for top searches and pages' });
    tops.slice().reverse().forEach(function (t) { pick.append(h('option', { value: t.month, text: CB.short(t.month) })); });
    function list(title, rows, key) {
      return h('div', {}, h('h4', { text: title }), rows.length ? h('ol', { class: 'sr-winlist' }, rows.slice(0, TOP_ROWS).map(function (r) {
        return h('li', {}, h('b', { text: key === 'page' ? pathOf(r.page) : r.term }), h('span', { text: num(r.clicks) + ' clicks' }));
      })) : h('p', { class: 'note', text: 'None saved.' }));
    }
    function draw() {
      var t = tops.filter(function (x) { return x.month === pick.value; })[0] || tops[tops.length - 1];
      put(slot, list('Top searches', t.searches || [], 'term'), list('Top pages', t.pages || [], 'page'));
    }
    pick.addEventListener('change', draw); draw();
    return h('details', { class: 'sr-month-tops sr-fold' }, h('summary', { text: 'Top searches and pages by month' }),
      h('div', { class: 'sr-tools' }, h('span', { class: 'sr-k', text: 'Top in' }), pick), slot);
  }
  function historyCard(report) {
    var m = monthsOf(report);
    if (!m || m.list.length < 2) return null;
    var list = m.list, hist = m.hist, split = !!hist && list.some(function (x) { return isNum(x.brand_clicks); });
    var sub = hist ? 'Whole months saved in your project since ' + CB.short(hist.first_month) + '.' +
      (hist.beyond_google ? ' ' + hist.beyond_google + (hist.beyond_google === 1 ? ' month is' : ' months are') + ' older than Google keeps.' : ' Google keeps about 16 months; saved months stay.') :
      'The last whole months Google keeps. Your next Search Console sync saves each month into your project, so this history keeps growing.';
    var c = card('Search history', sub, 'sr-history');
    var series = [{ name: 'All clicks', cls: 'cb', vals: list.map(function (x) { return x.clicks; }) }];
    if (split) {
      series.push({ name: 'Brand', cls: 'e2', vals: list.map(function (x) { return x.brand_clicks; }) });
      series.push({ name: 'Everything else', cls: 'e3', vals: list.map(function (x) { return x.other_clicks; }) });
    }
    // append prints the word "null" for a missing part, so empty parts are left out.
    c.append.apply(c, [kpis(list), split ? splitBar(list[list.length - 1]) : null, CB.lineChart({ labels: list.map(function (x) { return CB.short(x.month); }), width: 640, height: 220,
      max: niceMax(series[0].vals), fmt: function (v) { return v == null ? '–' : num(v); }, aria: 'Google Search clicks per month', series: series,
      endLabels: split, tipTitle: function (i) { return CB.short(list[i].month); },
      tipExtra: function (i) { var x = list[i]; return [num(x.impressions) + ' impressions', 'Average position ' + (isNum(x.position) ? x.position.toFixed(1) : '–')]; } })].filter(Boolean));
    if (split) c.append(h('details', { class: 'sr-fold' }, h('summary', { text: 'What these mean' }), h('p', { class: 'note', text: hist.brand_note })));
    var tops = hist && topsBlock(hist.tops);
    if (tops) c.append(tops);
    return c;
  }
  function hiddenCard(report) {
    var hs = report.hidden_searches;
    if (!hs || !isNum(hs.share) || !hs.hidden_clicks) return null;
    var c = card('Hidden searches', 'Clicks from searches Google does not name: ' + num(hs.hidden_clicks) + ' of ' + num(hs.clicks) + '. ' + hs.note, 'sr-hidden-card');
    c.append(h('div', { class: 'sr-kpis' }, h('div', { class: 'sr-kpi' }, h('span', { class: 'sr-k', text: 'No named search' }),
      h('b', { class: 'sr-v', title: num(hs.hidden_clicks) + ' of ' + num(hs.clicks) + ' clicks have no named search', text: (hs.exact ? '' : 'Up to ') + Math.round(hs.share * 100) + '%' }),
      h('span', { class: 'sr-only', text: num(hs.hidden_clicks) + ' of ' + num(hs.clicks) + ' clicks have no named search' }))));
    var pages = (hs.pages || []).filter(function (p) { return p.hidden_clicks > 0; }).slice(0, HIDDEN_ROWS);
    if (pages.length) {
      c.append(h('details', { class: 'sr-fold sr-hidden-pages' }, h('summary', { text: 'Pages most found this way' }), h('ul', { class: 'sr-winlist' }, pages.map(function (p) {
        var link = CB.safeUrl(p.page);
        return h('li', {}, link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer', text: pathOf(p.page) }) : h('b', { text: pathOf(p.page) }),
          h('span', { title: num(p.hidden_clicks) + ' of ' + num(p.clicks) + ' clicks have no named search', text: (hs.pages_exact ? '' : 'up to ') + pct(p.hidden_clicks, p.clicks) }));
      })), h('p', { class: 'note', text: 'A high share means many rare, specific searches find that page. Answer more of the detailed questions buyers ask on it.' })));
    }
    return c;
  }
  // Fictional months and hidden searches for the demo project, built from the 28-day sample.
  // brandPart: the share of the sample's clicks that came from its name, so the newest month says the same as the 28 days.
  function withSample(out, brandPart) {
    var now = new Date(), months = [], tops = [], terms = (out.rows || []).map(function (r) { return r.term; });
    var named = (out.rows || []).reduce(function (n, r) { return n + r.clicks; }, 0);
    var all = (out.daily || []).reduce(function (n, d) { return n + d.clicks; }, 0);
    for (var i = 22; i >= 1; i--) {
      var d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)), m = d.toISOString().slice(0, 7);
      var grow = 0.55 + (22 - i) * 0.025, season = [0.92, 0.95, 1.04, 1, 1.02, 0.9, 0.84, 0.88, 1.05, 1.08, 1.06, 0.86][d.getUTCMonth()];
      var clicks = Math.round(all * 1.08 * grow * season), brand = Math.round(clicks * ((isNum(brandPart) ? brandPart : 0.3) + (i - 1) * 0.008));
      months.push({ month: m, clicks: clicks, impressions: clicks * 31, position: Math.round((11.4 - (22 - i) * 0.12) * 10) / 10,
        brand_clicks: brand, other_clicks: clicks - brand });
      if (i <= 13) tops.push({ month: m, searches: terms.slice(0, 5).map(function (t, k) { return { term: t, clicks: Math.round(clicks * (0.2 - k * 0.03)) }; }),
        pages: (out.pages || []).slice(0, 5).map(function (p, k) { return { page: p.page, clicks: Math.round(clicks * (0.3 - k * 0.05)) }; }) });
    }
    out.history = { months: months, first_month: months[0].month, beyond_google: 6, tops: tops,
      brand_note: 'Brand clicks come from searches containing your name among the 250 searches Google names each month. Everything else is all other clicks, including searches Google does not name, so brand is a floor and everything else a ceiling.' };
    if (all > named) out.hidden_searches = { clicks: all, named_clicks: named, hidden_clicks: all - named, share: Math.round((all - named) / all * 10000) / 10000,
      exact: true, note: 'Google does not name rare searches, to protect searchers’ privacy. These clicks are counted in your totals but no search is shown for them.',
      pages: (out.pages || []).slice(0, 4).map(function (p, k) { var hid = Math.min(p.clicks, Math.round((all - named) * [0.4, 0.1, 0.3, 0.1][k])); return { page: p.page, clicks: p.clicks, hidden_clicks: hid, share: p.clicks ? hid / p.clicks : 0 }; })
        .sort(function (a, b) { return b.hidden_clicks - a.hidden_clicks; }), pages_exact: true };
    return out;
  }
  CB.searchHistory = { historyCard: historyCard, hiddenCard: hiddenCard, withSample: withSample, monthsOf: monthsOf };
})();
