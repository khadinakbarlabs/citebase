/* Work with an AI assistant, in the dashboard's own words.
   - who did it: the name an assistant's app gave itself, or "Your AI assistant" when it gave none;
   - the quiet line on a project an assistant set up, until a person says it looks right;
   - the part that hands a new project to an assistant, right after setup;
   - the ways in on the sign-in page, which need no sign-in;
   - who started a check, for Activity.
   Everything is read from fields the service sends (`by`, `review`). An older service sends none: then nothing shows. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var A = CB.assistant = {};
  var UNNAMED = 'Your AI assistant';
  var SHOWN_FIRST = 3;  // assistants with a row of their own on the sign-in page; the rest share one row
  var NAMES_SHOWN = 3;  // projects named in the Activity line before "and N more"
  var NEVER = 'No AI assistant has worked on this project yet.';

  function isAssistant(by) { return !!by && by.kind === 'assistant'; }
  function day(value) { return CB.day(String(value).slice(0, 10)); }
  // '' for the dashboard, an automatic check and a record from before this was kept.
  A.who = function (by) { return isAssistant(by) ? String(by.name || UNNAMED) : ''; };

  /* ---------- what an assistant did ---------- */
  // The sentence in three parts. A phone shows the first and the last: "Claude set this up." The middle one stays for a
  // screen reader there, and the two ways on stand right beside it.
  function reviewWords(review) {
    if (!review || !isAssistant(review.by) || !review.at) return null;
    return [A.who(review.by) + ' set this up', ' on ' + day(review.at) + '. Check what it found', '.'];
  }
  A.reviewText = function (review) { return (reviewWords(review) || []).join(''); };
  function dated(list, key) {
    return (list || []).filter(function (record) { return record && isAssistant(record.by) && record[key]; })
      .map(function (record) { return { by: record.by, at: String(record[key]).slice(0, 10) }; });
  }
  // The newest saved record that an assistant made: an AI check, a website check, a logged change or the setup itself.
  A.lastWork = function (d) {
    d = d || {};
    var found = dated(d.snapshots, 'saved_on').concat(dated(d.audits, 'date'), dated([d.latest_audit], 'date'), dated(d.experiments, 'date'), dated([d.review], 'at'));
    return found.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; })[0] || null;
  };
  A.workedLine = function (d) {
    var last = A.lastWork(d), by = (d || {}).by;
    if (last) return A.who(last.by) + ' last worked on it on ' + day(last.at) + '.';
    return isAssistant(by) ? A.who(by) + ' set up this project.' : NEVER; // set up by one, but no day was kept: none is said
  };

  /* ---------- the line on a project an assistant set up ---------- */
  // The sample keeps nothing, so there the note is dropped from the sample itself.
  A.reviewDone = function (slug) {
    var sample = CB.demo && window.CB_DEMO && window.CB_DEMO.reviewDone;
    var sent = sample ? Promise.resolve().then(function () { return window.CB_DEMO.reviewDone(slug); }) : CB.work(slug, 'review_done', {});
    return sent.then(function (answer) { CB.refresh(); return answer; });
  };
  // The button that was pressed goes away with the line. The keyboard is sent on first: to the place the caller names, or
  // to the heading of the page. A heading takes the keyboard only when it is sent there; a link or a button always does.
  function moveOn(target) {
    var to = target || document.querySelector('#main h1');
    if (!to || typeof to.focus !== 'function') return;
    var tag = String(to.tagName || to.tag || '').toUpperCase();
    if (tag !== 'A' && tag !== 'BUTTON' && to.getAttribute('tabindex') == null) to.setAttribute('tabindex', '-1');
    to.focus();
  }
  // opts.card: on a project card, where the whole card is a link under it. opts.done: after the note is gone.
  // opts.focus: where the keyboard goes when the line is gone.
  A.reviewLine = function (slug, review, opts) {
    var words = reviewWords(review);
    if (!words) return null;
    opts = opts || {};
    var ok = h('button', { type: 'button', class: 'p-btn is-text', text: 'Looks right' });
    var trouble = h('p', { class: 'as-note-err', role: 'alert', hidden: true });
    var line = h('div', { class: 'as-note' + (opts.card ? ' is-card' : ''), role: 'group', 'aria-label': 'Set up by an AI assistant' },
      h('p', { class: 'as-note-text' }, words[0], h('span', { class: 'as-note-more', text: words[1] }), words[2]),
      h('div', { class: 'as-note-acts' }, h('a', { class: 'p-btn is-text', href: CB.nav.href(slug, 'setup'), text: 'Check it' }), ok), trouble);
    ok.addEventListener('click', function () {
      if (ok.disabled) return;
      ok.disabled = true; ok.textContent = 'Saving…'; trouble.hidden = true; line.setAttribute('aria-busy', 'true');
      A.reviewDone(slug).then(function () {
        moveOn(opts.focus);
        line.remove();
        CB.toast('Saved'); // the polite corner: a screen reader says it without taking the keyboard
        if (opts.done) opts.done();
      }, function (e) {
        line.removeAttribute('aria-busy'); ok.disabled = false; ok.textContent = 'Try again';
        trouble.textContent = 'That did not save. ' + CB.plainMessage(e && e.message); trouble.hidden = false;
      });
    });
    return line;
  };

  /* ---------- right after setup: hand the project over ---------- */
  var fresh = null; // the project that was saved from setup in this visit
  A.saved = function (slug) { fresh = slug; };
  A.handoff = function (slug, d) {
    if (!slug || fresh !== slug) return null;
    var question = CB.guide.firstQuestion(slug);
    var copy = h('button', { type: 'button', class: 'p-btn is-quiet', text: 'Copy', 'aria-label': 'Copy the first question' });
    var hide = h('button', { type: 'button', class: 'as-hand-x', 'aria-label': 'Hide “Hand it to your assistant”', title: 'Hide' }, CB.icon('x', 'ic'));
    var part = h('section', { class: 'as-hand', 'aria-labelledby': 'as-hand-title' },
      h('div', { class: 'as-hand-words' }, h('h2', { id: 'as-hand-title', text: 'Hand it to your assistant' }),
        h('p', { class: 'as-hand-q', text: question }), h('p', { class: 'as-hand-by', text: A.workedLine(d) })),
      h('div', { class: 'as-hand-acts' }, copy, h('a', { class: 'p-btn is-text', href: CB.guide.assistantRoute(slug), text: 'Connect an AI assistant' })), hide);
    copy.addEventListener('click', function () { CB.copyForAI.copy(question, 'Copy the first question', copy); });
    hide.addEventListener('click', function () { fresh = null; part.remove(); });
    return part;
  };

  /* ---------- the sign-in page: use it in an assistant ---------- */
  function steps(card) {
    return [h('ol', { class: 'connection-steps' }, card.steps.map(function (step) { return h('li', { text: step }); })),
      h('p', { class: 'guide-code-label', text: card.kind }), CB.flows.copyBox(card.copy, card.copyLabel),
      h('a', { class: 'ext', href: card.docs, target: '_blank', rel: 'noopener noreferrer' }, 'Read the full guide', h('span', { 'aria-hidden': 'true', text: ' ↗' }))];
  }
  // One assistant: its steps. Several: a choice first, and the steps follow it. These are the steps of the Connect page.
  A.connect = function (cards) {
    var one = cards.length === 1, shown = h('div', { class: 'as-steps' });
    var pick = one ? null : h('select', { 'aria-label': 'Your assistant' }, cards.map(function (card) { return h('option', { value: card.name, text: card.name }); }));
    function show() {
      var card = one ? cards[0] : cards.filter(function (c) { return c.name === pick.value; })[0] || cards[0];
      CB.clear(shown).append.apply(shown, steps(card));
    }
    if (pick) pick.addEventListener('change', show);
    show();
    CB.flows.dialog(one ? 'Connect ' + cards[0].name : 'Connect an AI assistant', h('div', { class: 'as-connect' },
      h('p', { text: 'Sign in to your assistant with the same Apify account.' }),
      pick ? h('label', { class: 'field' }, h('span', { text: 'Your assistant' }), pick) : null, shown), [{ label: 'Close', ghost: true }], { wide: true });
  };
  function way(name, tile, label, cards) {
    return h('li', { class: 'as-row' }, tile, h('span', { class: 'as-row-name', text: name }),
      h('button', { type: 'button', class: 'p-btn is-quiet is-small', text: 'Connect', 'aria-label': label, onclick: function () { A.connect(cards); } }));
  }
  function tile(card) {
    return (card.logo && CB.logoTile(card.logo, 'sm')) || h('span', { class: 'lt sm lt-letter', 'aria-hidden': 'true', text: card.letter });
  }
  A.signInWays = function () {
    var cards = CB.settingsModels.assistantCards(CB.guide.clients, CB.guide.address);
    var first = cards.slice(0, SHOWN_FIRST), rest = cards.slice(SHOWN_FIRST);
    return h('section', { class: 'as-ways', 'aria-labelledby': 'as-ways-title' },
      h('h2', { id: 'as-ways-title', text: 'Or use it in your AI assistant' }),
      h('ul', { class: 'as-rows' }, first.map(function (card) { return way(card.name, tile(card), 'Connect ' + card.name, [card]); }),
        rest.length ? way('More assistants', h('span', { class: 'lt sm lt-letter', 'aria-hidden': 'true' }, CB.icon('plus')), 'Connect another AI assistant', rest) : null));
  };

  /* ---------- Activity: who started a check ---------- */
  // What the record of a run says about how it began. A schedule and a webhook start by themselves. A run started with
  // the account's own key looks the same whether the dashboard, a script, a command line or the Apify website began it:
  // the dashboard leaves no mark on its runs. So that is "Your account", never "You". Anything else names nobody.
  var BY_ITSELF = { SCHEDULER: 1, WEBHOOK: 1 }, WITH_THE_ACCOUNT = { API: 1, WEB: 1, CLI: 1, DEVELOPMENT: 1, TEST: 1 };
  var FROM_ASSISTANT = 'MCP';
  function ofAutomaticCheck(parent, projects) {
    return !!parent && projects.some(function (p) { return Object.prototype.hasOwnProperty.call(p.attributed_runs || {}, parent); });
  }
  // The record of a run holds no name, and no saved record says which run an assistant started (a project's `by` is who
  // made the project, a round's `by` is who saved it). So an assistant's run is never given a name here.
  A.starter = function (run, projects) {
    var meta = (run && run.meta) || {}, origin = meta.origin;
    projects = projects || [];
    if (BY_ITSELF[origin] || ofAutomaticCheck(meta.actorRunId, projects)) return { group: 'auto', label: 'Automatic check' };
    if (origin === FROM_ASSISTANT) return { group: 'assistant', label: UNNAMED };
    if (WITH_THE_ACCOUNT[origin]) return { group: 'account', label: 'Your account' };
    return { group: '', label: '' };
  };
  A.startedBy = function (runs, projects, group) {
    return group ? runs.filter(function (run) { return A.starter(run, projects).group === group; }) : runs.slice();
  };
  var GROUPS = [['', 'All'], ['account', 'Your account'], ['assistant', 'AI assistant'], ['auto', 'Automatic']];
  // pick(group) is called with '', 'account', 'assistant' or 'auto'.
  A.chips = function (pick) {
    var row = h('div', { class: 'as-chips', role: 'group', 'aria-label': 'Show checks started by' });
    GROUPS.forEach(function (group, i) {
      var chip = row.appendChild(h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(i === 0), text: group[1] }));
      chip.addEventListener('click', function () {
        Array.prototype.forEach.call(row.children, function (other) { other.setAttribute('aria-pressed', String(other === chip)); });
        pick(group[0]);
      });
    });
    return row;
  };
  // One line for the projects an assistant set up and nobody has checked yet. Each name opens that project, where the line with the two ways on stands.
  A.waitingLine = function (projects) {
    var waiting = (projects || []).filter(function (p) { return !!A.reviewText(p.review); });
    if (!waiting.length) return null;
    var line = h('p', { class: 'as-wait' }, 'Set up by an AI assistant and waiting for your check: ');
    waiting.slice(0, NAMES_SHOWN).forEach(function (p, i) {
      if (i) line.append(', ');
      line.appendChild(h('a', { href: CB.nav.href(p.project, 'home'), text: p.label || p.brand || p.project }));
    });
    if (waiting.length > NAMES_SHOWN) line.append(' and ', h('a', { href: '#/', text: (waiting.length - NAMES_SHOWN) + ' more' }));
    return line;
  };
})();
