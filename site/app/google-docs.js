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
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'Google');
    if (over) return over;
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
  function needsConnect(message) { return /connect your google account|reconnect google docs|google sign-in ended|sign in to google again/i.test(message || ''); }

  /* ---------- calls to the dashboard's Google function ---------- */
  // An answer that got lost: the copy may have been made. Only "Look again" can tell.
  const lost = () => Object.assign(Error('We don’t know if it arrived.'), {unsure: true});
  async function call(project, action, extra) {
    const writes = action === 'export' || action === 'import';
    let response, data;
    try {
      response = await fetch('/api/google/', {method: 'POST', credentials: 'same-origin',
        headers: {'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json'},
        body: JSON.stringify(Object.assign({project, service: 'docs', action}, extra || {}))});
    } catch (e) { throw writes ? lost() : e; }
    try { data = await response.json(); } catch (e) { if (writes) throw lost(); data = {}; }
    if (data.expired && action !== 'status' && CB.connectSteps) CB.connectSteps.ended('docs', project);
    if (!response.ok) throw Object.assign(Error(data.error || 'Google Docs is unavailable.'),
      {status: response.status, store: data.store, expired: data.expired, unsure: data.unsure, look: data.look, google_doc: data.google_doc});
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
    exportDraft: (project, kind, id, answer) => call(project, 'export', Object.assign({kind, id}, answer)),
    importDraft: (project, kind, id, answer) => call(project, 'import', Object.assign({kind, id}, answer))
  };

  /* ---------- which text to keep ---------- */
  const lines = text => String(text || '').split('\n').map(line => line.trim()).filter(Boolean);
  // One of the two texts. What the other one does not have is marked.
  function textOf(name, one, other) {
    const known = new Set(lines(other.text).concat(other.title || ''));
    const line = (tag, words) => h(tag, {}, known.has(words) ? words : h('mark', {text: words}));
    return h('section', {class: 'one-text', 'aria-label': name}, h('h3', {text: name}),
      h('div', {class: 'one-text-words', tabindex: '0', role: 'group', 'aria-label': name + ': text'}, one.title ? line('h4', one.title) : null, lines(one.text).map(words => line('p', words))));
  }
  const leftList = left => left && left.length ? h('ul', {class: 'left-behind'}, left.map(text => h('li', {text}))) : null;
  function whatHappened(ask) {
    if (ask.again) return 'One of the texts changed a moment ago. This is how they are now.';
    const draft = 'This draft was edited in Citebase since it was last copied.';
    if (ask.ask === 'import') return draft;
    return ask.doc_changed ? 'Your Google Doc was edited since the last copy.' : 'Citebase cannot tell if your Google Doc was edited since the last copy.';
  }
  /** Shows what would be replaced and waits: {action, seen, keep?} to go on with, or null when nothing should happen. */
  function choice(ask) {
    return new Promise(done => {
      const back = ask.ask === 'import', go = (label, answer, ghost) => ({label, ghost, onclick: close => { done(answer); close(); }});
      const cancel = go('Cancel', null, true), onward = {action: ask.ask, seen: ask.seen};
      const doc = (action, ghost) => go('Keep the Google Doc', {action, seen: ask.seen, keep: 'google_doc'}, ghost);
      const window_ = ask.both
        ? CB.flows.dialog('Which text do you want to keep?', h('div', {class: 'two-ways'},
          h('p', {text: whatHappened(ask) + ' Nothing changes until you choose. The other text is kept as the earlier version, so you can put it back.'}),
          h('div', {class: 'two-texts'}, textOf('Your Google Doc', ask.doc, ask.draft), textOf('Your Citebase draft', ask.draft, ask.doc)),
          h('p', {class: 'muted', text: 'Marked lines are only in that text.'}),
          !back && ask.doc.left && ask.doc.left.length ? h('p', {text: 'The Google Doc also holds pictures or formatting that Citebase cannot keep. If you replace it, Google Docs still has them in its version history.'}) : null,
          leftList(ask.left)),
        back ? [cancel, go('Keep the Citebase draft', {...onward, keep: 'draft'}, true), doc('import')]
          : [cancel, doc('import', true), go('Keep the Citebase draft', onward)], {wide: true})
        : CB.flows.dialog(back ? 'Some things will stay in the Google Doc' : 'Some things will stay behind', h('div', {class: 'two-ways'}, leftList(ask.left)),
          [cancel, go(back ? 'Bring back the rest' : 'Copy the rest', onward)]);
      // X, Esc or a link to another page: the same as Cancel.
      window_.el.addEventListener('close', () => done(null));
    });
  }

  /* ---------- buttons shown on each draft ---------- */
  function docLink(url) {
    const href = CB.safeUrl(url);
    return href && h('a', {class: 'ext', href, target: '_blank', rel: 'noopener noreferrer', text: 'Open the Google Doc ↗'});
  }
  function said(result) {
    if (result.exported) return (result.same ? 'Your Google Doc already matches this draft. ' : result.new_doc
      ? (result.replaces_lost ? 'The earlier Google Doc is gone, so Citebase made a new one. ' : 'Your Google Doc is ready. ') : 'Your Google Doc now matches this draft. ');
    if (result.same) return 'Your Google Doc and this draft have the same text. Nothing was changed. ';
    if (result.kept === 'draft') return 'Your Citebase draft was kept. The text from the Google Doc is now its earlier version. To copy your draft over, press Update Google Doc. ';
    return 'Edits brought back and marked “Edited in Google Docs”. ' + checksText(result.checks) + ' ';
  }
  function buttons(project, kind, id, link, onChange) {
    const look = kind === 'content' ? 'p-btn is-quiet is-small' : 'btn tiny', box = h('div', {class: 'work-buttons gdoc-buttons'}), status = h('p', {class: 'muted', role: 'status'});
    const wrap = h('div', {class: 'gdoc'}, box, status);
    let current = link || null;
    const say = (text, extra) => { status.replaceChildren(h('span', {text})); if (extra) status.appendChild(extra); };
    const changed = () => { if (onChange) setTimeout(onChange, 2500); };
    function failed(e, again) {
      if (e.google_doc) { current = Object.assign({}, current, e.google_doc); draw(); }
      const small = (text, run) => h('button', {type: 'button', class: look, text, onclick: run});
      say(e.message + ' ', e.look ? h('a', {class: 'ext', href: CB.safeUrl(e.look.url), target: '_blank', rel: 'noopener noreferrer', text: e.look.label})
        : e.unsure ? small('Look again', again)
          : e.expired || needsConnect(e.message) ? small(e.expired ? 'Sign in again' : 'Connect Google Docs',
            () => api.connect(project, () => wrap.isConnected, 'connections').catch(err => { status.textContent = err.message; })) : null);
    }
    async function press(run) {
      const session = CB.sessionId();
      box.inert = true;
      try { await run(); }
      catch (e) { if (session === CB.sessionId()) failed(e, () => press(run)); }
      finally { box.inert = false; }
    }
    function btn(label, run) {
      const b = h('button', {type: 'button', class: look, text: label});
      b.addEventListener('click', () => press(run));
      return b;
    }
    // Asks as long as Citebase answers with a question: a text that changed while the window was open is shown again.
    async function carry(action) {
      let answer = {action}, result;
      for (;;) {
        say(answer.action === 'export' ? 'Copying this draft to Google Docs…' : 'Bringing your Google Doc edits back…');
        const {action: way, ...picked} = answer;
        result = await (way === 'export' ? api.exportDraft : api.importDraft)(project, kind, id, picked);
        if (!result.ask) break;
        answer = await choice(result);
        if (!answer) return say('Nothing was changed.');
      }
      current = Object.assign({}, current, result.google_doc); draw();
      say(said(result) + (result.left || []).join(' ') + ' ', result.exported ? docLink(result.url) : null);
      if (result.imported) changed();
    }
    async function putBack() {
      say('Looking up the earlier version…');
      const {draft, earlier} = await CB.work(project, 'doc_draft_get', {kind, id});
      if (!earlier) return say('There is no earlier version of this draft.');
      const yes = await new Promise(done => {
        const window_ = CB.flows.dialog('Put back the earlier version?', h('div', {class: 'two-ways'},
          h('p', {text: 'The text you have now becomes the earlier version, so you can always go back.'}),
          textOf('The earlier version', {title: earlier.title, text: earlier.body}, {title: draft.title, text: draft.body}),
          h('p', {class: 'muted', text: 'Marked lines are not in the text you have now.'})),
        [{label: 'Cancel', ghost: true, onclick: close => { done(false); close(); }}, {label: 'Put it back', onclick: close => { done(true); close(); }}]);
        window_.el.addEventListener('close', () => done(false));
      });
      if (!yes) return say('Nothing was changed.');
      const result = await CB.work(project, 'doc_put_back', {kind, id, expected_revision: draft.revision});
      current = result.google_doc || result.draft.google_doc || current; draw();
      say('The earlier version is back. ' + checksText(result.checks));
      changed();
    }
    function draw() {
      const open = current && docLink(current.url);
      box.replaceChildren(...[open,
        btn(current ? 'Update Google Doc' : 'Open in Google Docs', () => carry('export')),
        current ? btn('Bring back edits', () => carry('import')) : null,
        current && current.earlier_at ? btn('Put back the earlier version', putBack) : null].filter(Boolean));
    }
    draw();
    return wrap;
  }

  /* ---------- Content drafts card (To-do page) ---------- */
  function contentCard(project) {
    const kit = CB.workUI.kit, P = CB.parts, small = (label, run) => P.button(label, run, {small: true}), list = h('div', {class: 'todo-list'});
    let again;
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
      const line = [d.label, STATUS[d.status] || d.status, d.edited_in === 'google_docs' ? 'Edited in Google Docs' : '', d.target_search ? 'For the search “' + d.target_search + '”' : ''].filter(Boolean).join(' · ');
      const own = [small('Edit', () => whole(d).then(full => editor(full, refresh), err => CB.toast(err.message, true))),
        d.status !== 'approved' ? small('Check and approve', async e => {
          const b = e.currentTarget; b.disabled = true;
          try { await kit.write(project, 'content_draft_save', {id: d.id, status: 'approved', expected_revision: (await whole(d)).revision}); refresh(); }
          catch (err) { CB.toast(err.message, true); } finally { b.disabled = false; }
        }) : null].filter(Boolean);
      return h('article', {class: 'todo-item'}, h('div', {class: 'todo-top'},
        h('div', {class: 'todo-words'}, h('h3', {class: 'p-row-title', text: d.title}), h('p', {class: 'p-note', text: line}), d.checks ? h('p', {class: 'p-note', text: checksText(d.checks)}) : null),
        h('div', {class: 'todo-go'}, own)), buttons(project, 'content', d.id, d.google_doc, refresh));
    }
    again = kit.reader(list, () => kit.get(project, 'content_drafts_list'), (el, data, refresh) => {
      if (data.left_out) el.appendChild(kit.note((data.left_out === 1 ? 'One draft' : data.left_out + ' drafts')
        + ' could not be read. It may not have been saved completely. Your other drafts are below.'));
      if (!data.drafts.length) el.appendChild(kit.note('No content drafts yet.'));
      else el.appendChild(P.rows(data.drafts, d => row(d, refresh)));
    });
    return P.card({title: 'Content drafts', sub: 'Articles and page texts you are writing. Edit one in Google Docs, then bring the edits back.',
      action: small('New content draft', () => editor(null, () => again()))}, list);
  }

  /* ---------- Connections card ---------- */
  function connectionActions(card, slug) {
    const actions = h('div', {class: 'actions'}), active = () => actions.isConnected;
    let known = {};
    card.slot.appendChild(actions);
    card.set(docsStatus(null));
    function button(text, run, ghost) {
      const mark = text === 'Disconnect' ? null : CB.journey.icon('logo-google', 'g-logo sm'); // the mark leads to Google
      const b = h('button', {type: 'button', class: ghost ? 'btn ghost' : 'btn'}, mark, h('span', {text}));
      b.addEventListener('click', async () => {
        actions.inert = true;
        try { await run(); } catch (e) { if (!e.expired) card.set(docsStatus({error: e.message, store: e.store})); } finally { actions.inert = false; }
      });
      actions.appendChild(b);
    }
    async function load() {
      let state;
      try { state = await api.status(slug); } catch (e) { state = { error: e.message, store: e.store, unchecked: true }; }
      if (active()) draw(state);
    }
    function draw(state) {
      const over = CB.connectSteps.over(state), again = () => api.connect(slug, active, 'connections');
      known = state;
      card.set(docsStatus(state)); actions.replaceChildren();
      if (state.configured === false) return;
      if (state.connected) button(over ? 'Sign in again' : 'Reconnect Google Docs', again, !over);
      if (state.connected) button('Disconnect', () => {
        CB.connectSteps.confirmDisconnect('docs', async () => { await api.disconnect(slug); await load(); });
      }, true);
      else button(state.error ? 'Reconnect Google Docs' : 'Connect Google Docs', again);
    }
    CB.connectSteps.whenEnded('docs', slug, () => { if (active()) draw({...known, access: 'ended'}); });
    load();
  }

  CB.googleDocs = Object.assign({}, api, {docsStatus, checksText, needsConnect, buttons, contentCard, connectionActions});
})();
