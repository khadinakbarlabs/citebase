/* Citebase dashboard actions: dialogs, site check, AI check (start, watch, import), schedules,
   next steps, report, questions. Everything goes through Citebase's own tools or Apify's API with the visitor's
   own token. Every run starts with its own cap, and the account's room is checked right before a start. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var F = CB.flows = {};
  F.setupAddress = 'https://citebase.dev/mcp';

  /* ---------- dialog and small helpers ---------- */
  var SLOW_MS = 6000, HOLD_MS = 60000; // when a save is called slow, and how long a window waits for it
  F.dialog = function (title, body, buttons, opts) {
    opts = opts || {};
    var account = CB.sessionId();
    var dlg = h('dialog', { class: 'dlg' + (opts.wide ? ' wide' : '') + (opts.full ? ' full' : ''), 'aria-label': title });
    // The page this window belongs to. When the address moves to another page, the window closes (see below).
    dlg.dataset.page = pagePath();
    var foot = h('div', { class: 'dlg-foot' });
    var api = { close: close, el: dlg, foot: foot, typed: null, busy: busy, hold: hold, leave: leave, watch: watch };
    var asking = null, was = null, shut = false, saving = false, given = false, still = '', timers = [], waiting = h('p', { class: 'dlg-wait', role: 'alert' });
    function close() { shut = true; busy(); document.removeEventListener('keydown', escape); if (api.typed) api.typed.stop(); if (dlg.open) dlg.close(); dlg.remove(); }
    // opts.leave(close): a window with its own question for unsaved work. opts.typed: the name under which typed.js keeps
    // what is typed here; such a window asks before X, Esc or Cancel, and fills the words in again when it is opened later.
    // then: what to do instead of closing the window, for a form inside it that is left.
    function leave(then) {
      if (typeof then !== 'function') then = close;
      if (saving) wait(still);
      else if (given) close();
      else if (opts.leave) opts.leave(then);
      else if (asking) goOn();
      else if (api.typed && api.typed.changed()) ask(then);
      else then();
    }
    // The question goes away and the cursor is back where it was.
    function goOn() {
      asking.remove(); asking = null; Array.from(foot.children).forEach(function (el) { el.hidden = false; });
      if (was && was.focus) was.focus();
    }
    function ask(then) {
      was = document.activeElement;
      var stay = h('button', { type: 'button', class: 'btn', text: 'Keep writing', onclick: goOn });
      function go() { goOn(); then(); }
      Array.from(foot.children).forEach(function (el) { el.hidden = true; });
      asking = h('div', { class: 'dlg-ask', role: 'alertdialog', 'aria-label': 'Close without saving?' },
        h('p', {}, h('b', { text: 'Close without saving?' }), ' If you keep your text, it is here when you come back.'),
        h('div', { class: 'dlg-ask-row' },
          h('button', { type: 'button', class: 'btn ghost', text: 'Throw it away', onclick: function () { api.typed.discard(); go(); } }),
          h('button', { type: 'button', class: 'btn ghost', text: 'Close and keep it', onclick: go }), stay));
      foot.appendChild(asking);
      stay.focus();
    }
    // The fields of a window, or of one form inside it, under the name of their record. Again with another name: the words
    // of the first one stay kept.
    function watch(key, root) {
      if (api.typed) api.typed.stop();
      dlg.dataset.typed = key || ''; // app.js names this window when the sign-in ends and it has kept words
      return api.typed = key && CB.typed ? CB.typed.guard(root || middle, key) : null;
    }
    // Back, Forward or a link: the page is gone already. Or the browser closed the window itself, as a phone's Back gesture
    // may do. Nobody could be asked, so the words are kept and the person is told.
    function routed() {
      if (shut) return;
      var words = api.typed && api.typed.changed(), sending = saving;
      close();
      if (account !== CB.sessionId()) return;
      if (sending) CB.toast(still.split('. ')[0] + ' “' + title + '”.', { tone: 'info' });
      else if (words) CB.toast('“' + title + '” was closed. Your text is kept for when you open it again.', { tone: 'info', ms: 7000 });
    }

    /* ---------- while it saves ---------- */
    function wait(text) { waiting.textContent = text; foot.insertBefore(waiting, foot.firstChild); }
    // busy('Saving…'): the window waits for the answer. busy(): it is there. An answer that never comes must not lock anybody in, so after a while it can be closed.
    function busy(word) {
      timers.forEach(clearTimeout);
      timers = []; saving = !!word; given = false; waiting.remove(); middle.inert = saving;
      if (!saving) return;
      still = 'Still ' + word.replace('…', '').toLowerCase() + '. Keep this window open.';
      timers = [setTimeout(wait, SLOW_MS, still), setTimeout(function () {
        saving = false; given = true;
        wait('No answer yet. You can close this window' + (api.typed ? ', your text is kept.' : '.'));
      }, HOLD_MS)];
    }
    // The work behind the main button. The button says so at once, a second press does nothing, and whatever the answer is,
    // the window opens up again. When it was closed meanwhile (Back), a failure is said in the corner.
    async function hold(btn, word, work) {
      if (btn.disabled) return new Promise(function () { /* The first press gives the answer. */ });
      var was = btn.textContent, answer, at;
      try { answer = Promise.resolve(work()); } catch (e) { answer = Promise.reject(e); }
      at = document.activeElement;
      btn.disabled = true; btn.textContent = word; busy(word);
      try { return await answer; }
      catch (e) {
        if (!dlg.isConnected && account === CB.sessionId()) CB.toast('“' + title + '”: ' + e.message + (api.typed ? ' Your text is kept.' : ''), true);
        throw e;
      } finally {
        busy(); btn.disabled = false; btn.textContent = was;
        if (dlg.isConnected && at && dlg.contains(at)) at.focus({ preventScroll: true });
      }
    }
    dlg.addEventListener('click', function (event) {
      if (account === CB.sessionId()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    }, true);
    (buttons || []).forEach(function (b) {
      var btn = h('button', { type: 'button', class: 'btn' + (b.ghost ? ' ghost' : '') + (b.danger ? ' danger' : ''), text: b.label });
      btn.addEventListener('click', function () { if (b.onclick) b.onclick(close, btn); else leave(); });
      foot.appendChild(btn);
    });
    dlg.appendChild(h('div', { class: 'dlg-head' }, h('h2', { text: title }), h('button', { type: 'button', class: 'x', 'aria-label': 'Close', onclick: leave }, CB.icon ? CB.icon('x', 'ic') : '×')));
    var middle = h('div', { class: 'dlg-body' }, body);
    dlg.appendChild(middle);
    answersInSight(dlg, middle, foot);
    if ((buttons && buttons.length) || opts.typed) dlg.appendChild(foot);
    if (opts.typed) watch(opts.typed);
    // Chrome lets a page answer Esc through "cancel" only once in a while and then closes the window itself, so the key is
    // answered here. "cancel" stays for other ways to ask for it, and "close" for a window that is closed unasked.
    // On the whole page: while a window saves, its button is off and the keyboard is on nothing inside the window.
    function escape(e) {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      if (dlg.contains(e.target) || (e.target === document.body && Array.from(document.querySelectorAll('dialog[open]')).pop() === dlg)) { e.preventDefault(); leave(); }
    }
    document.addEventListener('keydown', escape);
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); leave(); });
    dlg.addEventListener('close', routed);
    dlg.addEventListener('cb-route', routed);
    if (CB.a11y) CB.a11y.trap(dlg); // Tab stays inside the window
    document.body.appendChild(dlg); dlg.showModal();
    return api; // typed: see typed.js, null without words to keep
  };
  // The button row of a window is always in sight, so what a press there says further up or down is scrolled into sight.
  // From the moment the person goes on in the window, nothing moves under their hands.
  function answersInSight(dlg, middle, foot) {
    if (!window.MutationObserver) return;
    var says = '[role="alert"], [role="status"], [aria-live]', pressed = false;
    foot.addEventListener('click', function () { pressed = true; }, true);
    ['pointerdown', 'keydown', 'wheel', 'click'].forEach(function (act) { // a click comes with every press, also where no pointer is told
      dlg.addEventListener(act, function (event) { if (!foot.contains(event.target)) pressed = false; }, { capture: true, passive: true });
    });
    new MutationObserver(function (changes) {
      if (pressed) changes.some(function (change) {
        var node = change.addedNodes[0] || change.target, el = node.nodeType === 1 ? node : node.parentElement;
        var said = el && (el.closest(says) || el.querySelector(says));
        if (!said || !middle.contains(said) || !said.textContent.trim()) return false;
        said.scrollIntoView({ block: 'nearest' });
        return true;
      });
    }).observe(middle, { childList: true, characterData: true, subtree: true });
  }
  // A window opened from a link (for example Outreach "?open=…") must not stay on top of another page: when the
  // address changes to a different page, by Back, Forward or a link, every window opened on the old page closes.
  // A flow that closes its own window before it moves on is not affected, and a new "?…" on the same page is not a move.
  // The quiet way from a window that starts something to the page that explains it. It stands beside the buttons.
  F.aboutLink = function (text) {
    return h('a', { class: 'dlg-about', href: '../glossary/#checks', target: '_blank', rel: 'noopener noreferrer', text: text || 'About this check' });
  };
  function pagePath() { return (typeof location === 'undefined' ? '' : location.hash.split('?')[0]) || '#/'; }
  F.pagePath = pagePath;
  if (typeof window.addEventListener === 'function') window.addEventListener('hashchange', function () {
    var now = pagePath();
    Array.from(document.querySelectorAll('dialog.dlg')).forEach(function (dlg) {
      if (dlg.dataset.page && dlg.dataset.page !== now) dlg.dispatchEvent(new Event('cb-route'));
    });
  });
  function field(label, input, hint) { return h('label', { class: 'field' }, h('span', { text: label }), input, hint ? h('small', { text: hint }) : null); }
  function busy(btn, on, text) { if (!btn) return; btn.disabled = on; if (text) btn.textContent = text; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function lines(t) { return String(t || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); }
  function progress(list) {
    var ol = h('ol', { class: 'progress-steps' });
    var items = list.map(function (t) { var li = h('li', { text: t }); ol.appendChild(li); return li; });
    return { el: ol, set: function (i, state, text) { items[i].className = state; if (text) items[i].textContent = text; } };
  }
  function actorPath(name) { return 'acts/' + String(name).replace('/', '~'); }
  F.copy = function (text, btn, said) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () {
      CB.toast(said || 'Copied');
      if (btn) CB.done(btn, 'Copied');
    }, function () { CB.toast('Copy failed: select the text and copy it by hand.', true); });
  };
  F.copyBox = function (text, label) {
    var b = h('button', { type: 'button', class: 'btn tiny', text: label || 'Copy' });
    b.addEventListener('click', function () { F.copy(text, b); });
    return h('div', { class: 'copybox' }, h('code', { text: text }), b);
  };
  function errorIn(body, e) {
    var why = CB.explainError(e), plain = e && e.plain;
    if (plain && plain.kind !== 'other') {
      // Something the person can fix themselves: say what, and offer the page that fixes it.
      var slug = (pagePath().match(/^#\/p\/([^/]+)/) || [])[1];
      var go = { setup: ['setup', 'Finish setup'], connect: ['connections', 'Open Connections'] }[plain.kind];
      CB.clear(body).appendChild(h('div', { class: 'dlg-need', role: 'alert' }, CB.icon('info', 'fb-icon'),
        h('div', {}, h('b', { text: plain.title }), h('p', { text: plain.hint }),
          slug && go ? h('a', { class: 'btn', href: CB.nav.href(slug, go[0]), text: go[1] }) : null)));
      return;
    }
    CB.clear(body).appendChild(CB.usage.errorDetails(e) || h('div', { class: 'form-err', role: 'alert' }, CB.icon('alert', 'fb-icon sm'),
      h('span', {}, h('b', { text: why.kind === 'other' ? (e.message || why.title) : why.title + '. ' }), why.kind === 'other' ? null : why.hint)));
  }

  function sampleOnly() {
    if (!CB.demo) return false;
    CB.toast('Sign in with Apify to save your own project or run a check.', { tone: 'info' });
    return true;
  }
  F.sampleOnly = sampleOnly;

  /* ---------- site audit and web addresses (new projects: setup-flow.js) ---------- */
  var activeSiteAudits = new Set();
  function runSiteAudit(project, url, pages) {
    var key = CB.sessionId() + '/' + project;
    if (activeSiteAudits.has(key)) return Promise.reject(new Error('A site audit is already running for this project.'));
    activeSiteAudits.add(key);
    return CB.tool('audit_site', { project: project, url: url, max_pages: pages }).finally(function () { activeSiteAudits.delete(key); });
  }
  function auditReceipt(audit) {
    var unread = CB.siteFindings.unreadable(audit), blocked = !!unread;
    var title = blocked ? unread.title : audit.saved ? 'Site audit saved' : 'Site audit finished';
    var counts = audit.counts || {}, first = CB.siteFindings.list(audit)[0];
    var metrics = [
      [Number.isFinite(audit.health_score) ? audit.health_score + '/100' : null, 'Site health'],
      [audit.pages_checked, 'Pages checked'], [counts.fail, 'To fix first'], [counts.warn, 'To fix soon']
    ].filter(function (item) { return item[0] != null; });
    return h('section', { class: 'audit-receipt', role: 'status' }, h('h3', { text: title }),
      blocked ? h('p', { text: unread.next }) :
        h('dl', {}, metrics.map(function (item) { return h('div', {}, h('dt', { text: item[1] }), h('dd', { text: String(item[0]) })); })),
      audit.status === 'partial' ? h('p', { text: 'Reading stopped at the time limit. The results cover the pages Citebase could read.' }) : null,
      blocked ? null : CB.siteReport.notes(CB.siteFindings.notes(audit)),
      !blocked && first ? h('div', { class: 'audit-first-finding' }, h('b', { text: first.title }), first.fix ? h('p', { text: first.fix }) : null) : null);
  }
  function projectWebsite(value) {
    var text = value.trim();
    if (!text || /\s|\\/.test(text)) throw new Error('Enter a website such as yourbrand.com.');
    var url;
    try {
      var address = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : 'https://' + text;
      url = new URL(address);
    } catch (_) { throw new Error('Enter a website such as yourbrand.com.'); }
    if (url.username || url.password) throw new Error('Use a website address without a username or password.');
    url.hostname = url.hostname.replace(/\.$/, ''); // copied with the full stop of a sentence
    if (!/^https?:$/.test(url.protocol) || !/^[^.]+(\.[^.]+)+$/.test(url.hostname) || /^\/\//.test(text)) {
      throw new Error('Enter a website such as yourbrand.com.');
    }
    if (url.href.length > 200) throw new Error('Use a website address of 200 characters or fewer.');
    return url;
  }
  F.projectWebsite = projectWebsite;
  /* ---------- site check ---------- */
  F.checkSite = function (project, site, done) {
    if (sampleOnly()) return;
    var account = CB.sessionId(), completed = false, target = '';
    if (site) {
      try { target = projectWebsite(site).href; } catch (_) { /* Older projects can be missing a usable public address. */ }
    }
    var input = h('input', { type: 'text', inputmode: 'url', spellcheck: 'false', autocomplete: 'url', placeholder: 'yourbrand.com', value: target });
    var pages = h('input', { type: 'number', min: 1, max: 30, step: 1, value: 15, required: true, 'aria-label': 'Maximum pages' });
    var err = h('div', { class: 'form-err', role: 'alert' }), status = h('div', { class: 'project-create-status' });
    var fields = h('fieldset', { class: 'project-form-fields' },
      target ? h('p', { class: 'audit-target' }, h('b', { text: 'Website' }), h('span', { text: target })) : field('Website', input),
      field('Maximum pages', pages, 'Choose 1 to 30 public pages.'),
      h('p', { class: 'audit-intro', text: 'Citebase reads these pages and saves the audit to this project.' }));
    var body = h('form', { class: 'form audit-run-form', novalidate: true }, fields, status, err,
      h('button', { type: 'submit', hidden: true, tabindex: '-1', text: 'Start audit' }));
    var dialog = F.dialog('Site audit', body, [{ label: 'Close', ghost: true }, { label: 'Start audit', onclick: async function (close, btn) {
      if (btn.disabled) return;
      if (completed) {
        close(); var address = '#/p/' + encodeURIComponent(project) + '/site';
        if (location.hash !== address) location.hash = address;
        return;
      }
      err.textContent = '';
      var url;
      try { url = projectWebsite(input.value).href; }
      catch (error) { err.textContent = error.message; if (!target) input.focus(); return; }
      var cap = pages.valueAsNumber;
      if (!Number.isInteger(cap) || cap < 1 || cap > 30) { err.textContent = 'Choose a whole number from 1 to 30.'; pages.focus(); return; }
      fields.disabled = true; fields.hidden = true; busy(btn, true, 'Auditing site…');
      if (dialog.typed) dialog.typed.stop(); // nothing to ask about from here; the address stays kept until the audit is saved
      var pr = progress(['Reading up to ' + cap + (cap === 1 ? ' page' : ' pages') + ' on ' + CB.host(url)]);
      pr.el.setAttribute('aria-live', 'polite'); pr.set(0, 'doing'); status.appendChild(pr.el);
      try {
        var result = await runSiteAudit(project, url, cap);
        if (account !== CB.sessionId()) return;
        if (dialog.typed) dialog.typed.saved();
        if (dialog.el.isConnected) CB.clear(status).appendChild(auditReceipt(result));
      } catch (error) {
        if (account !== CB.sessionId()) return;
        pr.set(0, 'fail', 'Audit result unavailable'); errorIn(err, error);
      }
      completed = true; busy(btn, false, 'View site audit');
      if (done) done();
    } }], { typed: project + '/site-audit' });
    dialog.foot.insertBefore(F.aboutLink(), dialog.foot.firstChild);
    body.addEventListener('submit', function (event) { event.preventDefault(); dialog.foot.lastElementChild.click(); });
  };

  /* ---------- AI check: plan, start, watch, import ---------- */
  // The receipt of a started check, this tab's copy and the one in the visitor's Apify account, lives in check-job.js.
  var J = CB.checkJob, pending = J.pending, starting = J.starting, watching = J.watching, watchKey = J.key;
  function reviewStart(project, job, done) {
    var account = CB.sessionId(), key = watchKey(project);
    var unresolvedStart = job.startState && !starting.has(key) && !(job.startState === 'starting' && J.active(job));
    // A saved receipt finishes an interrupted import by itself. Only a refused or unconfirmed one needs a person.
    var unresolvedImport = job.importState && !watching.has(key) && (!J.kept() || job.importState === 'refused' || !!job.unconfirmed);
    var explanation = 'This project already has a check in progress. Its results appear here when the runs finish.';
    if (unresolvedStart) explanation = 'Citebase did not hear back from Apify when it started this check, so it may be running. Open Activity: if you see runs of this check, import their results there first.';
    if (job.startState === 'partial') explanation = 'Apify started the runs listed below, then stopped. Review their results in Activity before clearing this notice.';
    if (job.importState) explanation = unresolvedImport
      ? 'An earlier import needs review. Compare the saved AI check with the finished runs in Activity before clearing this notice.'
      : 'Citebase is importing the finished runs into the saved AI check.';
    var controls = [{label:'Close', ghost:true}];
    if (unresolvedStart || unresolvedImport) controls.push({label:unresolvedImport ? 'I looked, the results are saved' : 'I looked, nothing is running', onclick:function (close) {
      close();
      if (account !== CB.sessionId()) return;
      J.clear(job).then(function (cleared) {
        if (account !== CB.sessionId()) return;
        if (!cleared) CB.toast('This check changed in another tab or device.', { tone: 'info' });
        if (done) done();
      }, function (e) { if (account === CB.sessionId()) CB.toast('Could not clear this notice. ' + e.message, true); });
    }});
    F.dialog('Previous AI check', h('div',{},
      h('p',{text:explanation}),
      job.runs.length ? h('ul',{}, job.runs.map(function(id){return h('li',{},h('a',{class:'ext',href:'https://console.apify.com/view/runs/'+encodeURIComponent(id),target:'_blank',rel:'noopener noreferrer',text:id}));})) : null,
      h('a',{class:'ext',href:'#/activity',text:'Review Activity',onclick:function(){ var dlg=this.closest('dialog'); dlg.close(); dlg.remove(); }})),controls);
  }
  F.errorIn = errorIn;
  F.pending = pending;
  // The AI tools a planned check will ask, read from its runs: the assistants each run names, and Google's two by run name.
  function quotedEngines(runs) {
    var keys = [];
    (runs || []).forEach(function (r) {
      var named = CB.ENGINES.filter(function (e) { return e[1] === r.name; }).map(function (e) { return e[0]; });
      ((r.input && r.input.platforms) || []).concat(named).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    });
    return CB.ENGINES.map(function (e) { return e[0]; }).filter(function (k) { return keys.indexOf(k) >= 0; });
  }
  F.quotedEngines = quotedEngines;
  // What a planned check asks: its questions, each once, and the most answers it can collect (Google does not answer every question).
  F.checkScope = function (runs) {
    var questions = [], answers = 0;
    (runs || []).forEach(function (r) {
      var input = r.input || {}, asked = input.customQueries || input.queries || [];
      answers += asked.length * (input.customQueries ? (input.platforms || []).length : 1) * (r.times || 1);
      asked.forEach(function (q) { if (questions.indexOf(q) < 0) questions.push(q); });
    });
    return { questions: questions, answers: answers };
  };
  var TOOLS_DIFFER = /differ from the first saved round/;
  var QUOTE_PAUSE_MS = 450;   // several ticks in a row ask for one new plan, not one each
  var START = 'Start the AI check', MORE_TIMES = 3;
  // One project keeps this many AI checks (MAX_SNAPSHOTS and NEARLY_FULL in connector/storage.py). The answers of one more
  // could not be saved, so a full project is told before anything is planned and again before anything starts.
  var MOST_CHECKS = 160, NEARLY_FULL = 150;
  F.room = function (held) {
    if (held >= MOST_CHECKS) return { full: true, text: 'This project is full. It holds ' + held + ' AI checks, the most one project can keep, so a new check could not be saved. Nothing was started. Make a new project for this website to go on. Everything saved here stays.' };
    return held >= NEARLY_FULL ? { full: false, text: 'This project is nearly full: ' + held + ' of ' + MOST_CHECKS + ' AI checks. When it is full, make a new project for this website to go on. Everything saved here stays.' } : null;
  };
  // Every run needs its own cap, and a whole number of times. Without that nothing may start.
  function isCapped(r) {
    return Number.isFinite(r.max_cost_per_run_usd) && r.max_cost_per_run_usd > 0 &&
      (r.times == null || (Number.isSafeInteger(r.times) && r.times > 0));
  }
  function inSight(node) { if (node.scrollIntoView) node.scrollIntoView({ block: 'nearest' }); }
  // Apify said no, or the check has no cap: one plain sentence and the way to Apify.
  function refusedNote() { return CB.usage.errorDetails({ refused: true }); }
  // How often each assistant is asked every question. Google gives one answer per search, so its runs are never repeated.
  function mostTimes(runs) { return runs.reduce(function (n, r) { return Math.max(n, r.times || 1); }, 1); }
  function scopeView(runs, first, wanted) {
    var scope = F.checkScope(runs), tools = quotedEngines(runs).length, times = mostTimes(runs);
    return h('div', {},
      h('p', { class: 'check-count', text: 'Up to ' + plural(scope.answers, 'answer', 'answers') + ' from ' + plural(tools, 'AI tool', 'AI tools') }),
      wanted > 1 ? h('p', { text: (times > 1 ? 'Each question is asked ' + times + ' times.' : '') + (runs.some(function (r) { return (r.times || 1) < wanted; }) ? ' Google is asked once, because it gives one answer per search.' : '') }) : null,
      first ? h('p', { class: 'muted', text: 'This first check is a small sample: it shows where you stand today. Later checks show what changed.' }) : null,
      h('h3', { class: 'check-list-title', text: plural(scope.questions.length, 'question', 'questions') }),
      h('ol', { class: 'check-questions' }, scope.questions.map(function (q) { return h('li', { text: q }); })));
  }
  F.aiCheck = function (project, d, done) {
    if (sampleOnly()) return;
    var account = CB.sessionId(), key = watchKey(project);
    var prior = J.mine(project);
    if (prior) {openPrior(project, prior, d, done); return;}
    // The tool picker stays; the plan under it (questions and answers) is drawn again for every plan that is asked for.
    var tools = h('fieldset', { class: 'ai-tools', hidden: true }, h('legend', { text: 'AI tools to ask' }));
    var toolNote = h('p', { class: 'ai-tools-note', role: 'status' });
    // Once is what every check does. Three times is only planned when a person picks it, and the plan is priced again then.
    var often = h('fieldset', { class: 'ai-tools', hidden: true }, h('legend', { text: 'Ask each question' }), [[1, 'Once'], [MORE_TIMES, MORE_TIMES + ' times']].map(function (o) {
      return h('label', { class: 'ai-tool' }, h('input', { type: 'radio', name: 'ask-often', value: String(o[0]), checked: o[0] === 1, onchange: function () { if (this.checked) { times = o[0]; planAgain(); } } }), h('span', { text: o[1] }));
    }));
    var oftenNote = h('p', { class: 'muted', hidden: true, text: 'AI tools do not answer the same way each time. Asking ' + MORE_TIMES + ' times gives a steadier number and makes the check up to ' + MORE_TIMES + ' times as big.' });
    var body = h('div', {}), plan = h('div', {}, h('p', { class: 'muted', text: 'Getting your questions…' }));
    [tools, toolNote, often, oftenNote, plan].forEach(function (part) { body.appendChild(part); });
    var dlg = F.dialog('AI check', body, [{ label: 'Cancel', ghost: true }], { wide: true });
    var boxes = null, asked = 0, pause = null, placeSaved = false, times = 1;
    function footer(go) {
      CB.clear(dlg.foot);
      [F.aboutLink(), h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', onclick: dlg.close }), go].forEach(function (node) { if (node) dlg.foot.appendChild(node); });
    }
    // Only the newest plan may start a check. A changed tick takes the old start button away at once.
    function withdraw(text, alert) {
      asked++;
      if (pause) { clearTimeout(pause); pause = null; }
      footer();
      CB.clear(plan).appendChild(h('p', alert ? { role: 'alert', text: text } : { class: 'muted', text: text }));
      return asked;
    }
    function ask(platforms) {
      var turn = withdraw(platforms ? 'Updating the check…' : 'Getting your questions…');
      var args = { pack: 'ai_check_pilot', project: project };
      if (platforms) args.platforms = platforms;
      if (times > 1) args.repeats = times;
      CB.tool('quote_cost', args).then(function (q) { if (turn === asked) show(q, turn, !!platforms); },
        function (e) { if (turn === asked) errorIn(plan, e); });
    }
    function picked() { return boxes.filter(function (b) { return b.input.checked; }).map(function (b) { return b.key; }); }
    function picker(runs) {
      var on = quotedEngines(runs);
      boxes = CB.ENGINES.map(function (e) {
        var input = h('input', { type: 'checkbox', value: e[0], checked: on.indexOf(e[0]) >= 0 });
        tools.appendChild(h('label', { class: 'ai-tool' }, input, CB.logoTile ? CB.logoTile(e[0], 'sm') : null, h('span', { text: e[1] })));
        return { key: e[0], input: input };
      });
      tools.hidden = often.hidden = oftenNote.hidden = false;
      tools.addEventListener('change', planAgain);
    }
    function planAgain() {
      var keys = picked();
      toolNote.textContent = '';
      if (!keys.length) { withdraw('Pick at least one AI tool.', true); return; }
      withdraw('Updating the check…');
      pause = setTimeout(function () { if (dlg.el.isConnected) ask(keys); }, QUOTE_PAUSE_MS);
    }
    function choices(on) { tools.disabled = often.disabled = !on; }
    function show(q, turn, chosen) {
      CB.clear(plan);
      var runs = q.ready_runs || [];
      if (!runs.length) {
        plan.appendChild(h('p', { role: chosen ? 'alert' : null, text: chosen ? 'These AI tools cannot be asked right now. Pick another one.'
          : 'This project needs buying questions first. Add them from the Questions tab.' }));
        return;
      }
      if (!runs.every(isCapped)) { plan.appendChild(refusedNote()); return; }
      toolNote.textContent = (q.warnings || []).some(function (w) { return TOOLS_DIFFER.test(w); })
        ? 'Different AI tools than your first check. Totals may not compare.' : '';
      var cap = runs.reduce(function (n,r) { return n + r.max_cost_per_run_usd * (r.times || 1); },0);
      var submitting = false, says = h('div', { class: 'check-says', 'aria-live':'polite' });
      // Every check is saved on its own. Adding a new check to an earlier one would mix answers from two dates.
      var snaps = d.snapshots || [], round = CB.compare.nextRound(snaps, new Date());
      plan.appendChild(h('p', { class: 'lead-s', text: 'Citebase asks the AI tools your questions and saves the answers as AI check "' + CB.roundName({ snapshot: round }) + '".' }));
      var place = q.asked_from ? CB.checkPlace.view({ project: project, from: q.asked_from, tools: quotedEngines(runs), had: !!snaps.length,
        changed: function () { placeSaved = true; ask(boxes ? picked() : null); }, editing: function (on) { if (turn === asked) footer(on ? null : go); },
        saving: function (on) { choices(!on); } }) : null;
      if (place) {
        plan.appendChild(place.node);
        if (placeSaved) { placeSaved = false; place.focus(); }   // the button that had the focus is gone
      }
      plan.appendChild(scopeView(runs, !snaps.length, times));
      var room = F.room(snaps.length);
      if (room) plan.appendChild(h('p', { text: room.text }));
      if (!boxes) picker(runs);
      if (place && !place.ready) { footer(); return; }
      plan.insertBefore(says, plan.firstChild);   // beside the ticks: on a phone the end of a long list of questions is out of sight
      var smaller = times > 1 && mostTimes(runs) > 1 ? 'Ask each question once to make it smaller.' : quotedEngines(runs).length > 1 ? 'Untick some AI tools to make it smaller.' : '';
      var go = h('button', { type: 'button', class: 'btn', text: START });
      go.addEventListener('click', async function () {
        // A plan that is no longer the newest one never starts anything.
        if (submitting || go.disabled || turn !== asked) return;
        if (account !== CB.sessionId()) { dlg.close(); return; }
        var current = J.mine(project);
        if (current) { dlg.close(); reviewStart(project,current,done); return; }
        submitting = true;
        // The choices and the country are fixed from here: the runs below are the ones that were planned.
        choices(false);
        if (place) place.lock(true);
        CB.clear(says);
        busy(go, true, 'Checking your account…');
        function notStarted(node) {
          CB.clear(says).appendChild(node); inSight(tools); inSight(says);
          submitting = false; choices(true); busy(go, false, START);
          if (place) place.lock(false);
        }
        // The plan may have stayed open while another run used this account, so its room is read again here.
        try { await CB.usage.verify(cap); }
        catch (error) {
          if (account === CB.sessionId()) notStarted(CB.usage.errorDetails(error, 0, 0, smaller) || h('p', { text: error.message }));
          return;
        }
        // Another tab, device or assistant may have saved a check since this page was read, so the name is chosen again.
        var saved = await CB.history(project, true).catch(function () { return {}; /* the list this page has still counts */ });
        round = CB.compare.nextRound(snaps.concat(saved.snapshots || []), new Date());
        var space = F.room(Math.max(snaps.length, (saved.snapshots || []).length));
        if (space && space.full) { if (account === CB.sessionId()) notStarted(h('p', { text: space.text })); return; }
        if (account !== CB.sessionId() || !dlg.el.open || turn !== asked) return;
        current = J.mine(project);
        if (current) { dlg.close(); reviewStart(project,current,done); return; }
        busy(go, true, 'Starting…');
        var job = {project:project, round:round, append:false, runs:[], startState:'starting', at:new Date().toISOString()};
        var starts = [];
        runs.forEach(function (r) { for (var i = 0; i < (r.times || 1); i++) starts.push(r); });
        starting.add(key);
        try {
          // Persist before the first POST. A lost response requires reconciliation, never an automatic second start.
          var before = await recordStart(job, starts.length, smaller);
          if (account !== CB.sessionId()) return;
          if (before.other) { dlg.close(); starting.delete(key); reviewStart(project, before.other, done); return; }
          if (before.error) { notStarted(h('p', { text: before.error })); return; }
          if (!dlg.el.open) { J.withdraw(job).catch(function () { /* An empty receipt is left for review. */ }); return; }
          await startRuns(job, starts, { account: account, dlg: dlg, says: says, go: go, done: done, total: starts.length });
        } finally { starting.delete(key); }
      });
      footer(go);
      // Told before the press: a check that does not fit into the account right now, and how to make it fit.
      CB.usage.shortNote(cap, smaller).then(function (note) {
        if (note && turn === asked && !submitting && !says.firstChild && account === CB.sessionId()) says.appendChild(note);
      });
    }
    var none = F.room((d.snapshots || []).length);
    if (none && none.full) withdraw(none.text, true); else ask(null);
  };
  // A notice from an earlier visit may be settled on another device by now, so it is read again first.
  function openPrior(project, prior, d, done) {
    var account = CB.sessionId();
    J.current(project).then(function (job) {
      if (account !== CB.sessionId()) return;
      if (job) reviewStart(project, job, done); else F.aiCheck(project, d, done);
    }, function () { if (account === CB.sessionId()) reviewStart(project, prior, done); });
  }
  // Saves the receipt before anything is started. {} means it is recorded; otherwise nothing may start.
  async function recordStart(job, count, advice) {
    if (count > J.MAX_RUNS) return { error: 'This check is too large to start here. ' + (advice || 'Pick fewer AI tools.') };
    try { J.remember(job); }
    catch (_) { return { error: 'Your browser could not record the confirmation. Enable tab storage before starting.' }; }
    var reply = null;
    try { reply = await J.save(job); } catch (_) { /* told below */ }
    if (reply && reply.saved) return {};
    if (reply && reply.job) return { other: J.adopt(job.project, reply) };
    await J.withdraw(job).catch(function () { /* An empty receipt is left for review. */ });
    return { error: 'Citebase could not record the confirmation in your Apify account. Nothing was started. Try again.' };
  }
  async function keepStep(job) {
    var reply = await J.save(job);
    if (!reply.saved) throw new Error('This check changed in another tab or device.');
  }
  async function startRuns(job, starts, ui) {
    function gone() { return ui.account !== CB.sessionId(); }
    try {
      for (var i = 0; i < starts.length; i++) {
        if (gone()) return;
        var item = starts[i];
        // atStart: only an answer to the start itself can say that no run exists.
        var child = await CB.apify('POST',actorPath(item.actor)+'/runs?maxTotalChargeUsd='+encodeURIComponent(item.max_cost_per_run_usd),item.input)
          .catch(function (e) { throw Object.assign(e, { atStart: true }); });
        if (gone()) return;
        if (!child || !child.id) throw new Error('The check did not confirm it started. Open Activity to see if it is running before you try again.');
        job.runs.push(child.id);
        // The last accepted run and "everything started" are one step.
        if (i === starts.length - 1) delete job.startState;
        await keepStep(job);
      }
      ui.dlg.close(); CB.toast('Started '+job.runs.length+' runs'); if (ui.done) ui.done();
    } catch (e) {
      if (!gone()) await startStopped(job, e, ui);
    }
  }
  async function startStopped(job, e, ui) {
    var count = job.runs.length, no = !!e.atStart && CB.usage.saidNo(e), refused = CB.usage.errorDetails(e, count, ui.total), noteLeft = false;
    if (no && !count) {
      await J.clear(job).catch(function () { noteLeft = true; });   // told below; the note is reviewed at the next start
    } else {
      job.startState = no ? 'partial' : 'uncertain';
      await J.save(job).catch(function () { job.unsaved = true; try { J.remember(job); } catch (_) { /* The receipt in the account still prevents a direct retry. */ } });
    }
    if (ui.account !== CB.sessionId()) return;
    setTimeout(function () { inSight(ui.says); }, 0);   // once the words below are in
    if (!no) {
      ui.says.textContent = 'Start interrupted. Review Activity before starting another check. Confirmed run IDs: '+(job.runs.join(', ') || 'none received')+'. '+e.message;
      return;
    }
    CB.clear(ui.says).appendChild(refused || h('p', { role: 'alert', text: count
      ? 'Apify started ' + count + ' of ' + ui.total + ' runs, then said no. Nothing else will start.' : CB.usage.noText(e) }));
    if (noteLeft) ui.says.appendChild(h('p', { text: 'Citebase could not clear its note of this start. The next time you open this window it asks you to confirm that nothing is running.' }));
    if (count) ui.says.appendChild(h('a',{class:'ext',href:'#/activity',text:'See the started runs in Activity',onclick:ui.dlg.close}));
    ui.go.textContent = count ? 'Stopped' : 'Not started';
  }
  F.watch = J.watch;
  F.importRuns = function (runs, projects, done) {
    if (sampleOnly()) return;
    var sel = h('select', {}, projects.map(function (p) { return h('option', { value: p.project, text: p.label || p.brand || p.project }); }));
    var round = h('input', { type: 'text', value: CB.days.today() });
    var add = h('input', { type: 'checkbox' });
    var err = h('p', { class: 'form-err', role: 'alert' });
    var ids = runs.map(function (r) { return r.defaultDatasetId; });
    var d = F.dialog('Import results', h('div', { class: 'form' },
      h('p', { class: 'muted', text: runs.length + ' finished run' + (runs.length > 1 ? 's' : '') + ' will be read from your Apify account and saved as one AI check.' }),
      field('Project', sel), field('Check name', round, 'For example 2026-11-14.'), h('label', { class: 'check' }, add, ' Add to this check if it already exists'), err),
      [{ label: 'Cancel', ghost: true }, { label: 'Import', onclick: function (close, btn) {
        err.textContent = '';
        d.hold(btn, 'Importing…', function () { return CB.tool('import_ai_results', { project: sel.value, dataset_ids: ids, save: true, snapshot: round.value.trim(), append: add.checked }); })
          .then(function (r) { if (d.typed) d.typed.saved(); close(); CB.refresh(); CB.toast('Imported ' + ((r.summary && r.summary.rows) || '') + ' answers'); if (done) done(sel.value); },
            function (e) { err.textContent = e.message; });
      } }], { typed: 'import/' + ids.join(',') });
  };

  F.schedule = function (project, done) {
    return CB.hasProjectWork ? CB.workUI.schedule(project, done) : CB.historyUI.schedule(project, done);
  };

  /* ---------- next steps, report, questions ---------- */
  F.nextSteps = function (project, done) {
    var body = h('div', {}, h('p', { class: 'muted', text: 'Working out the best next steps…' }));
    F.dialog('Next steps', body, [{ label: 'Close', ghost: true }], { wide: true });
    CB.tool('next_steps', { project: project, max_steps: 6 }).then(function (r) {
      CB.clear(body);
      var tip = CB.plainText(r.tip);
      if (tip) body.appendChild(h('p', { class: 'lead-s', text: tip }));
      body.appendChild(h('ol', { class: 'steplist' }, (r.steps || []).map(function (st) {
        var add = h('button', { type: 'button', class: 'btn tiny', text: 'Create to-do' });
        add.addEventListener('click', function () {
          add.disabled = true;
          var title = st.step.slice(0, 200), check = (/^site check: (.+)$/.exec(st.based_on || '') || [])[1];
          var save = CB.hasProjectWork ? CB.work(project, 'action_save', { title: title, finding_id: check ? CB.siteFindings.todoId(check) : 'next-step/' + st.step.slice(0, 250), evidence: st.why || '', owner: st.who || '', status: 'open' })
            : CB.saveTodo(project, [{step: title, status: 'open'}]);
          save.then(function () { add.textContent = 'Added'; if (done) done(); },
            function (e) { add.disabled = false; CB.toast(e.message, true); });
        });
        return h('li', {}, h('div', {}, h('b', { text: st.step }), h('p', { text: CB.plainText(st.why) }), h('small', { text: [st.urgency, st.effort, st.who].filter(Boolean).join(' · ') })), add);
      })));
    }, function (e) { errorIn(body, e); });
  };
  F.factChecks = function (project, snapshot) {
    var body = h('div', {});
    F.dialog('Answer fact checks', body, [{ label: 'Close', ghost: true }], { wide: true });
    function load(offset) {
      CB.clear(body).appendChild(h('p', { class: 'muted', text: 'Reading saved answers…' }));
      CB.tool('get_history', { project: project, answer_review: { snapshot: snapshot, offset: offset } }).then(function (r) {
        var review = r.answer_review;
        CB.clear(body);
        body.appendChild(h('p', { class: 'note', text: review.note }));
        if (review.missing_text) body.appendChild(h('p', { class: 'note', text: review.missing_text + ' answers have no saved wording.' }));
        review.answers.forEach(function (answer) {
          var claims = review.claims.filter(function (claim) { return claim.answer_id === answer.answer_id; });
          var details = h('details', {},
            h('summary', { text: CB.engine(answer.engine) + ' · ' + answer.question }),
            h('p', { class: 'saved-answer', text: answer.text }),
            answer.truncated ? h('p', { class: 'note', text: 'Only part of this answer was available.' }) : null);
          if (!claims.length) details.appendChild(h('p', { class: 'note', text: 'No claims reviewed yet.' }));
          claims.forEach(function (claim) {
            var label = { 'true': 'True', 'false': 'False', unverified: 'Unverified' }[claim.verdict];
            details.appendChild(h('p', {}, h('strong', { text: label + ' · ' }), claim.quote));
            if (claim.evidence) details.appendChild(h('p', { text: claim.evidence }));
            if (claim.source_url && /^https:\/\//.test(claim.source_url)) details.appendChild(h('p', {},
              h('a', { href: claim.source_url, target: '_blank', rel: 'noopener noreferrer', text: 'Read the source' })));
          });
          body.appendChild(details);
        });
        if (!review.answers.length) body.appendChild(h('p', { class: 'note', text: 'No answer text is available in this AI check.' }));
        if (review.next_offset != null) body.appendChild(h('button', { class: 'btn', type: 'button', text: 'Next answers',
          onclick: function () { load(review.next_offset); } }));
      }).catch(function (e) { errorIn(body, e); });
    }
    load(0);
  };

  // F.report (share a report, report for a prospect) lives in share.js.
  /* ---------- rename and delete a project ---------- */
  // The name in the address (the slug) never changes. Rename edits only the name people see.
  F.renameProject = function (project, current, done) {
    if (sampleOnly()) return;
    var input = h('input', { type: 'text', maxlength: '80', autocomplete: 'off', value: current || '' });
    var err = h('p', { class: 'form-err', role: 'alert' });
    function save(close, btn) {
      var name = input.value.replace(/\s+/g, ' ').trim();
      if (!name) { err.textContent = 'Type a name.'; input.focus(); return; }
      if (name === current) { close(); return; }
      err.textContent = '';
      d.hold(btn, 'Saving…', function () { return CB.work(project, 'project_rename', { name: name }); }).then(function (r) {
        if (d.typed) d.typed.saved();
        close(); CB.refresh(); CB.toast('Renamed to ' + r.name); if (done) done(r.name);
      }, function (e) { err.textContent = e.message; });
    }
    var d = F.dialog('Rename project', h('div', { class: 'form' },
      field('Project name', input, 'Only you see this name. Your links and the brand name Citebase looks for stay the same.'), err),
      [{ label: 'Cancel', ghost: true }, { label: 'Save', onclick: save }], { typed: project + '/name' });
    var go = d.foot.lastChild; // hidden while the window asks whether to close without saving
    input.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault(); if (!go.hidden) save(d.close, go);
    });
    input.focus(); input.select();
  };
  // Schedules the person made in Apify that also do other work: only they can take the deleted project out of them.
  function stillOn(names) {
    var one = names.length === 1;
    F.dialog('Still on in Apify', h('div', { class: 'form del-form' },
      h('p', {}, (one ? 'A schedule you made in Apify also checks this website: ' : 'Schedules you made in Apify also check this website: '), h('b', { text: names.join(', ') }), '.'),
      h('p', { text: 'Take this website out of ' + (one ? 'it' : 'them') + ' there, or the next run adds the project again.' }),
      h('p', {}, h('a', { class: 'ext', href: 'https://console.apify.com/schedules', target: '_blank', rel: 'noopener noreferrer', text: 'Open your schedules in Apify' }))),
      [{ label: 'Close' }]);
  }
  F.deleteProject = function (project, name, done) {
    if (sampleOnly()) return;
    var input = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
    var status = h('div', { class: 'del-status', role: 'status' });
    var backup = CB.projectFile.offer(project, function () { check(); });
    var body = h('div', { class: 'form del-form' },
      h('p', {}, 'This deletes ', h('b', { text: name || project }), ' for good.'),
      h('ul', { class: 'del-list' }, ['Results and history', 'Questions and rivals', 'To-dos and outreach drafts',
        'Public report links stop working', 'Automatic checks are stopped', 'App connections are removed'].map(function (t) { return h('li', { text: t }); })),
      h('p', { class: 'muted', text: 'Connected apps stay authorised on their side until you remove Citebase there.' }),
      backup.el,
      h('p', { class: 'del-warn', text: 'Without a backup file this cannot be undone.' }),
      h('label', { class: 'field' }, h('span', {}, 'Type ', h('code', { text: project }), ' to confirm'), input), status);
    var d = F.dialog('Delete project', body, [{ label: 'Cancel', ghost: true }, { label: 'Delete project', danger: true, onclick: function (close, btn) {
      if (backup.busy() || input.value.trim() !== project) return;
      input.disabled = true; backup.lock(true);
      CB.clear(status).appendChild(h('p', { class: 'del-busy' }, h('span', { class: 'spin', 'aria-hidden': 'true' }),
        'Stopping checks and deleting records. This can take a minute.'));
      d.hold(btn, 'Deleting…', function () { return CB.work(project, 'project_delete', { confirm: project }); }).then(function (r) {
        J.forgetProject(project);
        CB.accountSettings.drop(project);
        if (CB.typed) CB.typed.dropProject(project); // a new project at this address starts empty
        close(); CB.refresh(); CB.toast((name || project) + ' deleted');
        // Leave the deleted project's pages. Someone who already moved on stays where they are.
        if (location.hash.split('?')[0].indexOf('#/p/' + project + '/') === 0 || location.hash === '#/p/' + project) location.hash = '#/';
        if (done) done();
        if (r && (r.schedules_left || []).length) stillOn(r.schedules_left);
      }, function (e) { input.disabled = false; backup.lock(false); errorIn(status, e); });
    } }]); // no name for typed.js: the name typed here is a yes, not a text to keep
    var go = d.foot.lastChild;
    function check() { go.disabled = backup.busy() || input.value.trim() !== project; }
    check();
    input.addEventListener('input', check);
    input.focus();
  };
  F.addQuestions = function (project, done, suggestions) {
    if (sampleOnly()) return;
    var qs = h('textarea', { rows: '10', placeholder: 'One buying question per line', 'aria-label': 'Questions, one per line' });
    var ideas = (suggestions || []).length ? h('div', { class: 'ideas' }, h('p', { class: 'muted', text: 'Ideas from what people search (Search Console). Click to add:' }),
      h('div', { class: 'chipline' }, suggestions.map(function (q) {
        var c = h('button', { type: 'button', class: 'chip-btn', text: q });
        c.addEventListener('click', function () { qs.value = (qs.value.trim() ? qs.value.trim() + '\n' : '') + q; c.disabled = true; qs.dispatchEvent(new Event('input', { bubbles: true })); });
        return c; }))) : null;
    var err = h('p', { class: 'form-err', role: 'alert' }), review = h('div', { role: 'status' });
    var ready = false;
    var d = F.dialog('Add test questions', h('div', { class: 'form' },
      h('p', { class: 'muted', text: 'Write them as a buyer would ask an AI, without your brand name. 20 or more gives a reliable number. The list is frozen once saved, so every check stays comparable.' }),
      ideas, qs, review, err), [{ label: 'Cancel', ghost: true }, { label: 'Check the list', onclick: function (close, btn) {
        var list = lines(qs.value).slice(0, 60);
        if (!list.length) { err.textContent = 'Add at least one question.'; return; }
        var panel = list.map(function (q, i) { return { prompt_id: 'q' + (i + 1), prompt: q, type: 'consideration' }; });
        err.textContent = '';
        if (ready) {
          d.hold(btn, 'Saving…', function () { return CB.tool('save_results', { project: project, panel: panel }); }).then(function () { if (d.typed) d.typed.saved(); close(); CB.refresh(); CB.toast('Questions saved'); if (done) done(); },
            function (e) { err.textContent = e.message; });
          return;
        }
        busy(btn, true, 'Checking…');
        CB.tool('save_results', { project: project, panel: panel, check_only: true }).then(function (r) {
          CB.clear(review);
          var notes = (r.warnings || []).slice(0, 6);
          review.appendChild(notes.length ? h('ul', { class: 'notes' }, notes.map(function (w) { return h('li', { text: w }); })) : h('p', { class: 'ok', text: 'Looks good.' }));
          ready = true; busy(btn, false, notes.length ? 'Save anyway' : 'Save');
        }, function (e) { busy(btn, false, 'Check the list'); err.textContent = e.message; });
      } }], { wide: true, typed: project + '/first-questions' });
  };
})();
