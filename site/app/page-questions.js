/* The Questions tab of AI answers: four numbers, the list you keep (questions-editor.js) and how each question was
   answered in the last AI check, first 10 rows. A question opens its own answers (page-answers.js). Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var FIRST = 10;
  var kept = { project: null };   // the filters, kept while the person stays in this project

  function suggestionsFrom(d) {
    var sd = d.search_demand || {}, seen = {};
    return [].concat(sd.test_in_ai || [], (sd.gaps || []).map(function (g) { return g.query; }), (sd.top_questions || []).map(function (g) { return g.query; }))
      .filter(function (q) { var k = String(q).toLowerCase(); if (seen[k]) return false; seen[k] = 1; return true; }).slice(0, 30);
  }
  function judged(cell) { return CB.compare.judgedAnswers(cell); }
  function share(cell) { return judged(cell) ? cell.recommended / judged(cell) : 0; }
  var GROUPS = {
    all: ['All', function () { return true; }],
    won: ['Recommended', function (q) { return q.recommended > 0; }],
    never: ['Not yet', function (q) { return q.recommended === 0 && judged(q) > 0; }],
    gained: ['New wins', function (q) { var m = CB.compare.question(q); return !!m && m.before === 0 && m.now > 0; }],
    lost: ['Lost', function (q) { var m = CB.compare.question(q); return !!m && m.before > 0 && m.now === 0; }] };

  /* ---------- the columns of the table ---------- */
  function questionCell(q, slug) {
    return h('div', { class: 'qtext' }, q.prompt_id ? h('a', { href: CB.nav.href(slug, 'answers', 'question=' + encodeURIComponent(q.prompt_id)), text: q.question }) : h('span', { text: q.question }), q.topic ? h('span', { class: 'p-note', text: q.topic }) : null);
  }
  function rateCell(q) {
    if (q.answers && !judged(q)) return h('span', { class: 'flat', title: 'Citebase cannot judge the wording of these answers', text: 'Not judged' });
    return h('div', { class: 'pq-rate', title: q.recommended + ' of ' + judged(q) + ' answers' + (q.unjudged ? ', ' + q.unjudged + ' not judged' : '') }, CB.parts.bar(Math.round(share(q) * 100), true), h('b', { text: q.recommended + '/' + judged(q) }));
  }
  function toolCell(q, k) {
    var e = q.engines && q.engines[k];
    if (!e) return h('span', { class: 'cell none', title: 'Not asked', text: '·' });
    if (!judged(e)) return h('span', { class: 'cell none', title: CB.engine(k) + ': not judged, named in ' + e.named + ' of ' + e.answers }, h('span', { 'aria-hidden': 'true', text: '?' }), h('span', { class: 'sr-only', text: 'Not judged' }));
    return h('span', { class: 'cell sq', title: CB.engine(k) + ': recommended in ' + e.recommended + ' of ' + judged(e) + ', named in ' + e.named + ', linked in ' + e.linked },
      CB.proof.squares(e.recommended, judged(e), 5).map(function (on) { return h('i', { class: 'sq-box' + (on ? ' on' : ''), 'aria-hidden': 'true' }); }),
      h('span', { class: 'sr-only', text: e.recommended + ' of ' + judged(e) + ' recommended you' }));
  }
  function changeCell(q) {
    var m = CB.compare.question(q);
    if (!m) return h('span', { class: 'p-change', text: 'New' });
    if (GROUPS.gained[1](q)) return CB.parts.tag('New win', 'good');
    if (GROUPS.lost[1](q)) return CB.parts.tag('Lost', 'bad');
    return CB.competitorsPage.move(m.change, false);
  }
  function columns(slug, tools) {
    return [{ key: 'question', label: 'Question', sortValue: function (q) { return q.question.toLowerCase(); }, render: function (q) { return questionCell(q, slug); } },
      { key: 'rate', label: 'Recommended', num: true, sortValue: share, render: rateCell }]
      .concat(tools.map(function (k) { return { key: k, label: CB.engine(k).replace('Google AI ', 'AI '), num: true,
        sortValue: function (q) { var e = q.engines && q.engines[k]; return e && judged(e) ? share(e) : -1; }, render: function (q) { return toolCell(q, k); } }; }))
      .concat([{ key: 'chg', label: 'Change', num: true, sortValue: function (q) { var m = CB.compare.question(q); return m ? m.change : null; }, render: changeCell }]);
  }

  /* ---------- no results yet ---------- */
  // Saved but never asked: the next step is a check. Follows the list as questions are added.
  function waiting(body, d, slug, run, route, list) {
    var P = CB.parts, ready = h('div', {});
    function draw(saved) {
      CB.clear(ready);
      if (saved) ready.appendChild(P.empty({ title: P.plural(saved, 'question', 'questions') + ' saved', text: 'Run an AI check to see how AI tools answer each one and whether they recommend you.', action: P.button('Run AI check', run.aiCheck, { look: 'main' }) }));
    }
    draw(d.panel_prompts || 0);
    if (!list.node && !d.panel_prompts) ready.appendChild(P.empty({ title: 'Add the questions your buyers ask AI', text: 'For example “best payroll software for a small team”. Citebase asks AI tools these questions and checks who they recommend. Start with 5 to 10. You can change them any time.',
      action: P.button('Add questions', function () { CB.flows.addQuestions(slug, route, suggestionsFrom(d)); }, { look: 'main' }) }));
    // An empty list starts with the editor itself; the next step appears under it, so nothing jumps while typing.
    body.append.apply(body, (d.panel_prompts ? [ready, list.node] : [list.node, ready]).filter(Boolean));
    return draw;
  }

  function results(body, d, slug, list) {
    var P = CB.parts, qs = d.questions, view = kept, tracked = null, all = false;
    var tools = CB.ENGINES.map(function (e) { return e[0]; }).filter(function (k) { return qs.some(function (q) { return q.engines && q.engines[k]; }); });
    var topics = qs.map(function (q) { return q.topic; }).filter(function (t, i, every) { return t && every.indexOf(t) === i; }).sort();
    if (view.topic && topics.indexOf(view.topic) < 0) view.topic = '';
    var numbers = h('div', {}), shownNote = h('p', { class: 'p-note q-shown', role: 'status', hidden: true });
    function count(group) { return qs.filter(GROUPS[group][1]).length; }
    function drawNumbers() {
      var won = count('won'), lost = count('lost'), saved = tracked == null ? (!CB.demo && d.panel_prompts) || qs.length : tracked;
      CB.clear(numbers).appendChild(P.strip([{ key: 'questions', label: 'Questions', value: String(saved) }, { key: 'won', label: 'Recommended at least once', value: String(won), of: 'of ' + (won + count('never')) },
        { key: 'gained', label: 'New wins', value: String(count('gained')) }, { key: 'lost', label: 'Lost', value: String(lost) }]));
      shownNote.textContent = CB.questionsEditor.shownText(qs.length, tracked == null ? !CB.demo && d.panel_prompts : tracked);
      shownNote.hidden = !shownNote.textContent;
    }
    var picks = h('div', { class: 'pa-picks', role: 'group', 'aria-label': 'Show' });
    var search = h('input', { class: 'p-field pq-search', type: 'search', placeholder: 'Search questions', 'aria-label': 'Search questions', value: view.search });
    var topicSel = h('select', { class: 'p-field', 'aria-label': 'Topic' }, h('option', { value: '', text: 'All topics' }), topics.map(function (t) { return h('option', { value: t, selected: t === view.topic, text: t }); }));
    var table = CB.table(columns(slug, tools), [], { sort: 'rate', empty: 'No question matches these filters.' });
    // Only the first rows show, also after sorting; the columns per AI tool wait behind "By AI tool".
    var box = h('div', { class: 'pq-table is-short is-plain' }, table);
    var more = P.button('', function () { all = true; draw(); var next = box.querySelectorAll('tbody tr')[FIRST], link = next && next.querySelector('a, button'); if (link) link.focus(); }, { look: 'text' });
    var byTool = P.button('By AI tool', function () {
      var on = byTool.getAttribute('aria-pressed') !== 'true';
      byTool.setAttribute('aria-pressed', String(on)); box.classList.toggle('is-plain', !on);
    }, { small: true, attrs: { 'aria-pressed': 'false', title: 'Show one column per AI tool' } });
    function rows() {
      var text = view.search.trim().toLowerCase();
      return qs.filter(GROUPS[view.filter][1]).filter(function (q) { return (!view.topic || q.topic === view.topic) && (!text || q.question.toLowerCase().indexOf(text) >= 0); });
    }
    function draw() {
      var list = rows();
      table.redraw(list);
      box.classList.toggle('is-short', !all);
      more.hidden = all || list.length <= FIRST; more.textContent = 'Show all ' + list.length;
    }
    function drawPicks() {
      CB.clear(picks);
      Object.keys(GROUPS).forEach(function (k) {
        picks.appendChild(P.button(GROUPS[k][0] + ' ' + count(k), function () {
          view.filter = k; Array.from(picks.children).forEach(function (b, i) { b.setAttribute('aria-pressed', String(Object.keys(GROUPS)[i] === k)); }); draw();
        }, { small: true, attrs: { 'aria-pressed': String(view.filter === k) } }));
      });
    }
    search.addEventListener('input', function () { view.search = search.value; draw(); });
    topicSel.addEventListener('change', function () { view.topic = topicSel.value; draw(); });
    var download = P.button('Download CSV', function () {
      CB.csv(slug + '-questions.csv', ['Question', 'Topic', 'Answers', 'Recommended', 'Recommended before', 'Recommended now, same AI tools'].concat(tools.map(CB.engine)),
        rows().map(function (q) { var m = CB.compare.question(q); return [q.question, q.topic, judged(q), q.recommended, m ? m.before : '', m ? m.now : ''].concat(tools.map(function (k) { var e = q.engines && q.engines[k]; return e ? e.recommended + '/' + judged(e) : ''; })); }));
    }, { small: true });
    drawNumbers(); drawPicks(); draw();
    body.append.apply(body, [numbers, list.node, P.card({ title: 'How each question was answered', sub: 'In your last AI check. Choose a question to read its answers.', action: download },
      h('div', { class: 'pq-controls' }, picks, h('div', { class: 'pa-picks' }, topics.length > 1 ? topicSel : null, search, tools.length ? byTool : null)), shownNote, box, more)].filter(Boolean));
    return { count: function (n) { tracked = n; drawNumbers(); },
      // A removed or reworded question leaves these results at once: its saved answers are no longer counted.
      list: function (saved) {
        var still = qs.filter(function (q) { return saved.some(function (t) { return t.prompt_id === q.prompt_id; }); });
        if (still.length === qs.length) return;
        qs = still; drawNumbers(); drawPicks(); draw();
      } };
  }

  // run: {aiCheck}. route(): draws the page again.
  function render(body, d, slug, run, route) {
    var page = body.appendChild(h('div', { class: 'p-page pq-page' })), has = (d.questions || []).length > 0, onCount = null, onList = null, last = null;
    if (kept.project !== slug) kept = { project: slug, filter: 'all', topic: '', search: '' };
    // The Questions tile counts the tracked list, the same number as the editor's "N of 50".
    function counted(state) { last = CB.questionsEditor.savedCount(state); if (onCount) onCount(last); }
    var list = { node: CB.hasProjectWork && CB.questionsEditor ? CB.questionsEditor.mount(slug, { cls: 'card', quiet: !has, ideas: has || d.panel_prompts ? null : suggestionsFrom(d), onLoad: counted,
      onState: function (state) { counted(state); if (onList) onList(state.questions || []); } }) : null };
    if (has) { var shown = results(page, d, slug, list); onCount = shown.count; onList = shown.list; } else onCount = waiting(page, d, slug, run, route, list);
    if (last != null) onCount(last);
  }

  CB.questionsPage = { render: render, suggestionsFrom: suggestionsFrom, GROUPS: GROUPS };
})();
