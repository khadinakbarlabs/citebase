/* Citebase dashboard feedback: toasts, busy buttons, page loading, clear error pages,
   offline notice and a slim route progress bar. Loaded right after core.js.
   Text is always set with textContent. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, s = CB.s;
  var ICON = { ok: 'check', bad: 'alert', info: 'info', offline: 'wifi-off' };

  // Icons come from the shared set in icons.js; feedback parts use the 20px size by default.
  function icon(name, cls) { return CB.icon(name, cls || 'fb-icon'); }

  /* ---------- toasts: stacked, with tone, icon, optional action and dismiss ---------- */
  // Two live regions (polite and assertive) share one dock in the corner.
  var polite = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
  var urgent = h('div', { class: 'toasts urgent', role: 'alert', 'aria-live': 'assertive' });
  document.body.appendChild(h('div', { class: 'toast-dock' }, urgent, polite));
  var MAX_TOASTS = 3;

  // CB.toast(text, bad) stays compatible; a third form takes options:
  // CB.toast(text, { tone: 'ok'|'bad'|'info', action: { label, run }, ms })
  CB.toast = function (text, opt) {
    var o = opt && typeof opt === 'object' ? opt : { tone: opt ? 'bad' : 'ok' };
    var tone = o.tone || 'ok', host = tone === 'bad' ? urgent : polite;
    var ms = o.ms || (tone === 'bad' ? 7000 : o.action ? 6000 : 3400);
    var el = h('div', { class: 'toast2 ' + tone },
      icon(ICON[tone] || 'info'), h('span', { class: 'toast-text', text: String(text || '') }));
    var timer;
    function close() {
      clearTimeout(timer);
      if (!el.isConnected || el.classList.contains('out')) return;
      el.classList.add('out');
      setTimeout(function () { el.remove(); }, 220);
    }
    function arm() { clearTimeout(timer); timer = setTimeout(close, ms); }
    if (o.action) el.appendChild(h('button', { type: 'button', class: 'toast-act', text: o.action.label,
      onclick: function () { close(); o.action.run(); } }));
    el.appendChild(h('button', { type: 'button', class: 'toast-x', 'aria-label': 'Dismiss', onclick: close }, icon('x')));
    el.addEventListener('mouseenter', function () { clearTimeout(timer); });
    el.addEventListener('mouseleave', arm);
    el.addEventListener('focusin', function () { clearTimeout(timer); });
    // The same words again take the place of the first ones.
    Array.from(host.children).forEach(function (old) {
      if (!o.action && !old.querySelector('.toast-act') && old.querySelector('.toast-text').textContent === String(text || '')) old.remove();
    });
    host.appendChild(el);
    // Too many at once: the oldest calm one goes first. A red one says that something is not saved, so it stays its full time.
    var calm = Array.from(polite.querySelectorAll('.toast2:not(.out)')).filter(function (one) { return one !== el; });
    for (var over = document.querySelectorAll('.toast2:not(.out)').length - MAX_TOASTS; over > 0 && calm.length; over--) calm.shift().remove();
    arm();
    return { close: close };
  };

  /* ---------- busy buttons ----------
     Any button that turns disabled while its label ends with "…" shows a spinner and
     aria-busy, so every existing "Saving…" / "Starting…" step gets the same feedback. */
  function syncBusy(btn) {
    var on = btn.disabled && /…\s*$/.test(btn.textContent || '');
    if (on) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
  }
  new MutationObserver(function (list) {
    list.forEach(function (m) {
      var t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      var btn = t && t.closest && t.closest('button');
      if (btn) syncBusy(btn);
    });
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['disabled'], childList: true, characterData: true });

  // Brief confirmation on a button after a successful action.
  CB.done = function (btn, text) {
    if (!btn) return;
    var was = btn.textContent;
    btn.classList.add('is-done');
    btn.replaceChildren(icon('check', 'fb-icon sm'), h('span', { text: text || 'Done' }));
    setTimeout(function () { btn.classList.remove('is-done'); if (btn.isConnected) btn.textContent = was; }, 1600);
  };

  /* ---------- when loading.js is not here ---------- */
  // loading.js draws every wait. Should it be late or missing, a wait is its plain sentence and nothing breaks.
  // Each part stands in only where the real one is missing, and loading.js takes its place when it comes.
  function plainSteps(o) {
    var line = h('p', { class: 'job-title', role: 'status', tabindex: '-1' });
    var stop = o.onCancel ? h('button', { type: 'button', class: 'btn ghost', text: o.cancel || 'Cancel', onclick: o.onCancel }) : null;
    function set(next) {
      var step = (next.steps || []).filter(function (one) { return one.state === 'now' || one.state === 'fail'; })[0];
      if (next.title != null) o = Object.assign({}, o, { title: next.title });
      if (next.title != null || step) line.textContent = [o.title, step && step.label].filter(Boolean).join(': ');
    }
    set(o);
    return { el: h('div', { class: 'job' }, line, o.more || null, stop), title: line, set: set };
  }
  plainSteps.clock = function (ms) { return Math.floor(ms / 1000) + ' s'; };
  function noBlocks() { return null; }
  noBlocks.at = function () { return { shape: 'page', framed: false }; };
  noBlocks.section = function () { return 'page'; };
  var STAND_INS = {
    bones: noBlocks,
    partWait: function (text) { return h('span', { class: 'part-wait', role: 'status', text: text }); },
    waitLine: function (el, text) { el.textContent = text; },
    jobSteps: plainSteps,
    checkFollow: { look: function () { return Promise.resolve(); }, stop: function () {} }
  };
  Object.keys(STAND_INS).forEach(function (name) { if (!CB[name]) CB[name] = STAND_INS[name]; });

  /* ---------- page loading: grey blocks in the shape of the page that is coming (CB.bones, loading.js) ---------- */
  // "Apify is still opening your account. Trying again.": a line a screen can hold. It shows itself while requests wait
  // for that (CB.accountWait in core.js).
  function showWait(el, on) { el.classList.toggle('is-on', on); el.textContent = on ? CB.accountWait.text : ''; }
  CB.waitNote = function () {
    var el = h('p', { class: 'wait-note', role: 'status' });
    showWait(el, CB.accountWait.active());
    return el;
  };
  var SLOW_MS = 6000, VERY_SLOW_MS = 16000, STUCK_MS = 30000;
  // again: asks once more, for the button that shows when no answer came for a long time. The first one may still come.
  // text: the sentence a screen reader says; the blocks say it to the eye. shape: the name of a shape, or
  // { shape, framed } for a project page that loads together with the name and tabs of its project.
  CB.loadingView = function (host, text, shape, again) {
    var look = shape && shape.shape ? shape : { shape: shape };
    var note = h('span', { class: 'load-note' }), blocks = CB.bones(look.shape, look.framed);   // no blocks: the sentence shows
    var box = h('div', { class: 'loading2', role: 'status', 'aria-live': 'polite' },
      h('p', { class: 'load-line' }, h('span', { class: blocks ? 'sr-only' : null, text: text }), note), CB.waitNote(), blocks);
    host.appendChild(box);
    var t1 = setTimeout(function () {
      if (box.isConnected) note.textContent = 'Still working. Citebase is starting in your Apify account.';
    }, SLOW_MS);
    var t2 = setTimeout(function () {
      if (box.isConnected) note.textContent = 'This is taking longer than usual. Keep this tab open; it continues on its own.';
    }, VERY_SLOW_MS);
    var t3 = again ? setTimeout(function () {
      if (box.isConnected) box.insertBefore(h('div', { class: 'load-slow' }, CB.retry.button(again)), box.lastChild);
    }, STUCK_MS) : null;
    return { el: box, stop: function () { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); } };
  };

  /* ---------- errors: say what happened and what to do ---------- */
  // The service words its refusals for AI assistants ("Save them with save_results"). A person using the dashboard
  // gets the same fact in their own words and, where a page can fix it, the name of that page.
  var PLAIN = [
    [/needs a saved question list and brand name first|has no question list yet/i, 'setup',
      'This project isn\u2019t set up yet', 'Add your brand name and the questions buyers ask. Then you can run an AI check.'],
    [/no saved AI-answer results yet|Save new ones first with save_results/i, 'empty',
      'No AI check has been run yet', 'Run an AI check first, then come back here.'],
    [/Call indexnow_setup first/i, 'connect',
      'Telling search engines isn\u2019t set up yet', 'Set it up on the Connections page first.'],
    [/Could not confirm this Google operation/i, 'other',
      'Google didn\u2019t finish that', 'Look at this project\u2019s history before importing again. If it keeps happening, reconnect Google.'],
    [/Choose a saved person from people_list/i, 'other', 'Choose a saved person first', ''],
    [/not one of this project's outreach target sites/i, 'other', 'That site isn\u2019t on this project\u2019s outreach list', 'Add it to the list first.'],
    [/Turn on track_\w+ to choose/i, 'other', 'Turn that tracking on first', 'Then choose what to track.'],
    [/a month is below one run's limit/i, 'other', 'These checks are more than this schedule\u2019s saved monthly limit', 'Ask fewer questions, pick fewer AI tools or track less, then try again.'],
    [/^Set a monthly allowance from/i, 'other', 'Choose a higher number of checks a month', 'It has to cover one full set of checks.'],
    [/check allowance was reached/i, 'other', 'This schedule has used all its checks for this month', 'It starts again next month.'],
    [/schedule allowance could not be verified/i, 'other', 'Citebase could not count this month\u2019s checks', 'Look at Activity, then try again.'],
    [/tracking check has no price yet/i, 'other', 'That tracking cannot start yet', 'Turn it off for now, or try again later.'],
    [/Select saved question IDs/i, 'other', 'Choose at least one saved question', '']
  ];
  var CODE_WORD = /\b[a-z]+(?:_[a-z0-9]+)+\b/;
  // What a check costs is explained in the Glossary, not here, so sentences about it are left out of service messages.
  var CHARGE_WORD = /\b(?:charge[sd]?|charging|costs?|paid|spending|billing|billed|credits?|prepaid|overages?|allowances?|(?:monthly|platform) usage)\b/i, AMOUNT = /\$\s?\d/;
  // Words in quotes are the person's own, like a question they typed about a price. So is what follows the last colon,
  // unless it ends like a sentence: then the service wrote it.
  var QUOTED = /(?:^|[\s(:])(?:"[^"]*"|\u201c[^\u201d]*\u201d|'(?:[^']|'(?=\w))*')(?=[\s.,;:)]|$)/g, TYPED = /:\s[^:]*[^:.!\s]\s*$/;
  function forPeople(sentence) {
    var ours = sentence.replace(QUOTED, ' ');
    return !CODE_WORD.test(sentence) && !AMOUNT.test(ours) && !CHARGE_WORD.test(ours.replace(TYPED, ''));
  }
  // Quoted words stay in one piece, also when they hold a question mark.
  function sentences(text) {
    var held = [];
    return text.replace(QUOTED, function (own) { held.push(own); return '\u0001'; }).replace(/[.!?]\s+/g, function (stop) { return stop.charAt(0) + '\n'; })
      .replace(/\u0001/g, function () { return held.shift(); }).split('\n');
  }
  // A tip or a reason from the service, without the sentences meant for AI assistants. '' when nothing is left.
  CB.plainText = function (text) { return sentences(String(text || '')).filter(forPeople).join(' ').trim(); };
  CB.plainError = function (raw) {
    var msg = String(raw || '');
    for (var i = 0; i < PLAIN.length; i++) if (PLAIN[i][0].test(msg)) return { kind: PLAIN[i][1], title: PLAIN[i][2], hint: PLAIN[i][3] };
    if (forPeople(msg)) return null;
    // Keep the sentences a person can use. Only when the opening one survives: without it the rest has lost its subject.
    var kept = CB.plainText(msg);
    return forPeople(sentences(msg)[0]) && kept.split(' ').length > 3 ? { kind: 'other', title: kept.replace(/[.\s]+$/, ''), hint: '' }
      : { kind: 'other', title: 'Citebase could not do that', hint: 'Try again. If it keeps happening, start it again from the project page.' };
  };
  CB.plainMessage = function (raw) {
    var plain = CB.plainError(raw);
    return plain ? plain.title + '.' + (plain.hint ? ' ' + plain.hint : '') : String(raw || '');
  };
  // A connection tile's trouble line. A status check that fails says nothing about the connection itself (the
  // service may never have been connected), so the tile never says reconnect. When the project's own storage is the
  // trouble (state.store, from site/api/actor.js) every app has the same one: Connections says it once, above the tiles.
  // A failed action keeps its reason in plain words, with the reconnect hint only when the reason does not already give one.
  CB.connectionTrouble = function (state, reconnect) {
    if (state.store || state.unchecked) return { tone: 'unread', label: 'Couldn\u2019t check', store: state.store ? state.error : '',
      detail: state.store ? '' : CB.checkFailed(state) };
    var why = CB.plainMessage(state.error).trim();
    return { tone: 'action', label: 'Needs action',
      detail: /reconnect|sign-in ended/i.test(why) || !reconnect ? why : why + ' If it keeps happening, choose ' + reconnect + '.' };
  };
  // The same as one line, for a panel on another page.
  CB.checkFailed = function (state) { return state.store ? state.error : 'Citebase couldn\u2019t check this connection just now.'; };
  CB.explainError = function (err) {
    var msg = String((err && err.message) || err || ''), status = err && (err.status || err.statusCode);
    if (CB.usage && CB.usage.refusal(err))
      return { kind: 'apify', title: 'Apify did not start Citebase', hint: 'Open your Apify account to see why. Your projects are safe.' };
    if (err && err.unread) return { kind: 'unread', title: 'The answer could not be read', hint: 'If you are on a guest Wi-Fi, open any other website first. Then try again.' };
    if (/could not reach (citebase|apify)|failed to fetch|networkerror|network request failed|load failed/i.test(msg))
      return { kind: 'offline', title: 'No connection to Citebase', hint: 'Check your internet connection, then try again.' };
    if ((err && err.late) || /timed? ?out|timeout|did not answer in time/i.test(msg))
      return { kind: 'slow', title: 'Citebase took too long to answer', hint: 'Your Apify account may still be starting Citebase. Wait a moment and try again.' };
    if (status === 403)
      return { kind: 'refused', title: 'Apify did not let Citebase read this account', hint: 'You are signed in. Wait a minute, then try again. If it keeps happening, check in Apify that this account can run Actors.' };
    if (status === 401 || /unauthori[sz]ed|forbidden/i.test(msg))
      return { kind: 'auth', title: 'Your sign-in needs a refresh', hint: 'Sign in with Apify again to continue. Your projects are safe.' };
    if (status === 429 || /rate limit|too many requests/i.test(msg))
      return { kind: 'busy', title: 'Too many requests at once', hint: 'Wait about a minute, then try again.' };
    if ((status >= 500 && status < 600) || /internal|server error|bad gateway|unavailable/i.test(msg))
      return { kind: 'server', title: 'Citebase could not finish that request', hint: 'This is usually temporary. Try again in a moment.' };
    return { kind: 'other', title: 'That did not work', hint: 'Try again. If it keeps happening, the details below explain why.' };
  };
  // The one sentence of a card that could not be read. what: as in "Could not load your keywords".
  var WHY = { offline: 'there is no connection to Citebase', slow: 'Citebase took too long to answer', refused: 'Apify did not let Citebase read this account',
    auth: 'your sign-in ended', busy: 'Citebase is busy right now', server: 'Citebase is not answering right now', unread: 'the answer could not be read' };
  CB.readTrouble = function (err, what) {
    var kind = CB.explainError(err).kind, msg = String((err && err.message) || ''), start = 'Could not load ' + (what || 'this part');
    if (kind === 'apify') return { kind: kind, text: CB.usage.refusal(err) };
    // A refusal in the service's own words says more than any reason of ours.
    if (kind === 'other' && err && (err.raw || err.own) && msg) {
      var said = CB.plainMessage(msg);
      return { kind: kind, text: /could ?n[o’'‘]t/i.test(said) ? said : start + ': ' + said };
    }
    return { kind: kind, text: start + (WHY[kind] ? ': ' + WHY[kind] : '') + '.' };
  };
  // "Sign in again" always comes with its button.
  CB.signInButton = function () {
    return h('button', { type: 'button', class: 'btn small', text: 'Sign in again', onclick: function () { CB.signIn(); } });
  };
  CB.errorView = function (err, retry) {
    var e = CB.explainError(err), msg = String((err && err.message) || err || '');
    var actions = h('div', { class: 'err-actions' });
    if (e.kind === 'auth') actions.appendChild(CB.signInButton());
    if (retry) {
      var again = CB.retry.button(retry);
      again.className = e.kind === 'auth' ? 'btn ghost' : 'btn';
      actions.appendChild(again);
    }
    if (e.kind === 'apify') actions.appendChild(CB.usage.openLink());
    if (location.hash && location.hash !== '#/') actions.appendChild(h('a', { class: 'btn ghost', href: '#/', text: 'Back to projects' }));
    return h('section', { class: 'err2 is-' + e.kind },
      h('div', { class: 'err-mark' }, icon(e.kind === 'offline' ? 'wifi-off' : 'alert')),
      h('div', { class: 'err-body' }, h('h2', { text: e.title }), h('p', { text: e.hint }), actions,
        msg && msg !== e.title && e.kind === 'other' ? h('details', { class: 'err-more' }, h('summary', { text: 'Technical details' }), h('code', { text: msg })) : null));
  };

  /* ---------- no connection ---------- */
  // The browser's own "offline" can be wrong (an iPhone said it while every save worked), so it only makes us look. The
  // strip shows after a request failed and our own server missed two tiny questions (a static picture: no sign-in, no
  // function). Its first answer takes the strip away. The sample asks no server, so it never shows one there.
  function watchConnection(send, show, hide, wait) {
    var misses = 0, asking = false, next = null;
    function reached() {
      var was = misses;
      clearTimeout(next); misses = 0;
      if (was) hide(was > 1);
    }
    function look() {
      if (asking) return;
      asking = true; clearTimeout(next);
      var stop = new AbortController(), late = wait(function () { stop.abort(); }, 8000);
      send('../favicon.svg', { cache: 'no-store', signal: stop.signal }).then(reached, function () {
        if (++misses === 2) show();
        next = wait(look, misses < 2 ? 1500 : 5000);
      }).then(function () { clearTimeout(late); asking = false; });
    }
    return { look: look, reached: reached };
  }
  var strip = h('div', { class: 'net', 'aria-live': 'polite' }), topBar = document.getElementById('side');
  var lost = h('div', { class: 'net-lost' }, icon('wifi-off', 'fb-icon sm'), h('span', { text: 'No connection. Changes will not save until it is back.' }));
  if (!CB.demo && window.fetch) {
    var ask = window.fetch.bind(window);
    var net = watchConnection(ask, function () { strip.appendChild(lost); }, function (told) {
      if (told) { lost.remove(); CB.toast('Back online'); }
      CB.retry.lineBack();
    }, setTimeout.bind(window));
    document.querySelector('.app-main').prepend(strip);
    // On phones it sticks right below the top bar, whose height depends on the page.
    if (window.ResizeObserver) new ResizeObserver(function () { strip.style.top = innerWidth <= 600 ? topBar.offsetHeight + 'px' : ''; }).observe(topBar);
    window.fetch = function (address) {
      var ours = new URL(address.url || address, location.href).origin === location.origin;
      return ask.apply(null, arguments).then(function (answer) { if (ours) net.reached(); return answer; }, function (error) {
        net.look();
        throw ours && error.name !== 'AbortError' ? new Error('Could not reach Citebase. Check your connection and try again.') : error;
      });
    };
    addEventListener('offline', net.look); addEventListener('online', net.look);
  }

  /* ---------- waiting for Apify to open a new sign-in's account ---------- */
  // A screen without a line of its own gets a strip at the top: on the front window, or on the page when none is open.
  var opening = h('div', { class: 'offline', role: 'status', hidden: true }, icon('info', 'fb-icon sm'), h('span', { text: CB.accountWait.text }));
  CB.accountWait.onChange(function (on) {
    var front = Array.from(document.querySelectorAll('dialog[open]')).pop() || document.body;
    document.querySelectorAll('.wait-note').forEach(function (el) { showWait(el, on); });
    front.appendChild(opening);
    opening.hidden = !on || !!front.querySelector('.wait-note');
  });
  /* ---------- overview numbers count up once when they first appear ---------- */
  var COUNT_MS = 700;
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function countUp(el) {
    el.dataset.counted = '1';
    var node = el.firstChild;
    if (still || !node || node.nodeType !== 3) return;
    var m = /^(\d{1,4})(%?)$/.exec(node.nodeValue.trim());
    if (!m) return;
    var end = Number(m[1]), suffix = m[2], t0 = performance.now();
    if (end < 2) return;
    (function tick(now) {
      var p = Math.min(1, (now - t0) / COUNT_MS), eased = 1 - Math.pow(1 - p, 3);
      node.nodeValue = Math.round(end * eased) + suffix;
      if (p < 1 && node.isConnected) requestAnimationFrame(tick); else node.nodeValue = end + suffix;
    })(t0);
  }
  // Only on arrival at a project, not when a metric is re-selected on the same page.
  var mainEl = document.getElementById('main'), countedFor = '';
  if (mainEl) new MutationObserver(function () {
    var fresh = mainEl.querySelectorAll('.metric-value:not([data-counted])');
    if (!fresh.length) return;
    var key = location.hash.split('/').slice(0, 3).join('/');
    var animate = key !== countedFor; countedFor = key;
    fresh.forEach(function (el) { if (animate) countUp(el); else el.dataset.counted = '1'; });
  }).observe(mainEl, { childList: true, subtree: true });

  /* ---------- summary bar: counts as one coloured strip with one-tap filter chips ----------
     parts: [{ key, label, count, tone }]; tone is a CSS colour variable name such as 'good'. */
  CB.summaryBar = function (parts, active, onPick, label) {
    var shown = parts.filter(function (p) { return p.count > 0; });
    var total = shown.reduce(function (n, p) { return n + p.count; }, 0);
    if (!total) return null;
    // Styles go through the CSSOM: the page's security policy blocks inline style attributes.
    function swatch(el, tone, grow) {
      el.style.background = 'var(--' + tone + ')';
      if (grow) el.style.flexGrow = String(grow);
      return el;
    }
    var strip = h('div', { class: 'sumbar-strip', 'aria-hidden': 'true' }, shown.map(function (p) {
      return swatch(h('i'), p.tone, p.count);
    }));
    var chips = h('div', { class: 'sumbar-chips', role: 'group', 'aria-label': label || 'Filter' },
      [{ key: 'all', label: 'All', count: total, tone: 'ink-2' }].concat(shown).map(function (p) {
        return h('button', { type: 'button', class: 'sumbar-chip', 'aria-pressed': String((active || 'all') === p.key),
          onclick: function () { onPick(p.key); } },
          swatch(h('i', { 'aria-hidden': 'true' }), p.tone), h('span', { text: p.label }), h('b', { text: String(p.count) }));
      }));
    return h('div', { class: 'sumbar' }, strip, chips);
  };

  /* ---------- slim progress bar for page changes ---------- */
  var bar = h('div', { class: 'route-bar', 'aria-hidden': 'true' });
  document.body.appendChild(bar);
  var pending = 0;
  CB.progress = {
    start: function () { pending++; bar.classList.remove('done'); bar.classList.add('on'); },
    done: function () {
      pending = Math.max(0, pending - 1);
      if (pending) return;
      bar.classList.add('done');
      setTimeout(function () { if (!pending) bar.classList.remove('on', 'done'); }, 380);
    }
  };
})();
