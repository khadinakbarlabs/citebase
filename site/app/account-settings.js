/* Look settings follow the account. The page paints from this browser's copy (../appearance.js); after sign-in the
   copy in the visitor's own Apify account is read once and applied when it is newer. Later changes are saved there
   after a short pause. A failed read or save never blocks or nags: the choice still applies in this browser.
   The landing page and the sample never load or save anything here. */
(function () {
  'use strict';
  var CB = window.CB, store = window.CitebasePrefs;
  var PAUSE_MS = 1200, UNKNOWN = 'unknown';
  var REDRAWN = ['view', 'projects', 'hide', 'setupHidden', 'resultSeen'];   // the rest is styled by attributes alone
  var account = '', session = null, base = null, timer = null, saving = false, isSettled = true, wantsDraw = false;

  // Only on the hosted dashboard, where the sign-in is kept: a local copy or the sample has no account copy.
  function available() {
    return !!store && !CB.demo && CB.hasProjectWork && (CB.cfg.oauth || {}).session !== false && CB.api === 'https://khadinakbar--citebase.apify.actor';
  }
  function mine() { return session !== null && session === CB.sessionId(); }
  // The account's copy can list the same choices in another order. That is no difference, so nothing is saved for it.
  function inOrder(v) { return v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().map(function (k) { return [k, v[k]]; }) : v; }
  function same(a, b) { return JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b)); }
  // What was changed on this page since `from`, so it can be laid over a copy that arrived later.
  function changes(from, now) {
    var out = {};
    Object.keys(now).forEach(function (k) { if (!same(from[k], now[k])) out[k] = now[k]; });
    return out;
  }
  // Which copy counts, before this page's own changes: the newer of the account's and this browser's. A copy left
  // by another account, or by a visit that could not tell whose it was, is never used here.
  function winner(from, remote, whose) {
    var own = from.account === whose;
    if (remote && !(own && from.changedAt > remote.changed_at)) return { prefs: remote.prefs, changedAt: remote.changed_at };
    return own || !from.account ? { prefs: from.prefs, changedAt: from.changedAt } : { prefs: store.fresh(), changedAt: 0 };
  }
  function redraw(before) {
    var after = store.get();
    var needed = wantsDraw || REDRAWN.some(function (k) { return !same(before[k], after[k]); });
    wantsDraw = false;
    // An open window or a half-typed field is left alone; the next page shows the new choice.
    var busy = document.querySelector('dialog[open]') || (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
    if (needed && !busy && CB.fullUI) CB.fullUI.changed();
  }
  function apply(reply) {
    var remote = reply.settings, now = store.record(), changed = changes(base.prefs, now.prefs), touched = Object.keys(changed).length > 0;
    var best = winner(base, remote, reply.account), wanted = Object.assign({}, best.prefs, changed);
    account = reply.account;
    // Nothing was ever chosen: there is nothing to save, only another account's look to put away.
    if (!remote && !touched && !best.changedAt && same(wanted, store.fresh())) {
      if (same(now.prefs, wanted)) store.own(account); else store.adopt(wanted, 0, account);
      return;
    }
    var stamp = touched ? Math.max(now.changedAt, (remote ? remote.changed_at : 0) + 1) : best.changedAt || Date.now();
    store.adopt(wanted, stamp, account);
    if (!remote || !same(remote.prefs, store.get())) later();
  }
  async function load() {
    var before = store.get();
    try {
      var reply = await CB.tool('dashboard_settings_read', {});
      if (!mine() || !reply || !/^[a-f0-9]{16}$/.test(reply.account || '')) return;
      apply(reply);
    } catch (_) { /* This browser's choice stays; the next change or visit tries again. */ }
    finally { if (mine() && !isSettled) { isSettled = true; redraw(before); } }
  }
  function later() { clearTimeout(timer); timer = setTimeout(save, PAUSE_MS); }
  async function save() {
    clearTimeout(timer); timer = null;
    if (!mine()) return;
    if (saving) { later(); return; }
    saving = true;
    try {
      if (!account) { await load(); if (!mine() || !account) return; }
      var sent = store.record();
      if (sent.account !== account) return;
      var reply = await CB.tool('dashboard_settings_save', { account: account, prefs: sent.prefs, changed_at: sent.changedAt });
      if (mine()) settle(sent, reply);
    } catch (_) { /* Kept in this browser and sent again with the next change or visit. */ }
    finally { saving = false; }
  }
  function settle(sent, reply) {
    var now = store.record(), before = store.get();
    if (!same(now.prefs, sent.prefs)) { later(); return; }   // changed again while this was on its way
    store.adopt(reply.settings.prefs, reply.settings.changed_at, account);
    if (!reply.saved) redraw(before);   // another device made a newer choice
  }

  window.addEventListener('citebase-prefs', function () {
    if (!mine()) return;
    if (!account) store.own(UNKNOWN);   // not known yet whose browser copy this is: never hand it to a later sign-in
    later();
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden && timer) save(); });

  CB.accountSettings = {
    start: function () {
      if (!available()) return;
      session = CB.sessionId(); account = ''; base = store.record(); isSettled = false;
      load();
    },
    // False only while the account's copy is on its way. A one-time panel waits for it, then the page draws again.
    settled: function () { if (!isSettled) wantsDraw = true; return isSettled; },
    // Forgets projects that no longer exist. `list` is the account's complete list of saved projects.
    keepOnly: function (list) {
      if (!store || CB.demo || !mine() || !account || !list.length) return;
      var now = store.get(), known = function (slug) { return list.indexOf(slug) >= 0; };
      store.set(Object.assign(now, { setupHidden: now.setupHidden.filter(known), resultSeen: now.resultSeen.filter(known) }));
    },
    drop: function (project) {
      if (!store || CB.demo) return;
      var now = store.get(), other = function (slug) { return slug !== project; };
      store.set(Object.assign(now, { setupHidden: now.setupHidden.filter(other), resultSeen: now.resultSeen.filter(other) }));
    }
  };
})();
