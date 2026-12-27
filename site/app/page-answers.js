/* The AI answers page: how often AI tools recommend you, one strip of numbers, one thing to do, then the tools beside the
   line over time, the rivals, the answers and the details. ?tool=<key> opens it for one AI tool, ?question=<prompt_id>
   shows one question with its answers. The words come from answers-models.js, the looks from parts.js. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, A = CB.answersModels, M = CB.pageModels;
  var MEANING = 'Recommended: the answer suggests you as a choice. Named: your name is in the answer.';
  var RANGE = ' AI tools answer a little differently each time, so one check gives a range. Every question counts the same.';
  var SURE_POINTS = 15;   // a move of one share smaller than this can be chance (references/measurement.md)

  function asked(name) { return new URLSearchParams(location.hash.split('?')[1] || '').get(name) || ''; }
  function to(slug, page, query) { return CB.nav.href(slug, page, query); }
  function toolName(key) { return h('span', { class: 'pa-tool' }, CB.answersPage.toolMark(key), h('span', { text: CB.engine(key) })); }

  /* ---------- the strip ---------- */
  function answersRead(d) {
    var last = (d.snapshots || [])[(d.snapshots || []).length - 1] || {}, ctx = last.context || {}, keys = Object.keys(ctx);
    var n = keys.reduce(function (sum, k) { return sum + (Number(ctx[k] && ctx[k].answers) || 0); }, 0) || (d.fact_check_summary && d.fact_check_summary.answers_with_text) || 0;
    return n ? { n: n, tools: keys.length || (last.engines || []).length, questions: last.prompts || 0 } : null;
  }
  function tiles(d, slug) {
    var P = CB.parts, top = M.lead(d.snapshots), yard = CB.homeQueue && CB.homeQueue.yardstick ? CB.homeQueue.yardstick(d) : null, spot = M.place(d.rivals), read = answersRead(d);
    var me = spot && spot.rows.find(function (r) { return r.you; }), shift = spot && CB.proof.placeShift(d.rivals), sure = !!me && me.change != null && Math.abs(me.change) >= SURE_POINTS;
    var rivals = CB.hasProjectWork ? to(slug, 'competitors') : null, first = !top || !CB.compare.since(d.snapshots);
    return [
      top ? { key: 'recommended', label: 'Recommended', value: top.pct == null ? 'Not judged' : CB.pct(top.value), href: to(slug, 'questions'),
        change: top.pct == null ? null : first ? P.change(null) : top.change == null ? null : P.change(top.change, { clear: top.clear }),
        note: top.low != null && top.high != null ? P.range(top.low * 100, top.high * 100) : null } : null,
      // Named counts answers and recommended counts questions: when the two do not fit in one strip, only the score is shown.
      yard && yard.you >= ((top && top.pct) || 0) ? { key: 'named', label: 'Named', value: yard.you + '%', href: rivals, change: me && me.change != null ? P.change(me.change, { clear: sure }) : null } : null,
      spot ? { key: 'place', label: 'Your place', value: A.rank(spot), of: 'of ' + spot.of, href: rivals, change: shift ? P.change(shift.delta, { unit: ['place', 'places'], clear: sure }) : null } : null,
      read ? { key: 'answers', label: 'Answers read', value: CB.num(read.n), href: CB.hasProjectWork ? to(slug, 'evidence', 'view=runs') : null,
        note: [read.tools ? 'from ' + P.plural(read.tools, 'AI tool', 'AI tools') : '', read.questions ? P.plural(read.questions, 'question', 'questions') : '', read.tools * read.questions && read.n > read.tools * read.questions ? 'some asked more than once' : ''].filter(Boolean).join(', ') } : null
    ];
  }

  /* ---------- the one thing to do ---------- */
  function stepCard(d, slug) {
    var P = CB.parts, s = A.step(d), go = { question: ['See these answers', to(slug, 'answers', 'question=' + encodeURIComponent(s.question || ''))], rivals: ['Add competitors', to(slug, CB.hasProjectWork ? 'competitors' : 'answers')], more: ['Add questions', to(slug, 'questions')] }[s.kind];
    if (s.kind === 'rivals' && !CB.hasProjectWork) return null;
    return P.step({ title: s.title, why: s.why, action: P.button(go[0], go[1], { look: 'main' }) }, { label: 'Next for your AI answers' });
  }

  /* ---------- by AI tool ---------- */
  function toolsCard(d, chosen, pick) {
    var P = CB.parts, bars = M.toolBars(d.snapshots), body = h('tbody', {}), all = P.button('Show all AI tools', function () { pick(null); }, { look: 'text' });
    if (!bars.length) return null;
    function draw() {
      CB.clear(body);
      bars.forEach(function (b) {
        var on = chosen() === b.key, name = CB.engine(b.key);
        body.appendChild(h('tr', { class: on ? 'is-you' : null },
          h('th', { scope: 'row', class: 'pa-tool-cell' }, h('button', { type: 'button', class: 'p-row-btn', 'data-engine': b.key, 'aria-pressed': String(on), 'aria-label': (b.pct == null ? name + ': not judged' : name + ': recommends you in ' + b.pct + '% of answers') + '. Show only ' + name,
            onclick: function () { pick(on ? null : b.key); var again = body.querySelector('[data-engine="' + b.key + '"]'); if (again) again.focus(); } }, h('span', { class: 'pa-tool' }, CB.answersPage.toolMark(b.key), h('span', { class: 'p-row-name', text: name })))),
          h('td', { class: 'pa-bar-cell' }, b.pct == null ? null : P.bar(b.pct, true)), h('td', { class: 'is-number', text: b.pct == null ? 'Not judged' : b.pct + '%' }),
          h('td', { class: 'is-number pa-change-cell' }, b.change == null ? null : CB.competitorsPage.move(b.change, false))));
      });
      all.hidden = !chosen();
    }
    draw();
    return { node: P.card({ title: 'By AI tool', sub: 'How often each one recommends you, from 0 to 100%. Choose one to see only its line and its answers.' },
      h('table', { class: 'p-table pa-tools' }, h('thead', { class: 'sr-only' }, h('tr', {}, ['AI tool', 'Bar', 'Recommended', 'Change since the check before'].map(function (t) { return h('th', { scope: 'col', text: t }); }))), body), all), draw: draw };
  }

  /* ---------- the details: one row each ---------- */
  function fold(title, note, body) {
    return h('details', { class: 'p-more' }, h('summary', { class: 'p-more-top' }, h('span', { class: 'pa-fold-words' }, h('span', { text: title }), note ? h('span', { class: 'p-note', text: note }) : null)), h('div', { class: 'p-more-body' }, body));
  }
  function facts(d, reload) {
    var P = CB.parts, f = d.fact_check_summary;
    if (!f) return null;
    var n = f['true'] + f['false'] + f.unverified, note = n ? f['true'] + ' true · ' + f['false'] + ' false · ' + f.unverified + ' not clear' : f.answers_with_text ? 'No sentence checked yet' : 'No saved answers';
    return fold('Is what AI says about you true?', note, [h('p', { class: 'p-text', text: !f.answers_with_text ? 'This AI check has no saved answer wording.' : 'Read what AI said in the latest AI check and mark what is true.' }),
      f.answers_with_text ? P.button('Check the answers', function () { CB.flows.factChecks(d.project, f.snapshot, reload); }, { small: true }) : null]);
  }
  function tone(d) {
    var rv = d.rivals || {}, s = rv.sentiment || {}, keys = ['positive', 'neutral', 'mixed', 'negative'], total = keys.reduce(function (n, k) { return n + (s[k] || 0); }, 0);
    if (!total && rv.avg_position == null) return null;
    var note = [rv.avg_position != null ? 'Your name inside an answer: number ' + rv.avg_position + ' on average' : '', total ? Math.round((s.positive || 0) / total * 100) + '% positive' : ''].filter(Boolean).join(', ');
    return fold('Where in the answer, and in what tone', note, [rv.avg_position != null ? h('p', { class: 'p-text', text: 'When an answer names you, you come at place ' + rv.avg_position + ' in its list on average. 1 means named first.' }) : null,
      total ? h('dl', { class: 'p-facts' }, keys.filter(function (k) { return s[k]; }).map(function (k) { return h('div', {}, h('dt', { text: k.charAt(0).toUpperCase() + k.slice(1) }), h('dd', { text: Math.round(s[k] / total * 100) + '% of the answers that name you' })); })) : null]);
  }
  function details(d, slug, tools, changes, reload) {
    var P = CB.parts, sites = (d.citation_gap && d.citation_gap.sites) || [], compare = CB.answersCompare.body(d, tools);
    var rows = [compare ? fold('Compare two AI checks', 'What moved, for each AI tool', compare) : null, changes ? fold('Your changes and what happened next', null, changes) : null, facts(d, reload), tone(d),
      sites.length && CB.hasProjectWork ? h('div', { class: 'pa-link-row' }, h('span', { text: A.siteCount(d).text + (sites.length === 1 ? ' site' : ' sites') + ' AI quotes for rivals, not for you' }), P.button('See the sites', to(slug, 'competitors'), { look: 'text' })) : null].filter(Boolean);
    return rows.length ? P.card({ title: 'Details' }, P.rows(rows, function (r) { return r; })) : null;
  }

  /* ---------- no check yet ---------- */
  function start(d, slug, run) {
    return CB.parts.empty({ title: 'No AI check yet', text: 'An AI check asks AI tools your buying questions and saves who they recommend. You see the questions first, and nothing starts until you say so.',
      action: h('div', { class: 'pa-start' }, CB.parts.button('Run AI check', run.aiCheck, { look: 'main' }), CB.parts.button('Add questions first', to(slug, 'questions'))) });
  }

  /* ---------- one question ---------- */
  function oneQuestion(page, d, slug, id) {
    var P = CB.parts, q = A.question(d, id), back = P.button('All answers', to(slug, 'answers'), { look: 'text' });
    page.appendChild(h('div', {}, back));
    if (!q) { page.appendChild(P.empty({ title: 'This question is not in your last AI check', text: 'It was removed, or it has not been asked yet.', action: P.button('See your questions', to(slug, 'questions'), { look: 'main' }) })); return; }
    page.append(P.verdict(q.text, q.note), P.strip([
      { key: 'recommended', label: 'Recommended', value: q.judged ? String(q.recommended) : 'Not judged', of: q.judged ? 'of ' + P.plural(q.judged, 'answer', 'answers') : '', change: !q.judged ? null : q.move ? P.change(q.move.change, { unit: ['answer', 'answers'], clear: false }) : P.change(null) },
      { key: 'named', label: 'Named', value: String(q.named), of: 'of ' + P.plural(q.answers, 'answer', 'answers') },
      q.gap ? { key: 'without', label: 'Without you', value: String(q.gap.answers), of: 'of ' + P.plural(q.answers, 'answer', 'answers'), note: q.gap.rivals.length ? 'They name ' + A.words(q.gap.rivals) : null } : null]));
    page.appendChild(h('p', { class: 'p-note', text: MEANING }));
    if (q.judged && q.recommended < q.judged) page.appendChild(P.step({ title: 'Write a page that answers this question', why: (q.why ? q.why + ' ' : '') + 'AI tools quote pages that answer the question in plain words.', action: todoButton(d, slug, q) }, { label: 'Next for this question' }));
    page.appendChild(h('div', { class: 'p-pair' }, P.card({ title: 'By AI tool' }, h('table', { class: 'p-table' }, h('thead', {}, h('tr', {}, ['AI tool', 'Recommended', 'Named'].map(function (t, i) { return h('th', { scope: 'col', class: i ? 'is-number' : null, text: t }); }))),
      h('tbody', {}, q.tools.map(function (t) {
        return h('tr', {}, h('th', { scope: 'row' }, toolName(t.key)), h('td', { class: 'is-number', text: t.judged ? t.recommended + ' of ' + t.judged : 'Not judged' }), h('td', { class: 'is-number', text: t.named + ' of ' + t.answers }));
      })))), P.card({ title: 'The answers', sub: 'Choose one to read it word for word.' }, CB.answersPage.latest(d, slug, { question: id }).node)));
  }
  // Saves one to-do. The sample saves nothing and says so.
  function todoButton(d, slug, q) {
    var P = CB.parts;
    if (!CB.hasProjectWork) return P.button('See your questions', to(slug, 'questions'), { look: 'main' });
    var K = CB.workUI && CB.workUI.kit, ADD = 'Add to your To-do', known = null;
    function see(todo) { return P.button('See it in your To-do', to(slug, 'todo', todo && todo.id ? 'record=' + encodeURIComponent(todo.id) : ''), { look: 'main' }); }
    // The same question can be on the list already, also under the name of the finding on the To-do page.
    function look() {
      return Promise.all(['actions_list', 'opportunities_list'].map(function (op) { return K.get(d.project, op).catch(function () { return {}; }); }))
        .then(function (r) { known = A.todoOf(q.id, r[0].actions, r[1].opportunities); return known; });
    }
    function show(todo) {
      if (todo && CB.jobs.isOpen(todo)) btn.replaceWith(see(todo));
      else if (todo) { btn.textContent = 'Put it back on your To-do'; }
    }
    var btn = P.button(ADD, function () {
      if (CB.demo) { CB.toast('This is sample data, so nothing is saved. Signed in, this adds the page to your To-do list.', { tone: 'info' }); return; }
      if (btn.getAttribute('aria-disabled') === 'true') return;
      var label = btn.textContent;
      btn.setAttribute('aria-disabled', 'true'); btn.textContent = 'Adding…';
      ready.then(function () {
        if (known && CB.jobs.isOpen(known)) return { action: known };
        return CB.work(d.project, 'action_save', known ? { id: known.id, expected_revision: known.revision, status: 'open' } : { title: ('Write a page that answers “' + q.question + '”').slice(0, 200), finding_id: 'question/' + q.id, evidence: q.text + (q.why ? ' ' + q.why : ''), rationale: 'AI tools quote pages that answer the question in plain words.' });
      }).then(function (r) {
        var link = see(r && r.action); btn.replaceWith(link); link.focus(); CB.refresh();
      }, function (e) { btn.removeAttribute('aria-disabled'); btn.textContent = label; CB.toast(e.message || 'Could not save. Try again.', true); });
    }, { look: 'main' });
    var ready = CB.demo || !K ? Promise.resolve() : look().then(show);
    return btn;
  }

  /* ---------- the page ---------- */
  // run: {aiCheck}. ownRun(): this page shows its own "Run AI check", so the one in the header steps back.
  // reload(): draws the page again after a checked answer is saved.
  function render(body, d, slug, run, ownRun, reload) {
    var P = CB.parts, page = body.appendChild(h('div', { class: 'p-page pa-page' })), snaps = d.snapshots || [];
    d.project = d.project || slug;
    if (!snaps.length) { ownRun(); page.appendChild(start(d, slug, run)); if (d.fact_check_summary) page.appendChild(P.card({ title: 'Details' }, facts(d, reload))); return; }
    if (asked('question')) { oneQuestion(page, d, slug, asked('question')); return; }
    var have = CB.ENGINES.map(function (e) { return e[0]; }).filter(function (k) { return snaps.some(function (x) { return x.by_engine && x.by_engine[k]; }); });
    var tool = have.indexOf(asked('tool')) >= 0 ? asked('tool') : null, said = A.verdict(d), done = d._doneActions || [];
    function chosen() { return tool; }
    // The address says which tool is shown, so the page can be shared, kept and opened again.
    function pick(key) {
      tool = key;
      history.replaceState(history.state, '', location.pathname + location.search + to(slug, 'answers', key ? 'tool=' + encodeURIComponent(key) : ''));
      tools.draw(); trend.draw(); answers.sync(key); title();
    }
    if (said) page.appendChild(P.verdict(said.text, said.note));
    page.appendChild(P.strip(tiles(d, slug)));
    page.appendChild(h('p', { class: 'p-note', text: [MEANING + RANGE, said && said.extra].filter(Boolean).join(' ') }));
    var step = stepCard(d, slug), tools = toolsCard(d, chosen, pick), trend = CB.answersTrend.card(d, { metric: 'recommendation_share' }, chosen, function () { return done; });
    if (step) page.appendChild(step);
    page.appendChild(tools ? h('div', { class: 'p-pair' }, tools.node, trend.node) : trend.node);
    if (!tools) tools = { draw: function () {} };
    var spot = M.place(d.rivals);
    if (spot) page.appendChild(P.card({ title: 'You and your rivals', sub: spot.text, action: CB.hasProjectWork ? P.button('All competitors', to(slug, 'competitors'), { look: 'text' }) : null }, CB.competitorsPage.table(d.rivals, 5)));
    var answers = CB.answersPage.latest(d, slug, { tool: tool }), heading = P.card({ title: 'Latest answers', sub: 'Choose one to read it word for word and see the sites it quoted.' }, answers.node);
    function title() { heading.querySelector('.p-title').textContent = tool ? 'Latest answers of ' + CB.engine(tool) : 'Latest answers'; }
    title(); page.appendChild(heading);
    var more = details(d, slug, have, trend.changes, reload);
    if (more) page.appendChild(more);
    if (CB.hasProjectWork && !CB.demo && !d._doneActions) {
      var readDone = function () { return CB.work(d.project, 'actions_list').then(function (r) {
        done = d._doneActions = ((r && r.actions) || []).filter(function (a) { return a.status === 'done'; });
        if (done.length && page.isConnected) trend.draw();
      }, function () { CB.retry.watch(trend.node, readDone); }); }; // the chart works without its marks
      readDone();
    }
  }

  CB.answersView = { render: render, tiles: tiles };
})();
