/* The list of competitors a project keeps, on the Competitors page (page-competitors.js): who you compete with and their
   websites. Add, rename, pause or remove competitors in place.
   Reads onboarding_get (competitor list) and research_get (traffic estimates); saves through onboarding_save.
   In the sample nothing is saved: the list changes on screen only and the card says so.
   Text is always set with textContent. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  // The service's own limits (connector/work_onboarding.py): 20 tracked competitors, names up to 160 characters.
  var MAX = 20, MAX_NAME = 160;

  /* ---------- plain rules, no page needed ---------- */
  function tidy(text) { return String(text == null ? '' : text).split(/\s+/).filter(Boolean).join(' '); }
  function same(a, b) { return String(a).toLowerCase() === String(b).toLowerCase(); }
  function cleanSite(text) { return String(text || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''); }
  function trackedNames(rows) { return rows.filter(function (r) { return r.selected; }).map(function (r) { return r.name; }); }
  // What is wrong with a typed name or website, in plain words. `self` is the row being renamed.
  function nameError(name, rows, self) {
    var clean = tidy(name);
    if (clean.length < 2) return 'Write the competitor’s name.';
    if (clean.length > MAX_NAME) return 'Keep the name under ' + MAX_NAME + ' characters.';
    if (rows.some(function (r) { return !(self && same(r.name, self.name)) && same(r.name, clean); })) return clean + ' is already on the list.';
    return null;
  }
  function siteError(site) {
    var clean = cleanSite(site);
    return clean && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(clean) ? 'Write the website like example.com, or leave it empty.' : null;
  }
  // What the service is asked to save for each action. Only the parts that change are sent.
  function addChange(rows, name, site) {
    var data = { competitors: trackedNames(rows).concat([tidy(name)]) }, clean = cleanSite(site);
    if (clean) { data.competitor_domains = {}; data.competitor_domains[tidy(name)] = clean; }
    return data;
  }
  function editChange(row, name, site) {
    var data = {}, fresh = tidy(name), clean = cleanSite(site);
    if (fresh !== row.name) { data.rename = {}; data.rename[row.name] = fresh; }
    if (clean !== domainOf(row)) { data.competitor_domains = {}; data.competitor_domains[fresh] = clean; }
    return Object.keys(data).length ? data : null;
  }
  function pauseChange(rows, row, on) {
    return { competitors: rows.filter(function (r) { return same(r.name, row.name) ? on : r.selected; }).map(function (r) { return r.name; }) };
  }
  // The sample: the same change applied to a copy, in the order the service uses. Nothing is sent anywhere.
  function practise(state, data) {
    var rows = ((state && state.competitors) || []).map(function (r) { return Object.assign({}, r); });
    Object.keys(data.rename || {}).forEach(function (old) { rows.forEach(function (r) { if (same(r.name, old)) r.name = data.rename[old]; }); });
    if (data.competitors) {
      data.competitors.forEach(function (name) { if (!rows.some(function (r) { return same(r.name, name); })) rows.push({ name: name, source: 'user', domain: '' }); });
      rows.forEach(function (r) { r.selected = data.competitors.some(function (name) { return same(name, r.name); }); });
    }
    rows = rows.filter(function (r) { return !(data.remove || []).some(function (name) { return same(name, r.name); }); });
    Object.keys(data.competitor_domains || {}).forEach(function (name) { rows.forEach(function (r) { if (r.name === name) r.domain = data.competitor_domains[name]; }); });
    return Object.assign({}, state, { competitors: rows });
  }
  function staleList(error) { return /revision has changed/i.test(String((error && (error.raw || error.message)) || '')); }

  function domainOf(row) {
    var d = String(row.domain || '').trim();
    if (!d && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(row.name || '')) d = row.name;
    return d.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  }
  function sourceLabel(row) {
    if (row.source === 'user') return 'You added';
    if (row.source === 'project') return 'Saved';
    return '';   // where a tracked name came from says nothing about it
  }
  // Competitor rows from setup, with the names the project already tracks as a fallback.
  function rowsFrom(state, d) {
    var list = (state && state.competitors) || [];
    if (list.length) return list;
    return ((d.brand || {}).competitors || []).map(function (name) { return { name: name, selected: true, source: 'project' }; });
  }

  // The card with the list. Returns {node, add}: add() goes to the form that adds one.
  function mount(d, slug) {
    var P = CB.parts, traffic = {}, state = null, open = null, after = null, busy = false;
    var listCard = h('section', { class: 'p-card cx-list', 'aria-labelledby': 'cx-list-title' });
    var status = h('p', { class: 'cx-status p-text', role: 'status', 'aria-live': 'polite' });
    function tell(text, bad) { status.textContent = text || ''; status.className = 'cx-status ' + (bad ? 'p-error' : 'p-text'); }

    function find(name) { return rowsFrom(state, d).filter(function (r) { return same(r.name, name); })[0] || null; }
    // Whether the saved list already says what a change asked for: its answer was lost, but the save went through.
    function isSaved(data) {
      var tracked = trackedNames(rowsFrom(state, d)), sites = data.competitor_domains || {};
      return (!data.competitors || (data.competitors.length === tracked.length && data.competitors.every(function (name) { return tracked.some(function (t) { return same(t, name); }); }))) &&
        Object.keys(data.rename || {}).every(function (old) { return !!find(data.rename[old]); }) && !(data.remove || []).some(find) &&
        Object.keys(sites).every(function (name) { var row = find(name); return !!row && domainOf(row) === cleanSite(sites[name]); });
    }
    // One row at a time is open. Its words stay with typed.js when another row is opened, and come back with it.
    function shut() { if (open && open.words) open.words.stop(); open = null; }
    function openRow(row, mode) { shut(); open = { id: row.name, mode: mode }; redraw(); }
    // Every change goes through here: one save at a time, the fresh list drawn after it, plain words on failure.
    // from: where the words of this save were typed ('new' or 'edit'). They stay there until they are saved.
    function save(data, done, focus, from) {
      if (busy) return Promise.resolve(false);
      busy = true; listCard.setAttribute('aria-busy', 'true'); tell('Saving…');
      listCard.querySelectorAll('button, input').forEach(function (el) { el.disabled = true; });
      function saved() { return { message: CB.demo ? 'Practice only. Sign in to save.' : '', saved: true }; }
      var sent = CB.demo ? Promise.resolve().then(function () { return practise(state, data); })
        : CB.work(slug, 'onboarding_save', Object.assign({ revision: state.revision, step: 'competitors' }, data));
      return sent.then(function (next) {
        state = next;
        return saved();
      }, function (e) {
        var stale = staleList(e), failed = { message: e.message || 'Could not save competitors.', bad: true, saved: false };
        if (CB.demo || !(stale || CB.addBox.unsure(e))) return failed;
        // Changed in another tab or by an assistant, or the answer got lost: the saved list says what is true now.
        return CB.work(slug, 'onboarding_get', {}).then(function (fresh) {
          state = fresh;
          if (isSaved(data)) return saved();
          return Object.assign(failed, { message: stale ? 'This list changed somewhere else. It is up to date now.' : 'Citebase did not answer, so this was not saved.' });
        }, function () { return stale ? Object.assign(failed, { message: 'This list changed somewhere else. Reload the page and try again.' }) : failed; });
      }).then(function (result) {
        busy = false; listCard.removeAttribute('aria-busy');
        if (result.saved) {
          if (from === 'new') { form.name.value = form.site.value = ''; form.words.saved(); }
          if (from === 'edit' && open) open.words.saved();
          if (!open || open.mode !== 'edit' || from === 'edit') shut();
          after = focus || null;
          if (!CB.demo) { CB.refresh(); CB.toast(done || 'Competitors saved'); }
        } else {
          if (from) result.message += ' Your text is still here.';
          if (!/try again|reload the page/i.test(result.message)) result.message += ' Try again.';
          var field = from === 'new' ? form.name : from === 'edit' && open ? open.field : null;
          if (field) after = function () { field.focus(); };
        }
        tell(result.message, result.bad);
        drawList();
      });
    }
    // Focus for after the list is drawn again: a control in the row with this name, else the "add" name field.
    function focusRow(name, selector) {
      return function () {
        var row = Array.prototype.find.call(listCard.querySelectorAll('.cx-tile'), function (li) { return same(li.dataset.rival, name); });
        var node = (row && row.querySelector(selector)) || listCard.querySelector('.cx-add input');
        if (node) node.focus();
      };
    }
    function redraw(focus) { after = focus || null; tell(''); drawList(); }

    function editKey(name) { return slug + '/rivals/edit/' + name; }
    function editTile(row) {
      var name = h('input', { type: 'text', class: 'p-field', value: row.name, maxlength: String(MAX_NAME), 'aria-label': 'Name for ' + row.name });
      var site = h('input', { type: 'text', class: 'p-field', value: domainOf(row), maxlength: '253', inputmode: 'url', placeholder: 'website.com', 'aria-label': 'Website for ' + row.name });
      var back = focusRow(row.name, '.cx-edit-btn'), err = h('p', { class: 'p-error', role: 'alert' });
      function cancel() { open.words.discard(); shut(); redraw(back); }
      function submit(event) {
        if (event) event.preventDefault();
        var badName = nameError(name.value, rowsFrom(state, d), row), problem = badName || siteError(site.value);
        err.textContent = problem || '';
        if (problem) { (badName ? name : site).focus(); return; }
        var data = editChange(row, name.value, site.value);
        if (!data) { cancel(); return; }
        save(data, tidy(name.value) + ' saved', focusRow(tidy(name.value), '.cx-edit-btn'), 'edit');
      }
      var form = h('form', { class: 'cx-form cx-edit', 'aria-label': 'Edit ' + row.name }, name, site,
        h('div', { class: 'cx-actions' }, P.button('Save', null, { small: true, attrs: { type: 'submit' } }), P.button('Cancel', cancel, { small: true, look: 'text' })), err);
      form.addEventListener('submit', submit);
      form.addEventListener('keydown', function (event) { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!open.words.changed()) cancel(); } }); // Esc throws no new words away
      open.field = name; open.site = site;
      open.node = h('li', { class: 'p-row cx-tile is-open', 'data-rival': row.name }, form);
      open.words = CB.addBox.guard(form, editKey(row.name));
      if (!open.quiet) after = after || function () { name.focus(); name.select(); };
    }
    function removeTile(row, next) {
      var keep = P.button('Keep', function () { shut(); redraw(focusRow(row.name, '.cx-remove-btn')); }, { small: true });
      after = after || function () { keep.focus(); };
      return h('li', { class: 'p-row cx-tile is-open', 'data-rival': row.name }, h('div', { class: 'cx-row' }, h('div', { class: 'cx-name' }, h('h3', { class: 'p-title', text: 'Remove ' + row.name + '?' }), h('p', { class: 'p-note', text: 'Past results stay saved.' })),
        h('div', { class: 'cx-actions', role: 'group', 'aria-label': 'Remove ' + row.name + '?' },
          P.button('Remove', function () { save({ remove: [row.name] }, row.name + ' removed', focusRow(next || '', '.cx-remove-btn')); }, { small: true, look: 'danger', attrs: { 'aria-label': 'Yes, remove: ' + row.name } }), keep)));
    }
    function tile(row, next, full) {
      if (open && same(open.id, row.name)) {
        if (open.mode !== 'edit') return removeTile(row, next);
        // The same row on every draw: a failed save, or a save elsewhere in this card, leaves its words alone.
        if (!open.node) editTile(row);
        open.node.querySelectorAll('button, input').forEach(function (el) { el.disabled = false; });
        return open.node;
      }
      var domain = domainOf(row), est = traffic[domain] || traffic[String(row.name).toLowerCase()];
      var toggle = h('input', { type: 'checkbox', role: 'switch', 'aria-label': 'Track ' + row.name + ' in AI checks', disabled: !row.selected && full });
      toggle.checked = !!row.selected;
      toggle.addEventListener('change', function () {
        save(pauseChange(rowsFrom(state, d), row, toggle.checked), toggle.checked ? row.name + ' is tracked again' : row.name + ' paused', focusRow(row.name, 'input'));
      });
      var facts = [row.selected ? sourceLabel(row) : 'Paused, not looked for in AI checks', est && est.estimated_organic_traffic != null ? 'about ' + CB.num(est.estimated_organic_traffic) + ' visits a month from search' : null].filter(Boolean).join(' · ');
      return h('li', { class: 'p-row cx-tile', 'data-rival': row.name }, h('div', { class: 'cx-row' },
        h('div', { class: 'cx-name' }, h('h3', { class: 'p-title', text: row.name }), h('p', { class: 'p-note' }, domain ? h('a', { href: 'https://' + domain, target: '_blank', rel: 'noopener noreferrer', text: domain }) : 'No website saved', facts ? ' · ' + facts : ''),
          row.reason ? h('span', { class: 'sr-only', text: row.reason }) : null),
        h('div', { class: 'cx-actions' }, h('label', { class: 'p-check', title: !row.selected && full ? 'The list is full' : null }, toggle, h('span', { text: 'In AI checks' })),
          P.button('Edit', function () { openRow(row, 'edit'); }, { small: true, look: 'text', cls: 'cx-edit-btn', attrs: { 'aria-label': 'Edit competitor: ' + row.name } }),
          P.button('Remove', function () { openRow(row, 'remove'); }, { small: true, look: 'text', cls: 'cx-remove-btn', attrs: { 'aria-label': 'Remove competitor: ' + row.name } }))));
    }

    // The form to add one stays in the page while the list above it is drawn again, so what is typed in it is never lost.
    function addForm() {
      var name = h('input', { type: 'text', class: 'p-field', 'aria-label': 'Competitor name', maxlength: String(MAX_NAME) });
      var site = h('input', { type: 'text', class: 'p-field', placeholder: 'website.com (optional)', 'aria-label': 'Competitor website', maxlength: '253', inputmode: 'url' });
      var err = h('p', { class: 'p-error', role: 'alert' });
      var btn = P.button('Add competitor', null, { attrs: { type: 'submit' } });
      var el = h('form', { class: 'cx-form cx-add', 'aria-label': 'Add a competitor' }, name, site, btn, err), box = h('div', { class: 'cx-add-box' }, el);
      el.addEventListener('submit', function (event) {
        event.preventDefault(); err.textContent = '';
        var rows = rowsFrom(state, d), problem = nameError(name.value, rows) || siteError(site.value);
        if (problem) { err.textContent = problem; (nameError(name.value, rows) ? name : site).focus(); return; }
        save(addChange(rows, name.value, site.value), tidy(name.value) + ' added', focusRow('', '.cx-add input'), 'new');
      });
      return { box: box, name: name, site: site, words: CB.addBox.guard(box, slug + '/rivals/new'), draw: function (full) {
        // A full list locks empty fields only: words that wait there can still be read and copied.
        name.setAttribute('placeholder', full ? 'List is full' : 'Business name');
        CB.addBox.free(form.box);
        name.disabled = full && !name.value; site.disabled = full && !site.value; btn.disabled = full;
      } };
    }

    // The competitor that was being edited is not on the list any more: its words move to the form below.
    function rescue() {
      if (!open || find(open.id)) return;
      if (open.mode === 'edit' && open.words.changed()) {
        var name = open.field.value, empty = !form.name.value && !form.site.value;
        if (empty) {
          form.name.value = name; form.site.value = open.site.value;
          [form.name, form.site].forEach(function (field) { field.dispatchEvent(new Event('input', { bubbles: true })); });
          open.words.saved();
        }
        tell('That competitor was removed somewhere else' + (empty ? '. Your text is in the form below.' : ', so “' + name + '” was not saved.'), true);
        after = function () { form.name.focus(); };
      }
      shut();
    }
    function drawList() {
      rescue();
      var rows = rowsFrom(state, d), tracked = trackedNames(rows).length, full = tracked >= MAX;
      var sorted = rows.slice().sort(function (a, b) { return (b.selected ? 1 : 0) - (a.selected ? 1 : 0); });
      var grid = rows.length ? h('ul', { class: 'p-rows cx-grid', 'aria-label': 'Your competitors' }, sorted.map(function (r, i) { return tile(r, (sorted[i + 1] || sorted[i - 1] || {}).name, full); })) :
        h('div', { class: 'cx-name' }, h('h3', { class: 'p-title', text: 'No competitors yet' }),
          h('p', { class: 'p-text', text: (state && state.competitor_help) || 'Add the businesses your buyers compare you with. Citebase then checks how often AI names them, and how often it names you.' }));
      listCard.replaceChildren(
        h('div', { class: 'p-card-top' }, h('div', { class: 'p-card-words' }, h('h2', { class: 'p-title', id: 'cx-list-title', text: 'Your competitors' }),
          h('p', { class: 'p-note', 'aria-label': tracked + ' of ' + MAX + ' competitors tracked', text: 'Looked for in every AI check. ' + tracked + ' of ' + MAX + ' competitors tracked.' })),
          P.button('Get suggestions', CB.nav.href(slug, 'setup') + '?step=competitors&show=1', { look: 'text' })),
        h('div', { class: 'cx-body' }, grid, extra, form.box, status));
      form.draw(full);
      var next = after; after = null;
      if (next && listCard.isConnected) next();
    }

    var form = addForm(), extra = h('div', {});
    // The visits of each rival are an extra. When only they are missing, the list works and one line says so.
    function visits(research) {
      CB.clear(extra); CB.retry.forget(extra);
      ((research && research.competitors) || []).forEach(function (r) {
        if (r.domain) traffic[String(r.domain).toLowerCase().replace(/^www\./, '')] = r;
        if (r.name) traffic[String(r.name).toLowerCase()] = r;
      });
    }
    function unread(error) { CB.clear(extra).appendChild(CB.retry.note(error, 'the visits of your competitors', visitsAgain)); CB.retry.watch(extra, visitsAgain); }
    function visitsAgain() {
      return CB.work(slug, 'research_get', {}).then(function (research) { visits(research); if (!open && !busy) drawList(); }, unread);
    }
    CB.retry.load(listCard, { what: 'your competitors', ask: function () {
      return Promise.all([CB.work(slug, 'onboarding_get', {}), CB.work(slug, 'research_get', {}).catch(function (error) { return { error: error }; })]);
    }, draw: function (res) {
      // The sample's list is shared with other pages: practice works on a copy.
      state = CB.demo ? JSON.parse(JSON.stringify(res[0])) : res[0];
      if (res[1] && res[1].error) unread(res[1].error); else visits(res[1]);
      drawList();
      // A competitor that was being edited on an earlier visit is open again, with its words.
      if (CB.typed) CB.typed.ready().then(function () {
        var row = open || busy ? null : rowsFrom(state, d).filter(function (r) { return CB.typed.kept(editKey(r.name)); })[0];
        if (row) { open = { id: row.name, mode: 'edit', quiet: true }; drawList(); }
        if (row && !CB.typed.kept(editKey(row.name))) { shut(); drawList(); } // its words are saved already
      });
    } });
    return { node: listCard, add: function () { form.name.scrollIntoView({ block: 'center' }); form.name.focus({ preventScroll: true }); } };
  }

  CB.competitorsUI = { mount: mount, MAX: MAX, tidy: tidy, cleanSite: cleanSite, nameError: nameError, siteError: siteError,
    addChange: addChange, editChange: editChange, pauseChange: pauseChange, practise: practise, staleList: staleList };
})();
