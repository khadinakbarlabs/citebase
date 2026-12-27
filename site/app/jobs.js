/* One list of work for a project, used by Home, the To-do page, the project card and the Inbox. No page needed: Node tests
   run this file as it is. Two kinds of rows, and each job is in the list once:
   - to-do: something the person saved and has not finished. "To-dos" on any screen means exactly these (openCount).
   - idea: something a check found that nobody saved yet.
   Setup steps, big falls and trouble come before both, but are never counted as to-dos.
   A job: {id, kind: 'alarm'|'setup'|'todo'|'idea', title, why, proof: [[label, text]], score, action: {label, section, query, run}}. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var OPEN = { open: true, in_progress: true, approved: true };
  var FIRST = 200; // alarms and setup steps stand before every to-do and idea

  function list(v) { return Array.isArray(v) ? v : []; }
  function text(v) { return typeof v === 'string' ? v.trim() : ''; }
  // The rule of the engine (work_focus.action_item): a change that was seen live on the page is finished work.
  function isOpen(action) { return !!action && OPEN[action.status || 'open'] === true && ((action.recheck || {}).status !== 'verified'); }
  function open(actions) { return list(actions).filter(isOpen); }
  function openCount(actions) { return open(actions).length; }

  // The same job under two names: a saved to-do and the finding it was made from, or one site problem on several pages.
  function keysOf(job) {
    var keys = [job.id, job.record, job.finding].filter(Boolean).map(String);
    if (job.check) keys.push('check:' + job.check);
    if (job.prompt) keys.push('question/' + job.prompt); // the name under which AI answers saves a to-do about a question
    var title = text(job.title).toLowerCase().replace(/[\s.]+$/, '');
    return keys.concat(title ? 'title:' + title : []);
  }
  // Highest score first; the first of two equal jobs stays. todos before ideas when they tie. A saved to-do only makes way for
  // itself: two to-dos with the same words are two to-dos.
  function once(jobs) {
    var seen = Object.create(null), todos = Object.create(null), rank = { alarm: 0, setup: 1, todo: 2, idea: 3 };
    return list(jobs).filter(function (j) { return j && text(j.title); }).map(function (j, i) { return { j: j, i: i }; })
      .sort(function (a, b) { return (rank[a.j.kind] - rank[b.j.kind]) || (b.j.score || 0) - (a.j.score || 0) || a.i - b.i; })
      .filter(function (x) {
        var keys = keysOf(x.j);
        if (x.j.kind === 'todo' ? todos[x.j.id] : keys.some(function (k) { return seen[k]; })) return false;
        if (x.j.kind === 'todo') todos[x.j.id] = true;
        keys.forEach(function (k) { seen[k] = true; });
        return true;
      }).map(function (x) { return x.j; });
  }
  // The order a person works in: what is urgent first, then by how much it helps. A big idea may stand before a small to-do.
  function ranked(jobs) {
    return once(jobs).map(function (j, i) { return { j: j, i: i, s: (j.kind === 'alarm' || j.kind === 'setup' ? FIRST : 0) + (j.score || 0) }; })
      .sort(function (a, b) { return b.s - a.s || a.i - b.i; }).map(function (x) { return x.j; });
  }
  // {next: the one next step or null, rest, todos: how many open to-dos, ideas: how many ideas}. actions: the saved to-dos, when
  // they were read; without them todos is null (not known), never 0.
  function plan(jobs, actions) {
    var all = ranked(jobs);
    return { next: all[0] || null, rest: all.slice(1), todos: Array.isArray(actions) ? openCount(actions) : null,
      ideas: all.filter(function (j) { return j.kind === 'idea'; }).length };
  }
  // "5 open to-dos, 2 of them late." today: YYYY-MM-DD in the person's own days.
  function sentence(actions, today) {
    var mine = open(actions), late = mine.filter(function (a) { return text(a.due_date) && a.due_date < today; }).length;
    if (!mine.length) return 'You have no open to-dos.';
    return 'You have ' + mine.length + (mine.length === 1 ? ' open to-do' : ' open to-dos') + (late ? ', ' + late + (late === 1 ? ' is late.' : ' are late.') : '.');
  }

  CB.jobs = { isOpen: isOpen, open: open, openCount: openCount, once: once, ranked: ranked, plan: plan, sentence: sentence };
})();
