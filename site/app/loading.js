/* What stands on a page while its answer is on the way: the page itself in pencil. Every block sits where the real one
   comes, so nothing moves when it arrives, and what is known already (the name of a project) is there in full.
   One sentence says what is loading. It never spins: the light over the blocks (loading.css) shows that it goes on. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, s = CB.s;
  var SWEEP_MS = 2400; // one pass of the light, as in loading.css

  /* ---------- the pencil ---------- */
  function ink(size, end) { return h('i', { class: 'ink ink-' + size + (end ? ' ink-end' : '') }); }
  function many(n, make) { return Array.from({ length: n }, function (_, i) { return make(i); }); }
  function box(cls, kids) { return h('div', { class: cls }, kids); }
  function row(i) { return box('b-row', [ink('dot'), ink(i % 2 ? 'm' : 'l'), ink('xs', true)]); }
  function meter() { return box('b-row b-meter', [ink('dot'), ink('s'), ink('track'), ink('xs', true)]); }
  // A plain rising stroke, the same on every page. It is not somebody's number: it has no scale and no words.
  function line() {
    return s('svg', { class: 'b-line', viewBox: '0 0 120 32', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      s('path', { d: 'M0 25 C20 25 24 19 42 20 S70 15 84 13 S108 7 120 5' }));
  }
  function title(say) { return say || ink('s'); }
  function number() { return box('b-number', [ink('s'), ink('big')]); }
  function list(n, say) { return box('b-card', [title(say), many(n, row)]); }
  function tiles() { return box('b-tiles', many(4, function () { return box('b-card b-tile', [ink('s'), ink('big')]); })); }

  var SHAPES = {
    projects: function (say, table) {
      return [box('b-card b-directory', [say || null, tiles(), box('b-row', [ink('field'), ink('s', true)]),
        table ? many(5, row) : box('b-three', many(3, function () { return box('b-card b-tile', [box('b-row', [ink('badge'), ink('m')]), ink('l'), ink('m')]); }))])];
    },
    home: function (say) {
      return [box('b-row b-bar', [title(say)]),
        box('b-card b-lead', [number(), line(), box('b-stack', many(4, meter))]),
        box('b-two', many(2, function () { return box('b-card b-score', [number(), line()]); })),
        box('b-wide', [list(3), box('b-card', [ink('m'), many(4, meter)])])];
    },
    answers: function (say) {
      return [box('b-card b-lead b-answers', [box('b-number', [title(say), ink('big'), ink('m')]), box('b-stack', many(4, meter))]), box('b-two', [list(5), list(5)])];
    },
    chart: function (say) { return [box('b-card b-chart', [title(say), line()]), list(5)]; },
    tiles: function (say) { return [tiles(), list(6, say)]; },
    score: function (say) { return [box('b-row b-bar b-tall', [title(say)]), box('b-card b-ring', [ink('ring'), box('b-stack', [ink('m'), ink('l')])]), list(4)]; },
    rows: function (say) { return [list(6, say)]; },
    form: function (say) { return [box('b-card b-form', [title(say), many(4, function () { return box('b-field', [ink('s'), ink('field')]); })])]; },
    steps: function () { return [box('b-card b-steps', many(5, function () { return box('b-stack', [ink('xs'), ink('dot')]); }))]; },
    part: function () { return [box('b-stack', many(3, row))]; }
  };
  // The sections of a project (nav-map.js), by what fills their first screen.
  var SECTIONS = { home: 'home', answers: 'answers', search: 'chart', traffic: 'chart', questions: 'tiles', competitors: 'tiles', site: 'score', setup: 'form', assistants: 'form' };
  function prefersTable() { return !!window.CitebasePrefs && window.CitebasePrefs.get().projects === 'table'; }
  // section: a section of a project, or the name of a shape. say: the sentence, for a page that has no head to hold it.
  CB.bones = function (section, say) {
    var shape = SHAPES[section] ? section : SECTIONS[section] || 'rows';
    var el = h('div', { class: 'bones of-' + shape }, SHAPES[shape](say, shape === 'projects' && prefersTable()));
    // The light goes on where it was, also when one screen of waiting follows another.
    el.style.setProperty('--at', '-' + Math.round(performance.now() % SWEEP_MS) + 'ms');
    return el;
  };

  /* ---------- the head: what is known already, and the sentence ---------- */
  function known(o) {
    if (o.name) return box('load-who', [CB.journey.badge(o.name, 'lg'), box('load-name', [h('b', { text: o.name }), o.site ? h('span', { text: o.site }) : null])]);
    if (o.title) return box('load-who', h('b', { text: o.title }));
    return box('load-who', [ink('badge'), box('load-name', [ink('title'), ink('s')])]);
  }
  function tabs(n) { return box('load-tabs', many(n, function () { return ink('xs'); })); }

  // "Apify is still opening your account. Trying again.": a line a screen can hold. It shows itself while requests wait
  // for that (CB.accountWait in core.js; feedback.js turns every one of them on and off).
  CB.waitNote = function () {
    var on = CB.accountWait.active();
    return h('p', { class: 'wait-note' + (on ? ' is-on' : ''), role: 'status', text: on ? CB.accountWait.text : '' });
  };

  var SLOW_MS = 3000, VERY_SLOW_MS = 16000, STUCK_MS = 30000;
  /* o: the name of a section, for the inside of a page that has its head; or {section, name, site, title, tabs} for a whole
     page. engine: the answer comes from the person's own Apify account, which may have to start first.
     again: asks once more, for the button that shows when no answer came for a long time. The first one may still come. */
  CB.loadingView = function (host, text, o, again) {
    var whole = !!o && typeof o === 'object', note = h('span', { class: 'load-note' });
    var say = box('load-say', [h('p', { class: 'load-line' }, h('span', { text: text }), note), CB.waitNote()]);
    var el = h('div', { class: 'loading2' + (whole ? ' is-whole' : ''), role: 'status', 'aria-live': 'polite' },
      whole ? [box('load-head', [known(o), say]), o.tabs ? tabs(o.tabs) : null, CB.bones(o.section)] : CB.bones(o || 'rows', say));
    host.appendChild(el);
    function tell(words) { if (el.isConnected) note.textContent = words; }
    var timers = [
      setTimeout(function () { tell(again && !CB.demo ? 'Still working. Citebase is starting in your Apify account.' : 'Still working.'); }, SLOW_MS),
      setTimeout(function () { tell('This is taking longer than usual. Keep this tab open; it continues on its own.'); }, VERY_SLOW_MS)];
    if (again) timers.push(setTimeout(function () { if (el.isConnected) say.appendChild(h('div', { class: 'load-slow' }, CB.retry.button(again))); }, STUCK_MS));
    return { el: el, stop: function () { timers.forEach(clearTimeout); } };
  };

  // The page of the address that is open, while the sign-in is checked and nothing is known yet.
  CB.loadingHere = function () {
    var at = /^#\/p\/[^/?]+(?:\/([^/?]*))?(?:\/([^/?]*))?/.exec(location.hash);
    if (!at) return { section: /^#\/.+/.test(location.hash) ? 'rows' : 'projects' };
    var where = CB.nav.resolve(at[1], at[2]);
    return { section: where.section, tabs: where.page.sections.length > 1 ? where.page.sections.length : 0 };
  };
})();
