/* Google Docs for drafts: "Open in Google Docs" and "Bring back edits" on content and outreach drafts,
   the Content drafts card on the Actions page, and the Google Docs card on Connections. Uses window.CB. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h;
  const TYPES = [['answer_article', 'Answer article'], ['comparison_page', 'Comparison page'], ['refresh', 'Page refresh']];
  const STATUS = {in_progress: 'In progress', approved: 'Approved'};

  /* ---------- pure helpers (covered by tests/browser/google_docs_ui.test.cjs) ---------- */
  function docsStatus(state) {
    if (!state) return {tone: 'checking', label: 'Checking…', detail: 'Checking this connection.'};
    if (state.configured === false) return {tone: 'off', label: 'Not available',
      detail: 'Google Docs is not switched on for this Citebase website yet.'};
    if (state.error) return CB.connectionTrouble(state, 'Reconnect');
    if (!state.connected) return {tone: 'off', label: 'Not set up',
      detail: 'Connect to open your drafts in Google Docs, edit them there and bring the edits back.'};
    return {tone: 'good', label: 'Connected',
      detail: 'Ready. Citebase can only open the docs it makes for you, not your other files.'};
  }
  function checksText(checks) {
    if (!checks) return '';
    if (checks.ready) return 'Checks passed. Review it, then approve it when you are happy.';
    const first = (checks.problems || [])[0];
    return 'Checks found something to fix' + (first ? ': ' + first : '.');
  }
  function needsConnect(message) { return /connect your google account|reconnect google docs|google sign-in ended/i.test(message || ''); }

  /* ---------- calls to the dashboard's Google function ---------- */
  async function call(project, action, extra) {
    const response = await fetch('/api/google/', {method: 'POST', credentials: 'same-origin',
      headers: {'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json'},
      body: JSON.stringify(Object.assign({project, service: 'docs', action}, extra || {}))});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(Error(data.error || 'Google Docs is unavailable.'), {store: data.store});
    return data;
  }
  const api = {
    status: project => call(project, 'status'),
    disconnect: project => call(project, 'disconnect'),
    connect: async (project, active, returnTo) => {
      const account = CB.sessionId(), result = await call(project, 'connect', {return_to: returnTo || 'connections'});
      if (account !== CB.sessionId() || (active && !active())) return;
      if (CB.connectSteps) CB.connectSteps.leave('docs', project);
      location.assign(result.url);
    },
    exportDraft: (project, kind, id) => call(project, 'export', {kind, id}),
    importDraft: (project, kind, id) => call(project, 'import', {kind, id})
  };

  /* ---------- buttons shown on each draft ---------- */
  function docLink(url) {
    const href = CB.safeUrl(url);
    return href && h('a', {class: 'ext', href, target: '_blank', rel: 'noopener noreferrer', text: 'Open the Google Doc ↗'});
  }
  function buttons(project, kind, id, link, onChange) {
    const box = h('div', {class: 'work-buttons gdoc-buttons'}), status = h('p', {class: 'muted', role: 'status'});
    const wrap = h('div', {class: 'gdoc'}, box, status);
    let current = link || null;
    function btn(label, run) {
      const b = h('button', {type: 'button', class: 'btn tiny', text: label});
      b.addEventListener('click', async () => {
        const session = CB.sessionId();
        box.inert = true;
        try { await run(); }
        catch (e) {
          if (session !== CB.sessionId()) return;
          status.replaceChildren(h('span', {text: e.message + ' '}));
          if (needsConnect(e.message)) status.appendChild(h('button', {type: 'button', class: 'btn tiny', text: 'Connect Google Docs',
            onclick: () => api.connect(project, () => wrap.isConnected, 'connections').catch(err => { status.textContent = err.message; })}));
        } finally { box.inert = false; }
      });
      return b;
    }
    function draw() {
      const open = current && docLink(current.url);
      box.replaceChildren(...[open,
        btn(current ? 'Update Google Doc' : 'Open in Google Docs', async () => {
          // Updating rewrites the whole doc: edits made there and not yet brought back would be replaced.
          if (current && !window.confirm('This replaces everything in your Google Doc with the draft saved in Citebase. '
            + 'Edits made in the doc that you have not brought back will be replaced (Google Docs keeps them in its version history). Continue?')) return;
          status.textContent = 'Copying this draft to Google Docs…';
          const result = await api.exportDraft(project, kind, id);
          current = result.google_doc; draw();
          status.replaceChildren(h('span', {text: result.new_doc ? 'Your Google Doc is ready. ' : 'Your Google Doc now matches this draft. '}),
            docLink(result.url) || '');
        }),
        current ? btn('Bring back edits', async () => {
          status.textContent = 'Bringing your Google Doc edits back…';
          const result = await api.importDraft(project, kind, id);
          status.textContent = 'Edits brought back and marked “Edited in Google Docs”. ' + checksText(result.checks);
          if (onChange) setTimeout(onChange, 2500);
        }) : null].filter(Boolean));
    }
    draw();
    return wrap;
  }

  /* ---------- Content drafts card (Actions page) ---------- */
  function contentCard(project) {
    const kit = CB.workUI.kit, box = kit.card('Content drafts');
    box.appendChild(kit.note('Answer articles, comparison pages and page refreshes you are writing. Open one in Google Docs to edit it there, then bring the edits back.'));
    function editor(draft, refresh) {
      const form = kit.fields([['type', 'Type', 'select', TYPES], ['title', 'Title'], ['target_search', 'Search it should answer (optional)'],
        ['page_url', 'Page on your site (optional)'], ['body', 'Draft text', 'textarea']], draft || {type: 'answer_article'});
      form.controls.body.rows = 14;
      kit.formDialog(draft ? 'Edit content draft' : 'New content draft', form.nodes, 'Save draft', {forms: [form], base: draft || {}, name: 'draft', many: true,
        find: async (values, mine) => {
          const saved = (await kit.get(project, 'content_drafts_list')).drafts.find(one => draft ? one.id === draft.id : mine(one));
          return saved ? whole(saved) : null;
        },
        send: (values, over) => kit.write(project, 'content_draft_save', Object.assign({}, values, over.id ? {id: over.id, expected_revision: over.revision} : {}))},
      refresh, {typed: project + '/content-draft/' + (draft ? draft.id : 'new')});
    }
    // The oldest of very many long drafts are listed without their text: it is read before anything is changed.
    async function whole(d) {
      if (d.body !== undefined) return d;
      return {...d, ...(await kit.get(project, 'doc_draft_get', {kind: 'content', id: d.id})).draft};
    }
    function row(d, refresh) {
      const facts = kit.details([['Type', d.label], ['Status', STATUS[d.status] || d.status],
        ['Edited in', d.edited_in === 'google_docs' ? 'Google Docs' : null], ['Search', d.target_search],
        ['Checks', d.checks ? checksText(d.checks) : null]]);
      const own = kit.actions(kit.button('Edit', () => whole(d).then(full => editor(full, refresh), err => CB.toast(err.message, true))),
        d.status !== 'approved' ? kit.button('Check and approve', async e => {
          const b = e.currentTarget; b.disabled = true;
          try { await kit.write(project, 'content_draft_save', {id: d.id, status: 'approved', expected_revision: (await whole(d)).revision}); refresh(); }
          catch (err) { CB.toast(err.message, true); } finally { b.disabled = false; }
        }) : null);
      return kit.row(kit.heading(d.title), facts, own, buttons(project, 'content', d.id, d.google_doc, refresh));
    }
    kit.reader(box, () => kit.get(project, 'content_drafts_list'), (el, data, refresh) => {
      el.appendChild(kit.button('New content draft', () => editor(null, refresh), true));
      if (data.left_out) el.appendChild(kit.note((data.left_out === 1 ? 'One draft' : data.left_out + ' drafts')
        + ' could not be read. It may not have been saved completely. Your other drafts are below.'));
      if (!data.drafts.length) el.appendChild(kit.note('No content drafts yet.'));
      data.drafts.forEach(d => el.appendChild(row(d, refresh)));
    });
    return box;
  }

  /* ---------- Connections card ---------- */
  function connectionActions(card, slug) {
    const actions = h('div', {class: 'actions'}), active = () => actions.isConnected;
    card.slot.appendChild(actions);
    card.set(docsStatus(null));
    function button(text, run, ghost) {
      const mark = text === 'Disconnect' ? null : CB.journey.icon('logo-google', 'g-logo sm'); // the mark leads to Google
      const b = h('button', {type: 'button', class: ghost ? 'btn ghost' : 'btn'}, mark, h('span', {text}));
      b.addEventListener('click', async () => {
        actions.inert = true;
        try { await run(); } catch (e) { card.set(docsStatus({error: e.message, store: e.store})); } finally { actions.inert = false; }
      });
      actions.appendChild(b);
    }
    async function load() {
      let state;
      try { state = await api.status(slug); } catch (e) { state = { error: e.message, store: e.store, unchecked: true }; }
      if (!active()) return;
      card.set(docsStatus(state)); actions.replaceChildren();
      if (state.configured === false) return;
      if (state.connected) button('Reconnect Google Docs', () => api.connect(slug, active, 'connections'), true);
      if (state.connected) button('Disconnect', () => {
        CB.connectSteps.confirmDisconnect('docs', async () => { await api.disconnect(slug); await load(); });
      }, true);
      else button(state.error ? 'Reconnect Google Docs' : 'Connect Google Docs', () => api.connect(slug, active, 'connections'));
    }
    load();
  }

  CB.googleDocs = Object.assign({}, api, {docsStatus, checksText, needsConnect, buttons, contentCard, connectionActions});
})();
