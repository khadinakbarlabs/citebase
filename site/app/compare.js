/* One rule for "what changed since the check before", used by Home, AI answers, Reports and the questions table.
   The Citebase service compares two checks only on the AI tools and questions both have (since_last). When a tool gave
   no answers or a new one was added, this file says so in one sentence. No DOM here, so tests can run it in Node. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  function list(v) { return Array.isArray(v) ? v : []; }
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
  // false when every answer was in a language Citebase cannot judge. Then there is no score, not a score of 0%.
  function isJudged(round) { return round.judged !== 0; }
  function scored(snapshots) { return list(snapshots).filter(function (r) { return isCurrent(r) && isJudged(r); }); }
  // The newest check, when it has answers but no score.
  function unjudged(snapshots) {
    var rounds = list(snapshots).filter(isCurrent), newest = rounds[rounds.length - 1];
    return newest && !isJudged(newest) ? newest : null;
  }
  function unjudgedText(round) {
    if (!round || !finite(round.unjudged) || !round.unjudged) return '';
    if (!isJudged(round)) return 'These answers are in a language Citebase cannot judge yet, so there is no score. You can still see who they name.';
    return round.unjudged === 1 ? '1 answer is in a language Citebase cannot judge yet. It is left out of the score.'
      : round.unjudged + ' answers are in a language Citebase cannot judge yet. They are left out of the score.';
  }

  /* ---------- the change since the check before ---------- */
  function sentence(s) {
    var gone = list(s.engines_gone), added = list(s.engines_new), both = list(s.engines);
    if (!gone.length && !added.length) return '';
    if (!both.length) return 'This check asked other AI tools than the one before, so there is no change to show.';
    return (gone.length ? words(gone) + (gone.length === 1 ? ' has' : ' have') + ' no answers in this check. ' : '') +
      (added.length ? words(added) + (added.length === 1 ? ' is' : ' are') + ' new in this check. ' : '') +
      'The change compares only ' + words(both) + '.';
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
      byTool: by, text: sentence(s), before: before, now: now };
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
    var rank = full ? full.rank : at + 1, mine = toPct(brands[at].share);
    // level: a brand whose share reads the same as yours. It has your place too, never the one below.
    function rankOf(b, i) {
      var own = finite(b.rank) ? b.rank : i + 1;
      return b.you || (toPct(b.share) === mine && own > rank) ? rank : own;
    }
    return { rank: rank, level: brands.find(function (b) { return !b.you && toPct(b.share) === mine; }) || null, rankOf: rankOf, of: full && finite(full.of) ? full.of : brands.length, brands: brands,
      before: full && finite(full.before) ? full.before : null, now: full && finite(full.now) ? full.now : null, told: !!full };
  }
  // The length of a bar beside a percentage. Every track runs from 0 to 100, so one number has one length on every page.
  function barWidth(share) { return toPct(Math.max(0, Math.min(1, share || 0))) + '%'; }
  // The move of one brand's share in points, on what both checks have. null without a check before.
  function shareMove(b) { return rate(b.before) ? toPct(finite(b.now) ? b.now : b.share) - toPct(b.before) : null; }

  /* ---------- the name of the next check ---------- */
  // Every check is saved on its own: "baseline" first, then its date, and "-2" for a second one on the same day.
  function nextRound(snapshots, now) {
    var taken = list(snapshots).map(function (s) { return s.snapshot; });
    if (!taken.length) return 'baseline';
    var day = now.toISOString().slice(0, 10), name = day, n = 2;
    while (taken.indexOf(name) >= 0) name = day + '-' + n++;
    return name;
  }

  CB.compare = { scored: scored, sameTools: sameTools, unjudged: unjudged, unjudgedText: unjudgedText, since: since, question: question, judgedAnswers: judgedAnswers,
    place: place, barWidth: barWidth, shareMove: shareMove, nextRound: nextRound };
})();
