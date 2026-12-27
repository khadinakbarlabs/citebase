/* Outlook / Microsoft 365: send approved outreach emails and see replies to them. Talks to /api/microsoft/. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var KINDS = { other: 'Reply', auto_reply: 'Automatic reply', bounced: 'Could not be delivered', unsubscribe: 'Asked to stop', maybe_stop: 'May ask you to stop' };

  /* ---------- status logic (pure; covered by tests/browser/outlook_ui.test.cjs) ---------- */
  function status(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'Outlook is not switched on for this Citebase website yet.' };
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'Microsoft');
    if (over) return over;
    if (state.error) return CB.connectionTrouble(state, 'Reconnect Outlook');
    if (!state.connected) return { tone: 'off', label: 'Not set up',
      detail: 'Connect Outlook to send outreach emails you approve from your own address, and to see replies to them.' };
    return { tone: 'good', label: 'Connected', account: state.account || undefined,
      detail: 'Ready to send outreach emails. Every email waits for your yes, unless you turn on autopilot. Citebase only looks at replies to emails it sent.' };
  }

  async function call(project, action, extra) {
    var response = await fetch('/api/microsoft/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ project: project, service: 'outlook', action: action }, extra || {})) });
    var data = await response.json();
    if (data.expired && action !== 'status' && CB.connectSteps) CB.connectSteps.ended('outlook', project);
    if (!response.ok) throw Object.assign(Error(data.error || 'Outlook is unavailable.'), { store: data.store, expired: data.expired === true,
      answered: true, outcome: data.status, released: data.released === true });
    return data;
  }
  async function connect(project, active, returnTo) {
    var account = CB.sessionId(), result = await call(project, 'connect', { return_to: returnTo });
    if (account !== CB.sessionId() || (active && !active())) return;
    if (CB.connectSteps) CB.connectSteps.leave('outlook', project);
    location.assign(result.url);
  }

  // Connections card: status, connect and disconnect.
  function manage(card, slug) {
    var actions = h('div', { class: 'actions' });
    var active = function () { return actions.isConnected; }, known = {};
    card.slot.appendChild(actions);
    card.set(status(null));
    function button(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
      b.addEventListener('click', async function () {
        actions.inert = true;
        try { await run(); } catch (e) { if (!e.expired) card.set(status({ error: e.message, store: e.store })); } finally { actions.inert = false; }
      });
      actions.appendChild(b);
    }
    async function load() {
      var state;
      try { state = await call(slug, 'status'); } catch (e) { state = { error: e.message, store: e.store, unchecked: true }; }
      if (active()) draw(state);
    }
    function draw(state) {
      var over = CB.connectSteps.over(state), again = function () { return connect(slug, active, 'connections'); };
      known = state;
      card.set(status(state)); actions.replaceChildren();
      if (state.configured === false) return;
      if (state.connected) button(over ? 'Sign in again' : 'Reconnect Outlook', again, !over);
      if (state.connected) button('Disconnect', function () {
        CB.connectSteps.confirmDisconnect('outlook', async function () { await call(slug, 'disconnect'); await load(); });
      }, true);
      else button(state.error ? 'Reconnect Outlook' : 'Connect Outlook', again);
    }
    CB.connectSteps.whenEnded('outlook', slug, function () { if (active()) draw(Object.assign({}, known, { access: 'ended' })); });
    load();
  }

  function replyRow(r) {
    return h('article', { class: 'work-row' },
      h('div', { class: 'record-meta' }, h('span', { class: 'record-state', text: KINDS[r.classification] || 'Reply' }),
        h('span', { text: CB.day(r.receivedDate) })),
      h('h4', { text: r.from }), h('p', { text: r.subject || '(no subject)' }),
      r.snippet ? h('p', { class: 'work-preview', text: r.snippet }) : null);
  }
  // What one look for replies found. "No new replies" is said only when every conversation was read.
  function checkedWords(r) {
    var many = function (n, one, more) { return n + ' ' + (n === 1 ? one : more); };
    var words = r.added ? [many(r.added, 'new reply', 'new replies') + ' saved.'] : r.left ? [] : [r.checked ? 'No new replies.' : 'No emails sent from Outlook yet.'];
    if (r.stopped) words.push(many(r.stopped, 'person', 'people') + ' will get no more emails.');
    if (r.to_read) words.push(many(r.to_read, 'reply', 'replies') + ' may ask you to stop. Read ' + (r.to_read === 1 ? 'it' : 'them') + ' before you write again.');
    if (r.unreadable) words.push('Outlook could not open ' + many(r.unreadable, 'conversation', 'conversations') + '. Read those in Outlook yourself.');
    if (r.left) words.push((r.busy ? 'Outlook stopped answering. ' : '') + many(r.left, 'conversation is', 'conversations are') + ' not read yet. Check again to go on.');
    return words.join(' ');
  }
  // Outreach page: saved Outlook replies and a button to check for new ones. Mail text shows as plain text only.
  function repliesCard(project, changed) {
    var list = h('div'), note = h('p', { class: 'muted', 'aria-live': 'polite' }), tools = h('div', { class: 'work-buttons' });
    var box = h('section', { class: 'card work-card', 'data-outlook-replies': '' }, h('h3', { text: 'Replies in Outlook' }), note, tools, list);
    var account = CB.sessionId();
    var active = function () { return account === CB.sessionId(); };
    function show(replies) {
      var rows = (replies || []).slice(0, 50).map(replyRow);
      list.replaceChildren.apply(list, rows.length ? rows : [h('p', { class: 'muted', text: 'No replies saved yet.' })]);
    }
    async function check(b) {
      b.disabled = true; note.textContent = 'Checking Outlook for replies…';
      try {
        var result = await call(project, 'replies');
        if (!active()) return;
        show(result.replies);
        note.textContent = checkedWords(result);
        if ((result.added || result.stopped || result.to_read) && changed) changed();
      } catch (e) { if (active()) note.textContent = e.message; }
      finally { b.disabled = false; }
    }
    var slow = null;
    async function load() {
      var state, saved, lost;
      if (slow) slow.stop();
      slow = CB.retry.slowly(box, load);
      try { state = await call(project, 'status'); } catch (e) { state = { error: e.message, store: e.store, unchecked: true }; }
      try { saved = await CB.work(project, 'outlook_replies_save', { replies: [] }); } catch (e) { saved = null; lost = e; }
      slow.stop();
      if (!active()) return;
      var replies = (saved && saved.replies) || [];
      if (state.unchecked || !saved) CB.retry.watch(box, load);
      box.hidden = state.configured === false && !replies.length;
      if (box.hidden) return;
      if (saved) show(replies);
      // One sentence and one button, also when neither could be read.
      else list.replaceChildren.apply(list, state.unchecked ? [] : [CB.retry.note(lost, 'your saved replies', load)]);
      tools.replaceChildren();
      if (state.connected) {
        note.textContent = 'Citebase only looks at replies to emails it sent from your Outlook.';
        var b = h('button', { type: 'button', class: 'btn small', text: 'Check Outlook for replies' });
        b.addEventListener('click', function () { check(b); });
        tools.appendChild(b);
      } else if (state.configured) {
        note.textContent = 'Connect Outlook to send approved emails and see replies here.';
        var c = h('button', { type: 'button', class: 'btn small', text: 'Connect Outlook' });
        c.addEventListener('click', function () { connect(project, active, 'outreach').catch(function (e) { note.textContent = e.message; }); });
        tools.appendChild(c);
      } else if (state.unchecked) {
        note.textContent = CB.checkFailed(state);
        tools.appendChild(h('button', { type: 'button', class: 'btn ghost small', text: 'Try again', onclick: load }));
      } else note.textContent = state.error || '';
    }
    if (CB.demo || !CB.token) box.hidden = true; else load();
    return box;
  }

  CB.outlookUI = {
    status: status, checkedWords: checkedWords, manage: manage, repliesCard: repliesCard, connect: connect,
    state: function (project) { return call(project, 'status'); },
    disconnect: function (project) { return call(project, 'disconnect'); },
    send: function (project, draft) { return call(project, 'send', { draft: draft }); },
    look: function (project, email) { return call(project, 'look', email); },
    replies: function (project) { return call(project, 'replies'); }
  };
})();
