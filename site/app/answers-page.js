/* Saved AI answers: a list where a row opens a side panel with the full wording and the sites it quoted. Used by the
   AI answers page and by the page of one question (page-answers.js). Rules live in page-models.js; text matching in
   cited-sources.js. Read-only: nothing here saves, approves or sends. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, M = CB.pageModels;
  var FIRST = 10;   // answers shown at first and per "Show more"
  var OPENING = 110; // letters of an answer shown on its row
  var FILTERS = [['all', 'All'], ['yes', 'Name you'], ['no', 'Leave you out']];
  var TAGS = { recommended: ['Recommended', 'good'], named: ['Named', ''], 'not judged': ['Named', ''], 'not named': ['Not named', 'warn'] };

  function toolMark(key) { return (CB.logoTile && CB.logoTile(key, 'sm')) || h('i', { class: 'dot ' + CB.ecls(key), 'aria-hidden': 'true' }); }
  function avatar(name) { return CB.journey.badge(name, 'xs'); }

  /* ---------- latest answers: a short list; a row opens the side panel ---------- */
  function panelBody(model, outreachHref) {
    var sites = model.sites.length ? h('ul', { class: 'c4-sites' }, model.sites.map(function (s) {
      var link = CB.safeUrl(s.url);
      return h('li', {}, avatar(s.host),
        h('div', { class: 'c4-site-text' }, link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer', text: s.host }) : h('b', { text: s.host }),
          h('small', { text: s.note })),
        s.getListed && outreachHref ? h('a', { class: 'btn ghost small c4-get', href: outreachHref + (outreachHref.indexOf('?') < 0 ? '?' : '&') + 'add=' + encodeURIComponent(s.host), 'aria-label': 'Get listed on ' + s.host + '. Opens Outreach with this site filled in.', text: 'Get listed' }) : null);
    })) : h('p', { class: 'note', text: 'This answer has no links in its saved wording.' });
    return [
      h('div', { class: 'c4-verdict' }, h('span', { class: 'c4-pill ' + (model.namesYou ? 'ok' : 'wait'), text: model.verdict }),
        model.rivals.length ? h('span', { class: 'c4-also', text: 'Also names ' + model.rivals.join(', ') }) : null),
      model.because ? h('p', { class: 'c4-because' }, 'Counted because it says: ', h('q', { text: model.because })) : null,
      h('h3', { class: 'c4-h', text: 'What it said, word for word' }),
      h('blockquote', { class: 'c4-answer', text: model.text || 'No wording was saved for this answer.' }),
      model.truncated ? h('p', { class: 'note', text: 'Only part of this answer was saved.' }) : null,
      h('h3', { class: 'c4-h', text: 'Sites it quoted' }), sites,
      model.sites.some(function (s) { return s.getListed; }) && outreachHref
        ? h('p', { class: 'note', text: '“Get listed” opens Outreach with that site filled in, where you save it and write a draft. Nothing is sent from here.' }) : null];
  }
  function openAnswer(answer, ctx) {
    var check = CB.sources.checkAnswer(answer.text, ctx);
    var model = M.answerPanel(answer, check, { rivals: ctx.rivals, gapSites: ctx.gapSites, outreach: !!ctx.outreachHref });
    return CB.sidePanel.open({ title: model.question, sub: CB.engine(model.engine) + ' · saved answer', lead: toolMark(model.engine),
      cls: 'c4-answer-panel', body: h('div', {}, panelBody(model, ctx.outreachHref)) });
  }
  // The first words of an answer, cut between two words.
  function opening(text) {
    var clean = String(text || '').replace(/https?:\/\/\S+/g, '').split(/\s+/).join(' ').trim();
    return clean.length <= OPENING ? clean : clean.slice(0, clean.lastIndexOf(' ', OPENING)).replace(/[\s,;:.]+$/, '') + '…';
  }

  // opts: {tool: the key of one AI tool, or null; question: the prompt_id of one question}. The list is asked for that tool or
  // question alone. An older service sends every answer then, so the list keeps only what fits.
  // Returns {node, sync}; sync(tool) shows the answers of another tool.
  function latest(d, slug, opts) {
    var P = CB.parts, facts = d.fact_check_summary, box = h('div', { class: 'pa-answers' }), tool = opts.tool || null;
    if (!facts || !facts.answers_with_text) {
      box.appendChild(h('p', { class: 'p-text', text: 'The exact wording of AI answers shows here after your next AI check.' }));
      return { node: box, sync: function () {} };
    }
    var brand = d.brand || {}, asked = opts.question ? (d.questions || []).find(function (q) { return q.prompt_id === opts.question; }) : null;
    var ctx = { brand: brand.name, domain: brand.domain, rivals: ((d.rivals && d.rivals.brands) || []).filter(function (b) { return !b.you; }).map(function (b) { return b.name; }),
      gapSites: (d.citation_gap && d.citation_gap.sites) || [], outreachHref: CB.hasProjectWork && CB.nav ? CB.nav.href(slug, 'outreach') : '' };
    var state = { answers: [], next: 0, filter: 'all', shown: FIRST, busy: false }, turn = 0, slow = null;
    var list = h('ul', { class: 'p-rows' }), trouble = h('div', {}), status = h('p', { class: 'p-text', role: 'status' });
    var more = P.button('Show more', function () {
      if (state.busy) return;
      var rows = state.answers.filter(keep);
      state.shown += FIRST;
      if (rows.length > state.shown - FIRST) draw(); else load();
    }, { look: 'text' });
    var picks = h('div', { class: 'pa-picks', role: 'group', 'aria-label': 'Filter answers' }, FILTERS.map(function (f) {
      return P.button(f[1], function () {
        state.filter = f[0]; state.shown = FIRST;
        Array.from(picks.children).forEach(function (b, i) { b.setAttribute('aria-pressed', String(FILTERS[i][0] === f[0])); });
        draw();
      }, { small: true, attrs: { 'aria-pressed': String(f[0] === 'all') } });
    }));
    function counted(a) { return M.countedAs(a, CB.sources.checkAnswer(a.text, ctx)); }
    function keep(a) {
      if (tool && a.engine !== tool || asked && a.question !== asked.question) return false;
      return state.filter === 'all' || ((counted(a) !== 'not named') === (state.filter === 'yes'));
    }
    function row(a) {
      var how = counted(a), names = how !== 'not named', says = how === 'recommended' ? 'recommends you' : names ? 'names you' : 'leaves you out', name = CB.engine(a.engine), question = String(a.question || '').trim() || 'Saved question';
      var tag = TAGS[how] || TAGS['not named'];
      return h('li', { class: 'p-row' }, h('button', { type: 'button', class: 'p-row-btn pa-answer', 'aria-haspopup': 'dialog',
        'aria-label': name + ', ' + says + ': ' + question + '. Read the full answer.', onclick: function () { openAnswer(a, ctx); } },
        toolMark(a.engine), h('span', { class: 'pa-answer-words' }, h('span', { class: 'p-row-name', text: asked ? name : question }), h('span', { class: 'p-note', text: asked ? opening(a.text) : name })),
        P.tag(tag[0], tag[1])));
    }
    function draw() {
      var rows = state.answers.filter(keep);
      list.replaceChildren.apply(list, rows.slice(0, state.shown).map(row));
      var filtered = state.filter !== 'all' || !!tool || !!asked;
      status.textContent = trouble.firstChild ? '' : (state.busy ? 'Reading saved answers…' : rows.length ? '' : state.next == null
        ? (filtered ? 'No saved answers match this filter.' : 'No saved answers yet.') : 'None of the answers read so far match. Show more to keep looking.');
      status.hidden = !status.textContent;
      var hadFocus = document.activeElement === more;
      more.hidden = !!trouble.firstChild || !(rows.length > state.shown || state.next != null);
      // aria-disabled, not disabled: a disabled button drops keyboard focus while the answers load.
      more.setAttribute('aria-disabled', String(state.busy));
      if (hadFocus && more.hidden) { var last = list.querySelector('li:last-child button'); if (last) last.focus(); }
    }
    function load() {
      if (state.busy || state.next == null) return Promise.resolve();
      return read();
    }
    // The next answers. Asked a second time because the first question took long, the first answer to arrive counts.
    function read() {
      var mine = ++turn, from = state.next, of = state;
      state.busy = true; draw();
      if (slow) slow.stop();
      slow = CB.retry.slowly(status, read);
      var review = { snapshot: facts.snapshot, offset: from };
      if (asked) review.question = opts.question;
      if (tool) review.engine = tool;
      return CB.tool('get_history', { project: d.project, answer_review: review }).then(function (r) {
        if (state !== of || state.next !== from) return;
        CB.clear(trouble); CB.retry.forget(trouble);
        var found = (r && r.answer_review) || {};
        state.answers = state.answers.concat(found.answers || []);
        state.next = found.next_offset == null ? null : found.next_offset;
      }, function (e) {
        if (mine !== turn || state !== of || state.next !== from || !box.isConnected || e.message === 'signed out') return;
        CB.clear(trouble).appendChild(CB.retry.note(e, 'the saved answers', read)); CB.retry.watch(trouble, read);
      }).then(function () { if (state !== of || (mine !== turn && state.next === from)) return; state.busy = false; slow.stop(); if (box.isConnected) draw(); });
    }
    box.append(picks, list, trouble, status, more);
    load();
    return { node: box, sync: function (next) {
      tool = next || null; state = { answers: [], next: 0, filter: state.filter, shown: FIRST, busy: false };
      CB.clear(trouble); CB.retry.forget(trouble); read();
    } };
  }

  CB.answersPage = { latest: latest, openAnswer: openAnswer, toolMark: toolMark };
})();
