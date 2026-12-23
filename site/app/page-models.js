/* Page upgrades (wave C4): the small rules behind AI answers, Site fixes, Outreach and Reports.
   Built only from data the dashboard already loads. No DOM here, so tests can run it in Node.
   Nothing in this file approves, sends or publishes. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  var PAGE_RULES = {
    minRivalToken: 4,   // shorter brand names would match unrelated sites
    maxQuotedSites: 6   // sites listed in the answer panel
  };
  // key, label on the strip, label on a row.
  var STAGES = [
    ['waiting', 'Waiting for your yes', 'Waiting for your yes'],
    ['approved', 'Approved, ready to send', 'Approved, not sent'],
    ['sent', 'Sent', 'Sent'],
    ['replied', 'Replied', 'Replied'],
    ['won', 'Won', 'Won: they named you']
  ];
  var STOPPED = { declined: true, opted_out: true, hard_bounce: true, complaint: true };
  var SENT = { contacted: true, later: true };
  var REPLIED = { replied: true, paid_offer: true };
  // key, tab label, short label on a row.
  var WHO = [
    ['citebase', 'Citebase can do it', 'Citebase can do it'],
    ['web', 'Your web person', 'Your web person'],
    ['you', 'You', 'You'],
    ['unsorted', 'Not sorted yet', '']
  ];
  var OPEN = { open: true, in_progress: true, approved: true };

  function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
  function rate(v) { return finite(v) && v >= 0 && v <= 1; }
  function list(v) { return Array.isArray(v) ? v : []; }
  function text(v) { return String(v == null ? '' : v).trim(); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function hostOf(url) {
    return text(url).toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '');
  }
  function onSite(host, domain) { return !!domain && (host === domain || host.slice(-domain.length - 1) === '.' + domain); }
  function ordinal(n) {
    var tens = n % 100, ones = n % 10;
    if (tens >= 11 && tens <= 13) return n + 'th';
    return n + (ones === 1 ? 'st' : ones === 2 ? 'nd' : ones === 3 ? 'rd' : 'th');
  }
  function points(a, b) { return Math.round(a * 100) - Math.round(b * 100); }

  /* ---------- AI answers: the lead number and one bar per AI tool ---------- */
  function usable(round) { return !!round && round.prompts !== 0 && !round.older_metric && rate(round.recommendation_share); }
  // The latest AI check that has a current score, and the change since the check before it (null when not comparable).
  function lead(snapshots) {
    var rounds = list(snapshots).filter(usable);
    if (!rounds.length) return null;
    var last = rounds[rounds.length - 1], before = rounds.length > 1 ? rounds[rounds.length - 2] : null;
    return { value: last.recommendation_share, pct: Math.round(last.recommendation_share * 100), saved_on: last.saved_on || '',
      snapshot: last.snapshot || '', change: before ? points(last.recommendation_share, before.recommendation_share) : null,
      low: rate(last.rs_low) ? last.rs_low : null, high: rate(last.rs_high) ? last.rs_high : null };
  }
  function toolBars(snapshots) {
    var rounds = list(snapshots).filter(usable);
    if (!rounds.length) return [];
    var last = rounds[rounds.length - 1], before = rounds.length > 1 ? rounds[rounds.length - 2] : null;
    var by = last.by_engine || {}, prev = (before && before.by_engine) || {};
    return Object.keys(by).filter(function (k) { return by[k] && by[k].prompts !== 0 && rate(by[k].recommendation_share); }).map(function (k) {
      var was = prev[k] && prev[k].prompts !== 0 && rate(prev[k].recommendation_share) ? prev[k].recommendation_share : null;
      return { key: k, value: by[k].recommendation_share, pct: Math.round(by[k].recommendation_share * 100),
        change: was == null ? null : points(by[k].recommendation_share, was) };
    }).sort(function (a, b) { return b.value - a.value || (a.key < b.key ? -1 : 1); });
  }

  /* ---------- AI answers: "You are 2nd of 5" ---------- */
  function place(rivals) {
    var brands = list(rivals && rivals.brands).filter(function (b) { return b && b.name && rate(b.share); });
    var sorted = brands.slice().sort(function (a, b) { return b.share - a.share || (a.you ? -1 : 1); });
    var at = sorted.findIndex(function (b) { return b.you; });
    if (at < 0 || sorted.length < 2) return null;
    var me = sorted[at], other = at === 0 ? sorted[1] : sorted[0];
    var pct = function (b) { return Math.round(b.share * 100) + '%'; };
    var head = 'You are ' + ordinal(at + 1) + ' of ' + sorted.length + '.';
    var tail = at === 0 ? other.name + ' is next, named in ' + pct(other) + ' of answers.' : other.name + ' is 1st, named in ' + pct(other) + ' of answers.';
    return { rank: at + 1, of: sorted.length, you: me.name, text: head + ' ' + tail, head: head,
      rows: sorted.map(function (b, i) {
        return { rank: i + 1, name: b.name, you: !!b.you, share: b.share, answers: finite(b.answers) ? b.answers : null,
          change: rate(b.before) ? points(b.share, b.before) : null };
      }) };
  }

  /* ---------- AI answers: what the side panel shows for one saved answer ---------- */
  // check: {namesYou, rivals, links:[{url, host}]} from cited-sources.js. ctx: {rivals, gapSites, outreach}.
  // "Get listed" shows only for a site that was quoted where you were left out: in this answer, or in the
  // saved list of sites AI quoted for rivals and not for you. Never for a rival's own site.
  function isRivalSite(host, rivals) {
    var labels = host.split('.').slice(0, -1);
    return list(rivals).some(function (name) {
      var token = text(name).toLowerCase().replace(/[^a-z0-9]/g, '');
      return token.length >= PAGE_RULES.minRivalToken && labels.indexOf(token) >= 0;
    });
  }
  // How the answer counted in the score. An older service does not say, so then it is read from the wording.
  function countedAs(answer, check) {
    return (answer && answer.counted_as) || (check && check.namesYou ? 'named' : 'not named');
  }
  var VERDICTS = { recommended: 'Recommends you', named: 'Names you', 'not named': 'Leaves you out' };
  function answerPanel(answer, check, ctx) {
    answer = answer || {}; check = check || {}; ctx = ctx || {};
    var gap = list(ctx.gapSites), counted = countedAs(answer, check), namesYou = counted !== 'not named';
    var sites = list(check.links).slice(0, PAGE_RULES.maxQuotedSites).map(function (link) {
      var host = hostOf(link.host || link.url);
      var hit = gap.find(function (s) { return onSite(host, hostOf(s && s.site)); });
      var missed = hit && finite(hit.answers_for_rivals_without_you) ? hit.answers_for_rivals_without_you : 0;
      var rival = isRivalSite(host, ctx.rivals);
      var leftOut = !namesYou || missed > 0;
      return { host: host, url: link.url || '', rival: rival,
        note: rival ? 'A rival’s own site' : missed > 0 ? 'Quoted in ' + plural(missed, 'answer', 'answers') + ' that named a rival, not you'
          : !namesYou ? 'Quoted in this answer, which leaves you out' : 'Quoted in this answer, which names you',
        getListed: !!ctx.outreach && !rival && leftOut };
    });
    return { engine: answer.engine || '', question: text(answer.question) || 'Saved question', text: text(answer.text),
      truncated: !!answer.truncated, namesYou: namesYou, counted: counted, verdict: VERDICTS[counted] || VERDICTS['not named'], because: text(answer.because),
      rivals: list(check.rivals), sites: sites };
  }

  /* ---------- Outreach: where each saved site stands ---------- */
  function humanReply(p) { var r = p && p.lastReply; return !!(r && r.classification && r.classification !== 'auto_reply'); }
  // One step per site: won, stopped, replied, sent, approved, waiting, or none (no draft yet).
  function stageOf(p) {
    if (!p) return 'none';
    var draft = p.draft, outcome = p.outcome || 'new';
    if (outcome === 'placement_verified' || text(p.proofUrl)) return 'won';
    if (p.suppressed || STOPPED[outcome]) return 'stopped';
    if (humanReply(p) || REPLIED[outcome]) return 'replied';
    if (SENT[outcome] || (draft && p.closedDraftVersion === draft.version)) return 'sent';
    if (draft && draft.approved) return 'approved';
    if (draft) return 'waiting';
    return 'none';
  }
  function pipeline(prospects) {
    var counts = {}, all = list(prospects);
    all.forEach(function (p) { var s = stageOf(p); counts[s] = (counts[s] || 0) + 1; });
    return { total: all.length, stopped: counts.stopped || 0, none: counts.none || 0,
      stages: STAGES.map(function (s) { return { key: s[0], label: s[1], count: counts[s[0]] || 0 }; }) };
  }
  function stageLabel(key) {
    if (key === 'stopped') return 'Do not contact';
    if (key === 'none') return 'No draft yet';
    var s = STAGES.find(function (x) { return x[0] === key; });
    return s ? s[2] : '';
  }
  // Said wherever an email is approved. The weekly task sends approved emails without asking a second time.
  var LAST_YES = 'Approving sends nothing right now. If your assistant runs the weekly task, it sends approved emails without asking again, so this is your last yes.';
  // The one main button of a row. The button only opens a screen; it never approves or sends by itself.
  function mainAction(p) {
    var stage = stageOf(p);
    if (stage === 'waiting') return { key: 'panel', label: 'Read and approve' };
    if (stage === 'approved') return { key: 'panel', label: 'Review and send' };
    if (stage === 'none') return { key: 'write', label: 'Write draft' };
    if (stage === 'stopped') return { key: 'edit', label: 'Update site to contact' };
    return { key: 'panel', label: 'Open' };
  }
  // Step 2 of the draft panel. mail: {gmail, outlook} with true, false or null (unknown or switched off).
  function sendStep(p, mail) {
    var stage = stageOf(p), draft = p && p.draft;
    mail = mail || {};
    var from = mail.gmail === true ? 'Gmail' : mail.outlook === true ? 'Outlook' : '';
    if (!draft) return { state: 'none', label: 'Send from Gmail', reason: 'Write a draft first.' };
    if (stage === 'stopped') return { state: 'stopped', label: 'Send from Gmail', reason: 'This site is on your do-not-contact list, so nothing can be sent.' };
    if (stage === 'sent' || stage === 'replied' || stage === 'won') return { state: 'done', label: '', reason: '' };
    if (!draft.approved) return { state: 'locked', label: 'Send from ' + (from || 'Gmail'), reason: 'Approve the draft first.' };
    if (!p.citationVerified) return { state: 'by-hand', label: 'Copy the email',
      reason: 'This site was added by hand, so Citebase cannot send it for you. Copy the email and send it from your own mail app.' };
    if (!from) return { state: 'connect', label: 'Send from Gmail', reason: 'Connect Gmail or Outlook first, then you can send it from here.' };
    return { state: 'ready', label: 'Send from ' + from, from: from, reason: 'You see the exact email once more before it goes out.' };
  }
  // Follow-ups the saved queue says are due, joined to their site.
  function followUps(queue, prospects) {
    var byId = {};
    list(prospects).forEach(function (p) { if (p && p.id) byId[p.id] = p; });
    return list(queue && queue.follow_up_due).filter(function (r) { return r && r.prospectId; }).map(function (r) {
      var p = byId[r.prospectId] || {};
      return { id: r.prospectId, site: hostOf(r.sourceUrl || p.sourceUrl) || r.email || p.email || 'a site', email: r.email || p.email || '',
        sent: finite(r.followUps) ? r.followUps : null, due: text(r.nextFollowUp).slice(0, 10) };
    });
  }
  function doNotContact(prospects) {
    return list(prospects).filter(function (p) { return stageOf(p) === 'stopped'; }).map(function (p) {
      return { id: p.id, email: p.email || '', site: hostOf(p.sourceUrl),
        why: p.suppressed ? 'Asked to stop, or blocked' : ({ declined: 'Said no', opted_out: 'Asked to stop', hard_bounce: 'Email bounced', complaint: 'Complained' })[p.outcome] || '' };
    });
  }

  /* ---------- Site fixes: who can do each to-do ---------- */
  function hasCopy(a) { return !!(text(a.after_title) || text(a.after_description)); }
  // Records do not say who does the work. This reads only what is saved:
  //   new page copy + its page + a connected site (WordPress or Webflow) = Citebase can do it;
  //   a technical fix, or new copy with no connected site = your web person; off-page work = you.
  // Everything else stays "Not sorted yet". kind comes from action-tags.js. targets: {wordpress, webflow}.
  function whoCanDo(action, kind, targets) {
    action = action || {}; targets = targets || {};
    var copy = hasCopy(action) && !!text(action.page_url);
    if (copy && (targets.wordpress === true || targets.webflow === true)) return 'citebase';
    if (copy || kind === 'technical') return 'web';
    if (kind === 'off_page') return 'you';
    return 'unsorted';
  }
  function whoGroups(actions) {
    var open = list(actions).filter(function (a) { return OPEN[(a && a.status) || 'open']; });
    return WHO.map(function (w) {
      return { key: w[0], label: w[1], count: open.filter(function (a) { return a._who === w[0]; }).length };
    }).filter(function (g) { return g.count; });
  }
  /* ---------- one meaning of "open to-do" ----------
     An open to-do is a saved action that is open, in progress or approved (not done, not skipped).
     Everything else that Citebase suggests (findings nobody has turned into a to-do yet) is an "idea". */
  function openTodoCount(actions) { return list(actions).filter(function (a) { return a && OPEN[a.status || 'open']; }).length; }
  function todoTally(actions) {
    var all = list(actions), open = openTodoCount(all);
    return { open: open, closed: all.length - open, text: plural(open, 'open to-do', 'open to-dos') + (all.length > open ? ' · ' + (all.length - open) + ' done or skipped' : '') };
  }
  // The queue on the To-do page counts to-dos (needs review, overdue, open) and ideas (findings). counts: {review, overdue, open, opportunity}.
  function queueSplit(counts) {
    counts = counts || {};
    var todos = (counts.review || 0) + (counts.overdue || 0) + (counts.open || 0), ideas = counts.opportunity || 0;
    return { todos: todos, ideas: ideas, text: plural(todos, 'to-do', 'to-dos') + ' and ' + plural(ideas, 'idea', 'ideas') };
  }
  function whoLabel(key) { var w = WHO.find(function (x) { return x[0] === key; }); return w ? w[2] : ''; }
  // The one main button of a to-do row.
  function fixAction(action) {
    var status = (action && action.status) || 'open';
    if (status === 'approved' && hasCopy(action) && text(action.page_url)) return 'publish';
    if (OPEN[status] && hasCopy(action)) return 'review';
    if (OPEN[status]) return 'done';
    return 'review';
  }

  /* ---------- Reports: the summary strip, from the latest saved checks ---------- */
  function reportSummary(d) {
    d = d || {};
    var out = [], top = lead(d.snapshots), spot = place(d.rivals);
    if (top) out.push({ key: 'ai', label: 'Recommended by AI', value: top.pct + '%', change: top.change, unit: ' pts',
      note: top.change == null ? 'First saved AI check' : 'since the check before' });
    if (spot) out.push({ key: 'place', label: 'Place among rivals', value: ordinal(spot.rank) + ' of ' + spot.of, change: null, unit: '', note: 'by share of AI answers' });
    var audits = list(d.audits).filter(function (a) { return a && finite(a.health_score); });
    if (audits.length) {
      var now = audits[audits.length - 1], was = audits.length > 1 ? audits[audits.length - 2] : null;
      out.push({ key: 'health', label: 'Site health', value: String(Math.round(now.health_score)), change: was ? Math.round(now.health_score - was.health_score) : null,
        unit: ' pts', note: (was ? 'since the check before' : 'out of 100') + (finite(now.pages_checked) ? ', from ' + plural(now.pages_checked, 'page', 'pages') : '') });
    }
    // Dated changes, counted once each (proof.js drops a logged change that repeats a finished to-do).
    var done = CB.proof ? CB.proof.changes(d).length : 0;
    if (done) out.push({ key: 'changes', label: 'Changes logged', value: String(done), change: null, unit: '', note: 'since tracking started' });
    return out;
  }

  /* ---------- Automatic checks: one glance (state, rule, next date, checks left) from a saved schedule ---------- */
  var DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var STATES = { active: ['Active', 'good'], paused: ['Paused', 'off'], ended: ['Ended', 'off'],
    allowance_reached: ['Limit reached', 'action'], allowance_unverified: ['Check limit', 'action'] };
  function scheduleGlance(entry) {
    if (!entry || typeof entry !== 'object') return null;
    var key = entry.check_status || (entry.enabled ? 'active' : 'paused'), st = STATES[key] || [key.replace(/_/g, ' '), 'off'];
    var rule = text(entry.cadence) || (entry.frequency === 'weekly' ? 'Every ' + DAYS[entry.weekday || 0] : entry.frequency === 'monthly' ? 'Day ' + (entry.month_day || 1) + ' of every month' : 'Every day') + ' at ' + (entry.local_time || '08:00');
    var next = text(entry.planned_next_check || (!entry.check_status ? entry.next_run : '')) || null;
    var left = finite(entry.checks_remaining) ? entry.checks_remaining : null, total = finite(entry.monthly_allowance) && entry.monthly_allowance > 0 ? entry.monthly_allowance : null;
    return { state: st[0], tone: st[1], rule: rule, next: next, zone: text(entry.timezone), left: left, total: total,
      text: total && left != null ? left + ' of ' + total + ' checks left this month' : '' };
  }

  CB.pageModels = { RULES: PAGE_RULES, STAGES: STAGES, WHO: WHO, ordinal: ordinal, lead: lead, toolBars: toolBars, place: place,
    answerPanel: answerPanel, countedAs: countedAs, stageOf: stageOf, pipeline: pipeline, stageLabel: stageLabel, mainAction: mainAction, sendStep: sendStep, lastYes: LAST_YES,
    followUps: followUps, doNotContact: doNotContact, whoCanDo: whoCanDo, whoGroups: whoGroups, whoLabel: whoLabel, fixAction: fixAction, openTodoCount: openTodoCount, todoTally: todoTally, queueSplit: queueSplit,
    reportSummary: reportSummary, scheduleGlance: scheduleGlance };
})();
