/* Counts the errors people see, so that a fault shows up without anybody writing to us. Four fixed words go to our own
   server: the kind, the page name, the version and the browser family. No address, project, name or text of the error.
   CB.report(kind, detail): the detail is for the browser's own console only and is never sent. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var KINDS = ['offline', 'slow', 'refused', 'auth', 'busy', 'server', 'apify', 'other', 'script', 'unread', 'ended'];
  var SINGLE = ['inbox', 'activity', 'schedules', 'account', 'assistants', 'new'];
  var A_MINUTE = 20, SAME_MS = 5000;
  var script = document.currentScript && document.currentScript.src || '', ours = location.origin + '/app/';
  var version = (/bundle\.([0-9a-f]{12})\.js/.exec(script) || [])[1] || '';
  var started = 0, sent = 0, last = '', lastAt = 0, waiting = [];

  function pageName() {
    var path = String(location.hash || '').split('?')[0];
    if (!path || path === '#/') return 'projects';
    var m = /^#\/p\/[^/]+(?:\/(\w+))?(?:\/(\w+))?\/?$/.exec(path);
    if (m) return CB.nav.resolve(m[1], m[2]).section;
    var single = path.slice(2).replace(/\/$/, '');
    return SINGLE.indexOf(single) >= 0 ? single : 'other';
  }
  function browser() {
    var agent = navigator.userAgent || '';
    return /Edg/.test(agent) ? 'edge' : /Firefox|FxiOS/.test(agent) ? 'firefox' : /Chrome|CriOS/.test(agent) ? 'chrome' : /Safari/.test(agent) ? 'safari' : 'other';
  }
  function send(body) {
    // keepalive: it still goes out when the person leaves the page. The cookies stay here.
    return fetch('/api/problem/', { method: 'POST', keepalive: true, credentials: 'omit',
      headers: { 'Content-Type': 'application/json', 'X-Citebase-Session': '1' }, body: body })
      .catch(function () { if (waiting.length < 5) waiting.push(body); }); // no line: told when it is back
  }
  CB.report = function (kind) {
    try {
      if (CB.demo || !CB.cfg || !CB.cfg.oauth || !CB.cfg.oauth.session) return; // the sample, or a copy without our server
      var now = Date.now(), body = JSON.stringify({ kind: KINDS.indexOf(kind) >= 0 ? kind : 'other', page: pageName(), version: version, browser: browser() });
      if (body === last && now - lastAt < SAME_MS) return; // one trouble drawn twice
      if (now - started >= 60000) { started = now; sent = 0; }
      if (sent >= A_MINUTE) return;
      sent++; last = body; lastAt = now;
      send(body);
    } catch (_) { /* counting never gets in the way of the page */ }
  };
  window.addEventListener('online', function () { waiting.splice(0).forEach(send); });

  // The error pages and the "could not read" lines count themselves.
  ['errorView', 'readTrouble'].forEach(function (name) {
    var plain = CB[name];
    if (!plain) return;
    CB[name] = function (err) {
      var shown = plain.apply(this, arguments);
      CB.report(name === 'errorView' ? CB.explainError(err).kind : shown && shown.kind);
      return shown;
    };
  });

  // A fault in our own scripts. Add-ons of the browser and its harmless notes are not ours.
  window.addEventListener('error', function (e) {
    if (String(e.filename || '').indexOf(ours) === 0 && !/ResizeObserver loop/.test(e.message || '')) CB.report('script');
  });
  window.addEventListener('unhandledrejection', function (e) {
    if (String(e.reason && e.reason.stack || '').indexOf(ours) >= 0) CB.report('script');
  });
})();
