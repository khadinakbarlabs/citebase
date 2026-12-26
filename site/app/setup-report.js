/* The setup report: what one read of a website found, on one page that is corrected in place. Header with site health,
   then What you sell, Your business, Fix first, Competitors and the buying questions. It changes the draft only;
   saving and leaving belong to setup-flow.js, rules to setup-report-model.js. All text is set with textContent. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, S = CB.setupModel, card = CB.businessCard;
  var FIRST = 5;

  function section(id, title, lead, body) {
    return h('section', { class: 'su-section', id: 'su-' + id, 'aria-labelledby': 'su-h-' + id },
      h('h3', { id: 'su-h-' + id, tabindex: '-1', text: title }), lead ? h('p', { class: 'su-lead', text: lead }) : null, body);
  }

  /* ---------- header: who it is and how healthy the site is ---------- */
  function scoreBar(row) {
    var fill = h('i', { class: 'is-' + row.tone });
    fill.style.setProperty('--su-v', String(row.value / 100));
    return h('div', { class: 'su-bar' }, h('dt', { text: row.label }), h('dd', {}, h('span', { class: 'su-track', 'aria-hidden': 'true' }, fill), h('b', { text: row.value + '/100' })));
  }
  function health(draft) {
    var audit = draft.audit, p = S.problems(audit), scores = S.scores(audit);
    if (!audit || !S.isScore(audit.health_score)) return null;
    var first = p.fail - p.critical, facts = [CB.pagesRead(audit.pages_checked || 0), p.critical ? p.critical + ' to fix now' : null, first > 0 ? first + ' to fix first' : p.critical ? null : 'Nothing urgent to fix', p.warn ? p.warn + ' to fix soon' : null].filter(Boolean);
    return h('div', { class: 'su-health' },
      h('div', { class: 'su-score' }, h('p', { class: 'su-k', text: 'Site health' }),
        h('p', { class: 'su-big is-' + S.tone(audit.health_score) }, h('b', { text: String(audit.health_score) }), '/100'),
        h('ul', {}, facts.map(function (f) { return h('li', { text: f }); }))),
      scores.length ? h('dl', { class: 'su-bars', 'aria-label': 'Scores by area' }, scores.map(scoreBar)) : null,
      // Where a forwarded address went is said at the top already.
      CB.siteReport.notes(CB.siteFindings.notes(audit).filter(function (n) { return n.kind !== 'forwarded' || !moved(draft); })));
  }
  // Said when the typed address leads to another website, so the person sees which one the project is about.
  function moved(draft) {
    var typed = S.hostOf(draft.address), site = S.website(draft), now = S.hostOf(site.address), shown = S.shownHost(draft.address), to = S.shownHost(site.address);
    if (!site.led || site.led === typed) return '';
    if (now === typed) return shown + ' opens a page on ' + CB.hostName.shown(site.led) + ', so the facts below come from there. Your project stays with ' + shown + '.';
    return shown + ' forwards to ' + to + ', so your project uses ' + to + '.' + (S.view(draft).other_names.indexOf(typed) >= 0 ? ' Both count as yours.' : '');
  }
  // Why the report covers less than the whole site, when it does, and where a forwarded address went.
  function notice(ctx) {
    var draft = ctx.draft(), said = ctx.said, typed = S.hostOf(draft.address), forwarded = S.hostOf(S.website(draft).address) !== typed;
    var audit = draft.audit, text = !audit ? 'Citebase has not read this website. Fill in what you can below. You can run a site check any time after saving.'
      : draft.scope === 'home' ? 'Only your home page could be read this time, so this report is short.'
      : audit.status === 'partial' && !CB.siteFindings.notes(audit).some(function (n) { return n.kind !== 'forwarded'; }) ? 'Reading stopped at the time limit after ' + S.plural(audit.pages_checked || 0, 'page', 'pages') + ', so this covers part of your site.' : '';
    var says = [said, moved(draft), text].filter(Boolean).join(' ');
    return says ? h('div', { class: 'su-notice', role: said ? 'status' : null }, CB.icon('alert', 'ic'), h('p', { text: says }),
      forwarded ? card.textButton('Keep ' + S.shownHost(draft.address), ctx.keep) : null, ctx.again ? card.textButton('Read it again', ctx.again) : null) : null;
  }
  function header(ctx) {
    var root = h('header', { class: 'su-head' });
    function draw() {
      var draft = ctx.draft(), b = S.view(draft), site = S.website(draft).address, host = S.shownHost(site), aiNote = S.aiNote(draft);
      root.replaceChildren.apply(root, [h('div', { class: 'su-id' }, CB.journey.badge(b.name || host, 'lg'), h('div', {}, h('h2', { tabindex: '-1', text: b.name || host }),
        h('a', { class: 'su-host', href: site, target: '_blank', rel: 'noopener noreferrer', text: host }))),
        b.summary ? h('p', { class: 'su-summary', text: b.summary }) : null, notice(ctx),
        aiNote ? h('p', { class: 'su-small' }, CB.aiReading.note(aiNote.text, aiNote.refused)) : null, health(draft)].filter(Boolean));
    }
    draw();
    return { el: root, draw: draw };
  }

  /* ---------- fix first ---------- */
  // The title and the advice stand open; the pages, with what was found on each, are one press away.
  function problemRow(p) {
    var shown = CB.siteReport.pages(p), where = p.where || (shown ? 'See the pages' : '');
    return h('li', { class: 'su-problem ' + (p.critical ? 'is-critical' : p.first ? 'is-first' : 'is-soon') }, h('h4', {}, p.title, h('span', { class: 'su-when', text: p.when })),
      p.detail ? h('p', { text: p.detail }) : null, p.fix ? h('p', { class: 'su-fix' }, h('b', { text: 'How to fix it: ' }), p.fix) : null,
      shown ? h('details', { class: 'su-pages' }, h('summary', {}, where, h('span', { class: 'sr-only', text: ' with this problem: ' + p.title })), shown) : where ? h('p', { class: 'su-where', text: where }) : null);
  }
  function fixes(ctx) {
    var found = S.problems(ctx.draft().audit), all = false, list = h('ol', { class: 'su-problems' }), more = h('div', {});
    function draw() {
      list.replaceChildren.apply(list, (all ? found.list : found.list.slice(0, FIRST)).map(problemRow));
      more.replaceChildren.apply(more, found.list.length > FIRST ? [card.textButton(all ? 'Show the first ' + FIRST : 'Show all ' + found.list.length, function () {
        all = !all; draw(); var next = list.children[all ? FIRST : 0]; next.tabIndex = -1; next.focus({ preventScroll: !all });
      })] : []);
    }
    draw();
    return found.list.length ? h('div', {}, list, more) : h('p', { class: 'bz-none', text: 'No problems were found on the pages Citebase read.' });
  }

  // Whether the service said anything about the business. Only then may the page say what the site leaves out.
  function hasFacts(draft) { return !!draft.audit && !S.plainOnly(draft); }

  /* ---------- competitors ---------- */
  // A field with its own button: Enter adds and typing goes on in the same field. opts.typed: {text} outlives the field,
  // which is drawn again whenever its list changes. pending and commit are the same as in business-card.js.
  function addField(opts) {
    var err = h('p', { class: 'bz-err', role: 'alert' }), input = h('input', { type: 'text', maxlength: String(opts.max), placeholder: opts.hint, 'aria-label': opts.label, autocomplete: 'off' });
    var form = h('form', { class: 'su-add', novalidate: true }, h('div', {}, input, h('button', { type: 'submit', class: 'btn ghost big', text: 'Add' })), err);
    var typed = opts.typed || { text: '' };
    input.value = typed.text;
    function add() {
      var value = input.value;
      typed.text = ''; // Adding draws the list again, with an empty field.
      err.textContent = opts.add(value) || '';
      if (err.textContent) typed.text = value; else input.value = '';
      input.focus();
      return !err.textContent;
    }
    input.addEventListener('input', function () { err.textContent = ''; typed.text = input.value; });
    form.addEventListener('submit', function (event) { event.preventDefault(); event.stopPropagation(); add(); });
    form.pending = function () { return !!input.value.trim(); };
    form.commit = add;
    return { el: form, input: input };
  }
  // The link is usually the page on the person's own site that names this competitor.
  function rivals(ctx) {
    function source(r) {
      var own = S.hostOf(r.url) === S.hostOf(S.website(ctx.draft()).address);
      return card.outLink(r.url, own ? 'from your site' : S.shownHost(r.url), own ? 'See where your site names ' + r.name : 'Open ' + r.name);
    }
    var list = h('ul', { class: 'su-picks' }), none = h('p', { class: 'bz-none' }), full = h('p', { class: 'bz-hint', role: 'status' }), root = h('div', {});
    function change(next) { ctx.change(next); full.textContent = S.rivalLimit(next); }
    function draw() {
      var rows = ctx.draft().rivals;
      none.hidden = !!rows.length; list.hidden = !rows.length;
      none.textContent = hasFacts(ctx.draft()) ? 'No competitors were found on your site. Add two or three you know.' : 'Add two or three competitors you know.';
      list.replaceChildren.apply(list, rows.map(function (r, i) {
        var box = h('input', { type: 'checkbox', checked: r.on });
        box.addEventListener('change', function () { change(S.setRival(ctx.draft(), i, box.checked)); box.checked = ctx.draft().rivals[i].on; });
        return h('li', { class: 'su-pick' }, h('label', {}, box, CB.journey.badge(r.name, 'sm'), h('span', {}, h('b', { text: r.name }), r.why ? h('small', { text: r.why }) : null)),
          r.url ? source(r) : null,
          r.own ? card.iconButton('x', 'Remove ' + r.name, function () { change(S.dropRival(ctx.draft(), i)); draw(); add.input.focus(); }) : null);
      }));
    }
    var add = addField({ label: 'Add a competitor', hint: 'Competitor name', max: 80, add: function (value) {
      var out = S.addRival(ctx.draft(), value);
      if (!out.error) { change(out.draft); draw(); }
      return out.error;
    } });
    full.textContent = S.rivalLimit(ctx.draft());
    root.append(none, list, full, add.el); draw();
    return { el: root, draw: draw };
  }

  /* ---------- the questions buyers ask AI ---------- */
  function capital(text) { return text.charAt(0).toUpperCase() + text.slice(1); }
  function questionRow(ctx, item, editing, open, close) {
    var q = item.question, i = item.index;
    if (editing === i) {
      var input = h('textarea', { rows: '2', maxlength: '300', 'aria-label': 'Reword this question' });
      input.value = q.prompt;
      return h('li', { class: 'su-pick is-open' }, card.inlineForm({ label: 'Reword this question', first: input, controls: [input], close: function () { close(i); },
        read: function () { return CB.businessModel.tidy(input.value, 301); }, check: function (v) { return S.questionError(ctx.draft(), v, i); },
        save: function (v) { ctx.change(S.setQuestion(ctx.draft(), i, { prompt: v, on: true })); } }));
    }
    var box = h('input', { type: 'checkbox', checked: q.on });
    box.addEventListener('change', function () { ctx.change(S.setQuestion(ctx.draft(), i, { on: box.checked })); });
    return h('li', { class: 'su-pick', 'data-question': String(i) }, h('label', {}, box, h('span', {}, q.prompt,
      S.namesBusiness(ctx.draft(), q.prompt) ? h('small', { text: 'Names your business, so it cannot show whether buyers find you.' }) : null)),
      card.iconButton('edit', 'Reword: ' + q.prompt, function () { open(i); }),
      q.own ? card.iconButton('x', 'Remove: ' + q.prompt, function () { ctx.change(S.dropQuestion(ctx.draft(), i)); close(null); }) : null);
  }
  function pasteBox(ctx, done) {
    var input = h('textarea', { rows: '5', 'aria-label': 'Questions, one per line', placeholder: 'One question per line' });
    return { first: input, el: card.inlineForm({ label: 'Paste several questions', first: input, controls: [input], close: done, saveLabel: 'Add them',
      read: function () { return input.value.split('\n').map(function (x) { return CB.businessModel.tidy(x, 301); }).filter(Boolean); },
      check: function (rows) { var bad = rows.map(function (x) { return S.lengthError(x); }).filter(Boolean)[0]; return !rows.length ? 'Paste at least one question.' : bad ? 'One line cannot be used. ' + bad : S.addQuestions(ctx.draft(), rows).questions.length === ctx.draft().questions.length ? 'These are already in the list.' : ''; },
      save: function (rows) { ctx.change(S.addQuestions(ctx.draft(), rows)); } }) };
  }
  function topicBox(ctx, done) {
    var Q = CB.questionDrafts, input = h('input', { type: 'text', maxlength: '80', 'aria-label': 'What do people search for when they need you?', placeholder: 'payroll software', autocomplete: 'off' });
    return { first: input, el: card.inlineForm({ label: 'Draft questions from a topic', first: input, close: done, saveLabel: 'Draft 5 questions', finishFirst: 'Draft these questions first, or cancel.',
      controls: [h('p', { class: 'bz-hint', text: 'What do people search for when they need you?' }), input],
      read: function () { return input.value; }, check: Q.topicError,
      save: function (text) { var b = S.view(ctx.draft()); ctx.change(S.addQuestions(ctx.draft(), Q.draft(Q.cleanTopic(text), { country: b.country ? b.country.name : '' }))); } }) };
  }
  function questions(ctx) {
    var root = h('div', {}), editing = null, box = null, typed = { text: '' };
    function english() { var l = S.view(ctx.draft()).language; return !l || /^en/.test(l.code); }
    function focusAt(selector) { var el = root.querySelector(selector); if (el) el.focus(); }
    function draw() {
      var draft = ctx.draft(), groups = S.questionGroups(draft), language = S.view(draft).language;
      function open(i) { editing = i; draw(); }
      function close(i) { editing = null; draw(); focusAt(i == null ? '.su-add input' : '[data-question="' + i + '"] .bz-icon'); }
      function tool(kind) { return function () { box = kind; draw(); }; }
      function shut(saved) { var was = box; box = null; draw(); focusAt(saved ? '.su-add input' : '[data-tool="' + was + '"]'); }
      var made = box === 'paste' ? pasteBox(ctx, shut) : box === 'topic' ? topicBox(ctx, shut) : null;
      var add = addField({ label: 'Add a question', hint: 'Write a question a buyer would ask', max: 300, typed: typed, add: function (value) {
        var wrong = S.questionError(ctx.draft(), value, null);
        if (!wrong) { ctx.change(S.addQuestions(ctx.draft(), [value])); draw(); focusAt('.su-add input'); }
        return wrong;
      } });
      var tools = [['paste', 'Paste several']].concat(english() ? [['topic', 'Draft from a topic']] : []).map(function (t) {
        var b = card.textButton(t[1], tool(t[0])); b.dataset.tool = t[0]; return b;
      });
      root.replaceChildren.apply(root, [draft.questions.length ? null : h('p', { class: 'bz-none', text: english() ? (hasFacts(draft) ? 'No clear buying questions were found on your site. ' : '') + 'Write two or three questions the way a buyer would ask them, or draft some from a topic.'
        // Citebase's own drafts are English; the AI reading, when it was offered and worked, writes in the site's language.
        : (draft.byAi ? 'No clear buying questions were found on your site.' : (draft.ai === null ? 'Citebase drafts' : 'Without the AI reading, Citebase drafts') + ' questions in English only.')
          + ' Write two or three in ' + language.name + ', the way your buyers ask.' })]
        .concat(groups.map(function (g) {
          return h('section', { class: 'bz-group' }, h('h4', { text: capital(g.topic) || (groups.length > 1 ? 'Your own' : 'Questions') }),
            h('ul', { class: 'su-picks' }, g.items.map(function (item) { return questionRow(ctx, item, editing, open, close); })));
        })).concat([add.el, made ? made.el : h('p', { class: 'su-tools' }, tools)]).filter(Boolean));
      if (made) made.first.focus(); else if (editing !== null) focusAt('.is-open textarea');
    }
    draw();
    return { el: root, draw: function () { if (editing === null && !box) draw(); } };
  }

  /* ---------- the page ---------- */
  function nav(ctx, items, scroller) {
    var links = items.map(function (item) {
      return h('li', {}, h('button', { type: 'button', 'data-to': item.id, onclick: function () { go(item.id); } }, item.short || item.title, h('span', { 'aria-hidden': 'true' })));
    });
    function go(id) {
      var head = scroller().querySelector('#su-h-' + id);
      if (!head) return;
      head.closest('section').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      head.focus({ preventScroll: true });
    }
    // The section you are reading is marked: the last one whose top has passed the upper third of the page.
    function mark() {
      var box = scroller(), line = box.getBoundingClientRect().top + box.clientHeight / 3, now = items[0].id;
      items.forEach(function (item) { var el = box.querySelector('#su-' + item.id); if (el && el.getBoundingClientRect().top <= line) now = item.id; });
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4) now = items[items.length - 1].id;
      links.forEach(function (li, i) { var b = li.firstChild; if (items[i].id === now) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    }
    function counts() { links.forEach(function (li, i) { li.querySelector('span').textContent = items[i].count ? String(items[i].count(ctx.draft()) || '') : ''; }); }
    counts();
    return { el: h('nav', { class: 'su-nav', 'aria-label': 'Sections of this report' }, h('ul', {}, links)), mark: mark, counts: counts, go: go };
  }
  // ctx: {draft(), change(draft), again() or null, said, scroller()}. Returns {el, start(), focus(section)}.
  function mount(ctx) {
    var parts = [];
    function change(next) { ctx.change(next); if (menu) menu.counts(); }
    var inner = Object.assign({}, ctx, { change: change, keep: function () {
      change(S.keepTyped(ctx.draft())); top.draw(); about.draw(); top.el.querySelector('h2').focus({ preventScroll: true });
    } });
    // A fact is used in more than one place: a new name changes the header and the notes under the questions.
    var facts = { get: function () { return S.view(ctx.draft()); }, instant: true, byHand: !ctx.draft().audit, set: function (field, value, before) {
      change(S.edit(ctx.draft(), field, before === undefined ? value : CB.businessModel.applyChange(before, value, S.view(ctx.draft())[field])));
      top.draw(); if (field !== 'offers') asked.draw();
    } };
    var plain = S.plainOnly(ctx.draft()), top = header(inner), sold = plain ? null : card.sells(facts), about = plain ? card.basics(facts) : card.about(facts), compare = rivals(inner), asked = questions(inner);
    if (sold) parts.push({ id: 'offers', title: 'What you sell', count: function (d) { return S.view(d).offers.length; }, el: section('offers', 'What you sell', null, sold.el) });
    parts.push({ id: 'business', title: 'Your business', el: section('business', 'Your business', plain ? 'Citebase checked your site but could not list what you sell. Fill in these three yourself.' : null, about.el) });
    if (ctx.draft().audit) parts.push({ id: 'fixes', title: 'Fix first', count: function (d) { return S.problems(d.audit).fail; }, el: section('fixes', 'Fix first', null, fixes(inner)) });
    parts.push({ id: 'rivals', title: 'Competitors', count: function (d) { return S.pickedRivals(d).length; }, el: section('rivals', 'Competitors', 'Tick the ones buyers compare you with.', compare.el) });
    parts.push({ id: 'questions', title: 'Questions buyers ask AI', short: 'Buying questions', count: function (d) { return S.picked(d).length; },
      el: section('questions', 'Questions buyers ask AI', 'Citebase asks AI tools the ticked questions and checks whether they recommend you.', asked.el) });
    var menu = nav(inner, parts, ctx.scroller), root = h('div', { class: 'su-report' }, menu.el, h('div', { class: 'su-page' }, top.el, parts.map(function (p) { return p.el; })));
    // Everything typed in an open field goes into the report, as its own button would do. False: one of them cannot,
    // and it says why with the cursor in it. The list is read again each time, as every one that goes in draws anew.
    function commit() {
      for (var n = 0; n < 20; n++) {
        var open = Array.from(root.querySelectorAll('form')).filter(function (f) { return f.pending && f.pending(); })[0];
        if (!open) return true;
        if (!open.commit()) { open.scrollIntoView({ block: 'center' }); return false; }
      }
      return true;
    }
    return { el: root, commit: commit,
      start: function () { ctx.scroller().onscroll = menu.mark; menu.mark(); top.el.querySelector('h2').focus({ preventScroll: true }); },
      go: menu.go, openFact: about.open };
  }

  CB.setupReport = { mount: mount };
})();
