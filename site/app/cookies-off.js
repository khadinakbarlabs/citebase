/* The sign-in is kept in a cookie. A browser that blocks cookies cannot stay signed in, so the dashboard says that
   first, with the way to allow them, instead of a sign-in that never works. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var WAYS = [
    ['Chrome or Edge', 'Open the browser settings, then Privacy and security, then Site settings. Allow sites to save data on your device.'],
    ['Safari on a Mac', 'Open Safari settings, then Advanced or Privacy. Turn off “Block all cookies”.'],
    ['Safari on an iPhone', 'Open the Settings app, then Apps, Safari, Advanced. Turn off “Block All Cookies”.'],
    ['Firefox', 'Open the browser settings, then Privacy & Security. Choose “Standard” protection.']
  ];
  function view() {
    return h('section', { class: 'err2 is-other cookies-off' }, h('div', { class: 'err-mark' }, CB.icon('alert')),
      h('div', { class: 'err-body' }, h('h2', { text: 'Citebase needs cookies to keep you signed in' }),
        h('p', { text: 'Your browser blocks them for this site. Allow cookies for ' + location.hostname + ', then reload the page.' }),
        h('div', { class: 'err-actions' }, h('button', { type: 'button', class: 'btn', text: 'Reload', onclick: function () { location.reload(); } }),
          h('a', { class: 'btn ghost', href: './?demo=1', text: 'See a sample project' })),
        h('details', { class: 'err-more', open: true }, h('summary', { text: 'How to allow cookies' }),
          h('dl', { class: 'cookie-ways' }, WAYS.map(function (way) { return [h('dt', { text: way[0] }), h('dd', { text: way[1] })]; })))));
  }
  CB.cookiesOffView = view;
})();
