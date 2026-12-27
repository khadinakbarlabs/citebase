/* The Competitors page: who AI names most and where you stand, one strip of numbers, one place to catch up, the table of
   brands, the sites that quote rivals and not you, and the list you keep (competitors.js). The table of brands is also on
   AI answers. The words come from answers-models.js, the looks from parts.js. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, A = CB.answersModels, M = CB.pageModels;
  var SURE_POINTS = 15;   // a move of one share smaller than this can be chance (references/measurement.md)

  // A move in a table: grey when it can be chance. The unit is said to screen readers, the column says it on screen.
  function move(n, clear) {
    if (n == null) return h('span', { class: 'p-change', text: 'New' });
    if (!n) return h('span', { class: 'p-change', text: 'Same' });
    return h('span', { class: 'p-change' + (!clear ? '' : n > 0 ? ' is-good' : ' is-bad') }, h('span', { 'aria-hidden': 'true', text: (n > 0 ? '▲ ' : '▼ ') + CB.parts.plural(Math.abs(n), 'point', 'points') }),
      h('span', { class: 'sr-only', text: (n > 0 ? 'Up ' : 'Down ') + CB.parts.plural(Math.abs(n), 'point', 'points') + (clear ? '' : ', can be chance') }));
  }
  function cell(cls, label, content) { return h('td', { class: cls, role: 'cell' }, label ? h('span', { class: 'p-cell-name', 'aria-hidden': 'true', text: label }) : null, content); }
  // rows: the brands shown at first; you are always among them. The same five columns on every screen; on a phone each brand
  // is a small block in which the last two columns carry their name.
  function table(rv, first) {
    var P = CB.parts, spot = M.place(rv);
    if (!spot) return null;
    var body = h('tbody', { role: 'rowgroup' }), has = spot.rows.some(function (r) { return r.change != null; });
    function row(r) {
      return h('tr', { role: 'row', class: r.you ? 'is-you' : null },
        cell('cp-place', '', String(r.rank)),
        h('th', { scope: 'row', role: 'rowheader', class: 'cp-brand' }, h('span', { class: 'cp-name' }, h('span', { text: r.name }), r.you ? P.tag('You', 'you') : null)),
        cell('cp-bar', '', P.bar(Math.round(r.share * 100), r.you)), cell('cp-share is-number', '', CB.pct(r.share)),
        cell('cp-answers is-number', 'Answers', r.answers == null ? '–' : CB.num(r.answers)),
        has ? cell('cp-change is-number', 'Change', move(r.change, r.change != null && Math.abs(r.change) >= SURE_POINTS)) : null);
    }
    var me = spot.rows.find(function (r) { return r.you; }), shown = spot.rows.slice(0, first || spot.rows.length);
    if (shown.indexOf(me) < 0) shown = shown.slice(0, -1).concat([me]);
    shown.forEach(function (r) { body.appendChild(row(r)); });
    var heads = [['cp-place', 'Place'], ['', 'Brand'], ['cp-bar', 'Named in answers'], ['is-number', 'Of answers'], ['is-number', 'Answers']].concat(has ? [['is-number', 'Change']] : []);
    return h('table', { class: 'p-table is-blocks is-fixed cp-table', role: 'table', 'aria-label': 'How often AI names each brand' }, h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, heads.map(function (x) { return h('th', { scope: 'col', role: 'columnheader', class: x[0] || null, text: x[1] }); }))), body);
  }

  function tiles(d, slug) {
    var P = CB.parts, spot = M.place(d.rivals), me = spot.rows.find(function (r) { return r.you; }), top = spot.rows.find(function (r) { return !r.you; }), shift = CB.proof.placeShift(d.rivals);
    var sites = d.citation_gap && d.citation_gap.sites, first = !CB.compare.since(d.snapshots), sure = function (n) { return n != null && Math.abs(n) >= SURE_POINTS; }, answers = CB.nav.href(slug, 'answers');
    return [
      { key: 'you', label: 'You', value: CB.pct(me.share), of: 'of answers', href: answers, change: me.change == null ? (first ? P.change(null) : null) : P.change(me.change, { clear: sure(me.change) }) },
      { key: 'top', label: top.name, value: CB.pct(top.share), of: 'of answers', change: top.change == null ? null : P.change(top.change, { clear: false }) },
      { key: 'place', label: 'Your place', value: A.rank(spot), of: 'of ' + spot.of, change: shift ? P.change(shift.delta, { unit: ['place', 'places'], clear: sure(me.change) }) : null },
      sites ? { key: 'sites', label: 'Sites AI quotes for rivals only', value: A.siteCount(d).text, href: sites.length ? CB.nav.href(slug, 'outreach') : null } : null
    ];
  }
  function rivalNames(d) {
    var names = A.rivalsOf(d).map(function (b) { return b.name; });
    ((d.citation_gap && d.citation_gap.sites) || []).forEach(function (x) { (x.rivals_named || []).forEach(function (r) { if (names.indexOf(r) < 0) names.push(r); }); });
    return names;
  }
  var NEXT = { label: 'Next against your rivals' };
  function stepCard(d, slug, names) {
    var P = CB.parts, s = A.catchUp(d, function (site) { return CB.sources.siteType(site, names).key; });
    if (s.kind === 'site') return P.step({ title: s.title, why: s.why + ' ' + CB.sources.siteType(s.site, names).how, action: P.button('Open it in Outreach', CB.nav.href(slug, 'outreach', 'add=' + encodeURIComponent(s.site)), { look: 'main' }) }, NEXT);
    if (s.kind === 'question') return P.step({ title: s.title, why: s.why, action: P.button('See these answers', CB.nav.href(slug, 'answers', 'question=' + encodeURIComponent(s.question)), { look: 'main' }) }, NEXT);
    return P.step({ title: s.title, why: s.why, action: P.button('Add questions', CB.nav.href(slug, 'questions'), { look: 'main' }) }, NEXT);
  }

  // run: {aiCheck}. ownRun(): this page shows its own "Run AI check", so the one in the header steps back.
  function render(body, d, slug, run, ownRun) {
    var P = CB.parts, page = body.appendChild(h('div', { class: 'p-page cp-page' })), said = A.rivalsVerdict(d), compared = said && A.rivalsOf(d).length > 0, names = rivalNames(d);
    var list = CB.competitorsUI.mount(d, slug), tracked = ((d.brand || {}).competitors || []).length;
    if (!(d.snapshots || []).length) {
      ownRun();
      page.append(P.empty({ title: 'See which rivals AI names', text: 'An AI check asks AI tools your buying questions and counts how often each competitor is named next to you. You see the questions first, and nothing starts until you say so.',
        action: P.button('Run AI check', run.aiCheck, { look: 'main' }) }), list.node);
      return;
    }
    if (!compared) {
      var why = A.noRivals(d, tracked) || { title: 'Nobody to compare you with yet', text: 'The last AI check has no answers to compare.' };
      page.append(P.empty({ title: why.title, text: why.text, action: P.button('Add a competitor', list.add, { look: 'main' }) }), list.node);
      return;
    }
    page.append(P.verdict(said.text, said.note), P.strip(tiles(d, slug)), stepCard(d, slug, names),
      P.card({ title: 'Who AI names', sub: 'How often each brand is named in answers to buying questions, from 0 to 100%.' }, table(d.rivals)));
    var gap = d.citation_gap;
    if (gap && gap.sites && gap.sites.length) page.appendChild(P.card({ title: 'Sites AI quotes for rivals only', sub: 'AI tools quoted these sites in answers that name a rival and leave you out.' },
      CB.sources.gapRows(gap, { project: d.project || slug, rivals: names, demo: CB.demo, canSave: CB.hasProjectWork })));
    page.appendChild(list.node);
  }

  CB.competitorsPage = { render: render, table: table, move: move };
})();
