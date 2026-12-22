/* One connection flow for every app on the Connections page: Sign in, Choose, Connected.
   Holds the small step indicator, the chooser window, the "Disconnect?" question and the sample-mode practice run.
   The pure parts (rows, single, search, disconnectCopy, trouble) are covered by tests/browser/connect_steps.test.cjs.
   Uses window.CB from core.js; windows come from CB.flows.dialog. */
(function () {
  'use strict';
  var CB = window.CB;
  var STEPS = ['Sign in', 'Choose', 'Connected'];
  var SEARCH_FROM = 8; // a search box shows from this many rows
  var RETURN_KEY = 'cb.connect.return', RETURN_MS = 15 * 60 * 1000;
  var MATCH = 'Matches your site';
  var WHY = { other: 'Different website', unverified: 'Not verified yet' };

  /* ---------- pure helpers ---------- */
  // Every row the account holds: the ones that match the project website first, the rest after them and never selectable.
  function rows(found) {
    found = found || {};
    var rest = Array.isArray(found.rest) ? found.rest
      : (found.unverified || []).map(function (label) { return { label: label, why: 'unverified' }; })
        .concat((found.others || []).map(function (label) { return { label: label, why: 'other' }; }));
    return (found.choices || []).map(function (c) { return { id: c.id, label: String(c.label || c.id), match: true }; })
      .concat(rest.filter(function (r) { return r && r.label; })
        .map(function (r) { return { id: null, label: String(r.label), match: false, why: WHY[r.why] || WHY.other }; }));
  }
  // The one choice that matches, when there is exactly one: it is picked without asking.
  function single(found) { var c = (found && found.choices) || []; return c.length === 1 ? c[0] : null; }
  function search(list, query) {
    var q = String(query || '').trim().toLowerCase();
    return q ? list.filter(function (r) { return r.label.toLowerCase().indexOf(q) >= 0; }) : list;
  }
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
    github: ['GitHub', 'Pull requests stop.', 'github'],
    wordpress: ['WordPress', 'Drafts and fixes stop going to WordPress.', 'wordpress', 'wp']
  };
  function disconnectCopy(app) {
    var a = APPS[app];
    if (!a) return null;
    return { name: a[0], title: 'Disconnect ' + a[0] + '?', stops: a[1], provider: KEEPS[a[2]], logo: a[3] || app,
      scope: 'Only this project is affected.' };
  }
  // The card line for a sign-in that ran out, or null when the trouble is something else.
  function trouble(state, provider) {
    if (!state || !state.expired) return null;
    return { tone: 'action', label: 'Needs action', detail: 'Your ' + provider + ' sign-in ended. Sign in again.' };
  }

  /* ---------- back from the provider's sign-in ---------- */
  // Set just before leaving for the provider; read once on return so the next step opens by itself. Holds no secret.
  function leave(app, project) {
    try { sessionStorage.setItem(RETURN_KEY, JSON.stringify({ app: app, project: project, at: Date.now() })); }
    catch (e) { /* storage is off: the card still shows the next step as a button */ }
  }
  function arrived(app, project) {
    var saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(RETURN_KEY) || 'null'); } catch (e) { saved = null; }
    if (!saved || saved.app !== app || saved.project !== project) return false;
    try { sessionStorage.removeItem(RETURN_KEY); } catch (e) { /* read once is best effort */ }
    return Date.now() - Number(saved.at) < RETURN_MS;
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
          row.match ? (opts.plain ? null : h('span', { class: 'cs-tag', text: MATCH })) : h('span', { class: 'cs-why', text: row.why })));
      });
      none.textContent = shown.length ? '' : 'Nothing matches that search.';
    }
    draw('');
    var box = h('div', { class: 'cs-box' });
    if (all.length >= SEARCH_FROM) {
      var find = h('input', { type: 'search', 'aria-label': 'Search ' + (opts.nouns || 'the list'), placeholder: 'Search', autocomplete: 'off' });
      find.addEventListener('input', function () { draw(find.value); });
      box.appendChild(h('div', { class: 'field cs-search' }, find));
    }
    box.append(list, none);
    return box;
  }

  // opts: app (logo id), title, noun, nouns, account ('Google account'), load() -> found, save(id), current,
  // found (already loaded), help(found) -> lines, switchAccount(), onSaved(row), plain (no "Matches your site" tag), steps.
  function choose(opts) {
    var h = CB.h, noun = opts.noun || 'site', body = h('div', { class: 'cs-pick' }), home = homeOf();
    var error = h('p', { class: 'form-err', role: 'alert' });
    var use = h('button', { type: 'button', class: 'btn', text: 'Use this ' + noun, disabled: true });
    var dialog = CB.flows.dialog(opts.title, body, [{ label: 'Cancel', ghost: true }], { wide: true });
    var state = { picked: null }, all = [];
    dialog.foot.appendChild(use);
    function act(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
      b.addEventListener('click', async function () {
        b.disabled = true;
        try { await run(); } catch (e) { fail(e); } finally { b.disabled = false; }
      });
      return b;
    }
    function swap() { dialog.close(); return opts.switchAccount(); }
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
      if (!matches.length) {
        var lines = opts.help ? opts.help(found) : [];
        body.append(h('p', { class: 'cs-empty', text: emptyLine(opts.account || 'account', noun, found.website) }),
          lines.length ? h('details', { class: 'cs-help' }, h('summary', { text: 'How to fix this' }), lines.map(function (t) { return h('p', { text: t }); })) : '',
          h('div', { class: 'actions' }, opts.switchAccount ? act('Use another account', swap) : '', act('Check again', start, true)));
        if (all.length) body.append(listOf(all, state, opts));
        return;
      }
      body.append(h('p', { class: 'cs-for', text: 'For ' + (found.website || 'this website') }),
        listOf(all, state, Object.assign({}, opts, { onPick: function () { use.disabled = false; error.textContent = ''; } })), error,
        opts.switchAccount ? h('button', { type: 'button', class: 'btn link', text: 'Use another account', onclick: swap }) : '');
    }
    async function start() {
      head(2); use.hidden = true;
      body.append(h('p', { class: 'cs-empty', role: 'status', text: 'Loading…' }));
      try { show(await opts.load()); } catch (e) { fail(e); }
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
    disconnectCopy: disconnectCopy, trouble: trouble, leave: leave, arrived: arrived, indicator: indicator,
    choose: choose, afterSignIn: afterSignIn, picked: picked, confirmDisconnect: confirmDisconnect, practice: practice };
})();
