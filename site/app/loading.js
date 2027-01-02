/* What stands on a page while something loads or runs. One look for all of it. Loaded before feedback.js.
     CB.bones(shape, framed)    grey blocks in the shape of the page that is coming. page-loading.css places them, so the
                                blocks in index.html (before any script) and the ones drawn here are the same.
                                'activity-body': the page without its title, for a page whose title stands already.
     CB.bones.at(address)       { shape, framed }: the shape of the page at an address. boot.js follows the same rule.
     CB.bones.section(key)      the shape of one section of a project.
     CB.bones.says(shape, framed) whether the sentence of a loading page shows beside the blocks: where the page has a
                                name or a title at its top, there is room to the right of it.
     CB.partWait(text, shape)   a part that is being read: blocks for the eye, the sentence for a screen reader.
     CB.waitLine(el, text, busy) a status line: plain words, or blocks while it reads.
     CB.jobSteps(o)             long work as named steps: the finished ones ticked, the running one marked, time so far.
     CB.checkFollow             the small card of an AI check that runs while the person is on another page.
   Text is always set with textContent. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  function h() { return CB.h.apply(null, arguments); }
  function s() { return CB.s.apply(null, arguments); }

  /* ---------- grey blocks in the shape of the page ---------- */
  var PAGES = ['home', 'todo', 'answers', 'questions', 'competitors', 'search', 'traffic', 'keywords', 'site', 'outreach', 'reports', 'settings',
    'projects', 'activity', 'schedules', 'account', 'page'];
  // A section of a project whose shape has another name. The automatic checks of one project are a settings page.
  var SECTIONS = { evidence: 'questions', all: 'settings', setup: 'settings', connections: 'settings', schedules: 'settings', assistants: 'settings' };
  // A part of a page, or a list: the bar of its first line, then rows. One word of a line (a name, a date) and one big
  // number have a block each.
  var PARTS = { part: 3, rows: 3, list: 6, table: 6 }, ONE = { line: 'b-line', number: 'b-num' }, BODY = /-body$/;
  var TILES = 4, CARDS = 6, LINES = 3, ROWS = 8;
  // A whole page with a title of its own. The sentence of such a page, and of a project page that loads with the name
  // of its project, shows at the top right. A section inside a project has no room there: its tab says what loads.
  var TITLED = ['projects', 'activity', 'schedules', 'account'];
  // A plain rising stroke, the same on every page. It is not somebody's number: it has no scale and no words.
  var RISE = 'M0 25C20 25 24 19 42 20S70 15 84 13 108 7 120 5';

  function times(count, make) { var all = []; for (var i = 1; i <= count; i++) all.push(make(i)); return all; }
  function bars(count) { return times(count, function () { return h('b'); }); }
  // The inside of a card: a rising line for a card that holds a chart, rows for one that holds a list. Every card has
  // both, and the style sheet shows the one its page has.
  function inside() {
    return h('b', null, s('svg', { class: 'b-chart', viewBox: '0 0 120 32', preserveAspectRatio: 'none' }, s('path', { d: RISE })),
      times(ROWS, function () { return h('u'); }));
  }
  function box(tag, shape, framed, kids) {
    return h(tag, { class: 'bones is-' + shape + (framed ? ' in-project' : ''), 'aria-hidden': 'true' }, kids);
  }
  // Every page gets the same blocks: the head and tabs of a project, a title, a line, number tiles and cards.
  // A card: its name, its number, then its inside.
  // The style sheet shows the ones this page has and gives them their place and size.
  function pageBlocks() {
    return [h('i', { class: 'b-head' }), h('i', { class: 'b-tabs' }), h('i', { class: 'b-title' }), h('i', { class: 'b-sub' })]
      .concat(times(TILES, function (n) { return h('i', { class: 'b-tile t' + n }, bars(2)); }),
        times(CARDS, function (n) { return h('i', { class: 'b-card c' + n }, bars(2), inside()); }));
  }
  // tag: 'span' where the blocks stand inside a line of text.
  var bones = CB.bones = function (shape, framed, tag) {
    if (shape === 'lines') return box(tag || 'div', 'lines', false, times(LINES, function () { return h('i', { class: 'b-line' }); }));
    if (ONE.hasOwnProperty(shape)) return box(tag || 'div', shape, false, [h('i', { class: ONE[shape] })]);
    if (shape === 'action') return box(tag || 'div', 'action', false, [h('i', { class: 'b-line' }), h('i', { class: 'b-btn' })]);   // a line of words, then a button
    if (PARTS.hasOwnProperty(shape)) return box(tag || 'div', 'rows', false, [h('i', { class: 'b-title' })].concat(times(PARTS[shape], function () { return h('i', { class: 'b-row' }, bars(2)); })));
    var inner = BODY.test(shape), page = inner ? shape.replace(BODY, '') : shape;
    return box(tag || 'div', (PAGES.indexOf(page) >= 0 ? page : 'page') + (inner ? ' is-body' : ''), framed, pageBlocks());
  };
  bones.SHAPES = PAGES.slice();
  bones.section = function (key) {
    var shape = Object.prototype.hasOwnProperty.call(SECTIONS, key) ? SECTIONS[key] : key;
    return PAGES.indexOf(shape) >= 0 ? shape : 'page';
  };
  bones.says = function (shape, framed) { return !!framed || TITLED.indexOf(shape) >= 0; };
  var PROJECT = /^#\/p\/[^/?]+(?:\/(\w+))?(?:\/(\w+))?/, WORKSPACE = /^#\/(activity|schedules|account)\b/;
  bones.at = function (address) {
    var hash = String(address || ''), project = PROJECT.exec(hash), other = WORKSPACE.exec(hash);
    if (project) return { shape: bones.section(CB.nav ? CB.nav.resolve(project[1], project[2]).section : project[2] || project[1] || 'home'), framed: true };
    return { shape: other ? other[1] : 'projects', framed: false };
  };

  /* ---------- a wait inside a page ---------- */
  function partWait(text, shape) {
    return h('span', { class: 'part-wait' }, h('span', { class: 'sr-only', text: text }), bones(shape || 'lines', false, 'span'));
  }
  function waitLine(el, text, busy) {
    el.textContent = busy && text ? '' : text;
    if (busy && text) el.appendChild(partWait(text, 'line'));
  }
  CB.partWait = partWait; CB.waitLine = waitLine;

  /* ---------- long work as named steps ---------- */
  var SAID = { done: 'Done', now: 'Working on it', todo: 'Next', fail: 'Did not work', skip: 'Left out' };
  function clock(ms) {
    var s = Math.floor(ms / 1000), m = Math.floor(s / 60);
    return m ? m + ' min ' + (s % 60) + ' s' : s + ' s';
  }
  // A step that knows how far it is (share, 0 to 1) says so as a progress bar a screen reader can ask for.
  function noteOf(step) {
    if (typeof step.share !== 'number') return h('span', { class: 'job-note', text: step.note || '' });
    var percent = Math.round(Math.min(1, Math.max(0, step.share)) * 100);
    return h('span', { class: 'job-note', role: 'progressbar', 'aria-label': step.label, 'aria-valuemin': '0', 'aria-valuemax': '100',
      'aria-valuenow': String(percent), text: step.note != null ? step.note : percent + '%' });
  }
  function stepRow(step) {
    var state = SAID.hasOwnProperty(step.state) ? step.state : 'todo';
    return h('li', { class: 'is-' + state, 'aria-current': state === 'now' ? 'step' : null },
      h('span', { class: 'job-mark', 'aria-hidden': 'true' }, state === 'done' ? CB.icon('check', 'ic') : null),
      h('span', { class: 'job-step' }, step.label, h('span', { class: 'sr-only', text: '. ' + SAID[state] })), noteOf(step));
  }
  // o: { title, level (of the heading: 3 when not given, 0 for a line that is no heading),
  //      steps: [{ label, state: 'done'|'now'|'todo'|'fail'|'skip', note, share (0 to 1, when the step knows how far it is) }],
  //      elapsed (ms so far), note (one sentence beside the time), more (what stands below: a tip, a link), onCancel, cancel (its words),
  //      big (a screen of its own: a big button), small (inside a notice or a window: closer rows) }.
  // Gives { el, title, set(next) }. set() draws again what is given and keeps the rest; a step that finished is said once.
  function jobSteps(o) {
    var now = {}, ticked = null;
    var title = o.title ? h(o.level === 0 ? 'p' : 'h' + (o.level || 3), { class: 'job-title', tabindex: '-1', text: o.title }) : null;
    var list = h('ol', { class: 'job-steps', role: 'list', 'aria-label': 'Progress' });
    var time = h('p', { class: 'job-time' }), said = h('p', { class: 'sr-only', role: 'status' });
    var stop = o.onCancel ? h('button', { type: 'button', class: 'btn ghost job-cancel' + (o.big ? ' big' : ''), text: o.cancel || 'Cancel', onclick: o.onCancel }) : null;
    function drawSteps(steps) {
      var done = steps.filter(function (step) { return step.state === 'done'; });
      var fresh = ticked ? done.filter(function (step) { return ticked.indexOf(step.label) < 0; }) : [];
      ticked = done.map(function (step) { return step.label; });
      if (fresh.length) said.textContent = fresh.map(function (step) { return step.label + ': ' + (step.note || 'done'); }).join('. ');
      list.replaceChildren.apply(list, steps.map(stepRow));
    }
    function set(next) {
      now = Object.assign({}, now, next);
      if (title && next.title != null) title.textContent = next.title;
      if (next.steps) drawSteps(next.steps);
      time.textContent = [now.note, now.elapsed == null ? '' : clock(now.elapsed) + ' so far.'].filter(Boolean).join(' ');
    }
    set({ steps: o.steps || [], note: o.note, elapsed: o.elapsed });
    return { el: h('div', { class: 'job' + (o.small ? ' is-small' : '') }, title, list, time, o.more || null, said, stop), title: title, set: set };
  }
  jobSteps.clock = clock;
  CB.jobSteps = jobSteps;

  /* ---------- an AI check that follows the person ---------- */
  // Inside its own project the notice at the top of every page says how the check goes (app.js, watchRuns). On every
  // other page this card does: it names the check and its step, and leads back. It asks the same question as that
  // notice (check-job.js), so the answers are saved when the check finishes, wherever the person is. Only the checks
  // this tab knows of are followed; the sample has none that run. app.js calls look() on every page change.
  var FOLLOW_MS = 15000, RETRY_MS = 60000;   // the same waits as inside the project (app.js, watchRuns)
  var FAIL_MS = [15000, 30000, 60000, 120000];   // no answer: it waits longer each time, then stops asking
  var LOST = { title: 'AI check', step: 'Citebase could not check how it is going. Open the project to see.' };
  CB.checkFollow = (function () {
    var card = null, parts = null, shown = null, timer = null, turn = 0;
    var fails = {}, names = {};   // fails: looks without an answer in a row, for each check
    var over = [], put = {};   // over: checks that ended, with the words of their end. put: cards the person put away
    function here() { var m = /^#\/p\/([^/?]+)/.exec(location.hash); return m ? decodeURIComponent(m[1]) : ''; }
    function key(job) { return job.project + ' ' + job.at; }
    function away() {
      if (CB.demo || !CB.checkJob || !CB.flows || !CB.flows.watch) return [];
      return CB.checkJob.pending().filter(function (job) { return job.project !== here() && !put[key(job)]; });
    }
    function isOver(job) { return over.some(function (o) { return key(o.job) === key(job); }); }
    function remove() { if (card) card.remove(); card = parts = shown = null; }
    function nameOf(project) {
      return CB.history().then(function (r) {
        var found = (r.projects || []).filter(function (p) { return p.project === project; })[0];
        return found ? found.label || found.brand || '' : '';
      }, function () { return ''; });
    }
    function words(st) {
      if (st.error && st.retry) return { title: 'AI check', step: 'Saving the answers did not work yet. Citebase tries again in a minute.', wait: RETRY_MS };
      if (st.error) return { title: 'AI check needs a look', step: 'Open the project to see what happened.', over: true };
      if (st.stopped || st.nothing) return { title: 'AI check stopped', step: st.nothing ? 'Nothing was saved.' : 'See the results', over: true };
      if (st.imported) return { title: 'AI check finished', step: 'See the results', over: true };
      if (st.stopping) return { title: 'AI check', step: 'Stopping: ' + st.done + ' of ' + st.total, wait: FOLLOW_MS };
      return { title: 'AI check', step: st.done >= st.total ? 'Saving the answers' : 'Asking AI tools: ' + st.done + ' of ' + st.total, wait: FOLLOW_MS };
    }
    function hide() { if (shown) put[key(shown)] = true; remove(); look(); }
    function build() {
      parts = { title: h('b'), step: h('span') };
      parts.go = h('a', { class: 'job-card-go' }, parts.title, parts.step);
      card = h('div', { class: 'job-card', role: 'status' }, parts.go,
        h('button', { type: 'button', class: 'job-card-x', 'aria-label': 'Hide this note', onclick: hide }, CB.icon('x', 'ic')));
    }
    function say(node, text) { if (node.textContent !== text) node.textContent = text; }
    // One card for as long as there is something to say. A look changes only the words that differ, so the keyboard
    // stays on its link or its button and a screen reader hears each thing once.
    function draw(job, w, name) {
      var dock = document.querySelector('.toast-dock'), href = '#/p/' + encodeURIComponent(job.project) + '/home';
      if (!card) build();
      shown = job;
      say(parts.title, w.title + (name ? (w.over ? ': ' : ' for ') + name : ''));
      say(parts.step, w.step);
      if (parts.go.getAttribute('href') !== href) parts.go.setAttribute('href', href);
      card.classList.toggle('is-over', !!w.over);
      if (dock && card.parentNode !== dock) dock.appendChild(card);
    }
    // Nothing runs: the check that ended last keeps its card until the person opens that project or puts it away.
    function rest() {
      var last = over.filter(function (o) { return o.w; }).pop();
      if (last) draw(last.job, last.w, last.name); else remove();
    }
    function isLost(job) { return fails[key(job)] > FAIL_MS.length; }
    // A check that still runs comes first, then one whose save is tried again. While a look got no answer the card
    // keeps what it said; after too many of those it says so; else the check that ended last.
    function show(running, unanswered) {
      var first = running.filter(function (r) { return r.w.wait === FOLLOW_MS; })[0] || running[0], lost = away().filter(isLost)[0];
      if (first) draw(first.job, first.w, first.name);
      else if (unanswered && card) return;
      else if (lost && !unanswered) draw(lost, LOST, names[lost.project] || '');
      else rest();
    }
    // Every check in another project is asked, so each one's answers are saved when it finishes. One that ended does
    // not stand in the way of one that still runs.
    function heard(got) {
      if (got.some(function (g) { return g.error && g.error.message === 'signed out'; })) { remove(); return; }
      var waits = [], running = [];
      got.forEach(function (g) {
        var id = key(g.job), w = g.st && !g.st.gone ? words(g.st) : null;   // null: it ended somewhere else, the project shows its results
        if (g.error) { fails[id] = (fails[id] || 0) + 1; if (!isLost(g.job)) waits.push(FAIL_MS[fails[id] - 1]); return; }
        fails[id] = 0;
        if (w && !w.over) { running.push({ job: g.job, w: w, name: g.name }); waits.push(w.wait); return; }
        over = over.filter(function (o) { return o.job.project !== g.job.project; }).concat([{ job: g.job, w: w, name: g.name }]);
      });
      show(running, waits.length > running.length);
      if (waits.length) timer = setTimeout(ask, Math.min.apply(null, waits));
    }
    function one(job) {
      var state = CB.flows.watch(job.project).then(function (st) { return { st: st }; }, function (error) { return { error: error }; });
      return Promise.all([state, nameOf(job.project)]).then(function (got) {
        names[job.project] = got[1];
        return { job: job, st: got[0].st, error: got[0].error, name: got[1] };
      });
    }
    function ask() {
      var mine = ++turn;
      clearTimeout(timer);
      over = over.filter(function (o) { return o.job.project !== here() && !put[key(o.job)]; });
      var jobs = away().filter(function (job) { return !isOver(job) && !isLost(job); });
      if (!jobs.length) { show([], false); return Promise.resolve(); }
      return Promise.all(jobs.map(one)).then(function (got) { if (mine === turn) heard(got); });
    }
    // app.js calls this on every page change. A check whose receipt is still here is asked again, and the count of
    // looks without an answer starts again.
    function look() {
      var waiting = away().map(key);
      fails = {};
      over = over.filter(function (o) { return o.w && waiting.indexOf(key(o.job)) < 0; });
      return ask();
    }
    // After a sign-out nothing of the account stays on the page.
    function stop() { turn++; clearTimeout(timer); over = []; fails = {}; remove(); }
    return { look: look, stop: stop };
  })();
})();
