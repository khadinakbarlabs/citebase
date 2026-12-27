/* The next steps and the plan of the two fictional projects, made from the same sample records the other pages show.
   The service does this for a real project: connector/work_focus.py and connector/work_plan.py. */
(function () {
  'use strict';
  const CB = window.CB;
  const MAX_ITEMS = 20, ORDER = ['review', 'overdue', 'open', 'opportunity'];
  const words = value => typeof value === 'string' && value.trim();

  const line = (kind, label, text, url) => ({kind, label, text, ...(url ? {url} : {})});
  const has = proof => proof.length ? {proof:proof.slice(0, 4)} : {};
  // The proof of a finding, in the same lines the service writes (connector/next_step_proof.py).
  function proofOf(f, history) {
    const site = ((history.citation_gap || {}).sites || []).find(s => f.site ? s.site === f.site : (s.example_questions || []).includes(f.question));
    const rival = site && f.channel !== 'search' ? [line('rival', 'Named instead', site.rivals_named[0] + '.')] : [];
    if (f.channel === 'answers') return [line('question', 'The question you lose', '“' + f.question + '” 0 of ' + f.observations + ' answers recommend you.'), ...rival,
      ...(site ? [line('page', 'The page AI quotes', site.site)] : [])];
    if (f.channel === 'off_page') return [line('seen', 'Seen in the answers', f.observations + ' answers quote ' + f.site + ' and name a competitor, not you.'), ...rival];
    if (f.channel === 'search') return [line('seen', 'Seen in Google', 'Shown ' + CB.num(f.observations) + ' times for this search, with few clicks.')];
    const problem = CB.siteFindings.list(history.latest_audit).find(p => p.check === f.title), pages = problem ? problem.rows.filter(r => r.url) : [];
    if (!pages.length) return [];
    const paths = pages.map(r => new URL(r.url).pathname), total = Math.max(problem.pages || 0, paths.length), named = paths.slice(0, 2), more = total - named.length;
    return [line('page', 'Where', total + (total === 1 ? ' page: ' : ' pages: ') + (more ? named.join(', ') + ' and ' + more + ' more' : named.join(' and ')) + '.', total === 1 ? pages[0].url : '')];
  }
  function draftOf(action) {
    const ready = [['after_title', 'title'], ['after_description', 'description']].filter(([key]) => action[key]).map(([, name]) => name);
    return ready.length && action.page_url ? [line('draft', 'Draft', 'A new ' + ready.join(' and ') + ' for ' + new URL(action.page_url).pathname + (ready.length === 1 ? ' is' : ' are') + ' written.')] : [];
  }

  // Reuse the fixture record lists so every sample link opens the same record the detail page displays.
  function focus(project, data = {}) {
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(k => !['limit', 'priority'].includes(k)))
      throw new Error('Use only the supported fields for this project operation.');
    const rawLimit = Object.hasOwn(data, 'limit') ? data.limit : 5;
    const limit = typeof rawLimit === 'string' && /^[1-9][0-9]?$/.test(rawLimit) ? Number(rawLimit) : rawLimit;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ITEMS) throw new Error('Choose a whole-number limit from 1 to 20.');
    if (Object.hasOwn(data, 'priority') && !ORDER.includes(data.priority)) throw new Error('Choose review, overdue, open, or opportunity for priority.');
    const history = window.CB_DEMO.call('get_history', {project});
    const actions = CB.demoWork(project, 'actions_list', {}).actions;
    const findings = CB.demoWork(project, 'opportunities_list', {}).opportunities;
    const dates = [...(history.snapshots || []).map(r => r.saved_on), ...(history.audits || []).map(r => r.date),
      ...actions.map(a => a.updated_at || a.updated), ...findings.map(f => f.observed_on)];
    const asOf = dates.filter(words).map(v => v.slice(0, 10)).sort().at(-1) || null;
    const items = [];
    const usedFindings = new Set(actions.map(a => a.finding_id).filter(Boolean));
    actions.forEach(action => {
      const check = (action.recheck || {}).status;
      if (['done', 'skipped'].includes(action.status) || check === 'verified') return;
      const review = action.page_url && (action.after_title || action.after_description || action.technical_check);
      const priority = review ? 'review' : action.due_date && asOf && action.due_date < asOf ? 'overdue' : 'open';
      const finding = action.finding_id && findings.find(f => f.id === action.finding_id || f.channel === 'technical' && CB.siteFindings.todoId(f.title) === action.finding_id);
      const reason = action.evidence || action.rationale || (finding && finding.coverage) ||
        (priority === 'overdue' ? 'This to-do was still open after its due date.' :
          priority === 'review' ? 'The requested page change still needs verification.' : 'No reason saved yet. Open the to-do and add why it matters.');
      items.push({id: action.id, record_id: action.id, kind: 'action', section: 'todo', title: action.title,
        priority, status: action.status, reason, next_step: priority === 'review' ? 'Open the to-do and check the saved page against the requested change.' :
          action.acceptance_condition || (finding && finding.suggested_action) || 'Open the to-do to record the next change or update its progress.',
        owner: action.owner, due_date: action.due_date, evidence_url: action.page_url || action.evidence_url || (finding && finding.evidence_url),
        observed_on: (action.recheck && action.recheck.checked_at) || (finding && finding.observed_on), finding_id: action.finding_id,
        ...(finding && finding.channel === 'technical' ? {check: finding.title} : {}), ...(finding && finding.prompt_id ? {prompt_id: finding.prompt_id} : {}),
        ...has([...draftOf(action), ...(finding ? proofOf(finding, history) : action.evidence ? [line('seen', action.finding_id ? 'What was seen' : 'What you noted', action.evidence)] : [])])});
    });
    const order = key => ORDER.indexOf(key), changed = item => { const a = actions.find(x => x.id === item.id); return a.updated_at || a.updated || ''; };
    items.sort((a, b) => order(a.priority) - order(b.priority) ||
      (a.due_date || '9999').localeCompare(b.due_date || '9999') ||
      Number(Boolean(b.owner)) - Number(Boolean(a.owner)) || changed(b).localeCompare(changed(a)));
    const channels = ['technical', 'answers', 'off_page', 'search'];
    const severity = {fail: 0, warn: 1};
    const opportunities = findings.slice().sort((a, b) =>
      channels.indexOf(a.channel) - channels.indexOf(b.channel) || (b.observed_on || '').localeCompare(a.observed_on || '') ||
      (severity[a.severity] ?? 2) - (severity[b.severity] ?? 2) || (b.observations || 0) - (a.observations || 0) ||
      a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
    opportunities.forEach(f => {
      if (usedFindings.has(f.id) || f.channel === 'technical' && CB.siteFindings.todoFor(f.title, actions)) return;
      usedFindings.add(f.id);
      items.push({id: f.id, record_id: f.id, kind: 'opportunity', section: 'evidence',
        priority: 'opportunity', title: f.job || (CB.siteFindings.list(history.latest_audit).find(p => p.check === f.title) || {title: f.title}).title,
        reason: [f.source, f.coverage].filter(Boolean).join(' · '),
        next_step: f.channel === 'technical' ? f.manual_alternative || f.suggested_action : f.suggested_action,
        evidence_url: f.evidence_url, observed_on: f.observed_on, ...(f.channel === 'technical' ? {check: f.title} : {}),
        ...(f.prompt_id ? {prompt_id: f.prompt_id} : {}), ...has(proofOf(f, history))});
    });
    const counts = Object.fromEntries(ORDER.map(key => [key, 0]));
    items.forEach(item => { counts[item.priority]++; });
    const matches = data.priority ? items.filter(item => item.priority === data.priority) : items;
    return {items: matches.slice(0, limit), counts, total: items.length, matched_total: matches.length, as_of: asOf};
  }

  const guidelines = {
    on_page:['Put the main search words at the start of the title, the address, the main heading and the first sentence.',
      'Write a short description for the home page and the pages that sell; other pages do not need one.',
      'Answer each tracked buyer question on a real page, with prices, limits and named sources an assistant can quote.',
      'Add a visible author and updated date to long pages, and valid structured data that matches the page.'],
    off_page:['Start with the sites AI answers already cite for your competitors.',
      'Read the actual article first and pitch only where your product genuinely fits its readers.',
      'Offer something useful: corrected facts, original data, a quote or a product to test. Never pay for links.'],
    technical:['Let search engines and AI crawlers read your pages: check robots.txt, noindex tags and server errors first.',
      'Serve the main content in the HTML, not only after JavaScript runs.',
      'Use one canonical address per page, with HTTPS and no redirect chains.']};

  const PAYROLL_MAP = {total:3, competing:1, notes:['1 search shows two of your pages. Pick one page for it; merge the other into it.',
    '1 tracked buyer search has no page in Google yet.'],
    rows:[{term:'payroll software for small business', page:'/payroll', position:6.2, impressions:840, competing_pages:['/blog/payroll-guide']},
      {term:'payroll app pricing', page:'/pricing', position:3.1, impressions:310, competing_pages:[]},
      {term:'run payroll online', page:'/payroll', position:11.4, impressions:190, competing_pages:[]}],
    to_build:[{term:'payroll for restaurants', why:'No page of yours shows in Google for this buyer search yet.'}]};
  const CAFE_MAP = {total:2, competing:1, notes:['1 search shows two of your pages. Pick one page for it; merge the other into it.',
    '1 tracked buyer search has no page in Google yet.'],
    rows:[{term:'brunch northwind', page:'/brunch', position:9, impressions:420, competing_pages:['/breakfast']},
      {term:'cafe near northwind station', page:'/', position:2, impressions:260, competing_pages:[]}],
    to_build:[{term:'dog friendly cafe with outdoor seating', why:'No page of yours shows in Google for this buyer search yet.'}]};

  // Sample projects build the same plan from their fictional saved results.
  function plan(d) {
    const audit = (d.audits || []).slice(-1)[0] || {}, round = (d.snapshots || []).slice(-1)[0] || {};
    const site = '#/p/' + encodeURIComponent(d.project) + '/';
    const item = (area, title, why, how, priority, extra) => ({id:'sample/plan/' + area + '/' + title, title, why, how, priority,
      source:extra.source, observed_on:extra.on, pages:[], evidence_url:extra.url, next_step:extra.next, ...extra.same});
    const onPage = (d.questions || []).filter(q => CB.compare.judgedAnswers(q) && !q.recommended).map(q =>
      item('on_page', 'Answer “' + q.question + '” on your website', 'No AI tool recommended you in ' + q.answers + ' saved answers.',
        'Point one page at this question with prices, limits and sources an assistant can cite.', 'medium',
        {source:'Sample AI answers', on:round.saved_on, url:site + 'questions', next:'action_save', same:{finding_id:'sample/' + q.prompt_id, prompt_id:q.prompt_id}}));
    const offPage = ((d.citation_gap || {}).sites || []).map(s =>
      item('off_page', 'Get included on ' + s.site, 'AI answers cited this site ' + s.answers_for_rivals_without_you + ' times for competitors but not for you.',
        'Open the cited article, confirm it fits, find the editor, then review a short pitch.', s.answers_for_rivals_without_you >= 3 ? 'high' : 'medium',
        {source:'Sample cited domains', on:round.saved_on, url:site + 'answers', next:'citation_contact', same:{finding_id:'sample/publisher/' + s.site, site:s.site}}));
    const problems = CB.siteFindings.list(d.latest_audit).map(f => ({...item('technical', f.title, f.where ? 'Found on: ' + f.where.toLowerCase() + '.' : 'The latest sample site audit lists this.',
      f.fix, f.first ? 'high' : 'medium', {source:'Sample site audit', on:audit.date, url:site + 'site', next:'action_save'}), id:CB.siteFindings.todoId(f.check), check:f.check, area:f.area}));
    const technical = problems.filter(p => p.area === 'technical');
    onPage.unshift(...problems.filter(p => p.area !== 'technical'));
    const section = (area, label, items) => ({area, label, items, total:items.length, guidelines:guidelines[area], missing_evidence:''});
    return {note:'Fictional sample plan. Signed in, it is built from your own saved results.',
      sections:[section('on_page', 'On your pages', onPage), section('off_page', 'On other sites', offPage), section('technical', 'Technical fixes', technical)],
      keyword_map:d.project === 'northwind-cafe' ? CAFE_MAP : PAYROLL_MAP};
  }

  CB.samplePlan = {focus, plan};
})();
