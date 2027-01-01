/* The parts of the dashboard that are fetched when they are first needed. Which file is in which part is written in
   index.html (the LATE lines); scripts/build_site.py makes one file of each part and names it in the page.
   Here: which page needs which part, and what a person sees while a part is on its way or when it does not arrive.
   A page that is not split (tests that load the files one by one) has every part from the start. */
(function () {
  'use strict';
  var CB = window.CB, F = CB.flows;
  // sample: the made-up projects of ?demo=1. setup: a new website and Project setup. results: questions, answers, rivals,
  // keywords and search. tools: to-dos, outreach, reports, checks, connections and settings.
  var ALL = ['setup', 'results', 'tools'], SAMPLE = ['sample'];
  var PAGES = {
    home: [], answers: ['results'], questions: ['results'], competitors: ['results'], keywords: ['results'],
    search: ['results', 'tools'], traffic: ALL, setup: ALL,
    todo: ['tools'], evidence: ['tools'], site: ['tools'], outreach: ['tools'], reports: ['tools'], all: ['tools'],
    connections: ['tools'], schedules: ['tools'], assistants: ['tools'],
    '/activity': [], '/schedules': ['tools'], '/account': ['tools'], '/assistants': ['tools']
  };
  var LOST = 'Could not reach Citebase, so this part of the dashboard did not load.';
  var OPENING_MS = 700, WARM_MS = 1500;
  var parts = {}, whole = {};   // name -> {state: 'asked' or 'here', done: promise}

  function fileOf(name) { var mark = document.querySelector('meta[name="late-' + name + '"]'); return mark ? mark.content : ''; }
  function fetchPart(name, file) {
    var part = parts[name] = { state: 'asked' };
    part.done = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = file; script.async = false; script.dataset.late = name;   // boot.js leaves these to this file
      script.onload = function () { if (whole[name]) { part.state = 'here'; resolve(); } else script.onerror(); };
      script.onerror = function () {
        script.remove(); delete parts[name];
        // After a new version the file of this page can be gone: the notice with Reload is the way out then.
        if (CB.newVersion) CB.newVersion.look();
        reject(new Error(LOST));
      };
      document.head.appendChild(script);
    });
    return part;
  }
  // The last line of each part calls this (scripts/build_site.py). A file that did not get there is not the part: a guest
  // network, for example, may send its own sign-in page in its place.
  function came(name) { whole[name] = true; }
  function load(names) {
    return Promise.all(names.map(function (name) {
      var file = fileOf(name);
      return file ? (parts[name] || fetchPart(name, file)).done : null;
    })).then(function () {});
  }
  function ready(names) { return names.every(function (name) { return !fileOf(name) || (!!parts[name] && parts[name].state === 'here'); }); }
  // The parts a page needs, by the name of its section (nav-map.js) or its own address. The sample answers from every part.
  function page(name) {
    if (!PAGES[name]) throw new Error('late.js does not say which parts the page "' + name + '" needs.');
    return CB.demo && name !== 'home' ? ALL : PAGES[name];
  }

  // Draws a page into host once its parts are here. still(): whether the person is still on that page.
  function show(host, names, still, draw) {
    if (ready(names)) { draw(); return; }
    function arrived() { if (still()) { CB.clear(host); draw(); } }
    function open() {
      CB.clear(host);
      var view = CB.loadingView(host, 'Opening this page…', CB.bones.at(location.hash).shape);
      return load(names).then(function () { view.stop(); arrived(); }, function (error) {
        view.stop();
        // The page asks for the part again by itself too. The card stays until it is there.
        if (still()) CB.retry.watch(CB.clear(host).appendChild(CB.errorView(error, open)), function () { return load(names).then(arrived); }, CB.redraw.free);
        throw error;
      });
    }
    open().catch(function () { /* The card says it. */ });
  }

  // A button whose window is in a late part. The part puts its own function in this place when it arrives, or the one
  // that was here already can do its work from then on.
  function door(holder, name, part) {
    var own = holder[name], waiting = false;
    function now(args) { return (holder[name] === open ? own : holder[name]).apply(holder, args); }
    holder[name] = open;
    function open() {
      var args = arguments, from = location.hash, note = null;
      if (own && ready([part])) return own.apply(holder, args);
      if (waiting) return;
      waiting = true;
      var slow = setTimeout(function () { note = CB.toast('Opening…', { tone: 'info', ms: 20000 }); }, OPENING_MS);
      function over() { waiting = false; clearTimeout(slow); if (note) note.close(); }
      load([part]).then(function () {
        over();
        if (location.hash === from) now(args);
      }, function () {
        over();
        CB.toast('This window did not load. Check your connection.', { tone: 'bad', ms: 15000, action: { label: 'Try again', run: function () { holder[name].apply(holder, args); } } });
      });
    }
  }
  door(F, 'newProject', 'setup');
  door(F, 'report', 'tools');
  if (F.schedule) door(F, 'schedule', 'tools');
  // The line about an unfinished setup on the Projects page.
  if (!CB.setupFlow) CB.setupFlow = { offer: function offer(host, resume) {
    return load(['setup']).then(function () { if (CB.setupFlow.offer !== offer) return CB.setupFlow.offer(host, resume); }, function () {
      if (!host.isConnected) return;
      var again = CB.h('button', { type: 'button', class: 'btn ghost small', text: 'Try again', onclick: function () { CB.clear(host); CB.setupFlow.offer(host, resume); } });
      host.replaceChildren(CB.h('div', { class: 'livebox', role: 'status' }, CB.h('div', {}, CB.h('b', { text: 'Could not check for an unfinished setup' }),
        CB.h('span', { text: 'Your saved projects are not affected.' })), again));
    });
  } };

  // Once the first page is there, the rest is fetched while nothing else happens, so later pages open at once.
  function warm() {
    var line = navigator.connection || {};
    // On a slow line only what works without being opened: the tools send the alerts for Slack that wait.
    var few = line.saveData || /2g/.test(line.effectiveType || '');
    var idle = window.requestIdleCallback || function (run) { setTimeout(run, 1); };
    setTimeout(function () { idle(function () { load(few ? ['tools'] : ALL).catch(function () { /* Asked for again when a page needs it. */ }); }); }, WARM_MS);
  }

  CB.late = { came: came, load: load, ready: ready, page: page, show: show, warm: warm, door: door, SAMPLE: SAMPLE };
})();
