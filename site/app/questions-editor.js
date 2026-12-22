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
    var h = CB.h, slug = opts.slug, state = opts.state, busy = false, open = null, bulkOpen = false, after = null;
    var root = h('section', { class: (opts.cls || 'card') + ' qe', 'aria-label': 'Tracked questions' });
    var note = h('p', { class: 'qe-note', role: 'status' });
    function tell(text, bad) { note.textContent = text || ''; note.classList.toggle('bad', !!bad); }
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
    // Every change goes through here: one save at a time, the fresh list drawn after it, plain words on failure.
    async function save(changes, done, fallback) {
      if (busy) return;
      busy = true; root.setAttribute('aria-busy', 'true'); tell('Saving…');
      root.querySelectorAll('button, input, textarea').forEach(function (el) { el.disabled = true; });
      var message = '', bad = false;
      try {
        for (var i = 0; i < changes.length; i++) {
          try { state = await send(changes[i]); }
          catch (error) {
            if (!(fallback && rewordUnsupported(error))) throw error;
            state = await send(fallback);
          }
          if (opts.onState) opts.onState(state);
        }
        open = null; bulkOpen = false; after = done || null;
        message = CB.demo ? 'Practice only. Sign in to save.' : 'Saved';
      } catch (error) {
        bad = true; message = error.message || 'Could not save. Try again.';
        if (!CB.demo && staleList(error)) {
          // Someone changed the list in another tab or from an assistant: show the saved list and ask again.
          try {
            state = await CB.work(slug, 'onboarding_get', {});
            if (opts.onState) opts.onState(state);
            open = null; message = 'This list changed somewhere else. It is up to date now. Try again.';
          } catch (_) { message = 'This list changed somewhere else. Reload the page and try again.'; }
        }
      }
      busy = false; root.removeAttribute('aria-busy');
      draw(); tell(message, bad);
    }
    function row(q, index, tracked) {
      var text = wording(q), isOpen = open && open.id === q.prompt_id;
      if (isOpen && open.mode === 'edit') {
        var field = h('input', { type: 'text', class: 'qe-edit-input', value: open.draft == null ? text : open.draft, maxlength: String(MAX_LENGTH), 'aria-label': 'New wording for: ' + text });
        var submit = function () {
          var problem = wordingError(field.value);
          if (problem) { tell(problem, true); field.focus(); return; }
          if (tidy(field.value) === text) { open = null; after = focusOn('.qe-edit', index); draw(); return; }
          save([rewordChange(q, field.value)], focusOn('.qe-edit', index), rewordFallback(q, field.value));
        };
        var cancel = function () { open = null; after = focusOn('.qe-edit', index); draw(); };
        // A failed save draws the card again; what was typed stays in the field.
        field.addEventListener('input', function () { open.draft = field.value; });
        field.addEventListener('keydown', function (event) {
          if (event.key === 'Enter') { event.preventDefault(); submit(); }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
        });
        after = after || function () { field.focus(); field.select(); };
        return h('li', { class: 'qe-row is-open' }, field,
          h('div', { class: 'qe-row-act' }, h('button', { type: 'button', class: 'btn tiny', text: 'Save', onclick: submit }),
            h('button', { type: 'button', class: 'btn tiny ghost', text: 'Cancel', onclick: cancel })),
          h('small', { class: 'qe-hint', text: 'New wording starts fresh in reports.' }));
      }
      if (isOpen && open.mode === 'remove') {
        var keep = h('button', { type: 'button', class: 'btn tiny ghost', text: 'Keep', onclick: function () { open = null; after = focusOn('.qe-remove', index); draw(); } });
        after = after || function () { keep.focus(); };
        return h('li', { class: 'qe-row is-open' }, h('span', { class: 'qe-text', text: text }),
          h('div', { class: 'qe-row-act', role: 'group', 'aria-label': 'Remove this question?' }, h('span', { class: 'qe-ask', text: 'Remove?' }),
            h('button', { type: 'button', class: 'btn tiny qe-yes', text: 'Remove', 'aria-label': 'Yes, remove: ' + text,
              onclick: function () { save([{ remove: [q.prompt_id] }], focusOn('.qe-remove', index)); } }), keep),
          h('small', { class: 'qe-hint', text: 'Its past answers leave your reports.' }));
      }
      return h('li', { class: 'qe-row' }, h('span', { class: 'qe-text', text: text }),
        h('div', { class: 'qe-row-act' },
          iconButton('edit', 'qe-edit', 'Edit question: ' + text, function () { open = { id: q.prompt_id, mode: 'edit' }; after = null; draw(); }),
          // The service keeps at least one question, so the last one can be reworded but not removed.
          tracked.length > 1 ? iconButton('x', 'qe-remove', 'Remove question: ' + text, function () { open = { id: q.prompt_id, mode: 'remove' }; after = null; draw(); }) : null));
    }
    function addOne(full) {
      var field = h('input', { type: 'text', class: 'qe-new', maxlength: String(MAX_LENGTH), placeholder: full ? 'List is full' : 'Add a question buyers ask AI', 'aria-label': 'New question', disabled: full });
      var add = h('button', { type: 'button', class: 'btn small', text: 'Add', 'aria-label': 'Add question', disabled: full });
      var submit = function () {
        var problem = wordingError(field.value);
        if (problem) { tell(problem, true); field.focus(); return; }
        if ((state.questions || []).some(function (q) { return wording(q).toLowerCase() === tidy(field.value).toLowerCase(); })) {
          tell('That question is already on the list.', true); field.focus(); return;
        }
        save([{ add: [tidy(field.value)] }], focusOn('.qe-new'));
      };
      add.addEventListener('click', submit);
      field.addEventListener('keydown', function (event) { if (event.key === 'Enter') { event.preventDefault(); submit(); } });
      var several = h('button', { type: 'button', class: 'btn small ghost qe-several', text: 'Paste several', 'aria-expanded': String(bulkOpen), disabled: full,
        onclick: function () { bulkOpen = !bulkOpen; after = bulkOpen ? focusOn('.qe-bulk textarea') : focusOn('.qe-several'); draw(); } });
      return h('div', { class: 'question-add qe-add' }, field, add, several);
    }
    function bulk(tracked) {
      var area = h('textarea', { rows: '4', 'aria-label': 'Questions, one per line', placeholder: 'One question per line' });
      var count = h('small', { class: 'qe-hint', 'aria-live': 'polite' });
      var add = h('button', { type: 'button', class: 'btn small', text: 'Add all', disabled: true });
      function read() {
        var parsed = parseLines(area.value, tracked);
        count.textContent = area.value.trim() ? linesSummary(parsed) : 'Up to ' + room(tracked) + ' more.';
        add.disabled = !parsed.add.length; add.textContent = parsed.add.length ? 'Add ' + parsed.add.length : 'Add all';
        return parsed;
      }
      area.addEventListener('input', read);
      add.addEventListener('click', function () {
        var parsed = read();
        if (parsed.add.length) save(chunks(parsed.add, PER_SAVE).map(function (part) { return { add: part }; }), focusOn('.qe-new'));
      });
      read();
      return h('div', { class: 'qe-bulk' }, area, h('div', { class: 'qe-bulk-foot' }, count, add));
    }
    function draw() {
      var tracked = state.questions || [], ideas = offers(state, opts.ideas), full = tracked.length >= MAX, draft = unsaved(state), used = savedCount(state);
      var counter = h('span', { class: 'qe-count' + (full ? ' is-full' : ''), 'aria-label': used + ' of ' + MAX + ' questions used', text: used + ' of ' + MAX });
      var parts = [h('div', { class: 'card-top qe-top' }, h('div', {}, h('h3', { text: 'Tracked questions' }),
        h('p', { class: 'sub', text: 'Asked in every AI check.' })), counter), addOne(full)];
      if (bulkOpen && !full) parts.push(bulk(tracked));
      parts.push(note);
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
      root.replaceChildren.apply(root, parts);
      var next = after; after = null;
      if (next && root.isConnected) next();
    }
    tell('');
    draw();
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

  CB.questionsEditor = { card: card, mount: mount, MAX: MAX, PER_SAVE: PER_SAVE, tidy: tidy, wordingError: wordingError, room: room, offers: offers, unsaved: unsaved, savedCount: savedCount, keepChange: keepChange,
    parseLines: parseLines, linesSummary: linesSummary, chunks: chunks, rewordChange: rewordChange, rewordFallback: rewordFallback,
    staleList: staleList, rewordUnsupported: rewordUnsupported, practise: practise };
})();
