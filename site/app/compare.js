/* One rule for "what changed since the check before", used by Home, AI answers, Reports and the questions table.
   The Citebase service compares two checks only on the AI tools and questions both have (since_last). When a tool gave
   no answers or a new one was added, this file says so in one sentence. No DOM here, so tests can run it in Node. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  function list(v) { return Array.isArray(v) ? v : []; }
  var CLEAR_PTS = 15; // two checks of the same business can differ by 10 to 14 points by chance (references/measurement.md)

  function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
  function rate(v) { return finite(v) && v >= 0 && v <= 1; }
  function toPct(v) { return Math.round(v * 100); }
  function tool(key) { return CB.engine ? CB.engine(key) : key; }
  function words(keys) {
    var names = list(keys).map(tool);
    return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  /* ---------- which checks have a score ---------- */
  // A check counted with today's rules. It may still have no score: see isJudged.
  function isCurrent(round) { return !!round && round.prompts !== 0 && !round.older_metric && (!isJudged(round) || rate(round.recommendation_share)); }
  // false when no answer could be judged: a language Citebase cannot read, or answers saved without their words. Then there is no score, not a score of 0%.
  function isJudged(round) { return round.judged !== 0; }
  // How the answers behind a rate were read: 'full', 'part' (only the start that is saved) or 'mixed'. null: none was judged.
  // The service has the same rule in like_for_like.py (counted_alike).
  function reading(rec) {
    if (!rec || rec.judged === 0) return null;
    var share = finite(rec.read_in_full) && rec.judged ? rec.read_in_full / rec.judged : 0;
    return share >= 0.9 ? 'full' : share > 0 ? 'mixed' : 'part';
  }
  function sameReading(a, b) { var x = reading(a), y = reading(b); return !x || !y || (x === y && x !== 'mixed'); }
  // Two checks counted the same way, over all and for each AI tool. Reading whole answers finds more recommendations, so a line
  // from one to the other says nothing. tools: only these AI tools.
  function sameCounting(a, b, tools) {
    var x = a.by_engine || {}, y = b.by_engine || {};
    return (list(tools).length > 0 || sameReading(a, b)) && (list(tools).length ? list(tools) : Object.keys(x)).every(function (k) { return !x[k] || !y[k] || sameReading(x[k], y[k]); });
  }
  // A share as whole points, for comparing two as they are read on screen. More than nothing is never the same as nothing.
  function point(share) { return Math.round(share * 100) || (share > 0 ? 0.5 : 0); }
  function pointWords(p) { return p === 0.5 ? 'less than 1%' : p + '%'; }
  function shareWords(share) { return pointWords(point(share)); }
  function scored(snapshots) { return list(snapshots).filter(function (r) { return isCurrent(r) && isJudged(r); }); }
  // Did a check before the newest one find you recommended? Then a 0 is "not any more", never "not yet".
  function everRecommended(snapshots) { return scored(snapshots).slice(0, -1).some(function (r) { return r.recommendation_share > 0; }); }
  // The newest check, when it has answers but no score.
  function unjudged(snapshots) {
    var rounds = list(snapshots).filter(isCurrent), newest = rounds[rounds.length - 1];
    return newest && !isJudged(newest) ? newest : null;
  }
  function unjudgedText(round) {
    if (!round || !finite(round.unjudged) || !round.unjudged) return '';
    if (!isJudged(round)) return 'Citebase cannot judge the wording of these answers, so there is no score. You can still see who they name.';
    return round.unjudged === 1 ? 'Citebase cannot judge the wording of 1 answer. It is left out of the score.'
      : 'Citebase cannot judge the wording of ' + round.unjudged + ' answers. They are left out of the score.';
  }
  // Searches for which Google showed no AI answer. They say nothing about you, so they are not in the score.
  function silentText(round) {
    var g = round && round.no_ai_answer;
    if (!g || !finite(g.without) || !g.without) return '';
    return g.without >= g.searches ? 'Google showed no AI answer for ' + (g.searches === 1 ? 'your question' : 'any of your ' + g.searches + ' questions') + '.'
      : 'Google showed an AI answer for ' + (g.searches - g.without) + ' of ' + g.searches + ' questions.';
  }
  // "Each question was asked 3 times." Nothing for once, the usual check. Counted in the saved answers, so a missing answer lowers it.
  function askedText(round) {
    var n = round && round.asked_times;
    return finite(n) && n > 1 ? 'Each question was asked ' + n + ' times. The likely range uses all answers.' : '';
  }

  /* ---------- the change since the check before ---------- */
  // The check before asked other questions too: say on how many the change is counted.
  function shared(s, before, now) {
    if (!finite(s.questions) || !s.questions || (s.questions === before.prompts && s.questions === now.prompts)) return '';
    return 'The change is counted on the ' + (s.questions === 1 ? 'one question' : s.questions + ' questions') + ' both checks asked.';
  }
  function sentence(s) {
    var gone = list(s.engines_gone), added = list(s.engines_new), both = list(s.engines);
    if (!gone.length && !added.length) return '';
    if (!both.length) return 'This check asked other AI tools than the one before, so there is no change to show.';
    return (gone.length ? words(gone) + (gone.length === 1 ? ' has' : ' have') + ' no answers in this check. ' : '') +
      (added.length ? words(added) + (added.length === 1 ? ' is' : ' are') + ' new in this check. ' : '') +
      'The change compares only ' + words(both) + '.';
  }
  function wholeText(s) {
    return s.saved_part_only ? 'Not every answer in these checks was read in full, so the change compares the start of each.' : '';
  }
  function sameTools(a, b) { return list(a.engines).slice().sort().join() === list(b.engines).slice().sort().join(); }
  // Checks read through an older service, and the sample, carry no comparison: then only equal AI tools are compared.
  function own(before, now) {
    if (!sameTools(before, now)) {
      var was = list(before.engines), is = list(now.engines);
      return { engines_gone: was.filter(function (k) { return is.indexOf(k) < 0; }), engines_new: is.filter(function (k) { return was.indexOf(k) < 0; }),
        engines: [], by_engine: {} };
    }
    var by = {};
    Object.keys(now.by_engine || {}).forEach(function (k) {
      var x = now.by_engine[k], y = (before.by_engine || {})[k];
      if (x && y && x.prompts !== 0 && y.prompts !== 0 && rate(x.recommendation_share) && rate(y.recommendation_share)) by[k] = (toPct(x.recommendation_share) - toPct(y.recommendation_share)) / 100;
    });
    return { before: before.recommendation_share, now: now.recommendation_share, engines: list(now.engines), by_engine: by };
  }
  // null with fewer than two scored checks. from, to and change are whole percentages; null when nothing can be compared.
  function since(snapshots) {
    var rounds = scored(snapshots), now = rounds[rounds.length - 1], before = rounds[rounds.length - 2];
    if (!before) return null;
    var s = now.since_last === undefined ? own(before, now) : now.since_last && now.since_last.previous === before.snapshot ? now.since_last : {};
    var has = rate(s.before) && rate(s.now), by = {};
    Object.keys(s.by_engine || {}).forEach(function (k) { if (finite(s.by_engine[k])) by[k] = toPct(s.by_engine[k]); });
    return { from: has ? toPct(s.before) : null, to: has ? toPct(s.now) : null, change: has ? toPct(s.now) - toPct(s.before) : null,
      byTool: by, text: [sentence(s), has ? shared(s, before, now) : '', has ? wholeText(s) : ''].filter(Boolean).join(' '), before: before, now: now,
      // Bigger than chance alone moves this many questions. An older service does not say, then only a large move counts.
      clear: !has ? false : typeof s.clear === 'boolean' ? s.clear : Math.abs(toPct(s.now) - toPct(s.before)) >= CLEAR_PTS };
  }
  // One question: how often it recommended you before and now, on the AI tools both checks asked. null without a check before.
  function question(q) {
    var b = q && q.before;
    if (!b || !finite(b.recommended)) return null;
    var now = finite(b.now_recommended) ? b.now_recommended : q.recommended;
    return { before: b.recommended, now: now, change: now - b.recommended };
  }
  // Answers that could be judged, of one question or one AI tool in it.
  function judgedAnswers(cell) { return Math.max(0, (cell.answers || 0) - (cell.unjudged || 0)); }

  /* ---------- your place among the brands AI names ---------- */
  // The service ranks every brand the answers name, also those too far down to be listed.
  function place(rv) {
    var brands = list(rv && rv.brands).filter(function (b) { return b && b.name && rate(b.share); })
      .sort(function (a, b) { return b.share - a.share || (a.you ? -1 : b.you ? 1 : 0); });
    var at = brands.findIndex(function (b) { return b.you; });
    if (at < 0 || brands.length < 2) return null;
    var full = rv.place && finite(rv.place.rank) ? rv.place : null;
    var rank = full ? full.rank : at + 1, mine = point(brands[at].share);
    // level: a brand whose share reads the same as yours. It has your place too, never the one below.
    function rankOf(b, i) {
      var own = finite(b.rank) ? b.rank : i + 1;
      return b.you || (point(b.share) === mine && own > rank) ? rank : own;
    }
    return { rank: rank, level: brands.find(function (b) { return !b.you && point(b.share) === mine; }) || null, rankOf: rankOf, of: full && finite(full.of) ? full.of : brands.length, brands: brands,
      before: full && finite(full.before) ? full.before : null, now: full && finite(full.now) ? full.now : null, told: !!full };
  }
  // The length of a bar beside a percentage. Every track runs from 0 to 100, so one number has one length on every page.
  function barWidth(share) { return toPct(Math.max(0, Math.min(1, share || 0))) + '%'; }
  // The move of one brand's share in points, on what both checks have. null without a check before.
  function shareMove(b) { return rate(b.before) ? toPct(finite(b.now) ? b.now : b.share) - toPct(b.before) : null; }

  /* ---------- the name of the next check ---------- */
  /* ---------- site checks ---------- */
  // Site scores are counted in versions: 1 for checks saved before it was written down. Only the checks since the last
  // change of counting are compared: {same: those, oldest first, before: the one before the newest or null, since: the day
  // the new counting began, '' when all are counted alike, all}. A site that could not be read has no score and counts for neither.
  function versionOf(audit) { return Number.isInteger(audit.score_version) ? audit.score_version : 1; }
  function siteChecks(d) {
    var full = d && d.latest_audit, all = list(d && d.audits).filter(function (a) { return a && finite(a.health_score); });
    var newest = all[all.length - 1];
    if (newest && full && !Number.isInteger(newest.score_version) && Number.isInteger(full.score_version) && full.date === newest.date) {
      all = all.slice(0, -1).concat(Object.assign({}, newest, { score_version: full.score_version }));
    }
    var from = all.length;
    while (from > 0 && versionOf(all[from - 1]) === versionOf(all[all.length - 1])) from--;
    var same = all.slice(from);
    return { all: all, same: same, before: same.length > 1 ? same[same.length - 2] : null, since: from > 0 && same.length ? same[0].date : '' };
  }
  function sinceText(since) { return since ? 'Counted in a new way since ' + CB.short(CB.days.saved(since)) : ''; }
  // Every check is saved on its own: "baseline" first, then its date, and "-2" for a second one on the same day.
  function nextRound(snapshots, now) {
    var taken = list(snapshots).map(function (s) { return s.snapshot; });
    if (!taken.length) return 'baseline';
    var day = CB.days.today(now), name = day, n = 2;
    while (taken.indexOf(name) >= 0) name = day + '-' + n++;
    return name;
  }

  CB.compare = { scored: scored, point: point, shareWords: shareWords, pointWords: pointWords, everRecommended: everRecommended, sameTools: sameTools, sameCounting: sameCounting, sameReading: sameReading, reading: reading, unjudged: unjudged, unjudgedText: unjudgedText, silentText: silentText, askedText: askedText, since: since, question: question, judgedAnswers: judgedAnswers,
    siteChecks: siteChecks, sinceText: sinceText, place: place, barWidth: barWidth, shareMove: shareMove, nextRound: nextRound };
})();
