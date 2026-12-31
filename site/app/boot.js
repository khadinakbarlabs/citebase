/* Runs before everything else and needs nothing else. When a script, a style sheet or the settings file of the
   dashboard does not arrive, the page says so and offers Reload, instead of staying empty or half there.
   Parts that are fetched later are watched by late.js. app.js sets CB.started when the dashboard runs. */
(function () {
  'use strict';
  var SLOW_MS = 8000, VERY_SLOW_MS = 30000;
  var boot = window.CB_BOOT = { failed: false };
  var isRead = document.readyState !== 'loading', root = document.documentElement;

  // An address inside a project: the sidebar keeps the room of the project switcher until its name is read (places.css).
  if (/^#\/p\/./.test(location.hash)) root.classList.add('opens-project');

  root.classList.add('booted');   // the sentence in index.html for a page without any script stays away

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

  function find(name) { return document.querySelector('#main .' + name); }
  function note() { return find('load-note'); }

  // The grey blocks take the shape of the page in the address, as CB.bones.at does (loading.js).
  var at = /^#\/p\/[^/?]+(?:\/(\w+))?(?:\/(\w+))?/.exec(location.hash);
  function shape() {
    if (!at) return (/^#\/(activity|schedules|account)\b/.exec(location.hash) || [0, 'projects'])[1];
    var a = at[1] || 'home', b = at[2] || '';
    var s = /^home\/todo$|^answers\/(questions|competitors|evidence)$|^google\/(traffic|keywords)$/.test(a + '/' + b) ? b : a;
    return /^(todo|answers|questions|competitors|search|traffic|keywords|site|outreach|reports|settings)$/.test(s) ? s :
      /^(all|setup|connections|schedules|assistants)$/.test(s) ? 'settings' :
      s === 'google' ? 'search' : s === 'evidence' ? 'questions' : 'home';
  }
  var seen = window.MutationObserver && new MutationObserver(function () {
    var bones = find('bones');
    if (!bones) return;
    seen.disconnect();
    bones.className = 'bones is-' + shape() + (at ? ' in-project' : '');
  });
  if (seen) seen.observe(root, { childList: true, subtree: true });

  setTimeout(function () {
    if (!started() && !boot.failed && note()) note().textContent = 'This is taking longer than usual. The page goes on by itself.';
  }, SLOW_MS);
  setTimeout(function () {
    if (started() || boot.failed || !note()) return;
    note().textContent = 'Still not here. You can wait, or reload the page. ';
    note().appendChild(reloadButton());
  }, VERY_SLOW_MS);
})();
