/* The cards of a project's Home, drawn with the shared parts (parts.js). What they say comes from CB.homeData and CB.homeQueue;
   home.js reads the project and puts the cards in order: verdict, four numbers, the one next step, what needs a yes, the jobs
   after it, two bar lists that explain the verdict, and what changed. Only the next step has the main button. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, P = CB.parts, HD = CB.homeData, HQ = CB.homeQueue;
  var SHOWN = { yes: 4, jobs: 3, drops: 3, marks: 5 };

  function href(slug, action) { return CB.nav.href(slug, action.section || 'home', action.query); }
  // A job opens in place (a check) or on its own page.
  function jobButton(job, ctx, look) {
    var a = job.action, run = a.run && ctx.run[a.run];
    return P.button(a.label, run || href(ctx.slug, a), { look: look, small: look !== 'main', attrs: look === 'main' ? null : { 'aria-label': a.label + ': ' + job.title } });
  }

  /* ---------- the verdict and the numbers ---------- */
  function verdict(d, scores, seen, now) { return P.verdict(HD.weekSentence(d, scores, seen), HD.verdictNote(d, now)); }
  function numbers(d, seen, slug) {
    return P.strip(HD.tiles(d, seen).map(function (t) {
      return { key: t.key, label: t.label, value: t.value, of: t.of, note: t.note, href: CB.nav.href(slug, t.section), change: t.move ? P.change(t.move.by, { clear: t.move.clear }) : null };
    }));
  }

  /* ---------- the one next step ---------- */
  function fact(p) { return [p[0], p[2] ? h('a', { href: p[2], target: /^http/.test(p[2]) ? '_blank' : null, rel: /^http/.test(p[2]) ? 'noopener noreferrer' : null, text: p[1] }) : p[1]]; }
  // fixes: the buttons that put the automatic checks right, when that is the step.
  function nextStep(job, ctx, fixes) {
    return P.step({ title: job.title, why: job.why, proof: (job.proof || []).map(fact), action: fixes && fixes[0] || jobButton(job, ctx, 'main'), more: fixes && fixes[1] });
  }
  function stepWaiting() {
    return h('section', { class: 'p-card home-step-wait', 'aria-label': 'Your next step', 'aria-busy': 'true' }, h('p', { class: 'p-kicker', text: 'Your next step' }), h('p', { class: 'p-text', text: 'Picking what helps you most…' }));
  }

  /* ---------- "Needs your yes" ---------- */
  function row(title, notes, button, attrs) {
    return h('div', Object.assign({ class: 'home-row' }, attrs || {}), h('div', {}, h('p', { class: 'p-row-title', text: title }),
      notes.filter(Boolean).map(function (n) { return h('p', { class: 'p-note', text: n }); })), button);
  }
  function yesRow(item, slug) {
    var when = item.when ? (item.group === 'emails' ? 'Draft saved ' : 'Updated ') + CB.short(item.when) : '';
    return row(item.title, [item.where, [item.gain, item.who ? 'Owner: ' + item.who : '', when].filter(Boolean).join(' · ')],
      P.button(item.action.label, href(slug, item.action), { small: true, attrs: { 'aria-label': item.action.label + ': ' + item.title } }), { 'data-queue-item': item.id });
  }
  // A read that failed is said out loud, with a way to read again. It never looks like "nothing waiting".
  function tryAgain(v, main) {
    var btn = P.button('Try again', function () { btn.disabled = true; btn.textContent = 'Reading again…'; v.retry(); }, { look: main ? 'main' : 'quiet', small: !main });
    return btn;
  }
  function line(text) { return h('p', { class: 'p-text', text: text }); }
  // v: {q, d, slug, rows, missed, falls, drops, next, retry, google}. Returns the content of the section, or null when it has nothing to say.
  function needsYes(v) {
    var q = v.q, few = v.missed.some(function (op) { return HQ.FEEDS.indexOf(op) >= 0; }); // a part could not be read
    var unread = v.missed.length ? h('div', { class: 'home-row', role: 'alert' }, line(HQ.unreadText(v.missed)), tryAgain(v, !q.total && !v.next)) : null;
    if (q.total) {
      var items = q.groups.reduce(function (all, g) { return all.concat(g.items); }, []);
      return P.card({ title: 'Waiting for you (' + (few ? 'at least ' : '') + q.total + ')', sub: 'Every email waits for your yes, unless you turn on autopilot.' }, unread,
        P.rows(items, function (item) { return yesRow(item, v.slug); }, { first: items.length === SHOWN.yes + 1 ? items.length : SHOWN.yes }), v.google ? h('p', { class: 'p-note', text: v.google }) : null);
    }
    var setup = CB.setupCard.state(v.d, CB.hasProjectWork), kind = HQ.emptyState(v.d, setup, v);
    if (unread) return P.card({ title: 'Could not check everything' }, unread);
    if (kind === 'setup') return null; // the step above is the one thing to do
    if (kind === 'done') {
      var said = HQ.weekSummary(v.rows);
      return P.card({ title: 'All done', sub: 'Nothing needs your yes right now.' + (said ? ' ' + said : '') + (v.google ? ' ' + v.google : '') });
    }
    return line(['Nothing is waiting for your yes.'].concat(kind === 'dropped' ? v.drops.slice(0, SHOWN.drops) : [], v.google || []).join(' '));
  }

  /* ---------- the jobs after the next step: whatever is urgent, and three at most ---------- */
  function after(plan, ctx) {
    var urgent = plan.rest.filter(function (j) { return j.kind === 'alarm'; }), shown = urgent.concat(plan.rest.filter(function (j) { return j.kind !== 'alarm'; }).slice(0, Math.max(0, SHOWN.jobs - urgent.length)));
    if (!shown.length) return null;
    return P.card({ title: 'After that', cls: 'home-after', action: P.button('See all to-dos' + (plan.todos ? ' (' + plan.todos + ')' : ''), CB.nav.href(ctx.slug, 'todo'), { look: 'text' }) },
      P.rows(shown, function (job) { return row(job.title, [job.why], jobButton(job, ctx, 'quiet'), { 'data-job': job.id }); }));
  }

  /* ---------- what explains the verdict ---------- */
  // Each AI tool of the last check opens the answers of that tool. null when the check has no numbers per tool.
  function tools(d, slug, ai) {
    var snaps = d.snapshots || [], last = snaps[snaps.length - 1], by = last && !last.older_metric && last.by_engine || {};
    var keys = Object.keys(by).filter(function (k) { var v = by[k] && by[k].recommendation_share; return typeof v === 'number' && v >= 0 && v <= 1 && by[k].prompts !== 0 && by[k].judged !== 0; });
    if (!keys.length) return null;
    keys.sort(function (a, b) { return by[b].recommendation_share - by[a].recommendation_share; });
    return P.card({ title: 'Which AI tools recommend you', sub: 'Share of the answers of each tool that recommend you.' }, P.bars(keys.map(function (k) {
      var value = by[k].recommendation_share * 100, name = CB.engine(k);
      return { name: name, mark: CB.logoTile ? CB.logoTile(k, 'sm') : null, value: value, you: true, href: CB.nav.href(slug, 'answers', 'tool=' + encodeURIComponent(k)), label: name + ' recommends you in ' + Math.round(value) + '% of its answers' };
    })), ai.note ? h('p', { class: 'p-note', text: ai.note }) : null);
  }
  function named(d, slug) {
    var rv = HD.rivals(d);
    if (!rv) return null;
    var compare = CB.fullUI ? CB.fullUI.compare(d, slug) : null, work = CB.hasProjectWork;
    return P.card({ title: 'How often AI names you and your rivals', sub: 'Share of all answers that name each brand. An answer can name you and still recommend someone else.',
      action: P.button(work ? 'See all rivals' : 'See the answers', CB.nav.href(slug, work ? 'competitors' : 'answers'), { look: 'text' }) },
      P.bars(rv.rows.map(function (r) { return { name: r.name + (r.you ? ' (you)' : ''), value: r.share * 100, you: r.you, strong: r.you }; })), compare);
  }

  /* ---------- since the check before: what moved first, the rest folded ---------- */
  function sentences(list) { return P.rows(list, function (text) { return text; }); }
  function workedLines(w) {
    return [h('p', { class: 'p-text', text: w.text }), w.marks.length > 1 ? h('ul', {}, w.marks.slice(0, SHOWN.marks).map(function (m) { return h('li', { class: 'p-note', text: CB.short(m.date) + ': ' + m.text }); })) : null,
      P.fold('Is this proof?', h('p', { class: 'p-text', text: w.caution }))];
  }
  function weekRow(r) { return [h('p', { class: 'p-row-title', text: r.text }), h('p', { class: 'p-note', text: [CB.short(r.day), r.who].filter(Boolean).join(' · ') })]; }
  // v: {changes, worked, rows, alerts (a node), ask}
  function since(v) {
    var c = v.changes, moved = c.moved.map(function (x) { return x.text; }), any = moved.length || c.same.length;
    return P.card({ title: 'Since the check before', cls: 'home-since', action: P.button('Ask your assistant', v.ask, { look: 'text' }) },
      moved.length ? sentences(moved) : line(any ? 'Your numbers did not move.' : 'There is no earlier check to compare with yet.'),
      v.worked ? workedLines(v.worked) : null, v.alerts || null,
      moved.length && c.same.length ? P.fold(c.same.length === 1 ? 'What stayed the same' : c.same.length + ' numbers stayed the same', sentences(c.same)) : null,
      v.rows.length ? P.fold('What happened this week', P.rows(v.rows, weekRow), P.button('See all activity', '#/activity', { look: 'text' })) : null);
  }

  CB.pageHome = { verdict: verdict, numbers: numbers, nextStep: nextStep, stepWaiting: stepWaiting, needsYes: needsYes, after: after, tools: tools, named: named, since: since };
})();
