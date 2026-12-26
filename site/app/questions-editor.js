/* The tracked-question editor: add one, paste several, reword, remove and accept suggested questions.
   One component for AI answers › Questions and Settings › Project setup, saved with questions_update.
   In the sample nothing is saved: the list changes on screen only and the card says so. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB;
  // The service's own limits (connector/work_onboarding.py): 50 tracked, 20 added or reworded per save, 8 to 300 characters.
  var MAX = 50, PER_SAVE = 20, MIN_LENGTH = 8, MAX_LENGTH = 300, SEARCH_IDEAS = 10;

  /* ---------- plain rules, no page needed ---------- */
  function tidy(text) { return String(text == null ? '' : text).split(/\s+/).filter(Boolean).join(' '); }
  function wording(q) { return q.prompt || q.question || ''; }
  function wordingError(text) {
    var clean = tidy(text);
    if (clean.length < MIN_LENGTH) return 'Write a full question of at least ' + MIN_LENGTH + ' characters.';
    if (clean.length > MAX_LENGTH) return 'Keep the question under ' + MAX_LENGTH + ' characters.';
    return null;
  }
  // An assistant may save more questions than this page adds: then "200 of 50" would make no sense.
  function countText(used) { return used > MAX ? used + ' questions' : used + ' of ' + MAX; }
  // Beside a results table that holds fewer questions than the tracked list; '' when it holds them all.
  function shownText(rows, tracked) { return tracked > rows ? 'This table shows ' + rows + ' of your ' + tracked + ' questions.' : ''; }
  function room(tracked) { return Math.max(0, MAX - (tracked || []).length); }
  // Pasted lines sorted into what can be added and what is left out, and why.
  function parseLines(text, tracked) {
    var seen = new Set((tracked || []).map(function (q) { return wording(q).toLowerCase(); }));
    var left = room(tracked), out = { add: [], known: 0, invalid: 0, over: 0 };
    String(text || '').split('\n').map(tidy).filter(Boolean).forEach(function (line) {
      if (wordingError(line)) { out.invalid++; return; }
      if (seen.has(line.toLowerCase())) { out.known++; return; }
      seen.add(line.toLowerCase());
      if (out.add.length >= left) { out.over++; return; }
      out.add.push(line);
    });
    return out;
  }
  function linesSummary(parsed) {
    var parts = [parsed.add.length + ' to add'];
    if (parsed.known) parts.push(parsed.known + ' already tracked');
    if (parsed.invalid) parts.push(parsed.invalid + ' too short or long');
    if (parsed.over) parts.push(parsed.over + ' over the limit');
    return parts.join(' · ');
  }
  function chunks(list, size) {
    var out = [];
    for (var i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }
  // A reworded question keeps its place, type and topic. Older services have no "edit": remove and add again in one save.
  function rewordChange(question, text) { return { edit: [{ prompt_id: question.prompt_id, prompt: tidy(text) }] }; }
  function rewordFallback(question, text) {
    var clean = tidy(text), topic = !question.topic || question.topic === wording(question) ? clean : question.topic;
    return { remove: [question.prompt_id], add: [{ prompt: clean, type: question.type || 'consideration', topic: topic }] };
  }
  function said(error, pattern) { return pattern.test(String((error && (error.raw || error.message)) || '')); }
  function staleList(error) { return said(error, /revision has changed/i); }
  function rewordUnsupported(error) { return said(error, /only the supported fields/i); }
  // Setup drafts questions from the website. Until one save keeps them, an AI check cannot ask them.
  // An older service does not say which it is; then the list is shown as before.
  function unsaved(state) { return state.questions_saved === false && (state.questions || []).length > 0; }
  function savedCount(state) { return unsaved(state) ? 0 : (state.questions || []).length; }
  // The service leaves out a question it already lists, so this saves the draft exactly as it is.
  function keepChange(state) { return { add: [wording(state.questions[0])] }; }
  // The sample: the same change applied to a copy. Nothing is sent anywhere.
  function practise(state, change, stamp) {
    var removed = new Set(change.remove || []), edits = new Map((change.edit || []).map(function (e) { return [e.prompt_id, e.prompt]; }));
    var kept = (state.questions || []).filter(function (q) { return !removed.has(q.prompt_id); }).map(function (q) {
      return edits.has(q.prompt_id) ? Object.assign({}, q, { prompt: edits.get(q.prompt_id), prompt_id: 'practice-' + stamp + '-' + q.prompt_id }) : q;
    });
    var added = (change.add || []).map(function (item, i) {
      var row = typeof item === 'string' ? { prompt: item } : item;
      return { prompt: row.prompt, type: row.type || 'consideration', topic: row.topic || row.prompt, prompt_id: 'practice-' + stamp + '-' + i };
    });
    var questions = kept.concat(added).slice(0, MAX), texts = new Set(questions.map(function (q) { return wording(q).toLowerCase(); }));
    return Object.assign({}, state, { questions: questions,
      question_ideas: (state.question_ideas || []).filter(function (q) { return !texts.has(q.prompt.toLowerCase()); }) });
  }

  /* ---------- the card ---------- */
  // What to offer under the list: the ideas from setup, then real searches (Search Console) not tracked or offered yet.
  function offers(state, searches) {
    var ideas = state.question_ideas || [], seen = new Set((state.questions || []).map(wording).concat(ideas.map(wording)).map(function (t) { return t.toLowerCase(); }));
    return ideas.concat((searches || []).map(tidy).filter(function (t) { return !wordingError(t) && !seen.has(t.toLowerCase()); }).slice(0, SEARCH_IDEAS)
      .map(function (t) { return { prompt: t, type: 'consideration', topic: t, reason: 'People search this on Google.' }; }));
  }
  // opts: slug, state (from onboarding_get), onState(state) after every change, cls (card classes), ideas (searches to suggest).
  // mount() also takes onLoad(state).
  function card(opts) {
    var h = CB.h, slug = opts.slug, state = opts.state, busy = false, open = null, after = null;
    var note = h('p', { class: 'qe-note', role: 'status' }), top = h('div', { class: 'card-top qe-top' }), rest = h('div', { class: 'qe-rest' });
    // The boxes stay in the page while everything around them is drawn again: what is typed in them is never lost.
    var boxes = CB.addBox.create({ key: slug + '/questions', maxlength: MAX_LENGTH, split: '\n', error: wordingError, known: known, summary: linesSummary, tell: tell,
      words: { one: 'New question', placeholder: 'Add a buyer question', add: 'Add question', several: 'Questions, one per line', perLine: 'One question per line', known: 'That question is already on the list.' },
      parse: function (text) { return parseLines(text, state.questions); }, room: function () { return room(state.questions); },
      add: function (lines, from) { save(chunks(lines.map(tidy), PER_SAVE).map(function (part) { return { add: part }; }), null, { from: from }); } });
    var root = h('section', { class: (opts.cls || 'card') + ' qe', 'aria-label': 'Tracked questions' }, top, boxes.els, note, rest);
    function tell(text, bad) { note.textContent = text || ''; note.classList.toggle('bad', !!bad); }
    function known(text) { return (state.questions || []).some(function (q) { return wording(q).toLowerCase() === tidy(text).toLowerCase(); }); }
    function iconButton(icon, cls, label, run) {
      return h('button', { type: 'button', class: 'icon-btn ' + cls, 'aria-label': label, title: label.split(':')[0], onclick: run }, CB.icon(icon, 'ic'));
    }
    function focusOn(selector, index) {
      return function () {
        var nodes = root.querySelectorAll(selector), node = nodes[Math.min(index || 0, nodes.length - 1)] || root.querySelector('.qe-new');
        if (node) node.focus();
      };
    }
    async function send(change) {
      if (CB.demo) return practise(state, change, Date.now());
      return CB.work(slug, 'questions_update', Object.assign({ revision: state.revision }, change));
    }
    function focusField(field) { return function () { field.focus(); }; }
    // Whether the saved list already says what a change asked for: its answer was lost, but the save went through.
    function isSaved(change) {
      return !unsaved(state) && (change.add || []).every(function (q) { return known(typeof q === 'string' ? q : q.prompt); }) &&
        (change.edit || []).every(function (e) { return known(e.prompt); }) &&
        (change.remove || []).every(function (id) { return !(state.questions || []).some(function (q) { return q.prompt_id === id; }); });
    }
    function linesIn(changes) { return changes.reduce(function (n, change) { return n + (change.add || []).length; }, 0); }
    // Every change goes through here: one save at a time, the fresh list drawn after it, plain words on failure.
    // how.from: where the words of this save were typed ('one', 'several' or 'edit'). They stay there until they are saved.
    // how.fallback: the same change for a service that does not know "edit" yet.
    async function save(changes, done, how) {
      if (busy) return;
      busy = true; root.setAttribute('aria-busy', 'true'); tell('Saving…');
      root.querySelectorAll('button, input, textarea').forEach(function (el) { el.disabled = true; });
      var from = how && how.from, box = from === 'one' || from === 'several', waiting = changes.slice(), failure = null, message = '';
      try {
        while (waiting.length) {
          try { state = await send(waiting[0]); }
          catch (error) {
            if (!(how && how.fallback && rewordUnsupported(error))) throw error;
            state = await send(how.fallback);
          }
          waiting.shift();
          if (opts.onState) opts.onState(state);
        }
      } catch (error) {
        failure = error; message = error.message || 'Could not save.';
        // Changed in another tab or by an assistant, or the answer got lost: the saved list says what is true now.
        if (!CB.demo && (staleList(error) || CB.addBox.unsure(error))) {
          try {
            state = await CB.work(slug, 'onboarding_get', {});
            if (opts.onState) opts.onState(state);
            message = staleList(error) ? 'This list changed somewhere else. It is up to date now.' : 'Citebase did not answer, so this was not saved.';
            waiting = waiting.filter(function (change) { return !isSaved(change); });
            if (!waiting.length) failure = null;
          } catch (_) { if (staleList(error)) message = 'This list changed somewhere else. Reload the page and try again.'; }
        }
      }
      var added = linesIn(changes) - linesIn(waiting), left = box ? boxes.settle(from) : 0;
      if (!failure) {
        if (from === 'edit' && open) open.words.saved();
        if (!open || open.mode !== 'edit' || from === 'edit') shut();
        message = CB.demo ? 'Practice only. Sign in to save.' : left ? 'Saved ' + added + '. ' + left + (left === 1 ? ' line is' : ' lines are') + ' still in the box, not added.' : 'Saved';
        after = done || (box ? function () { boxes.focus(left ? 'several' : 'one'); } : null);
      } else {
        if (from) message += ' Your text is still here.';
        if (box && added) message = 'Saved ' + added + ' of ' + linesIn(changes) + '. The rest is still in the box. ' + (failure.message || '');
        else if (!/try again|reload the page/i.test(message)) message += ' Try again.';
        if (box) after = function () { boxes.focus(from); };
        else if (from === 'edit' && open) after = focusField(open.field);
      }
      busy = false; root.removeAttribute('aria-busy');
      tell(message, !!failure);
      draw();
    }
    // One row at a time is open. Its words stay with typed.js when another row is opened, and come back with it.
    function shut() { if (open && open.words) open.words.stop(); open = null; }
    function openRow(q, mode) { shut(); open = { id: q.prompt_id, mode: mode }; after = null; draw(); }
    function editKey(q) { return slug + '/questions/edit/' + q.prompt_id; }
    function editRow(q, index) {
      var text = wording(q), field = h('input', { type: 'text', class: 'qe-edit-input', value: text, maxlength: String(MAX_LENGTH), 'aria-label': 'New wording for: ' + text });
      function cancel() { open.words.discard(); shut(); after = focusOn('.qe-edit', index); draw(); }
      function submit() {
        var problem = wordingError(field.value);
        if (problem) { tell(problem, true); field.focus(); return; }
        if (tidy(field.value) === text) { cancel(); return; }
        save([rewordChange(q, field.value)], focusOn('.qe-edit', index), { from: 'edit', fallback: rewordFallback(q, field.value) });
      }
      field.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') { event.preventDefault(); submit(); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!open.words.changed()) cancel(); } // Esc throws no new words away
      });
      open.field = field;
      open.node = h('li', { class: 'qe-row is-open' }, field,
        h('div', { class: 'qe-row-act' }, h('button', { type: 'button', class: 'btn tiny', text: 'Save', onclick: submit }),
          h('button', { type: 'button', class: 'btn tiny ghost', text: 'Cancel', onclick: cancel })),
        h('small', { class: 'qe-hint', text: 'New wording starts fresh in reports.' }));
      open.words = CB.addBox.guard(open.node, editKey(q));
      if (!open.quiet) after = after || function () { field.focus(); field.select(); };
    }
    function row(q, index, tracked) {
      var text = wording(q), isOpen = open && open.id === q.prompt_id;
      if (isOpen && open.mode === 'edit') {
        // The same row on every draw: a failed save, or a save elsewhere in this card, leaves its words alone.
        if (!open.node) editRow(q, index);
        open.node.querySelectorAll('button, input').forEach(function (el) { el.disabled = false; });
        return open.node;
      }
      if (isOpen && open.mode === 'remove') {
        var keep = h('button', { type: 'button', class: 'btn tiny ghost', text: 'Keep', onclick: function () { shut(); after = focusOn('.qe-remove', index); draw(); } });
        after = after || function () { keep.focus(); };
        return h('li', { class: 'qe-row is-open' }, h('span', { class: 'qe-text', text: text }),
          h('div', { class: 'qe-row-act', role: 'group', 'aria-label': 'Remove this question?' }, h('span', { class: 'qe-ask', text: 'Remove?' }),
            h('button', { type: 'button', class: 'btn tiny qe-yes', text: 'Remove', 'aria-label': 'Yes, remove: ' + text,
              onclick: function () { save([{ remove: [q.prompt_id] }], focusOn('.qe-remove', index)); } }), keep),
          h('small', { class: 'qe-hint', text: 'The next check leaves it out. Older results stay as they were.' }));
      }
      return h('li', { class: 'qe-row' }, h('span', { class: 'qe-text', text: text }),
        h('div', { class: 'qe-row-act' },
          iconButton('edit', 'qe-edit', 'Edit question: ' + text, function () { openRow(q, 'edit'); }),
          // The service keeps at least one question, so the last one can be reworded but not removed.
          tracked.length > 1 ? iconButton('x', 'qe-remove', 'Remove question: ' + text, function () { openRow(q, 'remove'); }) : null));
    }
    // The question that was being reworded is not on the list any more: its words move to the box above.
    function rescue() {
      if (!open || (state.questions || []).some(function (q) { return q.prompt_id === open.id; })) return;
      if (open.mode === 'edit' && open.words.changed()) {
        boxes.take(open.field.value); open.words.saved();
        tell('That question was removed somewhere else. Your wording is in the box above.', true);
        after = function () { boxes.focus('one'); };
      }
      shut();
    }
    function draw() {
      rescue();
      var tracked = state.questions || [], ideas = offers(state, opts.ideas), full = tracked.length >= MAX, draft = unsaved(state), used = savedCount(state);
      var counter = h('span', { class: 'qe-count' + (full ? ' is-full' : ''), 'aria-label': used > MAX ? countText(used) : countText(used) + ' questions used', text: countText(used) });
      top.replaceChildren(h('div', {}, h('h3', { text: 'Tracked questions' }), h('p', { class: 'sub', text: 'Asked in every AI check.' })), counter);
      boxes.draw();
      var parts = [];
      if (draft) parts.push(h('div', { class: 'qe-draft' }, h('p', { text: 'Suggested from your website. Not saved yet.' }),
        h('button', { type: 'button', class: 'btn small qe-keep', text: tracked.length === 1 ? 'Save this question' : 'Save these ' + tracked.length,
          onclick: function () { save([keepChange(state)], focusOn('.qe-new')); } })));
      parts.push(tracked.length ? h('ul', { class: 'qe-list', 'aria-label': draft ? 'Questions not saved yet' : 'Tracked questions' }, tracked.map(function (q, i) { return row(q, i, tracked); }))
        : h('p', { class: 'qe-empty', text: 'No questions yet. Add your first one above.' }));
      if (ideas.length) parts.push(h('div', { class: 'qe-ideas' }, h('h4', { text: 'Suggested' }),
        h('ul', { class: 'qe-idea-list', 'aria-label': 'Suggested questions' }, ideas.map(function (q, i) {
          return h('li', {}, h('button', { type: 'button', class: 'chip-btn qe-idea', disabled: full, title: q.reason || null, 'aria-label': 'Add question: ' + q.prompt,
            onclick: function () { save([{ add: [{ prompt: q.prompt, type: q.type, topic: q.topic }] }], focusOn('.qe-idea', i)); } }, CB.icon('plus', 'ic'), h('span', { text: q.prompt })));
        }))));
      rest.replaceChildren.apply(rest, parts);
      var next = after; after = null;
      if (next && root.isConnected) next();
    }
    draw();
    // A question that was being reworded on an earlier visit is open again, with its words.
    if (CB.typed) CB.typed.ready().then(function () {
      var q = open || busy ? null : (state.questions || []).filter(function (q) { return CB.typed.kept(editKey(q)); })[0];
      if (q) { open = { id: q.prompt_id, mode: 'edit', quiet: true }; draw(); }
      if (q && !CB.typed.kept(editKey(q))) { shut(); draw(); } // its words are saved already
    });
    return root;
  }

  // Reads the saved list, then shows the card. Used where the page has no setup state of its own.
  function mount(slug, opts) {
    var h = CB.h, host = h('div', { class: 'qe-host' }), session = CB.sessionId ? CB.sessionId() : null;
    function load() {
      host.replaceChildren(h('section', { class: (opts && opts.cls || 'card') + ' qe', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Loading your questions…' })));
      CB.work(slug, 'onboarding_get', {}).then(function (state) {
        if (!host.isConnected || (CB.sessionId && session !== CB.sessionId())) return;
        if (opts && opts.onLoad) opts.onLoad(state);
        host.replaceChildren(card(Object.assign({}, opts, { slug: slug, state: state })));
      }, function (error) {
        if (!host.isConnected) return;
        host.replaceChildren(h('section', { class: (opts && opts.cls || 'card') + ' qe', role: 'alert' }, h('p', { class: 'muted', text: error.message || 'Your questions could not be read.' }),
          h('button', { type: 'button', class: 'btn small ghost', text: 'Try again', onclick: load })));
      });
    }
    // The host is attached by the caller right after this returns, so the first read starts on the next tick.
    Promise.resolve().then(load);
    return host;
  }

  CB.questionsEditor = { card: card, mount: mount, MAX: MAX, PER_SAVE: PER_SAVE, tidy: tidy, wordingError: wordingError, room: room, countText: countText, shownText: shownText, offers: offers, unsaved: unsaved, savedCount: savedCount, keepChange: keepChange,
    parseLines: parseLines, linesSummary: linesSummary, chunks: chunks, rewordChange: rewordChange, rewordFallback: rewordFallback,
    staleList: staleList, rewordUnsupported: rewordUnsupported, practise: practise };
})();
