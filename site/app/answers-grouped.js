/* Latest answers, one row per question. A closed row shows how each AI tool treated you; opening it reads that
   question's saved answers, once, and a line opens the same side panel as the earlier list (answers-page.js). The rows
   and their counts come from d.questions, so filtering them asks for nothing. Read-only. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, M = CB.pageModels;
  var PAGE = 6;       // questions shown at first and per "Show more questions"
  var OPENING = 110;  // letters of an answer shown on its line, as in the earlier list
  var FILTERS = [['all', 'All'], ['yes', 'Names you'], ['no', 'Leaves you out']];
  var made = 0;       // keeps the ids of two lists on one page apart

  function count(v) { return Number(v) || 0; }
  function answersWord(n) { return n + (n === 1 ? ' answer' : ' answers'); }
  // The first words of an answer, cut between two words.
  function opening(text) {
    var clean = String(text || '').replace(/https?:\/\/\S+/g, '').split(/\s+/).join(' ').trim();
    return clean.length <= OPENING ? clean : clean.slice(0, clean.lastIndexOf(' ', OPENING)).replace(/[\s,;:.]+$/, '') + '…';
  }

  // The AI tools that answered this question and are shown, in the order the dashboard always lists them.
  function toolsOf(q, chosen) {
    var order = CB.ENGINES.map(function (e) { return e[0]; });
    function place(key) { var at = order.indexOf(key); return at < 0 ? order.length : at; }
    return Object.keys(q.engines || {}).filter(function (key) {
      return count(q.engines[key].answers) > 0 && (!chosen || chosen.indexOf(key) >= 0);
    }).sort(function (a, b) { return place(a) - place(b); });
  }
  // One AI tool on one question: the word on screen, the colour of its dot and the sentence behind it.
  function stateOf(key, cell) {
    var all = count(cell.answers), judged = CB.compare.judgedAnswers(cell), name = CB.engine(key) + ': ';
    if (count(cell.recommended) > 0) return { word: 'Recommended', tone: ' ok', says: name + 'recommends you in ' + cell.recommended + ' of ' + answersWord(judged) };
    if (count(cell.named) > 0) return { word: 'Named', tone: '', says: name + 'names you in ' + cell.named + ' of ' + answersWord(all) };
    if (!judged) return { word: 'Not judged', tone: '', says: name + answersWord(all) + ', not judged' };
    return { word: 'Not named', tone: ' wait', says: name + 'does not name you in ' + answersWord(judged) };
  }
  function mark(key, cell) {
    var state = stateOf(key, cell);
    return h('span', { class: 'ag-mark', 'data-tool': key, title: state.says }, CB.answersPage.toolMark(key),
      h('span', { class: 'c4-pill' + state.tone, 'aria-hidden': 'true', text: state.word }), h('span', { class: 'sr-only', text: state.says }));
  }
  function fits(q, filter, chosen) {
    var tools = toolsOf(q, chosen);
    if (chosen && !tools.length) return false;
    if (filter === 'all') return true;
    return tools.some(function (key) {
      var cell = q.engines[key], names = count(cell.recommended) > 0 || count(cell.named) > 0;
      return filter === 'yes' ? names : !names && CB.compare.judgedAnswers(cell) > 0;
    });
  }

  function latest(d, slug, view) {
    var facts = d.fact_check_summary, questions = d.questions || [], box = h('div', { class: 'c4-latest ag' });
    if (!facts || !facts.answers_with_text) {
      box.appendChild(h('p', { class: 'note', text: 'The exact wording of AI answers shows here after your next AI check.' }));
      return { node: box, sync: function () {} };
    }
    // An older service sends answers but no questions to put them under.
    if (!questions.length) return CB.answersPage.latestClassic(d, slug, view);

    var brand = d.brand || {}, id = 'ag' + (++made) + '-';
    var ctx = { brand: brand.name, domain: brand.domain, rivals: ((d.rivals && d.rivals.brands) || []).filter(function (b) { return !b.you; }).map(function (b) { return b.name; }),
      gapSites: (d.citation_gap && d.citation_gap.sites) || [], outreachHref: CB.hasProjectWork && CB.nav ? CB.nav.href(slug, 'outreach') : '' };
    var state = { filter: 'all', shown: PAGE };

    function chevron(open) { return CB.icon(open ? 'desc' : 'chev', 'ic c4-chev'); }
    function line(a) {
      var how = M.countedAs(a, CB.sources.checkAnswer(a.text, ctx)), names = how !== 'not named';
      var says = how === 'recommended' ? 'recommends you' : names ? 'names you' : 'leaves you out';
      var tool = CB.engine(a.engine), words = opening(a.text) || 'No wording was saved for this answer.';
      return h('li', {}, h('button', { type: 'button', class: 'c4-ans-row ag-answer', 'aria-haspopup': 'dialog',
        'aria-label': tool + ', ' + says + ': ' + words.replace(/\.$/, '') + '. Read the full answer.',
        onclick: function () { CB.answersPage.openAnswer(a, ctx); } },
        CB.answersPage.toolMark(a.engine),
        h('span', { class: 'c4-ans-text ag-text' }, h('span', { class: 'c4-ans-q ag-name', text: tool }), h('span', { class: 'p-note ag-words', text: words })),
        h('span', { class: 'c4-pill ' + (names ? 'ok' : 'wait'), text: how === 'recommended' ? 'Recommended' : names ? 'Named' : 'Not named' }),
        chevron(false)));
    }

    function drawAnswers(row) {
      var shown = row.answers.filter(function (a) { return !view.engines || view.engines.indexOf(a.engine) >= 0; });
      row.list.replaceChildren.apply(row.list, shown.map(line));
      // While it reads: grey blocks, and the sentence for a screen reader.
      CB.waitLine(row.status, row.trouble.firstChild ? '' : row.busy ? 'Reading saved answers…' : shown.length || row.next != null ? ''
        : view.engines && row.answers.length ? 'No saved answers from the chosen AI tools.' : 'No saved answers for this question.', row.busy);
      row.status.hidden = !row.status.textContent;
    }

    // The next answers of one question. Asked a second time because the first question took long, the first to arrive counts.
    function read(row) {
      var mine = ++row.turn, from = row.next;
      if (from == null) return Promise.resolve();
      row.busy = true; drawAnswers(row);
      if (row.slow) row.slow.stop();
      row.slow = CB.retry.slowly(row.status, row.again);
      var review = { snapshot: facts.snapshot, offset: from };
      if (row.q.prompt_id) review.question = row.q.prompt_id;
      function stale() { return row.next !== from; }
      function done() { row.busy = false; row.slow.stop(); }
      return CB.tool('get_history', { project: d.project, answer_review: review }).then(function (r) {
        if (stale()) return;
        if (!box.isConnected) { done(); return; }
        CB.clear(row.trouble); CB.retry.forget(row.trouble);
        var found = (r && r.answer_review) || {}, asked = String(row.q.question || '').trim();
        // An older service does not know `question` and sends every answer.
        row.answers = row.answers.concat((found.answers || []).filter(function (a) { return a && String(a.question || '').trim() === asked; }));
        row.next = found.next_offset > from ? found.next_offset : null;
        if (row.next != null) return read(row);
        done(); drawAnswers(row);
      }, function (e) {
        if (mine !== row.turn || stale()) return;
        done();
        if (!box.isConnected || (e && e.message === 'signed out')) return;
        CB.clear(row.trouble).appendChild(CB.retry.note(e, 'the saved answers', row.again)); CB.retry.watch(row.trouble, row.again);
        drawAnswers(row);
      });
    }

    function makeRow(q, i) {
      var row = { q: q, answers: [], next: 0, turn: 0, busy: false, started: false, slow: null };
      var panelId = id + i, icon = chevron(false);
      row.marks = h('span', { class: 'ag-marks' });
      row.button = h('button', { type: 'button', class: 'c4-ans-row ag-row', 'aria-expanded': 'false', 'aria-controls': panelId },
        h('span', { class: 'c4-ans-text ag-text' }, h('span', { class: 'c4-ans-q ag-q', text: String(q.question || '').trim() || 'Saved question' }), row.marks),
        icon);
      row.list = h('ul', { class: 'c4-ans-list ag-answers' });
      row.trouble = h('div', {});
      row.status = h('p', { class: 'note ag-status', role: 'status' });
      row.status.hidden = true;
      row.panel = h('div', { class: 'ag-panel', id: panelId }, row.list, row.trouble, row.status);
      row.panel.hidden = true;
      row.node = h('li', { class: 'ag-item' }, row.button, row.panel);
      row.again = function () { return read(row); };
      row.button.addEventListener('click', function () {
        var open = row.button.getAttribute('aria-expanded') !== 'true', next = chevron(open);
        row.button.setAttribute('aria-expanded', String(open));
        row.button.insertBefore(next, icon); icon.remove(); icon = next;
        row.panel.hidden = !open;
        if (open && !row.started) { row.started = true; read(row); }
      });
      return row;
    }

    var rows = questions.map(makeRow);
    var list = h('ul', { class: 'c4-ans-list ag-list' }), status = h('p', { class: 'note ag-status', role: 'status' });
    var more = h('button', { type: 'button', class: 'btn ghost small ag-more', text: 'Show more questions' });
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Filter questions' }, FILTERS.map(function (f) {
      return h('button', { type: 'button', 'aria-pressed': String(f[0] === 'all'), text: f[1], onclick: function () {
        state.filter = f[0]; state.shown = PAGE;
        Array.from(seg.children).forEach(function (b, i) { b.setAttribute('aria-pressed', String(FILTERS[i][0] === f[0])); });
        draw();
      } });
    }));

    function matching() { return rows.filter(function (row) { return fits(row.q, state.filter, view.engines); }); }
    function draw() {
      var found = matching(), shown = found.slice(0, state.shown);
      shown.forEach(function (row) {
        var tools = toolsOf(row.q, view.engines);
        row.marks.replaceChildren.apply(row.marks, tools.length ? tools.map(function (key) { return mark(key, row.q.engines[key]); })
          : [h('span', { class: 'note', text: 'No answers yet' })]);
        if (row.started) drawAnswers(row);
      });
      list.replaceChildren.apply(list, shown.map(function (row) { return row.node; }));
      status.textContent = found.length ? '' : 'No questions match this filter.';
      status.hidden = !status.textContent;
      more.hidden = found.length <= state.shown;
    }
    more.addEventListener('click', function () {
      var first = state.shown;
      state.shown += PAGE;
      draw();
      var next = matching()[first];
      if (next) next.button.focus();
    });

    box.append(h('div', { class: 'ans-controls' }, seg), list, status, more);
    draw();
    return { node: box, sync: draw };
  }

  CB.answersGrouped = { latest: latest };
})();
