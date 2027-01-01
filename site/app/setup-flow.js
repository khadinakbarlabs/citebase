/* New project: one address, one button, then a report about the person's own business that they correct and save.
   One full window that moves between screens: the address and "could not be read" (setup-screens.js), reading the site
   (setup-wait.js) and the report (setup-report.js). setup-save.js saves, setup-draft.js keeps the draft in the browser.
   In the sample dashboard the same screens run on a made-up bakery (setup-sample.js): nothing is read or saved. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, F = CB.flows, S = CB.setupModel, V = CB.setupScreens;
  var HOLD = 'cbSetup', OPEN = ['report', 'saved'];

  // Browser Back asks like X and Esc do, instead of dropping the report. release() takes the extra step out again.
  function backGuard(page, onBack) {
    var held = false;
    function heard() {
      if (!held) return;
      if (F.pagePath() !== page) { held = false; window.removeEventListener('popstate', heard); return; }
      history.pushState({ cbSetup: true }, '', location.href); onBack();
    }
    return { hold: function () { if (held) return; held = true; history.pushState({ cbSetup: true }, '', location.href); window.addEventListener('popstate', heard); },
      release: function (goBack) {
        if (!held) return false;
        held = false; window.removeEventListener('popstate', heard);
        if (goBack && history.state && history.state[HOLD]) history.back();
        return true;
      } };
  }

  // The line at the bottom of the report: what will be saved, and the two ways to save it. One of them is the button;
  // saving without an AI check stands beside it as words.
  function saveBar(get, save) {
    var tally = h('p', { class: 'su-tally', role: 'status' }), err = h('div', { class: 'su-foot-err' });
    var both = V.main('Save and set up the AI check', function () { save(true); }), only = V.quiet('Save only', function () { save(false); });
    function count() {
      tally.classList.remove('is-saying');
      tally.textContent = [S.plural(S.picked(get()).length, 'question', 'questions'), S.plural(S.pickedRivals(get()).length, 'competitor', 'competitors')].join(' and ') + ' ticked';
    }
    count();
    return { el: h('div', { class: 'su-foot-in' }, err, tally, h('div', { class: 'su-foot-go' }, only, both)), err: err, count: count,
      say: function (text) { tally.textContent = text; tally.classList.add('is-saying'); }, lock: function (on) { both.disabled = only.disabled = on; } };
  }
  // practice: the sample keeps no setup, so the question is the same and the answer "Keep it for later" is not there.
  function askToLeave(kept, practice, go) {
    var actions = [{ label: 'Stay here', ghost: true }, { label: 'Discard it', ghost: true, onclick: function (shut) { shut(); if (!practice) CB.setupDraft.drop(); go(); } }];
    if (kept && !practice) actions.push({ label: 'Keep it for later', onclick: function (shut) { shut(); go(); } });
    var ask = F.dialog('Leave this setup?', h('p', { text: practice ? 'This is practice, so nothing is saved. Leaving throws away the report and what you typed.' : kept ? 'Your report and changes can stay in this browser for ' + S.KEEP_DAYS + ' days. You find them on your Projects page.'
      : 'This browser cannot keep your report. Leaving throws it away.' }), actions);
    ask.el.classList.add('su-leave');
    var stay = ask.foot.firstChild; if (stay) stay.focus();
  }

  // done(project, {check, existing, replace}) opens a project: check opens the AI check window, existing was saved
  // before, replace takes the place of this window in the browser's history. opts.resume: a kept draft. opts.begin: {address, ai} typed
  // on the empty Projects page (first-project.js).
  F.newProject = function (done, onDirectoryChange, opts) {
    var practice = !!CB.demo, account = CB.sessionId(), resume = (opts || {}).resume || null, begin = (opts || {}).begin || null;
    var draft = null, stage = 'start', turn = 0, wait = null, report = null, bar = null, kept = true, keeping = 0, tried = '', changed = false;
    var scroll = h('div', { class: 'su-scroll' }), foot = h('div', { class: 'su-foot', hidden: true });
    var d = F.dialog(practice ? 'New project: practice' : 'New project', h('div', { class: 'su' }, scroll, foot), null, { full: true, leave: leave });
    var guard = backGuard(d.el.dataset.page, leave);
    d.el.classList.add('su-window');
    window.addEventListener('beforeunload', warn);
    d.el.addEventListener('close', function () {
      window.removeEventListener('beforeunload', warn);
      turn++; if (wait) wait.stop();
      guard.release(F.pagePath() === d.el.dataset.page);
      if (changed && account === CB.sessionId() && onDirectoryChange) onDirectoryChange();
    });
    function active() { return account === CB.sessionId() && d.el.isConnected && d.el.open !== false; } // a closed window fades for a moment
    function show(name, node, below) {
      stage = name; if (wait && name !== 'wait') { wait.stop(); wait = null; }
      CB.clear(scroll).appendChild(node); scroll.scrollTop = 0;
      foot.hidden = !below; CB.clear(foot); if (below) foot.appendChild(below);
    }
    async function keep(next) {
      draft = next;
      if (practice) return;
      keeping++;
      try { kept = await CB.setupDraft.keep(next); } finally { keeping--; }
    }
    // Reloading or closing the tab keeps the draft, unless this browser could not store it: then the browser asks first.
    function warn(event) {
      if (practice || !V.unfinished(draft) || (kept && !keeping)) return;
      event.preventDefault(); event.returnValue = '';
    }

    /* ---------- 1. the address ---------- */
    function start(address, begin) {
      var view = V.address(address, { practice: practice, withAi: (draft || resume || begin || {}).ai !== false, active: function () { return active() && stage === 'start'; }, read: read, resume: open,
        projects: async function () { try { return (await CB.history()).projects || []; } catch (_) { return null; /* The list is read again before anything is saved. */ } },
        // The project takes the place of this window's extra step in the history. Going back first would race with it.
        openSaved: function (project) { var held = guard.release(false); d.close(); done(project, { existing: true, replace: held }); } });
      show('start', view.el); view.focus();
      if (begin && typeof begin.ai === 'boolean') view.send(); // pressed on the Projects page already
    }

    /* ---------- 2. reading the website: the home page at once, the whole site behind it ---------- */
    // choice: the choice about AI when the button was pressed ("Turn off" on the address screen), or null to go by what
    // the draft says. Each press sends one full read, so AI reads at most once, and nothing is sent again by itself.
    // projects: the saved ones, when the person came from the address field, or null when they could not be read.
    function read(address, base, choice, projects) {
      var mine = ++turn, quick = null, full = null, over = { quick: false, full: false }, problem = null;
      var before = S.wantAi(base || (draft && draft.address === address ? draft : S.start(address)), choice);
      if (projects) before = S.knowing(before, projects);
      keep(before); if (!practice) guard.hold();
      wait = CB.setupWait.view({ address: address, practice: practice, again: V.unfinished(before), cancel: function () { stopReading(address); }, useHome: function () { turn++; open(S.withRead(before, S.reading(quick, null))); } });
      show('wait', wait.el); wait.focus();
      // Whoever stops reading, or closes this window, sends nothing more, also when Apify refused and it would be asked again.
      function wanted() { return mine === turn && active(); }
      function call(pages, withAi) { return practice ? CB.setupSample.read(pages) : CB.tool('audit_site', S.readArgs(address, pages, withAi), wanted); }
      function settle() {
        if (!wanted()) return;
        if (!S.readable(full) && !(over.quick && over.full)) { wait.set(quick, full, over.quick); return; }
        turn++; // This reading is over: an answer that is still on its way must not open the report a second time.
        var found = S.reading(quick, full), next = S.withRead(before, found);
        if (next !== before) open(next);
        else if (before.audit) open(before, found ? 'Fewer pages could be read this time, so your report stays as it was.' : 'Your website could not be read again, so your report stays as it was.');
        else unread(before, { audit: full || quick, problem: problem });
      }
      call(S.QUICK_PAGES).then(function (r) { quick = r; }, function (e) { problem = problem || e; }).then(function () { over.quick = true; settle(); });
      // The full read waits a moment when AI is wanted and the service has not said yet whether it can. Whoever stops
      // reading in that moment, sends nothing more.
      CB.aiReading.ready(before.ai === true).then(function (withAi) {
        if (!wanted()) return;
        if (withAi) wait.withAi();
        call(S.FULL_PAGES, withAi).then(function (r) { full = r; }, function (e) { problem = e; }).then(function () { over.full = true; settle(); });
      });
    }
    function stopReading(address) { turn++; if (V.unfinished(draft)) open(draft); else start(S.shownHost(address)); }
    // Reading once more lets AI read along when it was wanted before.
    function readOnceMore(from) { return function () { read(from().address, from(), null); }; }
    function unread(before, found) {
      var view = V.unread(before, found, { again: readOnceMore(function () { return before; }), change: function () { start(S.shownHost(before.address)); }, go: open });
      show('unread', view.el); view.focus();
    }

    /* ---------- 3. the report ---------- */
    // said: what the person should know about the last read. In the report itself, as this window covers every toast.
    function open(next, said) {
      keep(next); guard.hold();
      report = CB.setupReport.mount({ said: said || '', draft: function () { return draft; }, change: function (n) { keep(n); CB.clear(bar.err); bar.count(); },
        again: practice || (draft.scope === 'site' && draft.audit.status === 'ok') ? null : readOnceMore(function () { return draft; }) });
      bar = saveBar(function () { return draft; }, save);
      show('report', report.el, bar.el); report.start();
    }

    /* ---------- 4. saving ---------- */
    function lock(on) { bar.lock(on); report.el.inert = on; }
    function refuse(text) { bar.err.appendChild(h('p', { class: 'bz-err', role: 'alert', text: text })); }
    // What was typed and not added goes in first. Whether the report can be saved now; if not, it says what is missing.
    function complete(withCheck) {
      if (!report.commit()) { refuse('One field still needs a change. Fix it or cancel it, then save.'); return false; }
      var wrong = S.saveProblem(draft);
      if (wrong) { refuse(wrong.message); report.go('business'); report.openFact('name'); return false; }
      if (!withCheck || S.picked(draft).length) return true;
      refuse('An AI check needs at least one question. Tick or write one, or save the project without a check.'); report.go('questions');
      return false;
    }
    async function save(withCheck) {
      CB.clear(bar.err);
      if (!complete(withCheck)) return;
      if (practice) { var end = V.practised(function (project) { guard.release(false); d.close(); location.replace(CB.nav.href(project, 'home')); }); show('practised', end.el); end.focus(); return; }
      var before = stage, out;
      stage = 'saving'; lock(true);
      try { out = await CB.setupSave.run(draft, { say: bar.say, tried: tried, keep: function (next) { tried = next.project; return keep(next); } }); }
      catch (error) {
        if (!active()) return;
        stage = before; lock(false); bar.count();
        if (error.elsewhere) otherTab(error, withCheck);
        else V.trouble(bar.err, error, 'Citebase could not be reached, so your project is not saved yet. Your report is still here. Check your connection, then save again.');
        return;
      }
      changed = true;
      if (!active()) return;
      if (!out.error) { finish(out.project, { check: withCheck }, out.left); return; }
      stage = 'saved'; tried = out.project; lock(false); bar.count();
      // Without project work the saved questions cannot change any more, so nothing here can either.
      report.el.inert = !CB.hasProjectWork;
      refuse('Your project is saved, but not everything in it. ' + (V.isLost(out.error) ? 'Save again to finish, or open the project now.' : out.error.message));
      bar.err.appendChild(h('p', {}, CB.businessCard.textButton('Open the project', function () { finish(out.project, {}); })));
    }
    // Two tabs on one setup: the first one to save wins, and what is on this screen is not thrown away unasked.
    function otherTab(error, withCheck) {
      refuse(error.message);
      bar.err.appendChild(h('p', { class: 'su-foot-links' }, CB.businessCard.textButton('Open the project', function () { finish(error.elsewhere, { existing: true }); }),
        CB.businessCard.textButton('Save this one as a second project', function () { tried = ''; keep(S.knowing(draft, error.projects)); save(withCheck); })));
    }
    // Leaves nothing behind: the draft is dropped, the window closes and the project opens in its place.
    async function finish(project, how, left) {
      await CB.setupDraft.drop();
      var held = guard.release(false);
      changed = false; d.close();
      // A project that was just made: its page offers to hand it to an AI assistant (assistant.js). Not for one that was there already.
      if (CB.assistant && !how.existing) CB.assistant.saved(project);
      done(project, Object.assign({ replace: held }, how));
      if (left && left.length) CB.toast('Your project is saved. Citebase cannot keep this for it yet: ' + left.join(', ') + '.', { tone: 'info', ms: 9000 });
    }

    /* ---------- leaving ---------- */
    function leave() {
      if (stage === 'saving') return;
      if (stage === 'wait') { stopReading(draft.address); return; }
      if (stage === 'unread') { start(S.shownHost(draft.address)); return; }
      if (OPEN.indexOf(stage) < 0) { d.close(); return; }
      if (document.querySelector('.su-leave')) return;
      askToLeave(kept, practice, function () { changed = !practice; d.close(); });
    }

    if (V.unfinished(resume)) open(resume); else if (begin) start(begin.address, begin); else start(resume ? S.shownHost(resume.address) : '');
    return d;
  };

  CB.setupFlow = {
    // For the Projects page: fills host with the line when this account has an unfinished setup.
    offer: async function (host, resume) {
      var session = CB.sessionId(), draft = CB.demo ? null : await CB.setupDraft.read();
      if (!V.unfinished(draft) || session !== CB.sessionId() || !host.isConnected) return;
      host.replaceChildren(V.strip(draft, function () { resume(draft); }, function () { CB.setupDraft.drop(); host.replaceChildren(); }));
    }
  };
})();
