/* Words for a running AI check: a live counter ("Checking AI tools… 3 of 7"), its named steps (CB.jobSteps, loading.js)
   and a plain-word tip that changes every few seconds. Never an empty chart that says "wait". running() and ended() are
   the notice of an AI check (app.js places it).
   counter() and tipAt() have no DOM, so Node tests can load this file. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var ROTATE_MS = 6000;
  var TIPS = [
    'AI tools often quote review sites, lists and guides. Being named on those pages helps AI tools name you.',
    'Clear page titles and a short answer near the top of a page make your site easier for AI tools to read.',
    'Each topic gives about 5 buying questions. 5 topics are plenty to start.',
    'Your rivals show next to you, so you can see who AI tools name, and how often.',
    'After you fix something, check again. The change shows on Home after your next check.',
    'Every email waits for your yes, unless you turn on autopilot.'
  ];

  function tipAt(i) { var n = TIPS.length; return TIPS[((i % n) + n) % n]; }
  // "Checking AI tools… 3 of 7"
  function counter(label, done, total) { return label + '… ' + done + ' of ' + total; }
  // Keeps the tip moving across re-draws: the same moment gives the same tip.
  function tipNow() { return Math.floor(Date.now() / ROTATE_MS); }

  // A "Tip: …" line that changes every few seconds and stops by itself once it leaves the page.
  function tip(start) {
    var h = CB.h, i = start == null ? tipNow() : start, text = h('span', { text: tipAt(i) });
    var el = h('p', { class: 'cb-wait-tip' }, h('b', { text: 'Tip: ' }), text);
    var timer = setInterval(function () {
      if (!el.isConnected) { clearInterval(timer); return; }
      text.textContent = tipAt(++i);
    }, ROTATE_MS);
    return { el: el, stop: function () { clearInterval(timer); } };
  }

  /* ---------- the notice of an AI check ---------- */
  function openPage(project, page, text) { return CB.h('a', { href: '#/p/' + encodeURIComponent(project) + '/' + page, text: text }); }
  // One useful thing to do while the check runs: what this project does not have yet, otherwise its to-do list.
  function meanwhile(project, d) {
    d = d || {};
    var rivals = ((d.brand || {}).competitors || []).length, page = decodeURIComponent((location.hash.split('?')[0].split('/')[3]) || 'home');
    var ideas = [!(d.audits || []).length && ['site', 'check your own website'], !rivals && ['competitors', 'add your rivals'], ['todo', 'do one task from your to-do list'], ['questions', 'read through your questions']];
    var one = ideas.filter(function (i) { return i && i[0] !== page; })[0];
    return CB.h('span', {}, 'While you wait, ', openPage(project, one[0], one[1]), '.');
  }
  function askStop(job, again) {
    var F = CB.flows, says = CB.h('p', { class: 'form-err', role: 'alert' });
    var dialog = F.dialog('Stop this AI check?', CB.h('div', {}, CB.h('p', { text: 'Answers that already came back are kept and saved. Questions that were not asked yet are left out.' }), says),
      [{ label: 'Let it run', ghost: true }, { label: 'Stop this check', danger: true, onclick: function (close, btn) {
        says.textContent = '';
        dialog.hold(btn, 'Stopping…', function () { return CB.checkJob.stop(job); }).then(function () { close(); again(); }, function (e) { says.textContent = CB.plainMessage(e.message); again(); });
      } }]);
  }
  // The three steps of a check. Real progress: runs finished out of runs started.
  function steps(st) {
    var started = (st.runs || []).length > 0 || st.done > 0, asked = started && st.done >= st.total;
    return [{ label: 'Start the check', state: started ? 'done' : 'now' },
      { label: 'Ask the AI tools', state: asked ? 'done' : started ? 'now' : 'todo', note: started ? st.done + ' of ' + st.total : '' },
      { label: 'Save the answers', state: asked ? 'now' : 'todo' }];
  }
  // again(): look at the check now.
  function running(live, st, d, again) {
    var h = CB.h, held = live.contains(document.activeElement) ? document.activeElement.textContent : null, began = Date.parse(st.job.at);
    function soFar() { return began ? Math.max(0, Date.now() - began) : null; }
    var job = CB.jobSteps({ title: st.stopping ? 'Stopping the AI check…' : counter('Checking AI tools', st.done, st.total), level: 0, small: true,
      steps: steps(st), elapsed: soFar(), cancel: 'Stop this check', onCancel: CB.checkJob.canStop(st) ? function () { askStop(st.job, again); } : null,
      more: h('div', { class: 'job-more' },
        h('span', { text: st.stopping ? 'The answers that came back are saved in a moment.' : 'You can leave this page. When the runs finish, the results are saved while this project is open, on any device.' }),
        st.stopping ? null : meanwhile(st.job.project, d), st.stopping ? null : tip().el) });
    CB.clear(live).appendChild(h('div', { class: 'livebox' }, job.el));
    // The time moves by itself between two looks at the check, and stops once the notice is drawn again.
    var clock = setInterval(function () { if (job.el.isConnected) job.set({ elapsed: soFar() }); else clearInterval(clock); }, 1000);
    // The notice is drawn again every few seconds. The keyboard stays where it was.
    if (held) Array.prototype.forEach.call(live.querySelectorAll('a, button'), function (el) { if (el.textContent === held) el.focus({ preventScroll: true }); });
  }
  function ended(live, st) {
    var name = 'AI check "' + CB.roundName({ snapshot: st.job.round }) + '"';
    var title = st.error ? 'AI check finished with a problem' : st.stopped ? 'AI check stopped' : 'AI check finished';
    var text = st.error || (st.nothing ? 'It was stopped before an answer came back, so nothing was saved.' : st.stopped ? 'The answers that came back are saved as ' + name + '.' : 'Saved as ' + name + '.');
    CB.clear(live).appendChild(CB.h('div', { class: 'livebox' + (st.error ? ' bad' : st.nothing ? '' : ' good') }, CB.h('b', { text: title }), CB.h('span', { text: text })));
  }

  CB.waiting = { running: running, ended: ended, meanwhile: meanwhile, TIPS: TIPS, ROTATE_MS: ROTATE_MS, tipAt: tipAt, counter: counter, tipNow: tipNow, tip: tip };
})();
