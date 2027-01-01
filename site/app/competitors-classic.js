/* Competitors drawn the way it was in 0.5.22: four tiles, the three setup steps, your list with a bar per rival against
   your own share, "You vs rivals" and the sites AI cites for rivals and not for you. ctx comes from app.js (classic()).
   The rules of the list (what a save sends, what is wrong with a typed name) are those of competitors.js; saving, a lost
   answer and a list changed elsewhere work as in its mount(). What 0.5.23 added is kept: the true reason when the last
   AI check found nobody to compare you with (answers-models.js) and the link from a listed site to its to-do
   (cited-sources.js). In the sample nothing is saved. Text is always set with textContent. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, U = CB.competitorsUI;
  function J() { return CB.journey; }
  var MAX = U.MAX, MAX_NAME = 160;   // names up to 160 characters (connector/work_onboarding.py)
  var tidy = U.tidy, cleanSite = U.cleanSite, nameError = U.nameError, siteError = U.siteError, addChange = U.addChange,
    editChange = U.editChange, pauseChange = U.pauseChange, practise = U.practise, staleList = U.staleList;

  function same(a, b) { return String(a).toLowerCase() === String(b).toLowerCase(); }
  function trackedNames(rows) { return rows.filter(function (r) { return r.selected; }).map(function (r) { return r.name; }); }
  function domainOf(row) {
    var d = String(row.domain || '').trim();
    if (!d && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(row.name || '')) d = row.name;
    return d.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  }
  function sourceLabel(row) {
    if (row.source === 'user') return 'You added';
    if (row.source === 'project') return 'Saved';
    return 'Suggested';
  }
  // The hint is a hover tip and stays for screen readers; it shows on screen only when the box needs the person to act (loud).
  function stat(label, value, hint, tone, loud) {
    return h('div', { class: 'cx-stat' + (tone ? ' is-' + tone : ''), title: hint && !loud ? hint : null }, h('span', { class: 'cx-k', text: label }),
      h('b', { class: 'cx-v', text: value }), hint ? h('span', { class: loud ? 'cx-hint' : 'sr-only', text: hint }) : null);
  }
  // Competitor rows from setup, with the names the project already tracks as a fallback.
  function rowsFrom(state, d) {
    var list = (state && state.competitors) || [];
    if (list.length) return list;
    return ((d.brand || {}).competitors || []).map(function (name) { return { name: name, selected: true, source: 'project' }; });
  }

  function draw(body, d, slug, tools) {
    var share, you, rv, seen, traffic = {}, state = null, open = null, after = null, busy = false;
    // The AI numbers of this page: those of the filter row (slice.js), or none while they load. The list itself is the project's.
    function useNumbers(data) {
      seen = data; rv = data && data.rivals; share = {}; you = null;
      (rv && rv.brands || []).forEach(function (b) { if (b.you) you = b; else share[String(b.name).toLowerCase()] = b; });
    }
    useNumbers(d);
    var head = h('section', { class: 'cx-hero', 'aria-label': 'Competition at a glance' });
    var listCard = h('section', { class: 'card cx-list', 'aria-labelledby': 'cx-list-title' });
    var status = h('p', { class: 'cx-status qe-note', role: 'status', 'aria-live': 'polite' });
    function tell(text, bad) { status.textContent = text || ''; status.classList.toggle('bad', !!bad); }
    var aiBlock = h('div', { class: 'cx-ai' }), steps = h('ol', { class: 'cx-steps', 'aria-label': 'Competitor setup' });
    var row = (d.snapshots || []).length ? CB.slice.row(d, slug, function (choice) { reader.read(choice); }) : null;
    body.append.apply(body, [row && row.node, head, steps, listCard, aiBlock].filter(Boolean));

    function drawHero(rows) {
      var tracked = rows.filter(function (r) { return r.selected; });
      var rivals = (rv && rv.brands || []).filter(function (b) { return !b.you; }).sort(function (a, b) { return b.share - a.share; });
      var top = rivals[0], everCompared = (d.rivals && d.rivals.brands || []).some(function (b) { return !b.you; }), need = everCompared ? '' : 'Needs an AI check';
      // The count as every page of 0.5.23 writes it ("25+" for a full list).
      var sites = seen && seen.citation_gap && seen.citation_gap.sites, gap = sites ? sites.length : null, gapText = gap && CB.answersModels ? CB.answersModels.siteCount(seen).text : String(gap);
      var withSite = tracked.filter(function (r) { return domainOf(r); }).length;
      var stepList = [
        ['Add competitors', tracked.length ? tracked.length + ' tracked' : 'Who buyers compare you with', tracked.length > 0],
        ['Add their websites', tracked.length ? withSite + ' of ' + tracked.length + ' have a website' : 'Lets Citebase match citations', tracked.length > 0 && withSite === tracked.length],
        ['Compare in AI', everCompared ? 'Latest AI check compared you' : 'Run an AI check to compare', everCompared]];
      // Three dots joined by a line. Only the step you are on is named on screen; the others keep their words for screen readers and a hover tip.
      var firstOpen = stepList.findIndex(function (x) { return !x[2]; });
      steps.replaceChildren.apply(steps, stepList.map(function (x, i) {
        var now = i === firstOpen;
        var li = h('li', { class: 'cx-step' + (x[2] ? ' is-done' : now ? ' is-now' : ''), title: x[0] + ': ' + x[1] },
          h('span', { class: 'cx-step-dot', 'aria-hidden': 'true' }, x[2] ? J().icon('check', 'jr-icon sm') : String(i + 1)),
          h('span', { class: now ? 'cx-step-text' : 'sr-only' }, h('b', { text: x[0] }), h('span', { class: now ? 'cx-step-sub' : null, text: (now ? '' : '. ') + x[1] })),
          h('span', { class: 'jr-sr', text: x[2] ? ', done' : ', not done' }));
        if (now) li.setAttribute('aria-current', 'step');
        return li;
      }));
      if (head.childElementCount) head.classList.add('is-static');
      var trackedStat = stat('Competitors tracked', String(tracked.length), tracked.length ? 'Looked for in every AI check' : 'Add the rivals buyers compare you with', tracked.length ? '' : 'warn', !tracked.length);
      // Before the first comparison, one box says what an AI check fills in instead of three boxes saying "Needs an AI check".
      if (!you && !top && !everCompared) {
        var waiting = stat('AI comparison', 'Not run yet', 'One AI check fills in how often AI names you, your top rival and the sites that cite rivals but not you.', '', true);
        waiting.classList.add('is-wide');
        head.replaceChildren(trackedStat, waiting);
        return;
      }
      head.replaceChildren(trackedStat,
        stat('AI names you', you ? CB.pct(you.share) : '–', you ? 'Share of buying answers naming you' : need, '', !you),
        stat('Rival AI names most', top ? top.name : '–', top ? CB.pct(top.share) + ' of buying answers' : need, top && you && CB.compare.barWidth(top.share) !== CB.compare.barWidth(you.share) && top.share > you.share ? 'bad' : '', !top),
        stat('Sites citing rivals, not you', gap == null ? '–' : gapText, gap ? 'Your outreach list' : need, '', !gap));
    }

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
    function iconButton(icon, cls, label, run) {
      return h('button', { type: 'button', class: 'icon-btn ' + cls, 'aria-label': label, title: label.split(':')[0], onclick: run }, CB.icon(icon, 'ic'));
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

    // One thin bar for the rival, from 0 to 100. Your share is the marker line every row shares (--you on the list); the
    // chip says who leads. Two shares that read the same on screen are level.
    function lane(name, theirs, yours) {
      var ahead = CB.pct(theirs) !== CB.pct(yours) && theirs > yours, level = CB.pct(theirs) === CB.pct(yours);
      // The plain bar of the chart set (charts.js); the words for it stand on the lane around it.
      var track = CB.bar({ cls: 'cx-bar-track', fillTag: 'i', fillCls: 'cx-bar-fill ' + (ahead ? 'is-ahead' : 'is-them'), share: theirs, as: '--cx-w', hidden: false });
      var said = ahead ? 'AI names them more often' : level ? 'AI names you just as often' : 'AI names you more often';
      return [h('span', { class: 'cx-lane', role: 'img', 'aria-label': 'AI names ' + name + ' in ' + CB.pct(theirs) + ' of buying answers and you in ' + CB.pct(yours) },
          track, h('b', { class: 'cx-lane-v', text: CB.pct(theirs) })),
        h('span', { class: 'cx-lead ' + (ahead ? 'is-bad' : level ? 'is-level' : 'is-good'), title: said },
          h('span', { 'aria-hidden': 'true', class: 'cx-lead-i', text: ahead ? '▲' : level ? '=' : '✓' }),
          h('span', { 'aria-hidden': 'true', text: ahead ? 'They lead' : level ? 'Level' : 'You lead' }), h('span', { class: 'sr-only', text: said }))];
    }
    function compare(name) {
      var ai = share[String(name).toLowerCase()];
      return ai && you ? lane(name, ai.share, you.share) : h('span', { class: 'cx-lane-none' }, h('span', { class: ai ? null : 'sr-only', text: ai ? 'In ' + CB.pct(ai.share) : seen ? 'Not compared yet' : '' }));
    }
    // The line with your own share above the bars. It shows only when a listed rival has a bar to compare with.
    function youHead(rows) {
      return you && rows.some(function (r) { return !!share[String(r.name).toLowerCase()]; })
        ? h('li', { class: 'cx-you-head', 'aria-hidden': 'true' }, h('span', { class: 'cx-head-k', text: 'Named in AI answers' }), h('span', { class: 'cx-lane' }, h('span', { class: 'cx-bar-track cx-you-track' }, h('span', { class: 'cx-you-lab', text: 'You ' + CB.pct(you.share) })), h('b', { class: 'cx-lane-v' }))) : null;
    }
    // Other numbers on the same list: only the bars change, so a row that is being edited keeps its words and its focus.
    function redrawNumbers() {
      var rows = rowsFrom(state, d), grid = listCard.querySelector('.cx-grid');
      drawHero(rows);
      if (!grid) return;
      var oldHead = grid.querySelector('.cx-you-head'), newHead = youHead(rows);
      if (oldHead) oldHead.remove();
      if (newHead) grid.insertBefore(newHead, grid.firstChild);
      if (you) grid.style.setProperty('--you', String(Math.min(1, you.share)));
      grid.querySelectorAll('.cx-tile:not(.is-open)').forEach(function (li) {
        li.querySelectorAll(':scope > .cx-lane, :scope > .cx-lead, :scope > .cx-lane-none').forEach(function (old) { old.remove(); });
        [].concat(compare(li.dataset.rival)).forEach(function (part) { li.insertBefore(part, li.querySelector(':scope > .cx-act')); });
      });
    }
    function editKey(name) { return slug + '/rivals/edit/' + name; }
    function editTile(row) {
      var name = h('input', { type: 'text', class: 'cx-edit-name', value: row.name, maxlength: String(MAX_NAME), 'aria-label': 'Name for ' + row.name });
      var site = h('input', { type: 'text', class: 'cx-edit-site', value: domainOf(row), maxlength: '253', inputmode: 'url', placeholder: 'website.com', 'aria-label': 'Website for ' + row.name });
      var back = focusRow(row.name, '.cx-edit-btn'), err = h('p', { class: 'cx-err', role: 'alert' });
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
      var form = h('form', { class: 'cx-edit', 'aria-label': 'Edit ' + row.name }, name, site,
        h('button', { type: 'submit', class: 'btn tiny', text: 'Save' }), h('button', { type: 'button', class: 'btn tiny ghost', text: 'Cancel', onclick: cancel }), err);
      form.addEventListener('submit', submit);
      form.addEventListener('keydown', function (event) { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!open.words.changed()) cancel(); } }); // Esc throws no new words away
      open.field = name; open.site = site;
      open.node = h('li', { class: 'cx-tile is-open', 'data-rival': row.name }, J().badge(row.name), form);
      open.words = CB.addBox.guard(form, editKey(row.name));
      if (!open.quiet) after = after || function () { name.focus(); name.select(); };
    }
    function removeTile(row, next) {
      var keep = h('button', { type: 'button', class: 'btn tiny ghost', text: 'Keep', onclick: function () { shut(); redraw(focusRow(row.name, '.cx-remove-btn')); } });
      after = after || function () { keep.focus(); };
      return h('li', { class: 'cx-tile is-open', 'data-rival': row.name }, J().badge(row.name), h('div', { class: 'cx-name' }, h('h4', { text: row.name })),
        h('div', { class: 'cx-confirm', role: 'group', 'aria-label': 'Remove ' + row.name + '?' }, h('span', { class: 'qe-ask', text: 'Remove?' }),
          h('button', { type: 'button', class: 'btn tiny qe-yes', text: 'Remove', 'aria-label': 'Yes, remove: ' + row.name,
            onclick: function () { save({ remove: [row.name] }, row.name + ' removed', focusRow(next || '', '.cx-remove-btn')); } }), keep,
          h('small', { class: 'qe-hint', text: 'Past results stay saved.' })));
    }
    function tile(row, next, full) {
      if (open && same(open.id, row.name)) {
        if (open.mode !== 'edit') return removeTile(row, next);
        // The same row on every draw: a failed save, or a save elsewhere in this card, leaves its words alone.
        if (!open.node) editTile(row);
        open.node.querySelectorAll('button, input').forEach(function (el) { el.disabled = false; });
        return open.node;
      }
      var domain = domainOf(row), key = String(row.name).toLowerCase();
      var est = traffic[domain] || traffic[key];
      var toggle = h('input', { type: 'checkbox', role: 'switch', 'aria-label': 'Track ' + row.name + ' in AI checks', disabled: !row.selected && full });
      toggle.checked = !!row.selected;
      toggle.addEventListener('change', function () {
        save(pauseChange(rowsFrom(state, d), row, toggle.checked), toggle.checked ? row.name + ' is tracked again' : row.name + ' paused', focusRow(row.name, '.cx-switch input'));
      });
      var site = domain ? h('a', { class: 'cx-domain', href: 'https://' + domain, target: '_blank', rel: 'noopener noreferrer' }, domain, h('span', { 'aria-hidden': 'true', text: ' ↗' }))
        : h('span', { class: 'cx-domain is-missing', title: 'No website saved' }, h('span', { 'aria-hidden': 'true', text: 'No website' }), h('span', { class: 'sr-only', text: ' saved' }));
      var facts = [row.selected ? sourceLabel(row) : 'Paused',
        est && est.estimated_organic_traffic != null ? CB.num(est.estimated_organic_traffic) + ' est. monthly visits' : null].filter(Boolean).join(' · ');
      return h('li', { class: 'cx-tile' + (row.selected ? '' : ' is-paused'), title: facts, 'data-rival': row.name },
        J().badge(row.name), h('div', { class: 'cx-name' }, h('h4', { text: row.name }), site),
        compare(row.name),
        h('div', { class: 'cx-act' },
          h('label', { class: 'cx-switch', title: row.selected ? 'Tracked in AI checks' : full ? 'The list is full' : 'Paused' }, toggle, h('i', { class: 'cx-track', 'aria-hidden': 'true' })),
          iconButton('edit', 'cx-edit-btn', 'Edit competitor: ' + row.name, function () { openRow(row, 'edit'); }),
          iconButton('x', 'cx-remove-btn', 'Remove competitor: ' + row.name, function () { openRow(row, 'remove'); })),
        h('span', { class: 'sr-only', text: facts + (row.reason ? '. ' + row.reason : '') }));
    }

    // The form to add one stays in the page while the list above it is drawn again, so what is typed in it is never lost.
    function addForm() {
      var name = h('input', { type: 'text', 'aria-label': 'Competitor name', maxlength: String(MAX_NAME) });
      var site = h('input', { type: 'text', placeholder: 'website.com (optional)', 'aria-label': 'Competitor website', maxlength: '253', inputmode: 'url' });
      var err = h('p', { class: 'cx-err', role: 'alert' });
      var btn = h('button', { type: 'submit', class: 'btn' }, h('span', { text: 'Add competitor' }));
      var el = h('form', { class: 'cx-add', 'aria-label': 'Add a competitor' }, name, site, btn, err), box = h('div', { class: 'cx-add-box' }, el);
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
      drawHero(rows);
      var sorted = rows.slice().sort(function (a, b) { return (b.selected ? 1 : 0) - (a.selected ? 1 : 0); });
      var grid = rows.length ? h('ul', { class: 'cx-grid', 'aria-label': 'Your competitors' }, youHead(rows),
        sorted.map(function (r, i) { return tile(r, (sorted[i + 1] || sorted[i - 1] || {}).name, full); })) :
        h('div', { class: 'cx-empty' }, J().icon('target', 'es-icon'), h('div', {}, h('b', { text: 'No competitors yet' }),
          h('p', { text: (state && state.competitor_help) || 'Add the businesses your buyers compare you with. Citebase then checks how often AI names them, and how often it names you.' })));
      if (you && grid.classList && grid.classList.contains('cx-grid')) grid.style.setProperty('--you', String(Math.min(1, you.share)));
      listCard.replaceChildren(
        h('div', { class: 'card-top' }, h('div', {}, h('h3', { id: 'cx-list-title', text: 'Your competitors' }),
          h('p', { class: 'sub', text: 'Looked for in every AI check.' })),
          h('div', { class: 'tools' }, h('span', { class: 'qe-count' + (full ? ' is-full' : ''), 'aria-label': tracked + ' of ' + MAX + ' competitors tracked', text: tracked + ' of ' + MAX }),
            h('a', { class: 'btn ghost small', href: CB.nav ? CB.nav.href(slug, 'setup') + '?step=competitors&show=1' : '#/p/' + encodeURIComponent(slug) + '/settings', text: 'Get suggestions' }))),
        grid, extra, form.box, status);
      form.draw(full);
      var next = after; after = null;
      if (next && listCard.isConnected) next();
    }

    function drawAI() {
      var part = seen, checked = (d.snapshots || []).length > 0;
      // The true reason when the last AI check found nobody to compare you with (answers-models.js, from 0.5.23).
      var why = checked && CB.answersModels ? CB.answersModels.noRivals(part, trackedNames(rowsFrom(null, d)).length) : null;
      if (rv && rv.brands && rv.brands.length > 1) aiBlock.appendChild(tools.rivalsCard(part));
      else if (why) aiBlock.appendChild(J().emptyState({ icon: 'target', title: why.title, text: why.text,
        actions: [{ label: 'Add a competitor', run: function () { form.name.scrollIntoView({ block: 'center' }); form.name.focus({ preventScroll: true }); } }] }));
      else {
        if (!checked) tools.ownRun();
        var none = aiBlock.appendChild(J().emptyState({ icon: 'spark', title: 'See which rivals AI names',
          text: 'After an AI check, this shows how often each competitor is named next to you, and where AI cites them but not you.',
          actions: [{ label: 'Run AI check', icon: 'spark', run: tools.aiCheck }],
          note: 'You see the questions first. Nothing starts until you say so.' }));
        if (CB.shapeUnder) CB.shapeUnder(none, 'bars'); // the faded shape of the bars to come (charts.js)
      }
      if (part.citation_gap && part.citation_gap.sites && part.citation_gap.sites.length) aiBlock.appendChild(tools.gapCard(part.citation_gap, part));
    }

    var form = addForm(), extra = h('div', {});
    var reader = row && CB.slice.reader(d, slug, aiBlock, { row: row, what: 'the comparison in AI answers',
      blank: function () { useNumbers(null); redrawNumbers(); }, draw: function (data) { useNumbers(data); redrawNumbers(); drawAI(); } });
    if (reader) reader.read(row.state()); else { drawHero(rowsFrom(null, d)); drawAI(); }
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
  }

  // ctx.actions.aiCheck starts a check; ctx.ownRun(): this page shows its own "Run AI check", so the one in the header steps back.
  function render(body, d, slug, ctx) {
    var made = CB.answersClassic.cards(ctx);
    d.project = d.project || slug;
    draw(CB.answersClassic.mark(body, 'cl-competitors'), d, slug, { rivalsCard: made.rivalsCard, gapCard: made.gapCard, aiCheck: function () { ctx.actions.aiCheck(); }, ownRun: ctx.ownRun });
  }
  CB.competitorsClassic = { render: render };
})();
