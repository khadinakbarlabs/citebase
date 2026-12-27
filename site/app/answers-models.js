/* What AI answers and Competitors say first, worked out from the saved project: the result in one or two sentences, the
   one thing to do, one question on its own, and which moves are real. No page here, so tests can run it in Node.
   Nothing is guessed: a rival, a site or a number that is not saved is not named. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  function list(v) { return Array.isArray(v) ? v : []; }
  function pct(share) { return CB.compare.shareWords(share); }
  // The engine lists at most this many sites (MAX_GAP_SITES of insights.py), so a full list means "or more".
  var MOST_SITES = 15;
  function siteCount(d) { var n = list(d && d.citation_gap && d.citation_gap.sites).length; return { n: n, text: n >= MOST_SITES ? MOST_SITES + '+' : String(n) }; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function words(names) { return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]; }
  function tools(keys) { return words(list(keys).map(CB.engine)); }
  function when(d, name) {
    var snaps = list(d && d.snapshots), round = snaps.find(function (s) { return s.snapshot === name; }) || snaps[snaps.length - 1];
    return round ? (round.snapshot === 'baseline' ? 'Starting point' : 'AI check') + (round.saved_on ? ', ' + CB.day(CB.days.saved(round.saved_on)) : '') : '';
  }

  /* ---------- AI answers ---------- */
  function moveText(top, before) {
    if (top.change == null) return '';
    if (!top.change) return 'The same as the check before.';
    if (!top.clear) return 'The check before said ' + before + '%, a difference that can be chance.';
    return 'That is ' + (top.change > 0 ? 'up ' : 'down ') + plural(Math.abs(top.change), 'point', 'points') + ' since the check before.';
  }
  // {text, note: the date, extra: what was left out of the numbers, or ''}. null before the first check.
  function verdict(d) {
    var top = CB.pageModels.lead(d && d.snapshots);
    if (!top) return null;
    if (top.pct == null) return { text: top.note, note: when(d, top.snapshot), extra: '' };
    var asked = CB.pageModels.toolBars(d.snapshots).map(function (b) { return b.key; }).sort(), one = asked.length === 1, moved = CB.compare.since(d.snapshots);
    var who = !asked.length ? 'AI tools' : asked.length > 3 ? 'The ' + asked.length + ' AI tools you asked' : tools(asked);
    var text = top.value > 0 ? who + (one ? ' recommends' : ' recommend') + ' you in ' + pct(top.value) + ' of answers to buying questions.'
      : who + (one ? ' does' : ' do') + ' not recommend you ' + (CB.compare.everRecommended(d.snapshots) ? 'any more' : 'yet') + ' when buyers ask.';
    return { text: [text, moveText(top, moved ? moved.from : null)].filter(Boolean).join(' '), note: when(d, top.snapshot), extra: top.note };
  }

  function rivalsOf(d) { return list(d && d.rivals && d.rivals.brands).filter(function (b) { return b && b.name && !b.you; }); }
  // The buying questions where a rival is named and you are not, worst first. An older project has no names of rivals per
  // question: then a question counts when the tools answered without your name, and no rival is claimed.
  function missed(d) {
    return list(d && d.questions).map(function (q) {
      var cells = q.engines || {}, asked = Object.keys(cells).filter(function (k) { return cells[k] && cells[k].answers; }), w = q.without_you;
      if (w === undefined) {
        var out = q.type && q.type !== 'control' ? asked.filter(function (k) { return !cells[k].named && !cells[k].recommended; }) : [];
        w = out.length ? { tools: out, answers: out.reduce(function (n, k) { return n + cells[k].answers; }, 0), rivals: [] } : null;
      }
      return w && list(w.tools).length ? { id: q.prompt_id, question: q.question, tools: w.tools, asked: asked.length, answers: w.answers || 0, rivals: list(w.rivals) } : null;
    }).filter(Boolean).sort(function (a, b) { return b.tools.length - a.tools.length || b.answers - a.answers; });
  }
  function missedWhy(m) {
    var one = m.tools.length === 1, all = m.tools.length >= m.asked;
    var who = all ? tools(m.tools) : m.tools.length + ' of the ' + m.asked + ' AI tools you asked, ' + tools(m.tools) + ',';
    return m.rivals.length ? who + (one ? ' names ' : ' name ') + words(m.rivals) + ' there, and not you.' : who + (one ? ' answers' : ' answer') + ' it without naming you.';
  }
  function questionStep(m) { return { kind: 'question', question: m.id, title: 'Get into the answers to “' + m.question + '”', why: missedWhy(m) }; }
  function trackedBy(d) { return list(d && d.brand && d.brand.competitors).length; }
  function step(d) {
    // Competitors on the list whom no answer names are no reason to ask for competitors again.
    if (!rivalsOf(d).length && !trackedBy(d)) return { kind: 'rivals', title: 'Add the competitors buyers compare you with', why: 'The next AI check then looks for their names, and you see where they are named and you are not.' };
    var gap = missed(d)[0];
    if (gap) return questionStep(gap);
    var never = list(d.questions).filter(function (q) { return q.type !== 'control' && !q.recommended && CB.compare.judgedAnswers(q) > 0; })
      .sort(function (a, b) { return CB.compare.judgedAnswers(b) - CB.compare.judgedAnswers(a); })[0];
    if (never) return { kind: 'question', question: never.prompt_id, title: 'Get recommended for “' + never.question + '”', why: 'No AI tool recommends you for this question yet.' };
    // An older check has no answers per question: then nothing is said about them.
    if (!list(d.questions).some(function (q) { return q.type !== 'control' && CB.compare.judgedAnswers(q) > 0; })) return { kind: 'more', title: 'Ask more buying questions', why: 'The more questions you track, the more of what buyers hear from AI tools you see.' };
    return { kind: 'more', title: 'Ask harder questions', why: rivalsOf(d).length ? 'On the questions you ask today, no AI tool names a competitor and leaves you out.' : 'Every question you ask today has an AI tool that recommends you.' };
  }

  // The saved to-do about a question: made here, or from the finding of that question. An open one before a finished one.
  function todoOf(id, saved, found) {
    var names = list(found).filter(function (o) { return o && o.channel === 'answers' && o.prompt_id === id; })
      .reduce(function (all, o) { return all.concat(o.id, o.plan_id); }, ['question/' + id]).filter(Boolean);
    var mine = list(saved).filter(function (t) { return t && names.indexOf(t.finding_id) >= 0; });
    return mine.find(CB.jobs.isOpen) || mine[0] || null;
  }
  // One question with its answers per AI tool. null when the project does not have it (any more).
  function question(d, id) {
    var q = list(d && d.questions).find(function (x) { return x.prompt_id === id; });
    if (!q) return null;
    var judged = CB.compare.judgedAnswers(q), cells = q.engines || {}, gap = missed({ questions: [q] })[0] || null;
    var all = 'the ' + plural(judged, 'answer', 'answers') + ' to “' + q.question + '”', one = q.recommended === 1;
    var text = !judged ? 'Citebase cannot judge the wording of the answers to “' + q.question + '”.'
      : (q.recommended >= judged && judged > 1 ? 'All ' : q.recommended ? q.recommended + ' of ' : 'None of ') + all + (one ? ' recommends' : ' recommend') + ' you.';
    return { id: id, question: q.question, text: text, note: when(d), judged: judged, answers: q.answers || 0, recommended: q.recommended || 0, move: CB.compare.question(q), gap: gap, why: gap ? missedWhy(gap) : '',
      named: Object.keys(cells).reduce(function (n, k) { return n + (cells[k].named || 0); }, 0),
      tools: Object.keys(cells).sort().map(function (k) { return { key: k, answers: cells[k].answers || 0, judged: CB.compare.judgedAnswers(cells[k]), recommended: cells[k].recommended || 0, named: cells[k].named || 0 }; }) };
  }

  /* ---------- Competitors ---------- */
  var MOST_NAMED = 3;
  function rivalsVerdict(d) {
    var spot = CB.pageModels.place(d && d.rivals);
    if (!spot) return null;
    var me = spot.rows.find(function (r) { return r.you; }), others = spot.rows.filter(function (r) { return !r.you; }), top = others[0], point = CB.compare.point, text;
    // Competitors whose share reads the same are named together, or counted when there are many.
    var level = others.filter(function (r) { return point(r.share) === point(top.share); }).map(function (r) { return r.name; }), many = level.length > 1;
    var who = level.length > MOST_NAMED ? [level.length + ' competitors'] : level, each = many ? ', each in ' : ', in ';
    if (!me.share && !top.share) text = 'AI answers name neither you nor your competitors yet.';
    else if (point(me.share) === point(top.share)) text = words(['You'].concat(who)) + ' are named most, each in ' + pct(me.share) + ' of answers.';
    else if (me.share > top.share) text = 'You are named most, in ' + pct(me.share) + ' of answers.' + (top.share ? ' ' + words(who) + (many ? ' are' : ' is') + ' next' + each + pct(top.share) + '.' : ' No competitor is named.');
    else text = words(who) + (many ? ' are' : ' is') + ' named most' + each + pct(top.share) + ' of answers. ' + (me.share ? spot.head.slice(0, -1) + ', in ' + pct(me.share) + '.' : 'You are not named.');
    return { text: text, note: when(d, d.rivals.round) };
  }
  // "2nd" out of the place of page-models.js.
  function rank(spot) { return /You are (\S+) of /.exec(spot.head)[1]; }
  // typeOf(site) -> 'rival' and other kinds of cited-sources.js. A rival's own site is no place to ask for a mention.
  function catchUp(d, typeOf) {
    var site = list(d && d.citation_gap && d.citation_gap.sites).filter(function (s) { return s.answers_for_rivals_without_you > 0 && typeOf(s.site) !== 'rival'; })
      .sort(function (a, b) { return b.answers_for_rivals_without_you - a.answers_for_rivals_without_you; })[0];
    if (!site) return step(d);
    var n = site.answers_for_rivals_without_you, names = list(site.rivals_named).slice(0, 3);
    return { kind: 'site', site: site.site, title: 'Get a fair mention on ' + site.site,
      why: 'AI quoted it in ' + plural(n, 'answer', 'answers') + ' that ' + (n === 1 ? 'names ' : 'name ') + (names.length ? words(names) : 'a competitor') + ', not you.' };
  }
  // A check was done and there is nobody to compare with. tracked: how many competitors the project looks for.
  function noRivals(d, tracked) {
    if (!list(d && d.snapshots).length || rivalsOf(d).length) return null;
    var note = d.rivals && d.rivals.note;
    return { title: 'Nobody to compare you with yet', text: tracked ? (tracked === 1 ? 'The last AI check did not name the competitor on your list.' : 'The last AI check named none of the ' + tracked + ' competitors on your list.') + ' Add others that buyers compare you with.'
      : note ? note + ' Add the businesses buyers compare you with, and the next AI check looks for their names.'
      : 'The last AI check had no competitors on your list to look for. Add them, and the next AI check looks for their names.' };
  }

  /* ---------- what changed ---------- */
  // Real moves first, the biggest on top; what stayed the same or cannot be compared apart. by(row): the move or null.
  function splitMoves(rows, by, clear) {
    var moved = rows.filter(function (r) { return !!by(r); });
    return { moved: moved.sort(function (a, b) { return (clear(b) ? 1 : 0) - (clear(a) ? 1 : 0) || Math.abs(by(b)) - Math.abs(by(a)); }),
      same: rows.filter(function (r) { return !by(r); }) };
  }

  CB.answersModels = { siteCount: siteCount, todoOf: todoOf, verdict: verdict, step: step, missed: missed, question: question, rivalsVerdict: rivalsVerdict, catchUp: catchUp, noRivals: noRivals, splitMoves: splitMoves, rank: rank, rivalsOf: rivalsOf, when: when, words: words };
})();
