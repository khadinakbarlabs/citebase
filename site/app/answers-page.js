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
      // While it reads: grey blocks, and the sentence for a screen reader.
      CB.waitLine(status, trouble.firstChild ? '' : (state.busy ? 'Reading saved answers…' : rows.length ? '' : state.next == null
        ? (filtered ? 'No saved answers match this filter.' : 'No saved answers yet.') : 'None of the answers read so far match. Show more to keep looking.'), state.busy);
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

  /* ---------- the parts of the AI answers page drawn the earlier way (answers-classic.js) ---------- */
  var PAGE = 6;   // answers shown per "Show more" in the earlier list
  var FILTERS_BEFORE = [['all', 'All'], ['yes', 'Names you'], ['no', 'Leaves you out']];

  // quiet: the unit and the "since" words stay for screen readers and a hover tip, not on screen.
  // clear: the move is bigger than chance. Only then it is green or red.
  function change(n, unit, after, quiet, clear) {
    if (n == null) return null;
    var tone = !n || !clear ? 'flat' : n > 0 ? 'up' : 'down';
    if (quiet) return h('span', { class: 'c4-chg', title: !n ? 'No change' : Math.abs(n) + (unit || '') + (after ? ' ' + after : '') },
      h('span', { class: tone === 'flat' ? 'flat' : 'delta ' + tone }, !n ? '–' : (n > 0 ? '▲ ' : '▼ ') + Math.abs(n),
        h('span', { class: 'sr-only', text: (n > 0 ? ' up' : n < 0 ? ' down' : ' no change') + (unit || '') + (after ? ' ' + after : '') })));
    return h('span', { class: 'c4-chg' }, h('span', { class: tone === 'flat' ? 'flat' : 'delta ' + tone, text: !n ? 'No change' : (n > 0 ? '▲ ' : '▼ ') + Math.abs(n) + (unit || '') }),
      after ? h('span', { class: 'sr-only', text: ' ' + after }) : null);
  }
  function brandMark(name, you) {
    var el = CB.journey.badge(name, 'xs');
    if (you) el.classList.add('is-you');
    return el;
  }

  /* lead card */
  // view.engines is the page's AI tool filter (shared with the chips and the chart). onPick runs after a bar changes it.
  // scope: only with a filter on. { dated: a date filter is on, latest: the name of the project's newest check }.
  function leadCard(d, view, onPick, scope) {
    var dated = !!(scope && scope.dated), sinceFirst = dated ? (d.view && d.view.since_first) || null : undefined, top = M.lead(d.snapshots, sinceFirst);
    if (!top) return null;
    // Any check but the newest one is named on the card, so an older number is never read as today's.
    var older = !!scope && top.snapshot !== scope.latest, since = scope && top.change != null ? CB.slice.sinceWords(d, top.from) : 'the check before';
    // With dates on, the change starts at the first check in view, so that one is always named.
    if (sinceFirst && top.change != null) since = top.from === 'baseline' ? 'the starting point' : called(top.from);
    function called(name) { return name === 'baseline' ? 'starting point' : 'AI check ' + CB.roundCalled(d.snapshots, name); }
    var check = older ? called(top.snapshot) : top.snapshot === 'baseline' ? 'starting point' : 'latest check';
    var bars = M.toolBars(d.snapshots, sinceFirst), yard = CB.homeQueue && CB.homeQueue.yardstick ? CB.homeQueue.yardstick(d) : null;
    var group = h('div', { class: 'c4-bars', role: 'group', 'aria-label': 'How often each AI tool recommends you. Choose one to filter this page.' });
    function only(key) { return !!(view.engines && view.engines.length === 1 && view.engines[0] === key); }
    bars.forEach(function (bar) {
      var fill = h('span', { class: 'c4-bar-fill ' + CB.ecls(bar.key) });
      fill.style.width = CB.compare.barWidth(bar.value);
      var name = CB.engine(bar.key), said = bar.pct == null ? name + ': not judged' : name + ': recommends you in ' + bar.pct + '% of answers';
      group.appendChild(h('button', { type: 'button', class: 'c4-bar', 'data-engine': bar.key, 'aria-pressed': String(only(bar.key)),
        'aria-label': said + '. Show only ' + name,
        onclick: function () { view.engines = only(bar.key) ? null : [bar.key]; onPick(); } },
        h('span', { class: 'c4-bar-name' }, toolMark(bar.key), h('span', { text: name })),
        h('span', { class: 'c4-bar-track', 'aria-hidden': 'true' }, fill),
        h('span', { class: 'c4-bar-val' }, h('b', { text: bar.pct == null ? '–' : bar.pct + '%' }), bar.change == null ? null : change(bar.change, ' pts', null, true))));
    });
    // The big number is always that of all AI tools. With some of them picked, the tables beside it are not, so it says so.
    var everyTool = h('span', { text: ' · all AI tools' });
    everyTool.hidden = !view.engines;
    var card = h('section', { class: 'card c4-hero c4-lead', 'aria-label': 'Recommended by AI' },
      h('div', { class: 'c4-hero-grid' },
        h('div', { class: 'c4-lead-score' },
          h('p', { class: 'c4-k', title: check.charAt(0).toUpperCase() + check.slice(1) + (top.saved_on ? ', ' + CB.day(CB.days.saved(top.saved_on)) : '') },
            'Recommended by AI', everyTool, older ? h('span', { text: ' · ' + check }) : null,
            h('span', { class: 'sr-only', text: (older ? '' : ' · ' + check) + (top.saved_on ? ', ' + CB.day(CB.days.saved(top.saved_on)) : '') })),
          h('div', { class: 'c4-score-row' }, h('span', { class: 'c4-big' + (top.pct == null ? ' is-words' : ''), text: top.pct == null ? 'Not judged' : top.pct + '%' }),
            change(top.change, ' pts', since === 'the check before' ? 'since the check before' : null, false, top.clear),
            since === 'the check before' ? null : h('span', { class: 'p-note', text: 'since ' + since })),
          top.low != null && top.high != null ? [h('p', { class: 'c4-range', text: 'Likely ' + CB.pct(top.low) + ' to ' + CB.pct(top.high) }),
            h('p', { class: 'c4-why', text: 'AI tools answer a little differently each time, so one check gives a range.' })] : null,
          // Named counts answers and recommended counts questions: when the two do not fit on one card, only the score is shown.
          yard && yard.you >= (top.pct || 0) ? h('p', { class: 'c4-yard', title: 'Your name appears in ' + yard.you + '% of answers (recommended is stricter). ' + yard.text },
            h('span', { 'aria-hidden': 'true', text: 'Named in ' + yard.you + '%' }), h('span', { class: 'sr-only', text: 'Your name appears in ' + yard.you + '% of answers (recommended is stricter). ' + yard.text })) : null,
          top.note ? h('p', { class: 'c4-lead-note', text: top.note }) : null),
        bars.length ? h('div', { class: 'c4-lead-tools' },
          h('p', { class: 'c4-k' }, 'By AI tool', h('span', { class: 'sr-only', text: ' · choose one to filter this page' })), group) : null));
    return { node: card, sync: function () {
      everyTool.hidden = !view.engines;
      Array.from(group.children).forEach(function (b) { b.setAttribute('aria-pressed', String(only(b.dataset.engine))); });
    } };
  }

  /* You vs rivals: your place as one big number and a table with letter avatars */
  // "2nd of 5" is the big number; a chip says if you moved since the check before. The sentence stays for screen readers.
  function rankBlock(spot, rv, since) {
    var shift = CB.proof && CB.proof.placeShift ? CB.proof.placeShift(rv) : null, chip = null;
    if (shift) {
      var up = shift.delta > 0, down = shift.delta < 0;
      var words = up ? 'up ' + shift.delta + (shift.delta === 1 ? ' place' : ' places') : down ? 'down ' + -shift.delta + (shift.delta === -1 ? ' place' : ' places') : 'same place';
      chip = h('span', { class: 'c4-rank-chg ' + (up ? 'up' : down ? 'down' : 'flat'), title: words + ' since ' + since },
        h('span', { 'aria-hidden': 'true', text: up ? '▲ ' + shift.delta : down ? '▼ ' + -shift.delta : 'Same' }),
        h('span', { class: 'sr-only', text: words + ' since ' + since }));
    }
    var of = ordinalOf(spot);
    return h('p', { class: 'c4-place' }, h('b', { class: 'c4-rank-big', 'aria-hidden': 'true', text: of }), chip,
      h('span', { class: 'sr-only', text: spot.text }));
  }
  function ordinalOf(spot) { return spot.head.replace(/^You are /, '').replace(/\.$/, ''); }

  // since: the check the changes start at, in words.
  function rivalsBoard(rv, since) {
    since = since || 'the check before';
    var spot = M.place(rv);
    if (!spot) return null;
    var rows = spot.rows.map(function (r) {
      var bar = h('span', { class: 'board-bar' + (r.you ? ' you' : '') });
      bar.style.width = CB.compare.barWidth(r.share);
      return h('tr', { class: r.you ? 'is-you' : null },
        h('td', { class: 'board-rank', text: String(r.rank) }),
        h('th', { scope: 'row', class: 'board-name' }, h('span', { class: 'c4-name' }, brandMark(r.name, r.you), h('span', { text: r.name }),
          r.you ? h('span', { class: 'you-tag', text: 'You' }) : null)),
        h('td', { class: 'board-share' }, h('span', { class: 'board-track' }, bar), h('span', { class: 'board-val', text: CB.pct(r.share) })),
        h('td', { class: 'n', text: r.answers == null ? '–' : String(r.answers) }),
        h('td', { class: 'n' }, r.change == null ? h('span', { class: 'flat', text: '–' }) : change(r.change, ' pts', null, true)));
    });
    return h('div', { class: 'leaderboard c4-board' },
      rankBlock(spot, rv, since),
      h('div', { class: 'scroll' }, h('table', { class: 'board' },
        h('thead', {}, h('tr', {}, [['Place'], ['Brand'], ['Named', ' in answers'], ['Answers'], ['Change', ' in named, since ' + since]].map(function (t, i) {
          return h('th', { scope: 'col', class: i >= 3 ? 'n' : null, title: t[1] ? t[0] + t[1] : null }, t[0], t[1] ? h('span', { class: 'sr-only', text: t[1] }) : null);
        }))), h('tbody', {}, rows))));
  }

  /* latest answers: a short list; a row opens the side panel */
  // view.engines filters the list by AI tool. Returns {node, sync}; sync redraws after the filter changes.
  function latestClassic(d, slug, view) {
    var facts = d.fact_check_summary, box = h('div', { class: 'c4-latest' });
    if (!facts || !facts.answers_with_text) {
      box.appendChild(h('p', { class: 'note', text: 'The exact wording of AI answers shows here after your next AI check.' }));
      return { node: box, sync: function () {} };
    }
    var brand = d.brand || {};
    var ctx = { brand: brand.name, domain: brand.domain, rivals: ((d.rivals && d.rivals.brands) || []).filter(function (b) { return !b.you; }).map(function (b) { return b.name; }),
      gapSites: (d.citation_gap && d.citation_gap.sites) || [], outreachHref: CB.hasProjectWork && CB.nav ? CB.nav.href(slug, 'outreach') : '' };
    var state = { answers: [], next: 0, filter: 'all', shown: PAGE, busy: false };
    var list = h('ul', { class: 'c4-ans-list' }), trouble = h('div', {}), slow = null, status = h('p', { class: 'note c4-ans-status', role: 'status' });
    var more = h('button', { type: 'button', class: 'btn ghost small c4-ans-more', text: 'Show more answers' });
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Filter answers' }, FILTERS_BEFORE.map(function (f) {
      return h('button', { type: 'button', 'aria-pressed': String(f[0] === 'all'), text: f[1], onclick: function () {
        state.filter = f[0]; state.shown = PAGE;
        Array.from(seg.children).forEach(function (b, i) { b.setAttribute('aria-pressed', String(FILTERS_BEFORE[i][0] === f[0])); });
        draw();
      } });
    }));
    function counted(a) { return M.countedAs(a, CB.sources.checkAnswer(a.text, ctx)); }
    function keep(a) {
      if (view.engines && view.engines.indexOf(a.engine) < 0) return false;
      return state.filter === 'all' || ((counted(a) !== 'not named') === (state.filter === 'yes'));
    }
    function row(a) {
      var how = counted(a), names = how !== 'not named', says = how === 'recommended' ? 'recommends you' : names ? 'names you' : 'leaves you out', tool = CB.engine(a.engine), question = String(a.question || '').trim() || 'Saved question';
      return h('li', {}, h('button', { type: 'button', class: 'c4-ans-row ans-row', 'aria-haspopup': 'dialog',
        'aria-label': tool + ', ' + says + ': ' + question + '. Read the full answer.',
        onclick: function () { openAnswer(a, ctx); } },
        toolMark(a.engine),
        h('span', { class: 'c4-ans-text' }, h('span', { class: 'c4-ans-q', text: question }),
          h('span', { class: 'sr-only', text: tool + ' · ' + says })),
        h('span', { class: 'c4-pill ' + (names ? 'ok' : 'wait'), text: how === 'recommended' ? 'Recommended' : names ? 'Named' : 'Not named' }),
        CB.icon('chev', 'ic c4-chev')));
    }
    function draw() {
      var rows = state.answers.filter(keep);
      list.replaceChildren.apply(list, rows.slice(0, state.shown).map(row));
      var filtered = state.filter !== 'all' || !!view.engines;
      // While it reads: grey blocks, and the sentence for a screen reader.
      CB.waitLine(status, trouble.firstChild ? '' : (state.busy ? 'Reading saved answers…' : rows.length ? '' : state.next == null
        ? (filtered ? 'No saved answers match this filter.' : 'No saved answers yet.') : 'None of the answers read so far match. Show more to keep looking.'), state.busy);
      status.hidden = !status.textContent;
      var hadFocus = document.activeElement === more;
      more.hidden = !!trouble.firstChild || !(rows.length > state.shown || state.next != null);
      // aria-disabled, not disabled: a disabled button drops keyboard focus while the answers load.
      more.setAttribute('aria-disabled', String(state.busy));
      if (hadFocus && more.hidden) { var last = list.querySelector('li:last-child button'); if (last) last.focus(); }
    }
    var turn = 0;
    function load() {
      if (state.busy || state.next == null) return Promise.resolve();
      return read();
    }
    // The next answers. Asked a second time because the first question took long, the first answer to arrive counts.
    function read() {
      var mine = ++turn, from = state.next;
      state.busy = true; draw();
      if (slow) slow.stop();
      slow = CB.retry.slowly(status, read);
      return CB.tool('get_history', { project: d.project, answer_review: { snapshot: facts.snapshot, offset: from } }).then(function (r) {
        if (state.next !== from) return;
        CB.clear(trouble); CB.retry.forget(trouble);
        var review = (r && r.answer_review) || {};
        state.answers = state.answers.concat(review.answers || []);
        state.next = review.next_offset == null ? null : review.next_offset;
      }, function (e) {
        if (mine !== turn || state.next !== from || !box.isConnected || e.message === 'signed out') return;
        CB.clear(trouble).appendChild(CB.retry.note(e, 'the saved answers', read)); CB.retry.watch(trouble, read);
      }).then(function () { if (mine !== turn && state.next === from) return; state.busy = false; slow.stop(); if (box.isConnected) draw(); });
    }
    more.addEventListener('click', function () {
      if (state.busy) return;
      var rows = state.answers.filter(keep);
      state.shown += PAGE;
      if (rows.length > state.shown - PAGE) draw(); else load();
    });
    box.append(h('div', { class: 'ans-controls' }, seg), list, trouble, status, more);
    load();
    return { node: box, sync: function () { state.shown = PAGE; draw(); } };
  }

  CB.answersPage = { latest: latest, openAnswer: openAnswer, toolMark: toolMark, leadCard: leadCard, rivalsBoard: rivalsBoard, latestClassic: latestClassic };
})();
