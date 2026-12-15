/* Export to Google Sheets: one spreadsheet per project that Citebase makes and keeps up to date.
   Google only lets Citebase open the spreadsheets it created (drive.file). Uses window.CB from core.js. */
(function () {
  'use strict';
  var CB = window.CB;
  var RECONNECT = ' If it keeps happening, choose Reconnect.';

  /* ---------- status logic (pure; covered by tests/browser/sheets.test.cjs) ---------- */
  function sheetsStatus(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'Google Sheets export is not switched on for this Citebase website yet.' };
    if (state.error) return { tone: 'action', label: 'Needs action', detail: state.error + RECONNECT };
    if (!state.connected) return { tone: 'off', label: 'Not set up',
      detail: 'Connect to copy this project into a Google Sheet you own. Citebase can only open sheets it made.' };
    return { tone: 'good', label: 'Connected',
      sync: state.sheet ? 'Last export ' + CB.day(String(state.sheet.exported_at || '').slice(0, 10)) : 'No export yet. Choose Export to Google Sheets.',
      detail: 'Each export updates the same sheet, so its link stays the same.' };
  }
  function safeSheetUrl(url) {
    return typeof url === 'string' && /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,100}\/edit$/.test(url) ? url : null;
  }

  async function call(project, action, extra) {
    var response = await fetch('/api/google/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ project: project, service: 'sheets', action: action }, extra || {})) });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) throw new Error(data.error || 'Google Sheets is unavailable.');
    return data;
  }
  var api = {
    status: function (project) { return call(project, 'status'); },
    exportNow: function (project) { return call(project, 'export'); },
    disconnect: function (project) { return call(project, 'disconnect'); },
    connect: async function (project, returnTo) {
      var account = CB.sessionId(), result = await call(project, 'connect', returnTo ? { return_to: returnTo } : {});
      if (account === CB.sessionId()) location.assign(result.url);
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
    var actions = h('div', { class: 'actions' }), link = h('p', { class: 'sheets-link' });
    box.append(actions, note, link);
    var report = function (state) { if (opts.setState) opts.setState(state); };
    function button(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
      b.addEventListener('click', async function () {
        actions.inert = true;
        try { await run(); } catch (e) { note.textContent = e.message; report({ error: e.message }); } finally { actions.inert = false; }
      });
      actions.appendChild(b);
    }
    function showLink(url) { link.replaceChildren(); var a = sheetLink(url); if (a) link.appendChild(a); }
    async function load() {
      var state;
      try { state = await api.status(project); } catch (e) { state = { error: e.message }; }
      report(state); actions.replaceChildren(); showLink(state.sheet && state.sheet.url);
      note.textContent = '';
      if (state.configured === false) { if (opts.compact) note.textContent = sheetsStatus(state).detail; return; }
      if (state.error && opts.compact) note.textContent = state.error;
      if (!state.connected) {
        if (opts.compact && !state.error) note.textContent = 'Connect Google Sheets once, then export with one click.';
        button(state.error ? 'Reconnect Google Sheets' : 'Connect Google Sheets', function () { return api.connect(project, opts.returnTo); });
        return;
      }
      button('Export to Google Sheets', async function () {
        note.textContent = 'Copying your project into Google Sheets…';
        var r = await api.exportNow(project);
        note.textContent = r.created ? 'Your Google Sheet is ready.' : 'Your Google Sheet is up to date.';
        showLink(r.url);
        report(await api.status(project).catch(function () { return state; }));
      });
      if (!opts.compact) button('Disconnect', async function () { await api.disconnect(project); await load(); }, true);
    }
    load();
    return box;
  }

  // The Overview block: one button, plus the sheet link after an export.
  function overview(project) {
    var h = CB.h;
    if (CB.demo) return h('section', { class: 'card sheets-card' }, h('h3', { text: 'Export to Google Sheets' }),
      h('p', { text: 'Sign in to copy your own project into a Google Sheet.' }));
    // Hidden until the status says Google Sheets is switched on for this website.
    var section = h('section', { class: 'card sheets-card', 'aria-label': 'Export to Google Sheets', hidden: true },
      h('h3', { text: 'Export to Google Sheets' }),
      h('p', { class: 'small-note', text: 'Searches, AI visits, rankings, AI answers, backlink prospects and your plan, in one sheet you own.' }));
    var on = false;
    section.appendChild(controls(project, { compact: true, returnTo: 'overview',
      setState: function (state) { if (state && state.configured === true) on = true; section.hidden = !on; } }));
    return section;
  }

  CB.sheetsUI = { status: sheetsStatus, safeSheetUrl: safeSheetUrl, controls: controls, overview: overview, api: api };
})();
