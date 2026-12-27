/* Slack alerts in the dashboard: the Connections card actions, and a quiet "send queued alerts" call
   when a project is opened (the weekly check queues alerts; only the dashboard can send them). */
(function () {
  'use strict';
  var CB = window.CB;
  var FLUSH_EVERY_MS = 10 * 60 * 1000;

  // Card status (pure; covered by tests/browser/slack_ui.test.cjs).
  function slackStatus(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'Slack alerts are not switched on for this Citebase website yet.' };
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'Slack', 'Your Slack connection ended. The channel may be archived, or the app was removed.');
    if (over) return over;
    if (state.error) return CB.connectionTrouble(state, 'Reconnect Slack');
    if (!state.connected) return { tone: 'off', label: 'Not set up',
      detail: 'Add to Slack and pick one channel. Alerts and a weekly summary will show up there.' };
    var where = (state.channel || 'your channel') + (state.team ? ' in ' + state.team : '');
    if (state.needs_reconnect) return { tone: 'action', label: 'Needs action', account: where,
      detail: 'Slack stopped accepting messages for this channel (it may be archived or the app removed). Sign in again.' };
    return { tone: 'good', label: 'Connected', account: where,
      sync: state.last_sent ? 'Last message ' + CB.day(state.last_sent) : 'No message sent yet. Choose Send test message.',
      detail: 'Alerts are sent when you open this project after a weekly check.' };
  }

  async function call(project, action) {
    var response = await fetch('/api/slack/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: action, project: project }) });
    var data = await response.json();
    if (data.expired && action !== 'status' && CB.connectSteps) CB.connectSteps.ended('slack', project);
    if (!response.ok) throw Object.assign(Error(data.error || 'Slack is unavailable.'), { store: data.store, expired: data.expired === true });
    return data;
  }

  // Connections card: connect, send test message, disconnect.
  function actions(card, slug) {
    var h = CB.h, box = h('div', { class: 'actions' }), note = h('p', { class: 'cn-fact', 'aria-live': 'polite' });
    note.hidden = true;
    card.slot.append(box, note);
    card.set(slackStatus(null));
    var active = function () { return box.isConnected; }, known = {};
    function say(text) { note.hidden = !text; note.textContent = text || ''; }
    function button(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn' }, h('span', { text: text }));
      b.addEventListener('click', async function () {
        box.inert = true;
        try { await run(); } catch (e) { say(e.expired ? '' : e.message); } finally { box.inert = false; }
      });
      box.appendChild(b);
    }
    async function connect() {
      var account = CB.sessionId ? CB.sessionId() : null, result = await call(slug, 'connect');
      if ((CB.sessionId && account !== CB.sessionId()) || !active()) return;
      CB.connectSteps.leave('slack', slug);
      location.assign(result.url);
    }
    async function load() {
      var state;
      try { state = await call(slug, 'status'); } catch (e) { state = { error: e.message, store: e.store, unchecked: true }; }
      if (active()) draw(state);
    }
    function draw(state) {
      var over = CB.connectSteps.over(state) || state.needs_reconnect;
      known = state;
      card.set(slackStatus(state)); box.replaceChildren();
      if (state.configured === false) return;
      // Slack's own screen is where the channel is picked; back here, say which one it was.
      if (CB.connectSteps.arrived('slack', slug) && state.connected && !over) { say('Connected: ' + slackStatus(state).account); if (card.openUp) card.openUp(); }
      if (!state.connected || over || state.error) button(over ? 'Sign in again' : state.connected || state.error ? 'Reconnect Slack' : 'Add to Slack', connect);
      if (state.connected && !over) button('Send test message', async function () {
        var r = await call(slug, 'test'); CB.toast('Test message sent to ' + (r.channel || 'your channel') + '.', { tone: 'ok', ms: 9000 }); await load();
      });
      if (state.connected && !over) button('Change', connect, true);
      if (state.connected) button('Disconnect', function () {
        CB.connectSteps.confirmDisconnect('slack', async function () {
          await call(slug, 'disconnect');
          card.tell('Disconnected. Citebase stopped sending. To remove the app from Slack too, open Slack’s app settings.');
          await load();
        });
      }, true);
    }
    CB.connectSteps.whenEnded('slack', slug, function () { if (active()) draw(Object.assign({}, known, { access: 'ended' })); });
    load();
  }

  // Sends queued alerts at most every 10 minutes per project, silently.
  var lastFlush = {};
  function projectInView() {
    var m = /^#\/p\/([a-z0-9-]+)/.exec(location.hash || '');
    return m ? m[1] : null;
  }
  function flush() {
    var slug = projectInView();
    if (!slug || !CB.token || CB.demo || !CB.hasProjectWork) return;
    if (Date.now() - (lastFlush[slug] || 0) < FLUSH_EVERY_MS) return;
    lastFlush[slug] = Date.now();
    call(slug, 'flush').catch(function () {});
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('hashchange', flush);
    // This file arrives after the page itself, so the page has mostly loaded already.
    if (document.readyState === 'complete') setTimeout(flush, 3000);
    else window.addEventListener('load', function () { setTimeout(flush, 3000); });
  }

  CB.slackUI = { status: slackStatus, actions: actions, call: call, flush: flush };
})();
