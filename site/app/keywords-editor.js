/* The keyword editor on Google › Keywords: the searches the project wants to show up for.
   Add one, paste several, remove, or accept a suggested one. Saved with onboarding_save (step terms, manage),
   which works at any setup step and never changes the tracked questions.
   In the sample nothing is saved: the list changes on screen only and the card says so. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB;
  // The service's own limits (connector/work_onboarding.py): 20 chosen terms. Research jobs skip terms over 100 characters.
  var MAX = 20, MIN_LENGTH = 2, MAX_LENGTH = 100, MAX_IDEAS = 12;

  /* ---------- plain rules, no page needed ---------- */
  function tidy(text) { return String(text == null ? '' : text).split(/\s+/).filter(Boolean).join(' '); }
  function same(a, b) { return String(a).toLowerCase() === String(b).toLowerCase(); }
  // The chosen keywords, each once. A project that never saved keywords starts from its question topics:
  // only the first 20 are shown, and those are what the first save keeps.
  function tracked(state) {
    var seen = new Set();
    return ((state && state.terms) || []).filter(function (row) {
      var key = String(row.term || '').toLowerCase();
      if (!row.selected || !key || seen.has(key)) return false;
      seen.add(key); return true;
    }).slice(0, MAX);
  }
  function termError(text) {
    var clean = tidy(text);
    if (clean.length < MIN_LENGTH) return 'Write a keyword of at least ' + MIN_LENGTH + ' characters.';
    if (clean.length > MAX_LENGTH) return 'Keep the keyword under ' + MAX_LENGTH + ' characters.';
    return null;
  }
  function room(state) { return Math.max(0, MAX - tracked(state).length); }
  // Terms the service found and the person has not picked. With an AI review, only the recommended ones.
  function ideas(state) {
    var rows = (state && state.terms) || [], reviewed = rows.some(function (row) { return row.ai_checked; });
    return rows.filter(function (row) { return !row.selected && row.source !== 'user' && (reviewed ? row.recommended : true); }).slice(0, MAX_IDEAS);
  }
  // Pasted lines sorted into what can be added and what is left out, and why.
  function parseLines(text, state) {
    var seen = new Set(tracked(state).map(function (row) { return row.term.toLowerCase(); }));
    var left = room(state), out = { add: [], known: 0, invalid: 0, over: 0 };
    String(text || '').split(/[\n,]/).map(tidy).filter(Boolean).forEach(function (line) {
      if (termError(line)) { out.invalid++; return; }
      if (seen.has(line.toLowerCase())) { out.known++; return; }
      seen.add(line.toLowerCase());
      if (out.add.length >= left) { out.over++; return; }
      out.add.push(line);
    });
    return out;
  }
  function linesSummary(parsed) {
    var parts = [parsed.add.length + ' to add'];
    if (parsed.known) parts.push(parsed.known + ' already listed');
    if (parsed.invalid) parts.push(parsed.invalid + ' too short or long');
    if (parsed.over) parts.push(parsed.over + ' over the limit');
    return parts.join(' · ');
  }
  // What the service is asked to save: the full list of chosen keywords. A keyword the person typed is taken off
  // the list when removed; a found one only loses its tick, so it shows under Suggested again.
  function change(state, edit) {
    var add = (edit.add || []).map(tidy), gone = edit.remove == null ? null : edit.remove;
    var keep = tracked(state).filter(function (row) { return gone == null || !same(row.term, gone); }).map(function (row) { return row.term; });
    var data = { step: 'terms', manage: true, terms: keep.concat(add.filter(function (term) { return !keep.some(function (k) { return same(k, term); }); })) };
    var row = gone == null ? null : ((state && state.terms) || []).find(function (r) { return same(r.term, gone); });
    if (row && row.source === 'user') data.remove = [row.term];
    return data;
  }
  // The sample: the same change applied to a copy. Nothing is sent anywhere.
  function practise(state, data) {
    var picked = data.terms.map(function (t) { return t.toLowerCase(); }), gone = (data.remove || []).map(function (t) { return t.toLowerCase(); });
    var rows = ((state && state.terms) || []).slice();
    data.terms.forEach(function (term) { if (!rows.some(function (r) { return same(r.term, term); })) rows.push({ term: term, source: 'user', selected: true }); });
    return Object.assign({}, state, { terms: rows.filter(function (r) { return gone.indexOf(r.term.toLowerCase()) < 0; })
      .map(function (r) { return Object.assign({}, r, { selected: picked.indexOf(r.term.toLowerCase()) >= 0 }); }) });
  }
  function staleList(error) { return /revision has changed/i.test(String((error && (error.raw || error.message)) || '')); }

  /* ---------- the card ---------- */
  // opts: slug, state (from onboarding_get), onState(state) after every change, cls (card classes).
  function card(opts) {
    var h = CB.h, slug = opts.slug, state = opts.state, busy = false, bulkOpen = false, after = null;
    var root = h('section', { class: (opts.cls || 'card') + ' qe ke', 'aria-label': 'Keywords' });
    var note = h('p', { class: 'qe-note', role: 'status' });
    function tell(text, bad) { note.textContent = text || ''; note.classList.toggle('bad', !!bad); }
    function focusOn(selector, index) {
      return function () {
        var nodes = root.querySelectorAll(selector), node = nodes[Math.min(index || 0, nodes.length - 1)] || root.querySelector('.qe-new');
        if (node) node.focus();
      };
    }
    // Every change goes through here: one save at a time, the fresh list drawn after it, plain words on failure.
    async function save(edit, done) {
      if (busy) return;
      busy = true; root.setAttribute('aria-busy', 'true'); tell('Saving…');
      root.querySelectorAll('button, input, textarea').forEach(function (el) { el.disabled = true; });
      var message = '', bad = false, data = change(state, edit);
      try {
        state = CB.demo ? practise(state, data) : await CB.work(slug, 'onboarding_save', Object.assign({ revision: state.revision }, data));
        if (opts.onState) opts.onState(state);
        bulkOpen = false; after = done || null;
        message = CB.demo ? 'Practice only. Sign in to save.' : 'Saved';
      } catch (error) {
        bad = true; message = error.message || 'Could not save. Try again.';
        if (!CB.demo && staleList(error)) {
          // Someone changed the setup in another tab or from an assistant: show the saved list and ask again.
          try {
            state = await CB.work(slug, 'onboarding_get', {});
            if (opts.onState) opts.onState(state);
            message = 'This list changed somewhere else. It is up to date now. Try again.';
          } catch (_) { message = 'This list changed somewhere else. Reload the page and try again.'; }
        }
      }
      busy = false; root.removeAttribute('aria-busy');
      draw(); tell(message, bad);
    }
    function row(item, index, list) {
      var label = 'Remove keyword: ' + item.term;
      // The service keeps at least one keyword, so the last one stays.
      return h('li', { class: 'qe-row' }, h('span', { class: 'qe-text', text: item.term }),
        list.length > 1 ? h('div', { class: 'qe-row-act' }, h('button', { type: 'button', class: 'icon-btn qe-remove', 'aria-label': label, title: 'Remove',
          onclick: function () { save({ remove: item.term }, focusOn('.qe-remove', index)); } }, CB.icon('x', 'ic'))) : null);
    }
    function addOne(full) {
      var field = h('input', { type: 'text', class: 'qe-new', maxlength: String(MAX_LENGTH), placeholder: full ? 'List is full' : 'Add a keyword', 'aria-label': 'New keyword', disabled: full });
      var add = h('button', { type: 'button', class: 'btn small', text: 'Add', 'aria-label': 'Add keyword', disabled: full });
      var submit = function () {
        var problem = termError(field.value);
        if (problem) { tell(problem, true); field.focus(); return; }
        if (tracked(state).some(function (r) { return same(r.term, tidy(field.value)); })) { tell('That keyword is already on the list.', true); field.focus(); return; }
        save({ add: [field.value] }, focusOn('.qe-new'));
      };
      add.addEventListener('click', submit);
      field.addEventListener('keydown', function (event) { if (event.key === 'Enter') { event.preventDefault(); submit(); } });
      var several = h('button', { type: 'button', class: 'btn small ghost qe-several', text: 'Paste several', 'aria-expanded': String(bulkOpen), disabled: full,
        onclick: function () { bulkOpen = !bulkOpen; after = bulkOpen ? focusOn('.qe-bulk textarea') : focusOn('.qe-several'); draw(); } });
      return h('div', { class: 'question-add qe-add' }, field, add, several);
    }
    function bulk() {
      var area = h('textarea', { rows: '4', 'aria-label': 'Keywords, one per line', placeholder: 'One keyword per line' });
      var count = h('small', { class: 'qe-hint', 'aria-live': 'polite' });
      var add = h('button', { type: 'button', class: 'btn small', text: 'Add all', disabled: true });
      function read() {
        var parsed = parseLines(area.value, state);
        count.textContent = area.value.trim() ? linesSummary(parsed) : 'Up to ' + room(state) + ' more.';
        add.disabled = !parsed.add.length; add.textContent = parsed.add.length ? 'Add ' + parsed.add.length : 'Add all';
        return parsed;
      }
      area.addEventListener('input', read);
      add.addEventListener('click', function () { var parsed = read(); if (parsed.add.length) save({ add: parsed.add }, focusOn('.qe-new')); });
      read();
      return h('div', { class: 'qe-bulk' }, area, h('div', { class: 'qe-bulk-foot' }, count, add));
    }
    function draw() {
      var list = tracked(state), found = ideas(state), full = list.length >= MAX;
      var counter = h('span', { class: 'qe-count' + (full ? ' is-full' : ''), 'aria-label': list.length + ' of ' + MAX + ' keywords used', text: list.length + ' of ' + MAX });
      var parts = [h('div', { class: 'card-top qe-top' }, h('div', {}, h('h3', { text: 'Keywords' }),
        h('p', { class: 'sub', text: 'Searches you want to show up for.' })), counter), addOne(full)];
      if (bulkOpen && !full) parts.push(bulk());
      parts.push(note);
      parts.push(list.length ? h('ul', { class: 'qe-list', 'aria-label': 'Keywords' }, list.map(row))
        : h('p', { class: 'qe-empty', text: 'No keywords yet. Add your first one above.' }));
      if (found.length) parts.push(h('div', { class: 'qe-ideas' }, h('h4', { text: 'Suggested' }),
        h('ul', { class: 'qe-idea-list', 'aria-label': 'Suggested keywords' }, found.map(function (item, i) {
          return h('li', {}, h('button', { type: 'button', class: 'chip-btn qe-idea', disabled: full, title: item.reason || null, 'aria-label': 'Add keyword: ' + item.term,
            onclick: function () { save({ add: [item.term] }, focusOn('.qe-idea', i)); } }, CB.icon('plus', 'ic'), h('span', { text: item.term })));
        }))));
      root.replaceChildren.apply(root, parts);
      var next = after; after = null;
      if (next && root.isConnected) next();
    }
    tell('');
    draw();
    return root;
  }

  // Reads the saved setup, then shows the card.
  function mount(slug, opts) {
    var h = CB.h, host = h('div', { class: 'qe-host' }), session = CB.sessionId ? CB.sessionId() : null;
    function load() {
      host.replaceChildren(h('section', { class: (opts && opts.cls || 'card') + ' qe', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Loading your keywords…' })));
      CB.work(slug, 'onboarding_get', {}).then(function (state) {
        if (!host.isConnected || (CB.sessionId && session !== CB.sessionId())) return;
        // The sample's list is shared with other pages: practice works on a copy.
        host.replaceChildren(card(Object.assign({}, opts, { slug: slug, state: CB.demo ? JSON.parse(JSON.stringify(state)) : state })));
      }, function (error) {
        if (!host.isConnected) return;
        host.replaceChildren(h('section', { class: (opts && opts.cls || 'card') + ' qe', role: 'alert' }, h('p', { class: 'muted', text: error.message || 'Your keywords could not be read.' }),
          h('button', { type: 'button', class: 'btn small ghost', text: 'Try again', onclick: load })));
      });
    }
    // The host is attached by the caller right after this returns, so the first read starts on the next tick.
    Promise.resolve().then(load);
    return host;
  }

  CB.keywordsEditor = { card: card, mount: mount, MAX: MAX, tidy: tidy, termError: termError, tracked: tracked, room: room, ideas: ideas,
    parseLines: parseLines, linesSummary: linesSummary, change: change, practise: practise, staleList: staleList };
})();
