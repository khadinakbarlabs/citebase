/* The made-up Search Console report of the sample projects (?demo=1), for the Google page and for Home. */
(function () {
  'use strict';
  var CB = window.CB, D = CB.searchData;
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
