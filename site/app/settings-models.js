/* Settings pages (wave C6): the small rules behind Automatic checks, AI assistants and the Account spend bar.
   Built only from data the dashboard already loads (the saved schedule, the weekly summary setting, Apify usage).
   No DOM here, so Node tests can load it. Needs money.js. Nothing in this file starts, pauses or saves anything. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  var WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var RULES = { warnAt: 80, askCount: 4 };
  var STATE_WORDS = { active: 'On', paused: 'Paused', ended: 'Ended', allowance_reached: 'Used up this month', allowance_unverified: 'Needs a look' };

  function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
  function list(v) { return Array.isArray(v) ? v : []; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function usd(v) { return CB.money && CB.money.fmt ? CB.money.fmt(v) : '$' + v.toFixed(2); }

  // "Every Monday at 09:00", the same wording as the schedule details.
  function when(entry) {
    if (entry.cadence) return entry.cadence;
    var day = entry.frequency === 'weekly' ? 'Every ' + WEEKDAYS[entry.weekday || 0]
      : entry.frequency === 'monthly' ? 'Day ' + (entry.month_day || 1) + ' of every month' : 'Every day';
    return day + ' at ' + (entry.local_time || '08:00');
  }
  // on / paused / ended / off, from the saved schedule. A check that is not in the schedule is "off".
  function stateOf(entry, included) {
    if (!entry || !included) return { key: 'off', label: 'Off' };
    var status = entry.check_status || (entry.enabled ? 'active' : 'paused');
    var key = status === 'active' ? 'on' : status === 'paused' ? 'paused' : 'stopped';
    return { key: key, label: STATE_WORDS[status] || 'Paused' };
  }

  var KINDS = [
    { key: 'site', title: 'Website check', icon: 'wrench', what: 'Reads your pages and looks for new problems.' },
    { key: 'ai', title: 'AI check', icon: 'spark', what: 'Asks AI tools your buying questions and records who they name.' },
    { key: 'positions', title: 'Search positions', icon: 'search', what: 'Records where you show in Google or Bing for your searches.' },
    { key: 'links', title: 'Backlinks', icon: 'globe', what: 'Tracks the strongest sites that link to you.' },
    { key: 'rivals', title: 'Rival snapshot', icon: 'users', what: 'Once a month, compares your traffic and links with your rivals.' },
    { key: 'summary', title: 'Weekly summary', icon: 'mail', what: 'A short weekly text: what changed, what needs a decision, what is next.' }
  ];
  function included(kind, entry) {
    var t = (entry && entry.tracking) || {};
    if (!entry) return false;
    if (kind === 'site') return true;
    if (kind === 'ai') return entry.scope === 'site_and_ai';
    if (kind === 'positions') return list(t.search_terms).length > 0;
    if (kind === 'links') return finite(t.linking_sites) && t.linking_sites > 0;
    if (kind === 'rivals') return list(t.rivals).length > 0;
    return false;
  }
  // The line under each card: what it covers when it is in the schedule.
  function detail(kind, entry) {
    var t = (entry && entry.tracking) || {};
    if (kind === 'site') return entry.max_pages ? 'Up to ' + plural(entry.max_pages, 'page', 'pages') : '';
    if (kind === 'ai') return plural(entry.question_count || 0, 'question', 'questions') + (list(entry.engines).length ? ' on ' + plural(entry.engines.length, 'AI tool', 'AI tools') : '');
    if (kind === 'positions') return plural(list(t.search_terms).length, 'search', 'searches') + ' on ' +
      (list(t.search_engines).indexOf('bing') >= 0 ? (list(t.search_engines).indexOf('google') >= 0 ? 'Google and Bing' : 'Bing') : 'Google');
    if (kind === 'links') return 'The strongest ' + t.linking_sites + ' linking sites';
    if (kind === 'rivals') return list(t.rivals).join(', ');
    return '';
  }
  // What a card says about price. Only a number the saved plan really holds is shown as a number.
  function costOf(kind, entry, isIn) {
    var N = CB.money.NO_FEE;
    if (kind === 'summary') return 'Starts no Apify run. ' + N;
    if (!isIn) return 'Apify shows the exact price before you say yes. ' + N;
    var t = (entry && entry.tracking) || {};
    if (kind === 'rivals' && finite(t.rivals_cost_usd)) return 'Apify charges up to ' + usd(t.rivals_cost_usd) + ' a month for this. ' + N;
    return 'Part of the schedule price below. ' + N;
  }
  /* The cards for one project. entry: the saved schedule (or null). digest: the weekly summary setting (or null).
     Returns one card per kind of check, in a fixed order, each with its own state and price line. */
  function checkCards(entry, digest) {
    entry = entry || null;
    return KINDS.map(function (k) {
      var isSummary = k.key === 'summary';
      var isIn = isSummary ? !!(digest && digest.enabled) : included(k.key, entry);
      var st = isSummary ? (isIn ? { key: 'on', label: 'On' } : { key: 'off', label: 'Off' }) : stateOf(entry, isIn);
      var card = { key: k.key, title: k.title, icon: k.icon, what: k.what, state: st.key, stateLabel: st.label, included: isIn,
        detail: isIn && !isSummary ? detail(k.key, entry) : '', cost: costOf(k.key, entry, isIn),
        how: '', next: '', last: '' };
      if (isIn && !isSummary) {
        // The rival snapshot runs on the first check of each month, not on every schedule day. Its next and last
        // dates are not known separately, so it shows only its own timing instead of the whole schedule's.
        card.how = k.key === 'rivals' ? 'First check of each month' : when(entry);
        if (k.key !== 'rivals') {
          card.next = st.key === 'on' ? entry.planned_next_check || entry.next_run || '' : '';
          card.last = (entry.last_occurrence && entry.last_occurrence.scheduled_at) || '';
          card.lastStatus = (entry.last_occurrence && entry.last_occurrence.status) || '';
        }
      }
      // The one button on a card. Pause and Resume belong to the whole schedule, so only the header carries them.
      card.action = isIn ? (isSummary ? 'summary' : null) : (isSummary ? 'summary' : 'turn_on');
      return card;
    });
  }
  // The most runs one schedule can start in a calendar month.
  function runsPerMonth(entry) { return entry && entry.frequency === 'daily' ? 31 : entry && entry.frequency === 'weekly' ? 5 : 1; }
  // One sentence for the month: the per-run price times the runs a month, or the owner's own limit when it is lower.
  function monthLine(entry) {
    var cap = entry && entry.cap_per_occurrence_usd, month = entry && entry.max_month_usd, runs = runsPerMonth(entry);
    if (finite(month) && month > 0) {
      if (finite(cap) && cap > 0 && cap * runs > month + 0.005) return 'Apify charges up to ' + usd(month) + ' in a month. That is your monthly limit; ' +
        plural(runs, 'run', 'runs') + ' at up to ' + usd(cap) + ' each would cost more, so the limit stops it.';
      return 'Apify charges up to ' + usd(month) + ' in a month for the paid checks.';
    }
    return finite(cap) && cap > 0 && runs > 1 ? 'With ' + plural(runs, 'run', 'runs') + ' a month, Apify charges up to ' + usd(Math.round(cap * runs * 100) / 100) + ' in a month for the paid checks.' : '';
  }
  /* The top line for the whole schedule: status, when, and what it can cost. null when there is no schedule. */
  function scheduleHeader(entry) {
    if (!entry) return null;
    var st = stateOf(entry, true), cap = entry.cap_per_occurrence_usd, month = entry.max_month_usd;
    return { state: st.key, stateLabel: st.label, how: when(entry), next: st.key === 'on' ? entry.planned_next_check || entry.next_run || '' : '',
      last: (entry.last_occurrence && entry.last_occurrence.scheduled_at) || '',
      action: entry.enabled ? 'pause' : (entry.check_status === 'ended' ? null : 'resume'),
      money: CB.money.line(finite(cap) && cap > 0 ? cap : undefined),
      month: monthLine(entry) };
  }

  /* ---------- Account: this month's spend against the Apify limit ---------- */
  // a: the snapshot CB.usage.read() returns. Never invents a limit: without one, there is no bar.
  function spendMeter(a) {
    a = a || {};
    var used = finite(a.used) ? a.used : null, limit = finite(a.limit) && a.limit > 0 ? a.limit : null;
    var m = { used: used, limit: limit, usedText: used == null ? 'Not available' : usd(used), limitText: limit == null ? '' : usd(limit),
      pct: null, tone: '', left: null, sentence: '' };
    if (used == null) { m.sentence = 'Apify did not share this month’s spend with this sign-in. Apify Billing has it.'; return m; }
    if (limit == null) {
      m.sentence = a.limit === 0 ? 'Your Apify monthly limit is set to zero, so paid checks cannot start.' : 'You have not set a monthly limit in Apify. Citebase can only show what you have spent.';
      if (a.limit === 0) { m.limit = 0; m.limitText = usd(0); m.pct = 100; m.tone = 'over'; }
      return m;
    }
    m.pct = Math.max(0, Math.min(100, used / limit * 100));
    m.left = Math.max(0, limit - used);
    m.tone = used >= limit ? 'over' : m.pct >= RULES.warnAt ? 'warn' : '';
    m.sentence = used >= limit ? 'You reached your Apify limit. Paid checks cannot start until you raise it or the month resets.'
      : usd(m.left) + ' left before your Apify limit.';
    return m;
  }

  /* ---------- AI assistants: things to ask ---------- */
  // Plain questions that only read what is already saved, or prepare drafts. slug names the project when known.
  function asks(slug, site) {
    var where = slug ? 'my Citebase project ' + slug : 'my latest saved Citebase project';
    var about = site || 'my site';
    return [
      { icon: 'wrench', title: 'How healthy is my site?', text: 'Open ' + where + ' in my Apify account. From its latest saved website audit, give me the date, the site health score and the highest-priority finding. Use saved results only.' },
      { icon: 'bolt', title: 'What should I do first?', text: 'Using ' + where + ', list the open to-dos in order and explain the first one in plain words. Use saved results only.' },
      { icon: 'spark', title: 'Who do AI tools name instead of me?', text: 'Using ' + where + ', read the latest saved AI check and list the rivals AI tools name instead of ' + about + ', with the questions where it happens.' },
      { icon: 'mail', title: 'Draft outreach emails', text: 'Using ' + where + ', find sites that AI tools quote but that do not name ' + about + ', and draft a short, friendly email to each. Do not send anything.' }
    ].slice(0, RULES.askCount);
  }
  // Which logo to show for an assistant; null gets a letter tile.
  var LOGO_FOR = { ChatGPT: 'chatgpt', Claude: 'claude', 'Claude Code': 'claude', Codex: 'openai', 'Gemini CLI': 'gemini' };
  function assistantCards(clients, address) {
    return Object.keys(clients || {}).map(function (name) {
      var c = clients[name];
      return { name: name, logo: LOGO_FOR[name] || null, letter: name.charAt(0).toUpperCase(), steps: list(c.steps), docs: c.docs || '',
        copy: c.command || address || '', copyLabel: c.config ? 'Copy setup' : c.command ? 'Copy command' : 'Copy address',
        kind: c.config ? 'Server configuration' : c.command ? 'Terminal command' : 'Connector address' };
    });
  }

  /* ---------- Settings landing: the list of settings sections ---------- */
  function landing(opts) {
    opts = opts || {};
    var rows = [
      { key: 'setup', label: 'Project setup', icon: 'setup', text: 'Your website, topics and the rivals you track.', work: true },
      { key: 'connections', label: 'Connections', icon: 'plug', text: 'Connect Google, your email and your website tools.' },
      { key: 'schedules', label: 'Automatic checks', icon: 'calendar', text: 'Checks that run on their own, with the price shown first.' },
      { key: 'assistants', label: 'AI assistants', icon: 'chat', text: 'Use Citebase from Claude, ChatGPT and other assistants.' }
    ];
    return rows.filter(function (r) { return !r.work || opts.projectWork; });
  }

  /* ---------- What signing in allows (same words on the sign-in screen and the Account page) ---------- */
  function signInAllows(localSession) {
    return ['Citebase uses your Apify account to keep your projects private. Apify checks it is you, then sends you back here. Citebase can then read your projects and save the changes you choose. ' +
      (localSession ? 'This local development session lasts until you close the tab.' : 'This browser remembers your sign-in for up to 90 days. You can sign out any time.'),
      'Opening a project starts Citebase in your Apify account for a few seconds, which uses a little of your Apify platform usage. Paid AI checks require your confirmation.'];
  }

  CB.settingsModels = { checkCards: checkCards, scheduleHeader: scheduleHeader, spendMeter: spendMeter, asks: asks,
    assistantCards: assistantCards, runsPerMonth: runsPerMonth, monthLine: monthLine, landing: landing, signInAllows: signInAllows, when: when, RULES: RULES };
})();
