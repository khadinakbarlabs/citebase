/* AI answers and Questions drawn the way they were in 0.5.22: the lead card with one bar per AI tool, "You vs rivals"
   beside the latest answers, one chart over time, the comparison of two AI checks, the cited sites and the fact checks;
   and for Questions four tiles, the list you keep and the table of every question. ctx comes from app.js (classic()).
   The filter row on top (slice.js) picks the AI checks, the topic and the AI tools; the parts below it follow.
   What 0.5.23 added is kept: ?question=<prompt_id> opens the page of one question (page-answers.js), ?tool=<key> presets
   the AI tool filter, a question in the table links to its page, and the fact checks are those of fact-checks.js.
   Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, pct = CB.pct, num = CB.num, day = CB.day, short = CB.short;
  // An empty page shows the faded shape of the chart that will stand there (charts.js).
  function shaped(empty, kind) { return CB.shapeUnder ? CB.shapeUnder(empty, kind) : empty; }
  var METRICS = [['recommendation_share', 'Recommended'], ['mentioned_rate', 'Mentioned'], ['cited_rate', 'Cited']];
  function initialView() { return { metric: 'recommendation_share', engines: null, qFilter: 'all', qSearch: '' }; }
  // The measure, the AI tools of the filter row and the question filters, kept while the person stays in this project.
  var view = initialView(), viewProject = null;
  function forProject(slug) { if (viewProject !== slug) { viewProject = slug; view = initialView(); } }

  function asked(name) { return new URLSearchParams(location.hash.split('?')[1] || '').get(name) || ''; }
  function measured(value) { return typeof value === 'number' && Number.isFinite(value); }
  function rate(value) { return measured(value) && value >= 0 && value <= 1; }
  function seg(options, value, onpick, label) {
    return h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(function (o) {
      return h('button', { type: 'button', 'aria-pressed': String(o[0] === value), text: o[1], onclick: function () { onpick(o[0]); } });
    }));
  }
  function stat(k, v, tone) { return h('div', { class: 'stat' + (tone ? ' ' + tone : '') }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: v })); }
  // The place a page is drawn in carries its name, so the rules of classic-*.css reach only these pages.
  function mark(body, name) {
    if (body.classList.contains('section-body')) { body.classList.add(name); return body; }
    return body.appendChild(h('div', { class: name }));
  }

  // Every card of these pages, with the helpers of app.js it is drawn with.
  function cards(ctx) {
    var card = ctx.card, empty = ctx.empty, legend = ctx.legend, arrow = ctx.arrow, tableToggle = ctx.tableToggle, stackedBar = ctx.stackedBar, projectUrl = ctx.projectUrl;

    // The move between the last two of these checks, when they are the two the other pages compare. null otherwise.
    function latestMove(snaps) {
      var moved = CB.compare.since(snaps), end = snaps.length - 1;
      return moved && moved.now === snaps[end] && moved.before === snaps[end - 1] ? moved : null;
    }
    // d: the project, for the line of each rival under "Mentioned" (answers-trend.js, from 0.5.23).
    function shareChart(snaps, engines, metric, compact, log, d) {
      var labels = snaps.map(CB.roundLabel), mname = METRICS.filter(function (m) { return m[0] === metric; })[0][1];
      var recommendation = metric === 'recommendation_share';
      function value(round, record) {
        if (!record || record.prompts === 0 || (recommendation && (round.older_metric || record.judged === 0)) || !rate(record[metric])) return null;
        return record[metric];
      }
      function hasRange(s) { return value(s, s) != null && rate(s.rs_low) && rate(s.rs_high) && s.rs_low <= s.rs_high; }
      var breaks = recommendation ? snaps.map(function (x, i) { return i; }).filter(function (i) { return i && !CB.compare.sameCounting(snaps[i - 1], snaps[i], engines); }) : [];
      var series, band = null, leg, brands = [];
      if (!engines || !engines.length) {
        // How often answers name you and each rival, one line per brand. An older service sends no such lines: one line then.
        if (metric === 'mentioned_rate' && d && CB.answersTrend) brands = CB.answersTrend.lines(d, metric, null);
        if (brands.length > 1) series = brands.map(function (b, i) { return { name: b.name, cls: i ? 'cl-rival' : 'cb', vals: b.vals }; });
        else series = [{ name: 'All AI tools', cls: 'cb', vals: snaps.map(function (x) { return value(x, x); }) }];
        if (recommendation && !breaks.length && snaps.every(hasRange)) band = { lo: snaps.map(function (x) { return x.rs_low; }), hi: snaps.map(function (x) { return x.rs_high; }) };
        leg = legend(brands.length > 1 ? [['You', 'cb'], ['Rivals', 'cl-rival']] : [['All AI tools', 'cb']].concat(band ? [['Probably between', 'band']] : []));
      } else {
        series = engines.map(function (k) { return { name: CB.engine(k), cls: CB.ecls(k), vals: snaps.map(function (x) { return value(x, x.by_engine && x.by_engine[k]); }) }; });
        leg = legend(engines.map(function (k) { return [CB.engine(k), CB.ecls(k)]; }));
      }
      // Every check so far reads zero: a tall chart of a flat line says nothing, so one quiet line stands in for it.
      var readings = [].concat.apply([], series.map(function (se) { return se.vals; })).filter(function (v) { return v != null; });
      if (readings.length && readings.every(function (v) { return v === 0; })) {
        return empty(mname + ' over time', '0% in ' + (snaps.length === 1 ? 'your first check' : 'all ' + snaps.length + ' checks') + ' so far. The line appears once a check is above zero.');
      }
      var placed = log && log.length ? CB.proof.place(log, snaps.map(function (x) { return x.saved_on; })) : [];
      var marks = CB.proof.chartMarks(placed);
      if (marks.length) leg.appendChild(h('span', {}, h('i', { class: 'mark' }), 'Change logged'));
      if (breaks.length) leg.appendChild(h('span', { text: 'New line: answers read another way' }));
      // Scale the axis to the data (12 to 41% is drawn on 0 to 60%, not 0 to 100%).
      var tops = [].concat.apply([], series.map(function (se) { return se.vals; })).concat(band ? band.hi : []).filter(rate);
      var ceiling = [0.2, 0.4, 0.6, 0.8].filter(function (v) { return v >= Math.max.apply(null, tops.concat([0])) * 1.05; })[0] || 1;
      var chart = h('div', {}, leg, CB.lineChart({ labels: labels, series: series, breaks: breaks, band: band, max: ceiling, aria: mname + ' by AI check', width: compact ? 460 : 820, height: compact ? 220 : 300, marks: marks,
        endLabels: !compact && series.length > 1,
        tipTitle: function (i) { return CB.roundName(snaps[i]) + ' · ' + day(CB.days.saved(snaps[i].saved_on)); },
        tipExtra: function (i) { var x = snaps[i]; return (recommendation && !engines && hasRange(x) ? ['Probably between ' + pct(x.rs_low) + '–' + pct(x.rs_high)] : [])
          .concat(measured(x.prompts) ? [num(x.prompts) + ' buying questions'] : []).concat(recommendation && x.older_metric ? ['Earlier counting method'] : []); } }));
      var rows = snaps.map(function (x, i) { var r = { round: CB.roundName(x) + (recommendation && x.older_metric ? ' (earlier method)' : ''), date: day(CB.days.saved(x.saved_on)) }; series.forEach(function (se, j) { r['s' + j] = se.vals[i]; }); return r; });
      var tbl = CB.table([{ key: 'round', label: 'AI check' }, { key: 'date', label: 'Saved' }].concat(series.map(function (se, j) {
        return { key: 's' + j, label: se.name, num: true, render: function (r) { return pct(r['s' + j]); } }; })), rows, { plain: true });
      var t = tableToggle(chart, tbl);
      var sub = recommendation ? 'Average recommendation rate across buying questions.' : metric === 'mentioned_rate' ? 'Share of buying answers that name you.' : 'Share of buying answers that link your site.';
      if (brands.length > 1) sub += ' The grey lines are the rivals named most.';
      if (recommendation && snaps.some(function (x) { return x.older_metric; })) sub += ' Earlier counting methods are excluded.';
      if (breaks.length) sub += ' The line starts anew where the answers were read another way: in full, or only at their start. Full answers show more recommendations.';
      // One line over checks with different AI tools moves for that reason alone, so the page says it.
      var mixed = !(engines && engines.length) && snaps.some(function (x) { return (x.engines || []).slice().sort().join() !== (snaps[0].engines || []).slice().sort().join(); });
      if (mixed) sub += ' Not every check asked the same AI tools. Pick one AI tool to compare like with like.';
      // The changes are told against your own line: the only one, or the first of the brands.
      var list = series.length === 1 || brands.length > 1 ? CB.proof.changeFold(placed, series[0].vals, pct, recommendation && !(engines && engines.length) ? latestMove(snaps) : null, breaks) : null;
      return card(mname + ' over time', sub, list ? h('div', {}, t.body, list) : t.body, t.button);
    }

    /* ---------- tab: AI answers ---------- */
    function tabAnswers(body, d, slug) {
      var snaps = d.snapshots || [];
      d.project = d.project || slug;
      if (!snaps.length) {
        if (d.fact_check_summary) body.appendChild(factChecksCard(d.project, d.fact_check_summary));
        else { ctx.ownRun(); body.appendChild(shaped(CB.journey.emptyState({ icon: 'spark', title: 'No AI check yet',
          text: 'An AI check asks AI assistants your buying questions and records who they recommend, mention and link to.',
          actions: [{ label: 'Run AI check', icon: 'spark', run: function () { ctx.actions.aiCheck(); } },
            { label: 'Add questions first', run: function () { location.hash = projectUrl(slug, 'questions'); } }],
          note: 'You see the questions first. Nothing starts until you say so.' }), 'line')); }
        return;
      }
      var S = CB.slice, engines = S.tools(d), newest = snaps[snaps.length - 1].snapshot;
      var page = h('div', {}), holder = h('div', {}), now = null; // now: what the page shows, { data, lead, answers, tables, missing }
      var row = S.row(d, slug, chosen);
      view.engines = row.state().engines;
      // The checks with every AI tool, the chart and the latest answers. An AI tool is picked out of these on the page.
      function allTools(state) { return Object.assign({}, state, { engines: null }); }
      // Whether the dates leave a check out. The change then runs from the first check in view.
      function dated() { return !S.isOlder(d) && S.byDates(row.state()) && S.windowOf(snaps, row.state()).count < snaps.length; }
      // Changes on your site from outside the chosen dates have no check in view to stand between.
      function log(data) {
        var list = CB.proof.changes(d, d._doneActions), shown = data.snapshots, day = function (x) { return CB.days.local(x.saved_on).slice(0, 10); };
        if (data === d || !shown.length) return list;
        return list.filter(function (c) {
          return (shown[0].snapshot === snaps[0].snapshot || c.date >= day(shown[0])) && (shown[shown.length - 1].snapshot === newest || c.date < day(shown[shown.length - 1]));
        });
      }
      function draw() { if (now) CB.clear(holder).appendChild(shareChart(now.data.snapshots, view.engines, view.metric, false, log(now.data), now.data)); }
      if (CB.hasProjectWork && !CB.demo && !d._doneActions) {
        var readDone = function () { return CB.work(d.project, 'actions_list').then(function (r) {
          d._doneActions = ((r && r.actions) || []).filter(function (a) { return a.status === 'done'; });
          if (d._doneActions.length && holder.isConnected) draw();
        }, function () { CB.retry.watch(holder, readDone); }); }; // the chart works without its marks
        readDone();
      }
      function measure() {
        var picker = seg(METRICS, view.metric, function (key) {
          view.metric = key;
          Array.from(picker.children).forEach(function (button, i) { button.setAttribute('aria-pressed', String(METRICS[i][0] === key)); });
          draw();
        }, 'Measure');
        return h('div', { class: 'controls' }, picker);
      }
      // The last check in view did not ask any of the chosen AI tools, or not this topic: it has no number to show.
      function isMissing(data) {
        var last = data.snapshots[data.snapshots.length - 1], by = (last && last.by_engine) || {};
        return S.isUnmatched(data) || !!(view.engines && !view.engines.some(function (k) { return by[k] && by[k].prompts !== 0; }));
      }
      // One AI tool filter for the whole page: the row, the bars in the lead card, the chart and the answers list.
      function pickedBar() { var picked = view.engines; view.engines = row.state().engines; row.set(Object.assign({}, row.state(), { engines: picked })); }
      function drawPage(data) {
        var missing = isMissing(data), shown = data.snapshots, last = shown[shown.length - 1], facts = data.fact_check_summary;
        now = { data: data, missing: missing };
        if (missing) {
          page.appendChild(S.noAnswers(row));
          if (shown.length) { page.append(measure(), holder); draw(); }
          return false;
        }
        var filtered = data !== d, isNewest = last.snapshot === newest;
        now.lead = CB.answersPage.leadCard(data, view, pickedBar, filtered ? { dated: dated(), latest: newest } : null);
        now.answers = CB.answersGrouped ? CB.answersGrouped.latest(data, slug, view) : CB.answersPage.latestClassic(data, slug, view);
        if (now.lead) page.appendChild(now.lead.node);
        var pair = h('div', { class: 'c4-pair' }), rivals = h('div', { class: 'slice-part' }), under = h('div', {}), gap = h('div', {});
        var latestCard = card(isNewest ? 'Latest answers' : 'Answers in this AI check', 'Choose a question to read its answers word for word, and an answer to see the sites it quoted. “Named” means your brand name or website appears in the wording.', now.answers.node, null, 'c4-latest-card');
        pair.append(rivals, latestCard);
        page.append(pair, under, measure(), holder); draw();
        page.append(compareCard(shown, engines, d.project), gap);
        if (facts) page.appendChild(factChecksCard(d.project, facts, isNewest));
        // These two are counted by the service for the chosen AI tools, so they load on their own when a tool is picked.
        now.tables = S.reader(d, slug, rivals, { row: row, side: true, what: 'the rivals in these answers', blank: function () { CB.clear(gap); pair.insertBefore(rivals, latestCard); }, draw: function (part) {
          var table = rivalsCard(part), few = !(part.rivals && part.rivals.brands && part.rivals.brands.length >= 2);
          if (few) under.appendChild(rivals); else pair.insertBefore(rivals, latestCard);
          rivals.appendChild(table);
          // The full list lives on Competitors. Here it is one line and a link, so the same list is not shown twice.
          var gapSites = part.citation_gap && part.citation_gap.sites ? part.citation_gap.sites.length : 0;
          CB.clear(gap).appendChild(CB.hasProjectWork && gapSites ? card('Cited for rivals, not you', gapSites + (gapSites === 1 ? ' site was' : ' sites were') + ' quoted in answers that named a rival and left you out.', h('p', {},
            h('a', { class: 'btn ghost small', href: projectUrl(slug, 'competitors'), text: 'See the sites on Competitors' }))) : gapCard(part.citation_gap, part));
        } });
        now.tables.read(row.state());
      }
      var main = S.reader(d, slug, page, { row: row, what: 'your AI answers', shape: 'cards', whole: true, blank: function () { now = null; }, draw: drawPage });
      function chosen(state, before) {
        view.engines = state.engines;
        // Another AI tool only: the page has what it needs, apart from the two tables of the service.
        var quick = now && !now.missing && JSON.stringify(allTools(state)) === JSON.stringify(allTools(before)) && !isMissing(now.data);
        if (!quick) { main.read(allTools(state)); return; }
        if (now.lead) now.lead.sync();
        now.answers.sync(); draw(); S.tell(d, row); now.tables.read(state);
      }
      body.append(row.node, page);
      main.read(allTools(row.state()));
    }
    // The checks themselves are those of fact-checks.js; a saved check draws the page again. The words are those of 0.5.23.
    function factChecksCard(project, facts, isNewest) {
      var reviewed = facts['true'] + facts['false'] + facts.unverified;
      var message = reviewed ? facts['true'] + ' true · ' + facts['false'] + ' false · ' + facts.unverified + ' not clear'
        : (facts.answers_with_text ? 'No sentence checked yet' : 'No saved answers');
      var open = facts.answers_with_text ? h('button', { class: 'btn ghost small', type: 'button', text: 'Check the answers',
        onclick: function () { CB.flows.factChecks(project, facts.snapshot, ctx.reload); } }) : null;
      return card('Is what AI says about you true?', facts.answers_with_text ? 'Read what AI said in ' + (isNewest === false ? 'this' : 'the latest') + ' AI check and mark what is true.' : 'This AI check has no saved answer wording.', h('p', { text: message }), open);
    }
    // Five dots, 1 to 5 from the left; the big dot sits where your average place falls. Words are for screen readers.
    function positionScale(value) {
      var at = CB.proof.scalePos(value, 5);
      if (at == null) return null;
      var mark = h('i', { class: 'pos-mark' });
      mark.style.setProperty('--at', String(at));
      return h('span', { class: 'pos-scale', role: 'img', 'aria-label': 'Average place ' + value + ' on a scale of 1 to 5. 1 means named first.' },
        [1, 2, 3, 4, 5].map(function () { return h('i', { class: 'pos-dot', 'aria-hidden': 'true' }); }), mark);
    }
    function rivalsCard(d) {
      var rv = d.rivals;
      if (!rv || !rv.brands || rv.brands.length < 2) return empty('You vs rivals', rv ? rv.note : 'Shown after the first AI check. Add competitors to the project so the checks look for them.');
      var since = CB.slice ? CB.slice.sinceWords(d, rv.previous_round) : 'the check before';
      var chart = CB.barChart({ aria: 'Share of buying answers that name each brand', width: 820, labelWidth: 200, fmt: pct, max: 1,
        items: rv.brands.map(function (b) {
          return { label: b.you ? b.name + ' (you)' : b.name, value: b.share, cls: b.you ? '' : 'dim',
            tip: [b.answers + ' of ' + rv.answers + ' buying answers name ' + (b.you ? 'you' : b.name)].concat(b.before != null ? [since.charAt(0).toUpperCase() + since.slice(1) + ': ' + pct(b.before) + (b.now != null && pct(b.now) !== pct(b.share) ? ', now ' + pct(b.now) + ' on the same AI tools' : '')] : []) }; }) });
      var board = CB.answersPage.rivalsBoard(rv, since) || CB.proof.leaderboard(rv, pct, arrow);
      var t = tableToggle(board, chart, ['List', 'Bar chart']);
      var s = rv.sentiment || {}, total = ['positive', 'neutral', 'mixed', 'negative'].reduce(function (n, k) { return n + (s[k] || 0); }, 0);
      var mood = total ? h('div', { class: 'mood' }, h('span', { class: 'k', text: 'Tone' }),
        h('div', { class: 'moodbar', role: 'img', 'aria-label': 'Sentiment of answers that name you' }, ['positive', 'neutral', 'mixed', 'negative'].filter(function (k) { return s[k]; }).map(function (k) {
          var seg = h('span', { class: 'm-' + k, title: k + ': ' + s[k] + ' answers' }); seg.style.width = (s[k] / total * 100) + '%'; return seg; })),
        h('div', { class: 'legend' }, ['positive', 'neutral', 'mixed', 'negative'].filter(function (k) { return s[k]; }).map(function (k) { return h('span', {}, h('i', { class: 'm-' + k }), k + ' ' + Math.round(s[k] / total * 100) + '%'); }))) : null;
      var pos = rv.avg_position != null ? h('div', { class: 'posbox', title: 'Average position when named. 1 means named first.' }, h('span', { class: 'k' }, 'Position', h('span', { class: 'sr-only', text: ' when named' })), h('b', { text: '#' + rv.avg_position }),
        positionScale(rv.avg_position), h('small', { class: 'sr-only', text: '1 means named first' })) : null;
      return card('You vs rivals', 'Share of buying answers that name each brand (' + (rv.round === 'baseline' ? 'starting point' : 'AI check ' + CB.roundCalled(d.snapshots, rv.round)) + '). ' + rv.note,
        h('div', {}, t.body, (mood || pos) ? h('div', { class: 'rivalfacts' }, pos, mood) : null), t.button);
    }
    function toolCoverage(round, k) {
      var entry = (round.context || {})[k] || {}, by = (round.by_engine || {})[k];
      return [k, by && by.prompts, Object.keys(entry).sort().map(function (field) {
        return [field, Array.isArray(entry[field]) ? entry[field].slice().sort() : entry[field]];
      })];
    }
    function roundCoverage(round) {
      return JSON.stringify([round.prompts, (round.engines || Object.keys(round.by_engine || {})).slice().sort().map(function (k) { return toolCoverage(round, k); })]);
    }
    function compareCard(snaps, engines, project) {
      if (snaps.length < 2) return empty('Compare two AI checks', 'Needs two AI checks. Re-check in about a month to see what moved.');
      var moved = snaps.some(function (x) {
        return [x].concat(Object.keys(x.by_engine || {}).map(function (k) { return x.by_engine[k]; }))
          .some(function (r) { return r && (r.recommendation_share > 0 || r.mentioned_rate > 0); });
      });
      if (!moved) return empty('Compare two AI checks', 'Every check reads 0% so far, so nothing has moved yet.');
      var a = h('select', { 'aria-label': 'First AI check' }), b = h('select', { 'aria-label': 'Second AI check' });
      snaps.forEach(function (x, i) {
        var name = x.snapshot === 'baseline' ? 'Starting point (' + short(CB.days.saved(x.saved_on)) + ')' : CB.roundName(x);
        a.appendChild(h('option', { value: String(i), selected: i === 0, text: name }));
        b.appendChild(h('option', { value: String(i), selected: i === snaps.length - 1, text: name }));
      });
      var out = h('div', {});
      function draw() {
        CB.clear(out);
        var A = snaps[+a.value], B = snaps[+b.value], verdict;
        var sameMethod = !A.older_metric && !B.older_metric && A.metric_version === B.metric_version, sameCounting = CB.compare.sameCounting(A, B);
        var sameCoverage = roundCoverage(A) === roundCoverage(B);
        if (A === B) verdict = ['info', 'Pick two different AI checks.'];
        else if (!sameMethod) verdict = ['warn', 'Different counting method. Rates shown separately.'];
        else if (!sameCounting) verdict = ['warn', 'These checks did not read the same part of the answers, in full or only the start. Their recommendation rates are not compared.'];
        else if (A.judged === 0 || B.judged === 0) verdict = ['warn', 'Citebase cannot judge the wording of ' + (A.judged === B.judged ? 'these answers' : 'the answers in ' + CB.roundName(A.judged === 0 ? A : B)) + ', so there is no score to compare.'];
        else if (!sameCoverage) verdict = ['warn', 'These checks asked different questions or AI tools, so the totals are not compared. A change shows only for an AI tool that was asked the same way in both.'];
        else if ([A.rs_low, A.rs_high, B.rs_low, B.rs_high].every(rate)) {
          verdict = ['info', 'The recommendation range was ' + pct(A.rs_low) + '–' + pct(A.rs_high) + ' in ' + CB.roundName(A) +
            ' and ' + pct(B.rs_low) + '–' + pct(B.rs_high) + ' in ' + CB.roundName(B) + '.'];
        } else verdict = ['info', 'The table shows the saved rates. The probable range is missing from one or both AI checks.'];
        // The range is also in the table and the chart, so on screen it is a hover tip. Cautions stay in view.
        out.appendChild(h('p', { class: 'verdict ' + verdict[0] }, verdict[0] === 'info' ? h('span', { class: 'sr-only', text: verdict[1] + ' ' }) : verdict[1],
          CB.hasProjectWork && project && A !== B ? h('a', { class: 'comparison-evidence', href: projectUrl(project, 'evidence') + '?view=changes', title: 'See the latest matched questions', text: 'Matched questions →' }) : null));
        function share(r) { return r && r.judged !== 0 ? r.recommendation_share : null; }
        var rows = [{ name: 'All AI tools', same: sameCoverage, a: share(A), b: share(B), ra: A, rb: B, am: A.mentioned_rate, bm: B.mentioned_rate }];
        engines.forEach(function (k) {
          var ea = (A.by_engine || {})[k], eb = (B.by_engine || {})[k];
          if (ea || eb) rows.push({ name: CB.engine(k), same: JSON.stringify(toolCoverage(A, k)) === JSON.stringify(toolCoverage(B, k)), a: share(ea), b: share(eb), ra: ea, rb: eb, am: ea ? ea.mentioned_rate : null, bm: eb ? eb.mentioned_rate : null });
        });
        function pts(v) { return Math.round(v * 100); }
        // Bigger than chance: the likely ranges of the two checks do not touch.
        function apart(x, y) { return [x.rs_low, x.rs_high, y.rs_low, y.rs_high].every(rate) && (x.rs_low > y.rs_high || y.rs_low > x.rs_high); }
        function chg(r, x, y, any) { return A !== B && sameMethod && (any || (r.ra === A ? sameCounting : CB.compare.sameReading(r.ra, r.rb))) && r.same && rate(x) && rate(y) ? y - x : null; }
        out.appendChild(CB.table([{ key: 'name', label: 'AI tool' },
          { key: 'a', label: CB.roundName(A), num: true, render: function (r) { return pct(r.a); } },
          { key: 'b', label: CB.roundName(B), num: true, render: function (r) { return pct(r.b); } },
          { key: 'chg', label: 'Recommended (pts)', num: true, sortValue: function (r) { return chg(r, r.a, r.b); }, render: function (r) { var c = chg(r, r.a, r.b); return c == null ? '–' : arrow(pts(r.b) - pts(r.a), '', apart(r.ra, r.rb)); } },
          { key: 'mchg', label: 'Mentioned (pts)', num: true, sortValue: function (r) { return chg(r, r.am, r.bm, true); }, render: function (r) { var c = chg(r, r.am, r.bm, true); return c == null ? '–' : arrow(pts(r.bm) - pts(r.am), '', false); } }], rows, { plain: true }));
      }
      a.addEventListener('change', draw); b.addEventListener('change', draw); draw();
      return card('Compare two AI checks', 'Pick any two AI checks to see what moved, overall and per AI tool.', out, h('div', { class: 'pickers' }, a, h('span', { text: 'vs' }), b));
    }
    function gapCard(gap, d) {
      if (!(gap && gap.sites && gap.sites.length)) return empty('Cited for rivals, not you', gap ? gap.note : 'Shown after the first AI check.');
      d = d || {};
      var rivals = ((d.rivals && d.rivals.brands) || []).filter(function (b) { return !b.you; }).map(function (b) { return b.name; });
      gap.sites.forEach(function (x) { (x.rivals_named || []).forEach(function (r) { if (rivals.indexOf(r) < 0) rivals.push(r); }); });
      var list = CB.sources.gapBody(gap, { project: d.project, rivals: rivals, demo: CB.demo, canSave: CB.hasProjectWork });
      var tbl = CB.table([{ key: 'site', label: 'Site' }, { key: 'kind', label: 'Type', sortValue: function (r) { return CB.sources.siteType(r.site, rivals).label; }, render: function (r) { return CB.sources.siteType(r.site, rivals).label; } },
        { key: 'answers_for_rivals_without_you', label: 'For rivals', num: true },
        { key: 'answers_that_recommend_you', label: 'Recommend you', num: true }, { key: 'eng', label: 'AI tools', sortable: false, render: function (r) { return r.engines.map(CB.engine).join(', '); } },
        { key: 'rv', label: 'Rivals named', sortable: false, render: function (r) { return r.rivals_named.join(', '); } }], gap.sites, { sort: 'answers_for_rivals_without_you' });
      var t = tableToggle(list, tbl, ['List', 'Table']);
      return card('Cited for rivals, not you', 'Sites AI cited in answers that named a rival and left you out (' + (gap.round === 'baseline' ? 'starting point' : 'AI check ' + CB.roundCalled(d.snapshots, gap.round)) + '). Your outreach list, by type of site.',
        t.body, t.button);
    }

    /* ---------- tab: questions ---------- */
    function tabQuestions(body, d, slug) {
      var qs = d.questions || [], suggestionsFrom = CB.questionsPage.suggestionsFrom;
      // The saved list, with add, reword and remove, sits on this page, also for a project with no questions yet.
      // The Questions tile counts the tracked list, the same number as the editor's "N of 50".
      var onTracked = null, onCount = null, trackedCount = null;
      var shownNote = h('p', { class: 'note q-shown', role: 'status', hidden: true });
      function counted(state) { trackedCount = CB.questionsEditor.savedCount(state); if (onCount) onCount(); }
      var manage = CB.hasProjectWork && CB.questionsEditor
        ? CB.questionsEditor.mount(slug, { cls: 'card', quiet: !qs.length, ideas: qs.length || d.panel_prompts ? null : suggestionsFrom(d), onLoad: counted, onState: function (state) { counted(state); if (onTracked) onTracked(state.questions || []); } }) : null;
      if (!qs.length) {
        // Saved but never asked: the next step is a check. Follows the list as questions are added below.
        var ready = h('div', {}), drawReady = function (saved) {
          CB.clear(ready);
          if (saved) ready.appendChild(CB.journey.emptyState({
            icon: 'questions', title: saved + (saved === 1 ? ' question saved' : ' questions saved'),
            text: 'Run an AI check to see how AI assistants answer each one and whether they recommend you.',
            actions: [{ label: 'Run AI check', icon: 'spark', run: function () { ctx.actions.aiCheck(); } }]
          }));
        };
        drawReady(d.panel_prompts || 0); onCount = function () { drawReady(trackedCount); };
        if (!manage && !d.panel_prompts) ready.appendChild(CB.journey.emptyState({
          icon: 'questions', title: 'Add the questions your buyers ask AI',
          text: 'For example “best payroll software for a small team”. Citebase asks AI assistants these questions and checks who they recommend.',
          actions: [{ label: 'Add questions', run: function () { CB.flows.addQuestions(slug, function () { ctx.route(); }, suggestionsFrom(d)); } }],
          note: 'Start with 5 to 10. You can change them any time.'
        }));
        // An empty list starts with the editor itself; the next step appears under it, so nothing jumps while typing.
        body.append.apply(body, (d.panel_prompts ? [ready, manage] : [manage, ready]).filter(Boolean));
        return;
      }
      var S = CB.slice, C = CB.compare, judged = C.judgedAnswers, data = d, engines = [], tracked = null, byAiOn = false, table = null, redraw = null;
      var statsBox = h('div', { class: 'stats' }), results = h('div', {}), newest = d.snapshots && d.snapshots.length ? d.snapshots[d.snapshots.length - 1].snapshot : '';
      var row = S.row(d, slug, function (state) { reader.read(noTopic(state)); });
      // The numbers of a question do not depend on the topic, so the topic picks rows on the page and asks for nothing.
      function noTopic(state) { return Object.assign({}, state, { topic: '' }); }
      function pick() {
        var topic = row.state().topic;
        qs = (data.questions || []).filter(function (q) {
          return (!topic || String(q.topic || '').trim().toLowerCase() === topic.toLowerCase()) && (!tracked || tracked.some(function (t) { return t.prompt_id === q.prompt_id; }));
        });
      }
      function share(cell) { return judged(cell) ? cell.recommended / judged(cell) : 0; }
      var groups = {
        all: ['All', function () { return true; }],
        won: ['Recommended', function (q) { return q.recommended > 0; }],
        never: ['Not yet', function (q) { return q.recommended === 0 && judged(q) > 0; }],
        gained: ['New wins', function (q) { var m = C.question(q); return !!m && m.before === 0 && m.now > 0; }],
        lost: ['Lost', function (q) { var m = C.question(q); return !!m && m.before > 0 && m.now === 0; }] };
      // known false: a filter is loading or shows nothing, so the counts of the choice before it are gone too.
      function drawStats(known) {
        var none = known === false, count = function (n) { return none ? '–' : String(n); };
        var lostN = none ? 0 : qs.filter(groups.lost[1]).length;
        var wonN = qs.filter(groups.won[1]).length, neverN = qs.filter(groups.never[1]).length, wonStat = stat('Recommended at least once', none ? '–' : wonN + ' of ' + (wonN + neverN), none ? null : 'good');
        var wonBar = none ? null : stackedBar([{ key: 'good', count: wonN, label: 'recommended at least once' }, { key: 'none', count: neverN, label: 'never recommended' }], 'q-stack');
        if (wonBar) wonStat.appendChild(wonBar);
        // Named like the number cards on Home, so the count of tracked questions can be found by what it is.
        var all = (d.questions || []).length, askedStat = stat('Questions', !S.isDefault(row.state()) ? count(qs.length) : String(trackedCount == null ? (!CB.demo && d.panel_prompts) || all : trackedCount));
        askedStat.setAttribute('data-tile', 'questions');
        CB.clear(statsBox);
        [askedStat, wonStat, stat('New wins', count(none ? 0 : qs.filter(groups.gained[1]).length)),
          stat('Lost', count(lostN), lostN ? 'bad' : null)].forEach(function (tile) { statsBox.appendChild(tile); });
        // With a filter on, fewer rows than questions is what was asked for.
        shownNote.textContent = none || !S.isDefault(row.state()) ? '' : CB.questionsEditor.shownText(qs.length, trackedCount == null ? !CB.demo && d.panel_prompts : trackedCount);
        shownNote.hidden = !shownNote.textContent;
      }
      onCount = function () { drawStats(!!table); };
      body.append(row.node, statsBox);
      if (manage) body.appendChild(manage);
      body.appendChild(results);
      var reader = S.reader(d, slug, results, { row: row, what: 'your questions', shape: 'table', whole: true, blank: function () { table = null; drawStats(false); }, draw: drawResults });
      function drawResults(loaded) {
        data = loaded; pick();
        if (!S.isDefault(row.state()) && (S.isUnmatched(data) || !qs.some(function (q) { return q.answers > 0; }))) {
          table = null; drawStats(false); results.appendChild(S.noAnswers(row)); return false;
        }
        engines = S.tools({ snapshots: [{ by_engine: Object.assign.apply(null, [{}].concat(qs.map(function (q) { return q.engines; }))) }] });
        var filterBar = h('div', { class: 'chips', role: 'group', 'aria-label': 'Show' });
        var search = h('input', { class: 'search', type: 'search', placeholder: 'Search questions', 'aria-label': 'Search questions', value: view.qSearch });
        // A question opens its own page with its answers (page-answers.js).
        var cols = [{ key: 'question', label: 'Question', sortValue: function (q) { return q.question.toLowerCase(); }, render: function (q) {
            return h('div', { class: 'qtext' }, q.prompt_id ? h('a', { class: 'q-open', href: CB.nav.href(slug, 'answers', 'question=' + encodeURIComponent(q.prompt_id)), text: q.question }) : h('span', { text: q.question }),
              q.topic ? h('span', { class: 'tag', text: q.topic }) : null); } },
          { key: 'rate', label: 'Recommended', num: true, sortValue: share, render: function (q) {
            if (q.answers && !judged(q)) return h('span', { class: 'flat', title: 'Citebase cannot judge the wording of these answers', text: 'Not judged' });
            var bar = CB.bar({ cls: 'track', fillCls: 'fill', percent: Math.round(share(q) * 100), hidden: false }); // the plain bar of the chart set
            return h('div', { class: 'meter', title: q.recommended + ' of ' + judged(q) + ' answers' + (q.unjudged ? ', ' + q.unjudged + ' not judged' : '') }, bar, h('b', { text: q.recommended + '/' + judged(q) })); } }]
          .concat(engines.map(function (k) { return { key: k, label: CB.engine(k).replace('Google AI ', 'AI '), num: true,
            sortValue: function (q) { var e = q.engines && q.engines[k]; return e && judged(e) ? share(e) : -1; }, render: function (q) {
              var e = q.engines && q.engines[k];
              // One grid for every project (charts.js, heatCell): the number in every cell, and one colour that is stronger the more answers recommended you.
              if (!e) return CB.heatCell({ share: null, text: '·', title: 'Not asked' });
              if (!judged(e)) return CB.heatCell({ share: null, text: '?', said: 'Not judged', title: CB.engine(k) + ': not judged, named in ' + e.named + ' of ' + e.answers });
              return CB.heatCell({ share: share(e), text: e.recommended + '/' + judged(e), said: e.recommended + ' of ' + judged(e) + ' recommended you',
                title: CB.engine(k) + ': recommended in ' + e.recommended + ' of ' + judged(e) + ', named in ' + e.named + ', linked in ' + e.linked }); } }; }))
          .concat([{ key: 'chg', label: 'Change', num: true, sortValue: function (q) { var m = C.question(q); return m ? m.change : null; }, render: function (q) {
            var m = C.question(q);
            if (!m) return h('span', { class: 'flat', text: 'new' });
            if (groups.gained[1](q)) return h('span', { class: 'delta up', text: '★ new win' });
            if (groups.lost[1](q)) return h('span', { class: 'delta down', text: '✕ lost' });
            return arrow(m.change, '', false); } }]);
        table = CB.table(cols, [], { sort: 'rate', empty: 'No question matches these filters.' });
        function rows() {
          var t = view.qSearch.trim().toLowerCase();
          return qs.filter(groups[view.qFilter][1]).filter(function (q) { return !t || q.question.toLowerCase().indexOf(t) >= 0; });
        }
        function drawFilters() {
          CB.clear(filterBar);
          Object.keys(groups).forEach(function (k) {
            filterBar.appendChild(h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(view.qFilter === k), onclick: function () { view.qFilter = k; drawFilters(); table.redraw(rows()); } },
              groups[k][0], h('span', { class: 'count', text: String(qs.filter(groups[k][1]).length) })));
          });
        }
        search.addEventListener('input', function () { view.qSearch = search.value; table.redraw(rows()); });
        redraw = function () { drawStats(); drawFilters(); table.redraw(rows()); };
        redraw();
        var exportBtn = h('button', { class: 'btn tiny', type: 'button', text: 'Download CSV', onclick: function () {
          CB.csv(slug + '-questions.csv', ['Question', 'Topic', 'Answers', 'Recommended', 'Recommended before', 'Recommended now, same AI tools'].concat(engines.map(CB.engine)),
            rows().map(function (q) { var m = C.question(q); return [q.question, q.topic, judged(q), q.recommended, m ? m.before : '', m ? m.now : ''].concat(engines.map(function (k) { var e = q.engines && q.engines[k]; return e ? e.recommended + '/' + judged(e) : ''; })); }));
        } });
        // The four AI columns are hidden until "By AI" is on: Recommended and Change are what most people read.
        var tableBox = h('div', { class: 'q-table' + (byAiOn ? '' : ' q-byai-off') }, table);
        var byAi = h('button', { type: 'button', class: 'btn tiny q-byai', 'aria-pressed': String(byAiOn), text: 'By AI', title: 'Show one column per AI tool' });
        byAi.addEventListener('click', function () {
          byAiOn = !byAiOn;
          byAi.setAttribute('aria-pressed', String(byAiOn)); tableBox.classList.toggle('q-byai-off', !byAiOn);
        });
        var last = data.snapshots && data.snapshots.length ? data.snapshots[data.snapshots.length - 1] : null;
        var from = !last || last.snapshot === newest ? 'Latest AI check' : last.snapshot === 'baseline' ? 'Starting point' : 'AI check ' + CB.roundCalled(d.snapshots, last.snapshot);
        results.appendChild(card('Every test question', from + '. Choose a question to read its answers, hover a cell for details, click a column to sort. By AI: a stronger colour means more answers recommended you. Questions you never win are the best ideas for new pages.',
          h('div', {}, h('div', { class: 'controls' }, filterBar, h('div', { class: 'row' }, search, engines.length ? byAi : null)), shownNote, tableBox), exportBtn));
      }
      // A removed or reworded question leaves these results at once: its saved answers are no longer counted.
      onTracked = function (list) {
        tracked = list;
        if (!redraw || !table) return;
        var had = qs.length;
        pick();
        if (qs.length !== had) redraw();
      };
      reader.read(noTopic(row.state()));
    }

    return { answers: tabAnswers, questions: tabQuestions, rivalsCard: rivalsCard, gapCard: gapCard };
  }

  function render(body, d, slug, ctx) {
    forProject(slug);
    // One question with its answers is a page of 0.5.23. The earlier pages had none.
    if ((d.snapshots || []).length && asked('question')) { CB.answersView.render(body, d, slug, ctx.actions, ctx.ownRun, ctx.route); return; }
    cards(ctx).answers(mark(body, 'cl-answers'), d, slug);
  }
  function questions(body, d, slug, ctx) {
    forProject(slug);
    cards(ctx).questions(mark(body, 'cl-questions'), d, slug);
  }
  CB.answersClassic = { render: render, questions: questions, cards: cards, mark: mark };
})();
