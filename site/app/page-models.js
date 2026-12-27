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
  // The latest AI check that has a current score, and the change since the check before it (null when not comparable).
  // pct is null when the newest check has answers nobody could judge. note says what was left out, in one or two sentences.
  function lead(snapshots) {
    var C = CB.compare, blank = C.unjudged(snapshots), rounds = C.scored(snapshots), last = blank || rounds[rounds.length - 1];
    if (!last) return null;
    var moved = blank ? null : C.since(snapshots), base = { saved_on: last.saved_on || '', snapshot: last.snapshot || '' };
    if (blank) return Object.assign(base, { value: null, pct: null, change: null, low: null, high: null, note: C.unjudgedText(last) });
    return Object.assign(base, { value: last.recommendation_share, pct: Math.round(last.recommendation_share * 100), change: moved ? moved.change : null, clear: !!(moved && moved.clear),
      low: rate(last.rs_low) ? last.rs_low : null, high: rate(last.rs_high) ? last.rs_high : null,
      note: [moved && moved.text, C.unjudgedText(last), C.silentText(last), C.askedText(last)].filter(Boolean).join(' ') });
  }
  function toolBars(snapshots) {
    var rounds = CB.compare.scored(snapshots), last = rounds[rounds.length - 1];
    if (!last || CB.compare.unjudged(snapshots)) return [];
    var by = last.by_engine || {}, moved = CB.compare.since(snapshots), changes = moved ? moved.byTool : {};
    return Object.keys(by).filter(function (k) { return by[k] && by[k].prompts !== 0 && (by[k].judged === 0 || rate(by[k].recommendation_share)); }).map(function (k) {
      var judged = by[k].judged !== 0;
      return { key: k, value: judged ? by[k].recommendation_share : null, pct: judged ? Math.round(by[k].recommendation_share * 100) : null,
        change: judged && finite(changes[k]) ? changes[k] : null };
    }).sort(function (a, b) { return (b.value == null ? -1 : b.value) - (a.value == null ? -1 : a.value) || (a.key < b.key ? -1 : 1); });
  }

  /* ---------- AI answers: "You are 2nd of 5" ---------- */
  // The place counts every brand the answers name. The rows are the most named ones, and you.
  function place(rivals) {
    var spot = CB.compare.place(rivals);
    if (!spot) return null;
    var sorted = spot.brands, me = sorted.find(function (b) { return b.you; }), other = sorted.find(function (b) { return !b.you; });
    var pct = function (b) { return Math.round(b.share * 100) + '%'; };
    var head = 'You are ' + ordinal(spot.rank) + ' of ' + spot.of + '.';
    var tail = spot.rank === 1 && spot.level ? spot.level.name + ' is level with you, named in ' + pct(spot.level) + ' of answers.' : spot.rank === 1 ? other.name + ' is next, named in ' + pct(other) + ' of answers.' : other.name + ' is 1st, named in ' + pct(other) + ' of answers.';
    return { rank: spot.rank, of: spot.of, you: me.name, text: head + ' ' + tail, head: head,
      rows: sorted.map(function (b, i) {
        return { rank: spot.rankOf(b, i), name: b.name, you: !!b.you, share: b.share, answers: finite(b.answers) ? b.answers : null,
          change: CB.compare.shareMove(b) };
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
  var VERDICTS = { recommended: 'Recommends you', named: 'Names you', 'not judged': 'Names you, not judged', 'not named': 'Leaves you out' };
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
    // Handed to a mailbox without a clear answer: not ready to send, and not known as sent. Also after an earlier reply.
    if (draft && draft.handoff) return 'unsure';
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
    if (key === 'unsure') return 'Did it go out?';
    var s = STAGES.find(function (x) { return x[0] === key; });
    return s ? s[2] : '';
  }
  // Said wherever an email is approved. The weekly task sends approved emails without asking a second time.
  var LAST_YES = 'Approving sends nothing right now. If your assistant runs the weekly task, it sends approved emails without asking again, so this is your last yes.';
  // The one main button of a row. The button only opens a screen; it never approves or sends by itself.
  function mainAction(p) {
    var stage = stageOf(p);
    if (p && p.hold && stage !== 'stopped') return { key: 'panel', label: 'Answer this first' };
    if (stage === 'unsure') return { key: 'review', label: 'Check this email' };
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
    if (stage === 'unsure') return { state: 'unsure', label: 'Check this email', reason: 'Citebase does not know if this email went out.' };
    if (!draft.approved) return { state: 'locked', label: 'Send from ' + (from || 'Gmail'), reason: 'Approve the draft first.' };
    if (!p.citationVerified) return { state: 'confirm', label: 'Yes, this address is right',
      reason: 'This address was added by hand. Read it once more: ' + (draft.to || p.email) };
    // A check that failed does not mean "not connected": never ask someone to connect what may be connected.
    if (!from && mail.failed) return { state: 'unread', label: 'Send from Gmail', reason: 'Citebase couldn\u2019t check your email connection just now.' };
    if (!from) return { state: 'connect', label: 'Send from Gmail', reason: 'Connect Gmail or Outlook first, then you can send it from here.' };
    return { state: 'ready', label: 'Send from ' + from, from: from, reason: 'You see the exact email once more before it goes out.' };
  }
  // What needs the person comes first, what is finished comes last. Inside a group the saved order stays.
  var ORDER = { ask: 0, unsure: 1, waiting: 2, approved: 3, replied: 4, none: 5, sent: 6, won: 7, stopped: 8 };
  function inOrder(prospects) {
    var rank = function (p) { return ORDER[p.hold && stageOf(p) !== 'stopped' ? 'ask' : stageOf(p)]; };
    return list(prospects).filter(Boolean).map(function (p, i) { return [rank(p), i, p]; })
      .sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).map(function (x) { return x[2]; });
  }
  // How many emails went out today. One limit holds for every project of the account.
  function sentToday(limits) {
    if (!limits || !finite(limits.sent_today) || !finite(limits.cap_today)) return '';
    return limits.sent_today + ' of ' + limits.cap_today + ' emails sent today, all your projects together.' + (limits.sent_today >= limits.cap_today ? ' You can send more tomorrow.' : '');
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
    if (top) out.push({ key: 'ai', label: 'Recommended by AI', value: top.pct == null ? 'Not judged' : top.pct + '%', change: top.change, clear: top.clear, unit: ' pts',
      note: [top.change == null ? (top.note ? '' : 'First saved AI check') : 'since the check before', top.note].filter(Boolean).join('. ') });
    if (spot) out.push({ key: 'place', label: 'Place among rivals', value: ordinal(spot.rank) + ' of ' + spot.of, change: null, unit: '', note: 'by share of AI answers' });
    var audits = list(d.audits).filter(function (a) { return a && finite(a.health_score); });
    if (audits.length) {
      var now = audits[audits.length - 1], checks = CB.compare.siteChecks(d), was = checks.before;
      out.push({ key: 'health', label: 'Site health', value: String(Math.round(now.health_score)), change: was ? Math.round(now.health_score - was.health_score) : null,
        unit: ' pts', note: (was ? 'since the check before' : checks.since ? CB.compare.sinceText(checks.since) : 'out of 100') + (finite(now.pages_checked) ? ', from ' + plural(now.pages_checked, 'page', 'pages') : '') });
    }
    // Dated changes, counted once each (proof.js drops a logged change that repeats a finished to-do).
    var done = CB.proof ? CB.proof.changes(d).length : 0;
    if (done) out.push({ key: 'changes', label: 'Changes logged', value: String(done), change: null, unit: '', note: 'since tracking started' });
    return out;
  }

  /* ---------- Automatic checks: one glance (state, rule, next date, checks left) from a saved schedule ---------- */
  var DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  function scheduleGlance(entry) {
    if (!entry || typeof entry !== 'object') return null;
    var told = CB.settingsModels.health(entry), needs = told.trouble || /^allowance_/.test(entry.check_status) || !!told.reason && told.tone === 'on';
    var rule = text(entry.cadence) || (entry.frequency === 'weekly' ? 'Every ' + DAYS[entry.weekday || 0] : entry.frequency === 'monthly' ? 'Day ' + (entry.month_day || 1) + ' of every month' : 'Every day') + ' at ' + (entry.local_time || '08:00');
    var next = text(entry.planned_next_check || (!entry.check_status ? entry.next_run : '')) || null;
    var left = finite(entry.checks_remaining) ? entry.checks_remaining : null, total = finite(entry.monthly_allowance) && entry.monthly_allowance > 0 ? entry.monthly_allowance : null;
    return { state: told.label, tone: needs && told.tone !== 'on' ? 'action' : told.tone === 'on' ? 'good' : 'off', reason: told.reason, open: needs, rule: rule, next: next, zone: text(entry.timezone), left: left, total: total,
      text: total && left != null && entry.enabled !== false && told.state !== 'unknown' ? left + ' of ' + total + ' checks left this month' : '' };
  }

  CB.pageModels = { RULES: PAGE_RULES, VERDICTS: VERDICTS, STAGES: STAGES, WHO: WHO, ordinal: ordinal, lead: lead, toolBars: toolBars, place: place,
    answerPanel: answerPanel, countedAs: countedAs, stageOf: stageOf, pipeline: pipeline, stageLabel: stageLabel, mainAction: mainAction, sendStep: sendStep, inOrder: inOrder, sentToday: sentToday, lastYes: LAST_YES,
    followUps: followUps, doNotContact: doNotContact, whoCanDo: whoCanDo, whoGroups: whoGroups, whoLabel: whoLabel, fixAction: fixAction, openTodoCount: openTodoCount, todoTally: todoTally, queueSplit: queueSplit,
    reportSummary: reportSummary, scheduleGlance: scheduleGlance };
})();
