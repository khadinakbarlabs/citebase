/* Settings pages (wave C6): the small rules behind Automatic checks, AI assistants and the settings menu.
   Built only from data the dashboard already loads (the saved schedule and the weekly summary setting).
   No DOM here, so Node tests can load it. Nothing in this file starts, pauses or saves anything. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  var WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var RULES = { askCount: 4 };
  var STATE_WORDS = { active: 'On', paused: 'Paused', ended: 'Ended', allowance_reached: 'Used up this month', allowance_unverified: 'Needs a look' };

  function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
  function list(v) { return Array.isArray(v) ? v : []; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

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

  // How the last check ended.
  var RESULT_WORDS = { completed: 'Finished', partial: 'Partly finished', failed: 'Failed', blocked: 'Did not run', running: 'Running' };
  function resultWord(status) { return RESULT_WORDS[status] || String(status || '').replace(/_/g, ' '); }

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
  /* The cards for one project. entry: the saved schedule (or null). digest: the weekly summary setting (or null).
     Returns one card per kind of check, in a fixed order, each with its own state. */
  function checkCards(entry, digest) {
    entry = entry || null;
    return KINDS.map(function (k) {
      var isSummary = k.key === 'summary';
      var isIn = isSummary ? !!(digest && digest.enabled) : included(k.key, entry);
      var st = isSummary ? (isIn ? { key: 'on', label: 'On' } : { key: 'off', label: 'Off' }) : stateOf(entry, isIn);
      var card = { key: k.key, title: k.title, icon: k.icon, what: k.what, state: st.key, stateLabel: st.label, included: isIn,
        detail: isIn && !isSummary ? detail(k.key, entry) : '', how: '', next: '', last: '', zone: (entry && entry.timezone) || '' };
      if (isIn && !isSummary) {
        // The rival snapshot runs on the first check of each month, not on every schedule day. Its next and last
        // dates are not known separately, so it shows only its own timing instead of the whole schedule's.
        card.how = k.key === 'rivals' ? 'First check of each month' : when(entry);
        if (k.key !== 'rivals') {
          card.next = st.key === 'on' ? entry.planned_next_check || entry.next_run || '' : '';
          card.last = (entry.last_occurrence && entry.last_occurrence.scheduled_at) || '';
          card.lastStatus = resultWord(entry.last_occurrence && entry.last_occurrence.status);
        }
      }
      // The one button on a card. Pause and Resume belong to the whole schedule, so only the header carries them.
      card.action = isIn ? (isSummary ? 'summary' : null) : (isSummary ? 'summary' : 'turn_on');
      return card;
    });
  }
  /* The top line for the whole schedule: its status and when it runs. null when there is no schedule. */
  function scheduleHeader(entry) {
    if (!entry) return null;
    var st = stateOf(entry, true), last = entry.last_occurrence || {};
    // A schedule confirmed since then has not run yet, so an older problem is not its own.
    var trouble = /^(blocked|failed|partial)$/.test(last.status) && last.plan_id === entry.plan_id && !!last.reason;
    return { state: st.key, stateLabel: st.label, how: when(entry), next: st.key === 'on' ? entry.planned_next_check || entry.next_run || '' : '',
      last: last.scheduled_at || '', zone: entry.timezone || '', problem: trouble ? last.reason : '', confirmAgain: trouble && last.fix === 'confirm',
      action: entry.enabled ? 'pause' : (entry.check_status === 'ended' ? null : 'resume') };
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
      { key: 'schedules', label: 'Automatic checks', icon: 'calendar', text: 'Checks that run on their own, on the days you pick.' },
      { key: 'assistants', label: 'AI assistants', icon: 'chat', text: 'Use Citebase from Claude, ChatGPT and other assistants.' }
    ];
    return rows.filter(function (r) { return !r.work || opts.projectWork; });
  }

  /* ---------- What signing in allows (same words on the sign-in screen and the Account page) ---------- */
  function signInAllows(localSession) {
    return ['Citebase uses your Apify account to keep your projects private. Apify checks it is you, then sends you back here. Citebase can then read your projects and save the changes you choose. ' +
      (localSession ? 'This local development session lasts until you close the tab.' : 'This browser remembers your sign-in for up to 90 days. You can sign out any time.'),
      'Opening a project starts Citebase in your Apify account for a few seconds. An AI check starts only when you press start.'];
  }

  CB.settingsModels = { checkCards: checkCards, scheduleHeader: scheduleHeader, asks: asks,
    assistantCards: assistantCards, landing: landing, signInAllows: signInAllows, when: when, resultWord: resultWord, RULES: RULES };
})();
