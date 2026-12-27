/* Runs before everything else and needs nothing else. When a script, a style sheet or the settings file of the
   dashboard does not arrive, the page says so and offers Reload, instead of staying empty or half there.
   Parts that are fetched later are watched by late.js. app.js sets CB.started when the dashboard runs. */
(function () {
  'use strict';
  var SLOW_MS = 8000, VERY_SLOW_MS = 30000;
  var boot = window.CB_BOOT = { failed: false };
  var isRead = document.readyState !== 'loading';

  // An address inside a project: the sidebar keeps the room of the project switcher until its name is read (places.css).
  if (/^#\/p\/./.test(location.hash)) document.documentElement.classList.add('opens-project');

  document.documentElement.classList.add('booted');   // the sentence in index.html for a page without any script stays away

  // Somebody who was not signed in before gets the page without the menu from the first moment, so the sign-in page does
  // not jump into its place. The body is there a moment later than this script, and before anything is painted.
  function wasHere() {
    try { return /[?&](?:demo|code|signin)=/.test(location.search) || !!localStorage.getItem('cb.frame') || !!sessionStorage.getItem('cb.t'); } catch (_) { return true; }
  }
  if (!wasHere() && window.MutationObserver) {
    var body = new MutationObserver(function () { if (document.body) { document.body.classList.remove('is-in'); body.disconnect(); } });
    body.observe(document.documentElement, { childList: true });
  }

  function started() { return !!(window.__CB && window.CB && window.CB.started); }
  function make(tag, words, name) {
    var el = document.createElement(tag);
    el.textContent = words; el.className = name || '';
    return el;
  }
  function reloadButton() {
    var button = make('button', 'Reload', 'btn');
    button.setAttribute('type', 'button');
    button.addEventListener('click', function () { location.reload(); });
    return button;
  }
  function show() {
    var box = make('main', '', 'boot-lost');
    box.setAttribute('role', 'alert');
    box.append(make('h1', 'The dashboard did not load. Reload the page.'),
      make('p', 'Your projects are safe. If this keeps happening, check your connection.'), reloadButton());
    document.title = 'Citebase did not load';
    document.body.className = 'boot-over shell-ready';
    document.body.replaceChildren(box);
  }
  function fail() {
    if (boot.failed) return;
    boot.failed = true;
    if (isRead) show();
  }
  function ownFile(el) {
    if (!el || !el.tagName || (el.dataset && el.dataset.late)) return false;
    return el.tagName === 'SCRIPT' || (el.tagName === 'LINK' && /stylesheet/.test(el.rel || ''));
  }
  // A file that does not arrive tells only its own element, so the page listens on the way down.
  window.addEventListener('error', function (event) { if (ownFile(event.target)) fail(); }, true);
  document.addEventListener('DOMContentLoaded', function () {
    isRead = true;
    if (boot.failed) show();
    else if (!started()) fail();   // a file that arrived empty or broken
  });

  function note() { return document.querySelector('#main .load-note'); }
  setTimeout(function () {
    if (!started() && !boot.failed && note()) note().textContent = 'This is taking longer than usual. The page goes on by itself.';
  }, SLOW_MS);
  setTimeout(function () {
    if (started() || boot.failed || !note()) return;
    note().textContent = 'Still not here. You can wait, or reload the page. ';
    note().appendChild(reloadButton());
  }, VERY_SLOW_MS);
})();
