/* One connection flow for every app on the Connections page: Sign in, Choose, Connected.
   Holds the small step indicator, the chooser window, the "Disconnect?" question and the sample-mode practice run.
   The pure parts (rows, single, search, disconnectCopy, trouble) are covered by tests/browser/connect_steps.test.cjs,
   the way back without a connection by tests/api/connect_return.test.cjs.
   Uses window.CB from core.js; windows come from CB.flows.dialog. */
(function () {
  'use strict';
  var CB = window.CB;
  var STEPS = ['Sign in', 'Choose', 'Connected'];
  var SEARCH_FROM = 8; // a search box shows from this many rows
  var RETURN_KEY = 'cb.connect.return', PAGE_KEY = 'cb.connect.page', PROBLEM_KEY = 'cb.connect.problem', RETURN_MS = 15 * 60 * 1000;
  var MATCH = 'Matches your site';
  // Search Console counts an address property for exactly its own spelling ("www." or not, http or https).
  var SPELLING = 'Counts only this spelling';
  var WHY = { other: 'Different website', unverified: 'Not verified yet' };

  /* ---------- pure helpers ---------- */
  // Every row the account holds: the ones that match the project website first, the rest after them and never selectable.
  function rows(found) {
    found = found || {};
    var rest = Array.isArray(found.rest) ? found.rest
      : (found.unverified || []).map(function (label) { return { label: label, why: 'unverified' }; })
        .concat((found.others || []).map(function (label) { return { label: label, why: 'other' }; }));
    return (found.choices || []).map(function (c) { return { id: c.id, label: String(c.label || c.id), match: true, note: c.other ? SPELLING : undefined }; })
      .concat(rest.filter(function (r) { return r && r.label; })
        .map(function (r) { return { id: null, label: String(r.label), match: false, why: WHY[r.why] || WHY.other }; }));
  }
  // The one choice that matches, when there is exactly one: it is picked without asking. One for another spelling of the
  // address can be empty, so that is the person's own choice.
  function single(found) { var c = (found && found.choices) || []; return c.length === 1 && !c[0].other ? c[0] : null; }
  function search(list, query) {
    var q = String(query || '').trim().toLowerCase();
    return q ? list.filter(function (r) { return r.label.toLowerCase().indexOf(q) >= 0; }) : list;
  }
  // Not everything the account holds was looked at, or more than the list can show: a name is then looked up at the service.
  function partly(found) { return Boolean(found && (found.unseen > 0 || found.total > rows(found).length)); }
  function emptyLine(account, noun, website) { return 'This ' + account + ' has no ' + noun + ' for ' + (website || 'this website') + '.'; }

  // What stops, and whether the app stays allowed on the provider's side. Each line matches what the server route does.
  var KEEPS = {
    google: 'Citebase stays allowed in your Google Account until you remove it there.',
    microsoft: 'Citebase stays allowed in your Microsoft account until you remove it there.',
    bing: 'Citebase stays allowed in Bing Webmaster Tools until you remove it there.',
    webflow: 'Citebase stays allowed in Webflow until you remove it there.',
    shopify: 'The Citebase app stays installed in Shopify until you remove it there.',
    slack: 'The Citebase app stays in Slack until you remove it there.',
    github: 'Citebase removes its sign-in. The app stays installed on GitHub.',
    wordpress: 'Citebase also tries to remove its password from your WordPress site.'
  };
  var APPS = {
    gsc: ['Search Console', 'Search Console imports stop.', 'google'],
    ga4: ['Google Analytics', 'Google Analytics imports stop.', 'google'],
    gbp: ['Business Profile', 'Business Profile imports stop.', 'google'],
    gmail: ['Gmail', 'Citebase can no longer send from Gmail.', 'google'],
    docs: ['Google Docs', 'Drafts stop opening in Google Docs.', 'google'],
    sheets: ['Google Sheets', 'Exports stop. Your sheet stays yours.', 'google'],
    outlook: ['Outlook', 'Sending and reply checks stop.', 'microsoft'],
    bing: ['Bing', 'Bing imports stop.', 'bing'],
    webflow: ['Webflow', 'Fixes and articles stop going to Webflow.', 'webflow'],
    shopify: ['Shopify', 'Fixes and articles stop going to Shopify.', 'shopify'],
    slack: ['Slack', 'Alerts stop.', 'slack'],
    github: ['GitHub', 'Citebase stops sending fixes to it.', 'github'],
    wordpress: ['WordPress', 'Drafts and fixes stop going to WordPress.', 'wordpress', 'wp']
  };
  function disconnectCopy(app) {
    var a = APPS[app];
    if (!a) return null;
    return { name: a[0], title: 'Disconnect ' + a[0] + '?', stops: a[1], provider: KEEPS[a[2]], logo: a[3] || app,
      scope: 'Only this project is affected.' };
  }
  // The service itself ended the access: found just now (expired) or on an earlier call (access, kept by the server).
  function over(state) { return Boolean(state && (state.expired || state.access === 'ended')); }
  // The card line for access that ended, or null when the trouble is something else. why: another first sentence.
  function trouble(state, provider, why) {
    if (!over(state)) return null;
    return { tone: 'action', label: 'Needs action', detail: (why || 'Your ' + provider + ' sign-in ended.') + ' Sign in again.' +
      (state.last_ok ? ' It last worked on ' + CB.day(state.last_ok) + '.' : '') };
  }
  // A press, a window or an import that starts by itself can be the first to hear that the access ended. The card on
  // Connections then turns at once, wherever the call came from: ended() is called by each app's own server call.
  var cards = {};
  function whenEnded(app, project, draw) { cards[app + ' ' + project] = draw; }
  function ended(app, project) { if (CB.report) CB.report('ended'); if (cards[app + ' ' + project]) cards[app + ' ' + project](); }

  /* ---------- back from the provider's sign-in ---------- */
  // This tab's own notes: which app and project it left for, never a secret. With storage off the cards still show their buttons.
  function note(key, value) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage is off */ } }
  function noted(key) { try { return JSON.parse(sessionStorage.getItem(key) || 'null') || null; } catch (e) { return null; } }
  function forget(key) { try { sessionStorage.removeItem(key); } catch (e) { /* read once is best effort */ } }
  // Set just before leaving for the provider; read once on return so the next step opens by itself.
  // detail: what Try again needs to repeat the start (Shopify's store address).
  function leave(app, project, detail) {
    var trip = { app: app, project: project, at: Date.now() };
    if (detail) trip.detail = detail;
    note(RETURN_KEY, trip);
  }
  function arrived(app, project) {
    var saved = noted(RETURN_KEY);
    if (!saved || saved.app !== app || saved.project !== project) return false;
    forget(RETURN_KEY);
    return Date.now() - Number(saved.at) < RETURN_MS;
  }
  // The Connections page this tab showed last, and the app it last left for from there.
  function here(project) {
    var trip = noted(RETURN_KEY), before = noted(PAGE_KEY) || {};
    var app = trip && trip.project === project ? trip.app : before.project === project ? before.app : null;
    note(PAGE_KEY, { project: project, app: app });
  }

  /* ---------- back without a connection ---------- */
  // A sign-in that did not finish comes back as "#/p/<project>/connections?card=bing&problem=cancelled"
  // (site/api/_lib/connect-return.js). The word is read once, as the page loads, and taken out of the address.
  var DOORS = { gsc: 'google', ga4: 'google', gbp: 'google', gmail: 'google', docs: 'google', sheets: 'google',
    outlook: 'microsoft', bing: 'bing', github: 'github', slack: 'slack', webflow: 'webflow', shopify: 'shopify', wordpress: 'wordpress' };
  var WHO = { google: 'Google', microsoft: 'Microsoft', bing: 'Bing', github: 'GitHub', slack: 'Slack', webflow: 'Webflow', shopify: 'Shopify', wordpress: 'WordPress' };
  var NOTHING = ' Nothing was connected.';
  var SAY = {
    cancelled: function () { return 'You cancelled.' + NOTHING; },
    expired: function () { return 'That sign-in link ran out or was already used.'; },
    'signed-out': function () { return 'Your Citebase sign-in ended before this finished.' + NOTHING; },
    account: function () { return 'The Citebase account changed before this finished.' + NOTHING; },
    provider: function (who) { return (who === 'WordPress' ? 'Your WordPress site' : who || 'The other side') + ' did not answer.' + NOTHING; },
    apify: function () { return 'Your Apify account did not answer in time. Wait a minute, then try again.'; },
    store: function () { return 'Citebase could not open this project in your Apify account.' + NOTHING; },
    access: function (who) { return (who || 'The other side') + ' did not give Citebase the access it needs.' + NOTHING; },
    site: function () { return 'That WordPress site is not this project\u2019s website.' + NOTHING; },
    host: function () { return 'Your web host blocked the WordPress sign-in.' + NOTHING; },
    failed: function (who) { return 'The ' + (who ? who + ' ' : '') + 'sign-in did not finish.'; }
  };
  function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }
  function sentence(problem) { return SAY[problem.word](WHO[problem.card === 'google' ? 'google' : DOORS[problem.card]]); }
  var caught = null;
  function catchProblem() {
    var at = typeof location !== 'undefined' && /^#\/(?:p\/([a-z0-9][a-z0-9-]{1,38}[a-z0-9])\/)?connections\?(.+)$/.exec(location.hash || '');
    var query = at && new URLSearchParams(at[2]), word = query && query.get('problem');
    if (!word) return;
    var trip = noted(RETURN_KEY), page = noted(PAGE_KEY) || {}, card = query.get('card'), from = trip || page;
    if (!has(SAY, word)) word = 'failed';
    // The server names the project only when it can prove the trip. Otherwise this tab knows where it left from,
    // unless the account changed: then that project may not be this person's.
    var project = at[1] || (word !== 'account' && from.project) || null;
    // "google" is any of the Google cards: the tab knows which one.
    if (card === 'google') card = DOORS[from.app] === 'google' ? from.app : project ? 'gsc' : card;
    else if (!has(DOORS, card)) card = null;
    caught = { card: card, word: word, project: project, detail: (trip && trip.app === card && trip.detail) || null, at: Date.now() };
    note(PROBLEM_KEY, caught); forget(RETURN_KEY);
    history.replaceState(history.state, '', location.pathname + location.search +
      (project ? '#/p/' + project + '/connections' + (card ? '?card=' + card : '') : '#/'));
  }
  // The problem this tab came back with for this project (null: for no project), once.
  function problem(project) {
    var kept = caught || noted(PROBLEM_KEY);
    if (!kept || kept.project !== project) return null;
    caught = null; forget(PROBLEM_KEY);
    return has(SAY, kept.word) && Date.now() - Number(kept.at) < RETURN_MS ? kept : null;
  }
  // Nowhere to go back to (another account, or a link opened elsewhere): the projects page says it, once signed in.
  function tellWithoutProject(tries) {
    if (!CB.token || !CB.toast) { if (tries > 0) setTimeout(function () { tellWithoutProject(tries - 1); }, 500); return; }
    var kept = problem(null);
    if (kept) CB.toast(sentence(kept) + (kept.word === 'account' ? '' : ' Open your project\u2019s Connections page to try again.'), { tone: 'bad', ms: 12000 });
  }
  catchProblem();
  if ((caught || noted(PROBLEM_KEY) || {}).project === null) tellWithoutProject(60);

  // Starts an app's sign-in, the same request its own Connect button sends. Shopify and WordPress ask for an address first,
  // so they have their own again() in shopify.js and wordpress.js.
  async function start(app, project) {
    var door = DOORS[app], account = CB.sessionId && CB.sessionId(), body = { action: 'connect', project: project, return_to: 'connections' };
    if (door === 'google' || door === 'microsoft') body.service = app;
    var response = await fetch('/api/' + door + '/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    var result = await response.json().catch(function () { return {}; });
    if (!response.ok || !/^https:\/\//.test(result.url || '')) throw Error(result.error || WHO[door] + ' is unavailable right now. Try again in a minute.');
    if (CB.sessionId && account !== CB.sessionId()) return;
    leave(app, project);
    location.assign(result.url);
  }

  /* ---------- step indicator ---------- */
  function indicator(step, labels) {
    var h = CB.h;
    return h('ol', { class: 'cs-steps', 'aria-label': 'Connection steps' }, (labels || STEPS).map(function (text, i) {
      var n = i + 1, done = n < step;
      return h('li', { class: 'cs-step' + (done ? ' is-done' : n === step ? ' is-now' : ''), 'aria-current': n === step ? 'step' : null,
        'aria-label': text + (done ? ', done' : '') },
        h('span', { class: 'cs-n', 'aria-hidden': 'true', text: done ? '✓' : String(n) }), h('span', { class: 'cs-t', text: text }));
    }));
  }

  /* ---------- keyboard focus ---------- */
  // A window that closes hands focus back to its opener. When the card was redrawn meanwhile, that button is gone,
  // so focus goes to the first button of the same card instead of dropping to the top of the page.
  function homeOf() {
    var at = typeof document !== 'undefined' ? document.activeElement : null;
    return at && at.closest ? at.closest('[data-connection], .card') : null;
  }
  function refocus(home) {
    if (!home || !home.isConnected) return;
    var at = document.activeElement;
    if (at && at !== document.body && at.isConnected) return;
    var first = Array.prototype.filter.call(home.querySelectorAll('button:not([disabled])'), function (b) { return b.getClientRects().length; })[0];
    if (first) first.focus();
  }

  /* ---------- chooser ---------- */
  // One radio row per entry. A row that does not match is shown, greyed, with a short reason, and cannot be picked.
  function listOf(all, state, opts) {
    var h = CB.h, list = h('div', { class: 'cs-list', role: 'radiogroup', 'aria-label': opts.title });
    var none = h('p', { class: 'cs-none', role: 'status' });
    function draw(query) {
      var shown = search(all, query);
      CB.clear(list);
      shown.forEach(function (row) {
        var input = h('input', { type: 'radio', name: 'cs-choice', value: row.id || '', disabled: !row.match });
        input.checked = row.match && row.id === state.picked;
        input.addEventListener('change', function () { state.picked = row.id; if (opts.onPick) opts.onPick(row); });
        list.appendChild(h('label', { class: 'cs-row' + (row.match ? '' : ' is-off') }, input, h('span', { class: 'cs-row-name', text: row.label }),
          row.match ? (opts.plain ? null : h('span', { class: 'cs-tag', text: row.note || MATCH })) : h('span', { class: 'cs-why', text: row.why })));
      });
      none.textContent = shown.length ? '' : 'Nothing matches that search.';
    }
    draw('');
    var box = h('div', { class: 'cs-box' });
    if (opts.ask) box.appendChild(opts.ask);
    else if (all.length >= SEARCH_FROM) {
      var find = h('input', { type: 'search', 'aria-label': 'Search ' + (opts.nouns || 'the list'), placeholder: 'Search', autocomplete: 'off' });
      find.addEventListener('input', function () { draw(find.value); });
      box.appendChild(h('div', { class: 'field cs-search' }, find));
    }
    box.append(list, none);
    return box;
  }

  // opts: app (logo id), title, noun, nouns, account ('Google account'), load() -> found, save(id), current,
  // found (already loaded), find(words) -> found (looks a name up at the service), help(found) -> lines, switchAccount(), onSaved(row), plain (no "Matches your site" tag), steps.
  function choose(opts) {
    var h = CB.h, noun = opts.noun || 'site', body = h('div', { class: 'cs-pick' }), home = homeOf();
    var error = h('p', { class: 'form-err', role: 'alert' });
    var use = h('button', { type: 'button', class: 'btn', text: 'Use this ' + noun, disabled: true });
    var dialog = CB.flows.dialog(opts.title, body, [{ label: 'Cancel', ghost: true }], { wide: true });
    var state = { picked: null }, all = [], words = '';
    dialog.foot.appendChild(use);
    function act(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
      b.addEventListener('click', async function () {
        b.disabled = true;
        try { await run(); } catch (e) { fail(e); } finally { b.disabled = false; }
      });
      return b;
    }
    function swap() { return opts.switchAccount().catch(fail); } // the window stays: a sign-in that cannot start is told here
    function head(step) {
      var logo = opts.app && CB.logo ? CB.logo(opts.app, 20) : null;
      CB.clear(body).append(h('div', { class: 'cs-top' }, logo ? h('span', { class: 'cs-logo', 'aria-hidden': 'true' }, logo) : '', indicator(step, opts.steps)));
    }
    function fail(e) {
      head(e.expired ? 1 : 2); use.hidden = true;
      body.append(h('p', { class: 'cs-empty', role: 'alert', text: CB.plainMessage(e.message) }),
        h('div', { class: 'actions' }, e.expired && opts.switchAccount ? act('Sign in again', swap) : act('Retry', start)));
    }
    function show(found) {
      all = rows(found);
      var matches = all.filter(function (r) { return r.match; });
      var current = matches.filter(function (r) { return r.id === opts.current; })[0];
      state.picked = current ? current.id : matches.length === 1 ? matches[0].id : null;
      head(2); use.hidden = !matches.length; use.disabled = !state.picked; error.textContent = '';
      var look = opts.find && (words || partly(found)) ? finder() : null;
      if (!matches.length) {
        var lines = opts.help && !found.unseen ? opts.help(found) : [];
        body.append(h('p', { class: 'cs-empty', text: words ? 'Nothing called \u201c' + words + '\u201d is for ' + (found.website || 'this website') + '.'
          : found.unseen ? 'Citebase looked at ' + found.checked + ' of ' + found.total + ' ' + (opts.nouns || 'entries') + ' and did not find ' + (found.website || 'this website') + ' yet. Search for its name.'
            : emptyLine(opts.account || 'account', noun, found.website) }),
          lines.length ? h('details', { class: 'cs-help' }, h('summary', { text: 'How to fix this' }), lines.map(function (t) { return h('p', { text: t }); })) : '',
          h('div', { class: 'actions' }, opts.switchAccount ? act('Use another account', swap) : '', act('Check again', start, true)));
        if (look || all.length) body.append(listOf(all, state, Object.assign({}, opts, { ask: look })));
        return;
      }
      body.append(h('p', { class: 'cs-for', text: 'For ' + (found.website || 'this website') }),
        listOf(all, state, Object.assign({}, opts, { ask: look, onPick: function () { use.disabled = false; error.textContent = ''; } })), error,
        opts.switchAccount ? h('button', { type: 'button', class: 'btn link', text: 'Use another account', onclick: swap }) : '');
    }
    async function start() {
      head(2); use.hidden = true;
      body.append(h('p', { class: 'cs-empty', role: 'status' }, CB.partWait('Loading…')));
      try { show(await (words ? opts.find(words) : opts.load())); } catch (e) { fail(e); }
    }
    // An empty box looks through all of them again, as at the start.
    function finder() {
      var box = h('input', { type: 'search', 'aria-label': 'Search ' + (opts.nouns || 'the list'), placeholder: 'Search by name', autocomplete: 'off', maxlength: '100' });
      box.value = words;
      function go() { words = box.value.trim(); return start(); }
      box.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go(); } });
      return h('div', { class: 'field cs-search cs-find' }, box, act('Search', go, true));
    }
    use.addEventListener('click', async function () {
      var row = all.filter(function (r) { return r.match && r.id === state.picked; })[0];
      if (!row) return;
      use.disabled = true; error.textContent = '';
      try { await opts.save(row.id); dialog.close(); if (opts.onSaved) await opts.onSaved(row); refocus(home); }
      catch (e) { if (e.expired) fail(e); else { error.textContent = CB.plainMessage(e.message); use.disabled = false; } }
    });
    if (opts.found) show(opts.found); else start();
    return dialog;
  }

  // After sign-in: one match is saved without asking and named; anything else opens the chooser.
  // opts as for choose(), plus onPicked(choice) for the one-match case.
  async function afterSignIn(opts) {
    var found = await opts.load(), only = single(found);
    if (!only) return CB.connectSteps.choose(Object.assign({}, opts, { found: found }));
    await opts.save(only.id);
    if (opts.onPicked) await opts.onPicked(only);
    return null;
  }
  // "Connected: x" with a Change button, said once after an automatic pick.
  function picked(label, change) {
    if (CB.toast) CB.toast('Picked for you: ' + label, { tone: 'ok', ms: 9000, action: change ? { label: 'Change', run: change } : null });
  }

  /* ---------- disconnect ---------- */
  // Asks first. run() does the disconnect; the window stays open with the reason if it fails.
  function confirmDisconnect(app, run) {
    var h = CB.h, copy = disconnectCopy(app), error = h('p', { class: 'form-err', role: 'alert' }), home = homeOf();
    var logo = CB.logo ? CB.logo(copy.logo, 20) : null;
    var dialog = CB.flows.dialog(copy.title, h('div', { class: 'cs-pick' },
      h('ul', { class: 'cs-facts' }, [copy.stops, copy.provider, copy.scope].map(function (t) {
        return h('li', {}, h('span', { class: 'cs-bullet', 'aria-hidden': 'true' }), h('span', { text: t }));
      })), error), [
      { label: 'Cancel', ghost: true },
      { label: 'Disconnect', danger: true, onclick: async function (close, btn) {
        if (btn.disabled) return;
        btn.disabled = true; error.textContent = '';
        try { await run(); close(); refocus(home); } catch (e) { error.textContent = CB.plainMessage(e.message); btn.disabled = false; }
      } }]);
    // The app's logo sits beside the title, so the three lines below share one marker and one left edge.
    var heading = logo && dialog && dialog.el && dialog.el.querySelector ? dialog.el.querySelector('.dlg-head h2') : null;
    if (heading) { heading.classList.add('cs-title'); heading.insertBefore(h('span', { class: 'cs-logo', 'aria-hidden': 'true' }, logo), heading.firstChild); }
    return dialog;
  }

  /* ---------- sample mode: walk the steps with stand-in data ---------- */
  // Nothing is sent anywhere and no card changes: the last step says so.
  function practice(opts) {
    var h = CB.h, body = h('div', { class: 'cs-pick' }), step = 1, state = { picked: 'sample-1' };
    var site = opts.website || 'your-site.example';
    var sample = rows({ choices: [{ id: 'sample-1', label: site }], rest: [{ label: 'another-site.example', why: 'other' }] });
    var dialog = CB.flows.dialog('Practice: ' + opts.name, body, [{ label: 'Close', ghost: true }], { wide: true });
    var next = h('button', { type: 'button', class: 'btn' });
    dialog.foot.appendChild(next);
    function draw() {
      var logo = opts.app && CB.logo ? CB.logo(opts.app, 20) : null;
      CB.clear(body).append(h('div', { class: 'cs-top' }, logo ? h('span', { class: 'cs-logo', 'aria-hidden': 'true' }, logo) : '', indicator(step)),
        h('p', { class: 'cs-practice', text: 'Practice only. Nothing gets connected.' }));
      if (step === 1) { body.append(h('p', { class: 'cs-empty', text: 'Here you sign in to ' + opts.name + '.' })); next.textContent = 'Next'; }
      else if (step === 2) { body.append(listOf(sample, state, { title: 'Sample choices' })); next.textContent = 'Use this site'; }
      else { body.append(h('p', { class: 'cs-empty', role: 'status', text: 'That is the whole flow. Sign in to do it for real.' })); next.hidden = true; }
    }
    next.addEventListener('click', function () { step += 1; draw(); });
    draw();
    return dialog;
  }

  CB.connectSteps = { STEPS: STEPS, MATCH: MATCH, rows: rows, single: single, search: search, emptyLine: emptyLine,
    disconnectCopy: disconnectCopy, trouble: trouble, over: over, whenEnded: whenEnded, ended: ended, leave: leave, arrived: arrived, here: here,
    problem: problem, sentence: sentence, start: start, indicator: indicator,
    choose: choose, afterSignIn: afterSignIn, picked: picked, confirmDisconnect: confirmDisconnect, practice: practice };
})();
