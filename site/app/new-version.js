/* An open tab learns that a new version of the dashboard is live. The page carries its own version (index.html) and the
   website its newest one (version.json); both are written by scripts/build_site.py. It is looked at when the tab comes
   back to the front and every 15 minutes. The line is never shown while something is half typed or a window is open. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var EVERY_MS = 15 * 60000, PAUSE_MS = 60000, SOON_MS = 3000;
  var mark = document.querySelector('meta[name="version"]'), own = mark ? mark.content : '';
  var newest = own, dismissed = '', asked = 0, line = null;

  function drawn() {
    return h('div', { class: 'toast2 info version-line', role: 'status' }, CB.icon('info', 'fb-icon'), h('span', { class: 'toast-text', text: 'A new version is ready' }),
      h('button', { type: 'button', class: 'toast-act', text: 'Reload', onclick: function () { if (CB.redraw.typing()) settle(); else location.reload(); } }),
      h('button', { type: 'button', class: 'toast-x', 'aria-label': 'Dismiss', onclick: function () { dismissed = newest; settle(); } }, CB.icon('x', 'fb-icon')));
  }
  // Puts the line on the page or takes it away, whichever is right now.
  function settle() {
    var wanted = newest !== own && newest !== dismissed && !CB.redraw.typing(), there = !!line && line.isConnected;
    if (wanted === there) return;
    if (!wanted) { line.remove(); return; }
    line = drawn();
    (document.querySelector('.toast-dock') || document.body).appendChild(line);
  }
  function look() {
    if (!own || document.hidden) return Promise.resolve();
    asked = Date.now();
    return fetch('version.json', { cache: 'no-store' }).then(function (answer) { return answer.ok ? answer.json() : null; }).then(function (found) {
      if (found && typeof found.version === 'string' && found.version) newest = found.version;
      settle();
    }).catch(function () { /* No answer: it is looked at again later. */ });
  }
  function back() { if (!document.hidden && Date.now() - asked >= PAUSE_MS) look(); }
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);
  setInterval(look, EVERY_MS);
  setInterval(settle, SOON_MS);
  CB.newVersion = { look: look };
})();
