/* Export to Google Sheets: one spreadsheet per project that Citebase makes and keeps up to date.
   Google only lets Citebase open the spreadsheets it created (drive.file). Uses window.CB from core.js. */
(function () {
  'use strict';
  var CB = window.CB;

  /* ---------- status logic (pure; covered by tests/browser/sheets.test.cjs) ---------- */
  function sheetsStatus(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'Google Sheets export is not switched on for this Citebase website yet.' };
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'Google');
    if (over) return over;
    if (state.error) return CB.connectionTrouble(state, 'Reconnect');
    if (!state.connected) return { tone: 'off', label: 'Not set up',
      detail: 'Connect to copy this project into a Google Sheet you own. Citebase can only open sheets it made.' };
    return { tone: 'good', label: 'Connected',
      sync: state.sheet && state.sheet.exported_at ? 'Last export ' + CB.day(state.sheet.exported_at) : 'No export yet. Choose Export to Google Sheets.',
      detail: 'Each export updates the same sheet, so its link stays the same.' };
  }
  function safeSheetUrl(url) {
    return typeof url === 'string' && /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,100}\/edit$/.test(url) ? url : null;
  }

  async function call(project, action, extra) {
    var unsure = action === 'export' ? 'We don’t know if your Google Sheet was updated.' : '', response, data;
    try {
      response = await fetch('/api/google/', { method: 'POST', credentials: 'same-origin',
        headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ project: project, service: 'sheets', action: action }, extra || {})) });
    } catch (e) { throw unsure ? Object.assign(Error(unsure), { unsure: true }) : e; }
    try { data = await response.json(); } catch (e) {
      if (!unsure && response.ok) throw Error('Google Sheets gave an answer that could not be read.');
      data = unsure ? { error: unsure, unsure: true } : {};
    }
    if (data.expired && action !== 'status' && CB.connectSteps) CB.connectSteps.ended('sheets', project);
    if (!response.ok || data.error === unsure && unsure) throw Object.assign(Error(data.error || 'Google Sheets is unavailable.'),
      { status: response.status, store: data.store, expired: data.expired === true, unsure: data.unsure === true, look: data.look });
    return data;
  }
  var api = {
    status: function (project) { return call(project, 'status'); },
    exportNow: function (project, contacts) { return call(project, 'export', { contacts: contacts === true }); },
    disconnect: function (project) { return call(project, 'disconnect'); },
    connect: async function (project, returnTo) {
      var account = CB.sessionId(), result = await call(project, 'connect', returnTo ? { return_to: returnTo } : {});
      if (account !== CB.sessionId()) return;
      if (CB.connectSteps) CB.connectSteps.leave('sheets', project);
      location.assign(result.url);
    }
  };

  function sheetLink(url) {
    var safe = safeSheetUrl(url);
    return safe ? CB.h('a', { class: 'ext', href: safe, target: '_blank', rel: 'noopener noreferrer', text: 'Open your Google Sheet' }) : null;
  }

  // Buttons for one place (Connections card or Overview). opts.setState(state) hears every status change.
  function controls(project, opts) {
    opts = opts || {};
    var h = CB.h, box = h('div', { class: 'sheets-export' }), note = h('p', { class: 'small-note', 'aria-live': 'polite' });
    var actions = h('div', { class: 'actions' }), link = h('p', { class: 'sheets-link' }), known = {};
    // Other people's addresses stay out unless this box is ticked, and it is off again after every export.
    var tick = h('input', { type: 'checkbox' });
    var contacts = h('label', { class: 'check', hidden: true }, tick, h('span', { text: 'Include contacts and their email addresses' }));
    box.append(actions, contacts, note, link);
    var report = function (state) { if (opts.setState) opts.setState(state); };
    function button(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
      b.addEventListener('click', async function () {
        actions.inert = true;
        try { await run(); } catch (e) { failed(e); } finally { actions.inert = false; }
      });
      actions.appendChild(b);
      return b;
    }
    // The card on Connections says the reason itself. Anywhere else it stands here, with the button for it.
    // A busy service or a lost answer says nothing about the connection, so the card keeps its state.
    function failed(e) {
      if (e.unsure || e.status === 503) {
        var next = e.look ? h('a', { class: 'ext', href: CB.safeUrl(e.look.url), target: '_blank', rel: 'noopener noreferrer', text: e.look.label })
          : e.unsure ? h('button', { type: 'button', class: 'btn ghost small', text: 'Look again', onclick: load }) : null;
        note.replaceChildren(h('span', { text: next ? e.message + ' ' : e.message }));
        if (next) note.appendChild(next);
        return;
      }
      if (e.expired) return draw(Object.assign({}, known, { access: 'ended' }), e.message);
      note.textContent = opts.compact ? e.message : '';
      report({ error: e.message, store: e.store });
    }
    function reconnect(text, main) { return button(text, function () { return api.connect(project, opts.returnTo); }, !main); }
    function showLink(url) { link.replaceChildren(); var a = sheetLink(url); if (a) link.appendChild(a); }
    var turn = 0, answered = 0; // two looks may be on their way: once one has answered, an older one changes nothing
    async function load() {
      var state, mine = ++turn;
      if (opts.compact) CB.retry.watch(box, load); // Reports shows this card only once Google Sheets has answered
      try { state = await api.status(project); CB.retry.forget(box); } catch (e) { state = { error: e.message, store: e.store, unchecked: true }; }
      if (mine < answered) return;
      if (!state.unchecked) answered = turn + 1;
      draw(state);
    }
    // why: what a press just heard, in place of the line that a look gives.
    function draw(state, why) {
      var over = CB.connectSteps.over(state);
      known = state;
      report(state); actions.replaceChildren(); showLink(state.sheet && state.sheet.url); contacts.hidden = !state.connected || over; tick.checked = false;
      note.textContent = '';
      if (state.configured === false) { if (opts.compact) note.textContent = sheetsStatus(state).detail; return; }
      // Not looked at is not the same as not connected, so nothing here offers to connect.
      if (state.unchecked) { if (opts.compact) { note.textContent = CB.checkFailed(state); button('Try again', load, true); } return; }
      if (over) {
        if (opts.compact) note.textContent = why || sheetsStatus(state).detail;
        reconnect('Sign in again', !opts.compact);
        if (!opts.compact) disconnect();
        return;
      }
      if (!state.connected) { reconnect('Connect Google Sheets', !opts.compact); return; }
      button('Export to Google Sheets', async function () {
        note.textContent = 'Copying your project into Google Sheets…';
        var wanted = tick.checked;
        tick.checked = false;
        var r = await api.exportNow(project, wanted);
        note.textContent = r.created ? 'Your Google Sheet is ready.' : 'Your Google Sheet is up to date.';
        showLink(r.url);
        report(await api.status(project).catch(function () { return state; }));
      }, opts.compact);
      if (!opts.compact) { reconnect('Reconnect Google Sheets'); disconnect(); }
    }
    function disconnect() {
      button('Disconnect', function () {
        CB.connectSteps.confirmDisconnect('sheets', async function () { await api.disconnect(project); await load(); });
      }, true);
    }
    load();
    return box;
  }

  // The Overview block: one button, plus the sheet link after an export.
  function overview(project) {
    var h = CB.h, text = 'Searches, AI visits, rankings, AI answers, backlink prospects and your plan, in one sheet you own. Email addresses of contacts stay out unless you tick the box.';
    // Same look as the other report tiles: icon and title, one button, the sentence behind the "?".
    function head() {
      return h('div', { class: 'card-top' }, h('div', {}, h('h3', {}, h('span', { class: 'report-ic', 'aria-hidden': 'true' }, CB.icon('grid', 'ic')), 'Export to Google Sheets'),
        h('p', { class: 'sub', text: text })));
    }
    if (CB.demo) return h('section', { class: 'card sheets-card report-tile' }, head(),
      h('div', { class: 'report-act' }, h('button', { type: 'button', class: 'btn ghost small', disabled: true, title: 'Sign in to copy your own project into a Google Sheet.',
        'aria-label': 'Export to Google Sheets. Sign in to copy your own project into a Google Sheet.', text: 'Export' })));
    // Hidden until the status says Google Sheets is switched on for this website.
    var section = h('section', { class: 'card sheets-card report-tile', 'aria-label': 'Export to Google Sheets', hidden: true }, head());
    var on = false;
    section.appendChild(controls(project, { compact: true, returnTo: 'overview',
      setState: function (state) { if (state && state.configured === true) on = true; section.hidden = !on; } }));
    return section;
  }

  CB.sheetsUI = { status: sheetsStatus, safeSheetUrl: safeSheetUrl, controls: controls, overview: overview, api: api };
})();
