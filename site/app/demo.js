/* Sample data for ?demo=1 (labelled "Sample data" on screen). Same shapes as Citebase's get_history.
   To-do changes are kept in memory only, so visitors can try managing them. */
(function () {
  'use strict';
  var ENG = ['chatgpt', 'google-aio', 'perplexity', 'gemini'];
  function r2(x) { return Math.round(x * 1000) / 1000; }
  function round(label, date, share, ment, cited, per) {
    var by = {};
    ENG.forEach(function (e, i) {
      var v = per[i];
      by[e] = { prompts: 22, recommendation_share: v, rs_low: r2(Math.max(0, v - .1)), rs_high: r2(Math.min(1, v + .11)),
        mentioned_rate: r2(Math.min(1, v * 1.7 + .05)), cited_rate: r2(v * .7) };
    });
    return { snapshot: label, saved_on: date, prompts: 22, recommendation_share: share, rs_low: r2(share - .08), rs_high: r2(share + .1),
      mentioned_rate: ment, cited_rate: cited, reputation_share: r2(.68 + share / 3), reputation_prompts: 4, engines: ENG.slice(),
      context: { chatgpt: { answers: 66, engine_version: ['gpt-4.1-mini + web_search'], country: ['US'] }, 'google-aio': { answers: 22, country: ['US'] },
        perplexity: { answers: 66, engine_version: ['sonar'], country: ['US'] }, gemini: { answers: 66, country: ['US'] } }, by_engine: by };
  }
  var QUESTIONS = [
    ['best payroll software for a 10 person company', 'small teams', [3, 1, 2, 2], [1, 0, 0, 1]],
    ['cheapest payroll service for startups', 'price', [2, 1, 3, 0], [0, 0, 1, 0]],
    ['payroll software that handles contractors and employees', 'contractors', [0, 0, 1, 0], [0, 0, 0, 0]],
    ['easiest payroll app for a small business owner', 'small teams', [3, 1, 3, 2], [2, 1, 2, 1]],
    ['which payroll provider has the best customer support', 'support', [1, 0, 0, 1], [1, 0, 0, 1]],
    ['payroll with built-in hr and time off tracking', 'hr', [0, 0, 0, 0], [0, 0, 0, 0]],
    ['best payroll for restaurants with tips', 'industries', [0, 0, 0, 0], [0, 0, 1, 0]],
    ['payroll software that files taxes automatically', 'tax', [2, 1, 1, 1], [2, 1, 1, 1]],
    ['alternatives to gusto for small teams', 'alternatives', [2, 0, 3, 1], [0, 0, 1, 0]],
    ['payroll for remote employees in several states', 'remote', [1, 0, 1, 0], [2, 0, 1, 1]],
    ['best payroll app for nonprofits', 'industries', [0, 0, 1, 0], [0, 0, 0, 0]],
    ['simple payroll for a family business', 'small teams', [2, 1, 2, 1], [1, 1, 1, 0]],
    ['payroll software with same day direct deposit', 'features', [1, 0, 1, 0], [0, 0, 0, 0]],
    ['how to switch payroll providers mid year', 'switching', [1, 1, 0, 1], [0, 0, 0, 0]]];
  // Answers that name a rival and not you, by the place of the question in the list: {answers, tools, rivals}.
  var WITHOUT = { 1: { answers: 2, tools: ['gemini'], rivals: ['Gusto', 'ADP'] }, 2: { answers: 4, tools: ['chatgpt', 'gemini'], rivals: ['Rippling'] },
    5: { answers: 8, tools: ['chatgpt', 'gemini', 'google-aio', 'perplexity'], rivals: ['Rippling', 'Gusto', 'ADP'] }, 6: { answers: 3, tools: ['chatgpt', 'google-aio'], rivals: ['Gusto', 'ADP'] } };
  var CAFE_WITHOUT = { 1: { answers: 1, tools: ['google-aio'], rivals: ['Harbour Roasters', 'The Daily Grind'] }, 3: { answers: 3, tools: ['chatgpt', 'google-aio'], rivals: ['Sunrise Bakery', 'The Daily Grind'] },
    6: { answers: 2, tools: ['chatgpt'], rivals: ['Harbour Roasters'] } };
  // A tool that leaves you out names you only where it recommends you.
  function named(gap, tool, n, recommended) { return Math.min(n, recommended + (gap && gap.tools.indexOf(tool) >= 0 ? 0 : 1)); }
  function questions() {
    return QUESTIONS.map(function (q, i) {
      var engines = {}, rec = 0, before = 0;
      ENG.forEach(function (e, j) {
        var n = e === 'google-aio' ? 1 : 3;
        engines[e] = { answers: n, recommended: Math.min(n, q[2][j]), named: named(WITHOUT[i], e, n, q[2][j]), linked: Math.min(n, Math.max(0, q[2][j] - 1)) };
        rec += engines[e].recommended; before += Math.min(n, q[3][j]);
      });
      return { prompt_id: 'q' + (i + 1), question: q[0], type: 'consideration', topic: q[1], answers: 10, recommended: rec, engines: engines, without_you: WITHOUT[i] || null,
        before: { answers: 10, recommended: before } };
    });
  }
  var acme = {
    project: 'acme-payroll', brand: { name: 'Acme Payroll', site: 'https://acmepayroll.example', domain: 'acmepayroll.example' }, panel_prompts: 26,
    snapshots: [round('baseline', '2026-11-14', .12, .27, .09, [.15, .09, .11, .08]), round('2026-12', '2026-12-14', .15, .32, .12, [.2, .1, .15, .1]),
      round('2027-01', '2027-01-14', .23, .41, .18, [.3, .14, .27, .16]), round('2027-02', '2027-02-14', .31, .5, .23, [.39, .2, .38, .22])],
    audits: [{ date: '2026-11-13', health_score: 71, score_version: 2, pages_checked: 6, subscores: { 'ai-search': 62, 'on-page': 80, technical: 70 } },
      { date: '2026-12-12', health_score: 79, score_version: 2, pages_checked: 8, subscores: { 'ai-search': 76, 'on-page': 84, technical: 77 } },
      { date: '2027-02-10', health_score: 88, score_version: 2, pages_checked: 8, subscores: { 'ai-search': 90, 'on-page': 91, technical: 82 } }],
    site_changes: { since: '2026-12-12', fixed: ['Meta description present', 'Search + AI crawler access (robots.txt)', 'JSON-LD structured data'], 'new': ['Images under 300 KB'], still_open: ['Unique title tags', 'Image alt text', 'About, contact, privacy and terms pages'] },
    experiments: [{ date: '2026-12-20', action: 'Published "Payroll for 10-person teams" guide', mechanism: 'Answers a buying question directly' },
      { date: '2027-01-08', action: 'Got listed on a comparison page', mechanism: 'Site cited for rivals in 6 answers' },
      { date: '2027-01-22', action: 'Published 3 site fixes from the last site check', mechanism: 'Clearer titles and FAQ markup on the pricing pages' }],
    settings: { country: 'us', language: 'en', frequency: 'monthly' },
    todo: [{ step: 'Unblock GPTBot and PerplexityBot', status: 'done', updated: '2026-11-20' }, { step: 'Add FAQ schema to the pricing page', status: 'done', updated: '2026-12-02' },
      { step: 'Pitch capterra.com for the payroll comparison', status: 'open', updated: '2027-02-14',
        finding_id: 'sample/publisher/capterra.com', evidence: 'Seven saved answers cited Capterra and named a competitor without naming Acme.' },
      { step: 'Fix the slow image on the home page', status: 'open', updated: '2027-02-10',
        finding_id: 'audit/images-under-300-kb', evidence: 'The latest saved site audit flagged the main image as slow.',
        acceptance_condition: 'Check the file size and display size of the home page image, then record the change.' },
      { step: 'Write a page for "payroll with hr and time off"', status: 'open', updated: '2027-02-14',
        finding_id: 'sample/search/payroll with hr and time off', evidence: 'The saved search export recorded 2,100 impressions and 12 clicks for this query.' },
      // Two page fixes with new copy: one approved and ready to publish, one waiting for approval (Home "Needs your yes").
      { step: 'Give the pricing and plans pages their own titles', status: 'approved', updated: '2027-02-12', finding_id: 'audit/unique-title-tags',
        page_url: 'https://acmepayroll.example/pricing', before_title: 'Plans and pricing | Acme Payroll', after_title: 'Payroll pricing for small teams | Acme Payroll',
        evidence: 'The latest saved site audit found that the pricing and plans pages use the same title.' },
      { step: 'Rewrite the home page search description', status: 'open', updated: '2027-02-13',
        page_url: 'https://acmepayroll.example/', before_description: 'Acme Payroll. Payroll software.',
        after_description: 'Run payroll for a small team in minutes. Flat price, tax filing and time off included.',
        evidence: 'The saved search export shows many views and few clicks for the home page.' }],
    due: [], questions: questions(),
    rivals: { round: '2027-02', answers: 198, previous_round: '2027-01', avg_position: 2.3, sentiment: { positive: 61, neutral: 30, mixed: 4, negative: 4 },
      trend: [{ round: 'baseline', you: .27, rivals: { Gusto: .58, Rippling: .36, ADP: .27 } }, { round: '2026-12', you: .32, rivals: { Gusto: .6, Rippling: .37, ADP: .26 } },
        { round: '2027-01', you: .41, rivals: { Gusto: .61, Rippling: .38, ADP: .25 } }, { round: '2027-02', you: .5, rivals: { Gusto: .566, Rippling: .359, ADP: .222 } }],
      note: 'Gusto is named in more buying answers than you.', brands: [
        { name: 'Gusto', answers: 112, share: .566, you: false, before: .61 },
        { name: 'Acme Payroll', answers: 99, share: .5, you: true, before: .41 },
        { name: 'Rippling', answers: 71, share: .359, you: false, before: .38 },
        { name: 'ADP', answers: 44, share: .222, you: false, before: .25 },
        { name: 'Paychex', answers: 21, share: .106, you: false, before: .09 }] },
    citation_gap: { round: '2027-02', answers_with_sources: 71,
      note: 'These sites were cited in answers that named a rival and not you. Getting a fair mention there is the most direct way into those answers.', sites: [
        { site: 'capterra.com', answers_citing_it: 14, answers_for_rivals_without_you: 7, answers_that_recommend_you: 2, engines: ['perplexity', 'google-aio'], rivals_named: ['Gusto', 'Rippling'], example_questions: ['best payroll software for a 10 person company'] },
        { site: 'nerdwallet.com', answers_citing_it: 9, answers_for_rivals_without_you: 5, answers_that_recommend_you: 1, engines: ['google-aio', 'chatgpt'], rivals_named: ['Gusto', 'ADP'], example_questions: ['cheapest payroll service for startups'] },
        { site: 'reddit.com', answers_citing_it: 11, answers_for_rivals_without_you: 4, answers_that_recommend_you: 3, engines: ['perplexity'], rivals_named: ['Gusto'], example_questions: ['alternatives to gusto for small teams'] },
        { site: 'forbes.com', answers_citing_it: 5, answers_for_rivals_without_you: 3, answers_that_recommend_you: 0, engines: ['chatgpt'], rivals_named: ['ADP', 'Paychex'], example_questions: ['payroll with built-in hr and time off tracking'] },
        { site: 'teamfinance.example', answers_citing_it: 6, answers_for_rivals_without_you: 3, answers_that_recommend_you: 0, engines: ['perplexity'], rivals_named: ['Rippling'], example_questions: ['payroll software that handles contractors and employees'] }] },
    ai_bot_visits: { period: { from: '2027-02-01', to: '2027-02-07' }, answer_bot_requests: 2932, training_bot_requests: 310, bots: [
      { bot: 'Googlebot', owner: 'Google', kind: 'answer', requests: 1880, blocked: 0, pages: 240 },
      { bot: 'bingbot', owner: 'Microsoft', kind: 'answer', requests: 640, blocked: 0, pages: 180 },
      { bot: 'GPTBot', owner: 'OpenAI', kind: 'training', requests: 310, blocked: 0, pages: 160 },
      { bot: 'OAI-SearchBot', owner: 'OpenAI', kind: 'answer', requests: 212, blocked: 0, pages: 74 },
      { bot: 'PerplexityBot', owner: 'Perplexity', kind: 'answer', requests: 126, blocked: 0, pages: 51 },
      { bot: 'ChatGPT-User', owner: 'OpenAI', kind: 'answer', requests: 58, blocked: 0, pages: 22 },
      { bot: 'Claude-User', owner: 'Anthropic', kind: 'answer', requests: 16, blocked: 12, pages: 9 }],
      findings: ['Claude-User (Anthropic) is being refused on most requests (12 of 16). It fetches pages to answer questions, so those answers cannot use your pages. Check the firewall or bot settings.'] },
    ai_traffic: { ai_visits: 1840, all_visits: 96000, ai_share: .0192,
      assistants: [{ assistant: 'ChatGPT', visits: 1210 }, { assistant: 'Perplexity', visits: 380 }, { assistant: 'Gemini', visits: 160 }, { assistant: 'Copilot', visits: 90 }],
      by_month: [{ month: '2026-09', ai_visits: 210, all_visits: 15400 }, { month: '2026-10', ai_visits: 240, all_visits: 15900 }, { month: '2026-11', ai_visits: 280, all_visits: 16100 },
        { month: '2026-12', ai_visits: 330, all_visits: 15800 }, { month: '2027-01', ai_visits: 360, all_visits: 16300 }, { month: '2027-02', ai_visits: 420, all_visits: 16500 }] },
    search_demand: { clicks: 4210, impressions: 188000, ctr: .022, gaps: [
      { query: 'best payroll software for small business', impressions: 9100, clicks: 64, ctr: .007, position: 14.2 },
      { query: 'payroll for 10 employees cost', impressions: 3400, clicks: 41, ctr: .012, position: 9.8 },
      { query: 'payroll with hr and time off', impressions: 2100, clicks: 12, ctr: .0057, position: 21.3 },
      { query: 'how to run payroll yourself uk', impressions: 1200, clicks: 9, ctr: .0075, position: 18.4 }],
      test_in_ai: ['best payroll software for small business', 'payroll for 10 employees cost', 'cheapest payroll service for startups'] },
    ranks: { saved_on: '2027-02-12', previous_date: '2027-01-12', keywords: 5, top_3: 1, top_10: 3, not_found: 1, positions: [
      { keyword: 'payroll for small teams', engine: 'google', now: 3, before: 7, checked_before: true, moved_up_by: 4 },
      { keyword: 'payroll software uk', engine: 'google', now: 8, before: 11, checked_before: true, moved_up_by: 3 },
      { keyword: 'best payroll software', engine: 'google', now: 14, before: 13, checked_before: true, moved_up_by: -1 },
      { keyword: 'payroll app', engine: 'bing', now: 6, before: null, checked_before: false, moved_up_by: null },
      { keyword: 'contractor payroll', engine: 'google', now: null, before: 38, checked_before: true, moved_up_by: null }] } };
  // A two-engine round for the café sample (ChatGPT and Google AI Overviews).
  function cafeRound(label, date, share, ment, cited, chatgpt, aio) {
    function engine(v) { return { prompts: 20, recommendation_share: v, rs_low: r2(Math.max(0, v - .06)), rs_high: r2(Math.min(1, v + .11)),
      mentioned_rate: r2(Math.min(1, v * 2 + .06)), cited_rate: r2(v * .8) }; }
    return { snapshot: label, saved_on: date, prompts: 20, recommendation_share: share, rs_low: r2(Math.max(0, share - .04)), rs_high: r2(share + .11),
      mentioned_rate: ment, cited_rate: cited, engines: ['chatgpt', 'google-aio'], context: { chatgpt: { answers: 40 }, 'google-aio': { answers: 20 } },
      by_engine: { chatgpt: engine(chatgpt), 'google-aio': engine(aio) } };
  }
  var CAFE_QUESTIONS = [
    ['best brunch near the station', 'brunch', [2, 1], [0, 0]], ['quiet cafe with wifi to work from', 'work', [1, 0], [0, 0]],
    ['where to get good coffee early in the morning', 'coffee', [2, 1], [1, 0]], ['vegan breakfast in northwind', 'diet', [0, 0], [0, 0]],
    ['dog friendly cafe with outdoor seating', 'outdoor', [1, 0], [0, 0]], ['best place for a birthday brunch for 8 people', 'groups', [1, 1], [0, 0]],
    ['cafe open on sunday morning near me', 'hours', [0, 0], [0, 0]], ['best flat white in town', 'coffee', [2, 0], [1, 0]]];
  function cafeQuestions() {
    return CAFE_QUESTIONS.map(function (q, i) {
      var engines = {}, rec = 0, before = 0;
      ['chatgpt', 'google-aio'].forEach(function (e, j) {
        var n = e === 'google-aio' ? 1 : 3;
        engines[e] = { answers: n, recommended: Math.min(n, q[2][j]), named: named(CAFE_WITHOUT[i], e, n, q[2][j]), linked: Math.min(n, Math.max(0, q[2][j] - 1)) };
        rec += engines[e].recommended; before += Math.min(n, q[3][j]);
      });
      return { prompt_id: 'c' + (i + 1), question: q[0], type: 'consideration', topic: q[1], answers: 4, recommended: rec, engines: engines, without_you: CAFE_WITHOUT[i] || null,
        before: { answers: 4, recommended: before } };
    });
  }
  var cafe = {
    project: 'northwind-cafe', brand: { name: 'Northwind Café', site: 'https://northwindcafe.example', domain: 'northwindcafe.example' }, panel_prompts: 22,
    sample_search: false,   // this sample has no Search Console connected: its Google page shows the empty state
    snapshots: [cafeRound('baseline', '2026-12-02', .05, .15, .05, .07, .02), cafeRound('2027-01', '2027-01-02', .09, .22, .07, .12, .05),
      cafeRound('2027-02', '2027-02-02', .14, .31, .1, .18, .09)],
    audits: [{ date: '2026-12-01', health_score: 64, score_version: 2, pages_checked: 5, subscores: { 'ai-search': 58, 'on-page': 71, technical: 62 } },
      { date: '2027-02-01', health_score: 74, score_version: 2, pages_checked: 6, subscores: { 'ai-search': 72, 'on-page': 78, technical: 70 } }],
    site_changes: { since: '2026-12-01', fixed: ['Search + AI crawler access (robots.txt)', 'Content present in server HTML'], 'new': [], still_open: ['Unique title tags', 'JSON-LD structured data'] },
    experiments: [{ date: '2026-12-10', action: 'Unblocked GPTBot in robots.txt', mechanism: 'Lets ChatGPT read the menu and hours' },
      { date: '2027-01-12', action: 'Published the menu and opening hours as text', mechanism: 'AI answers can quote prices and times' }],
    settings: { country: 'gb', language: 'en', frequency: 'monthly' },
    todo: [{ step: 'Unblock GPTBot in robots.txt', status: 'done', updated: '2026-12-10' },
      { step: 'Add opening hours and menu as text, not images', status: 'done', updated: '2027-01-12' },
      { step: 'Pitch timeout.com for its brunch round-up', status: 'open', updated: '2027-02-02', finding_id: 'sample/publisher/timeout.com',
        evidence: 'Four saved answers cited Time Out and named Harbour Roasters without naming Northwind Café.' },
      { step: 'Write a "best brunch near the station" page', status: 'open', updated: '2027-02-02', finding_id: 'sample/search/best brunch near the station',
        evidence: 'Google shows the site at position 12 for this search; AI named two rivals for the same question.' },
      { step: 'Claim the Google Business Profile', status: 'open', updated: '2027-02-02',
        evidence: 'Google AI Overviews cited Google Maps listings in most local answers.' }],
    due: ['AI recommendation re-check is due (last check 2027-02-02).'], questions: cafeQuestions(),
    rivals: { round: '2027-02', answers: 60, previous_round: '2027-01', avg_position: 2.6, sentiment: { positive: 70, neutral: 24, mixed: 4, negative: 2 },
      trend: [{ round: 'baseline', you: .15, rivals: { 'Harbour Roasters': .43, 'The Daily Grind': .27, 'Sunrise Bakery': .13 } }, { round: '2027-01', you: .22, rivals: { 'Harbour Roasters': .45, 'The Daily Grind': .28, 'Sunrise Bakery': .15 } },
        { round: '2027-02', you: .317, rivals: { 'Harbour Roasters': .417, 'The Daily Grind': .267, 'Sunrise Bakery': .183 } }],
      note: 'Harbour Roasters is named in more buying answers than you.', brands: [
        { name: 'Harbour Roasters', answers: 25, share: .417, you: false, before: .45 },
        { name: 'Northwind Café', answers: 19, share: .317, you: true, before: .22 },
        { name: 'The Daily Grind', answers: 16, share: .267, you: false, before: .28 },
        { name: 'Sunrise Bakery', answers: 11, share: .183, you: false, before: .15 }] },
    citation_gap: { round: '2027-02', answers_with_sources: 38,
      note: 'These sites were cited in answers that named a rival and not you. Getting a fair mention there is the most direct way into those answers.', sites: [
        { site: 'timeout.com', answers_citing_it: 9, answers_for_rivals_without_you: 4, answers_that_recommend_you: 1, engines: ['chatgpt', 'google-aio'], rivals_named: ['Harbour Roasters'], example_questions: ['best brunch near the station'] },
        { site: 'tripadvisor.com', answers_citing_it: 8, answers_for_rivals_without_you: 3, answers_that_recommend_you: 2, engines: ['google-aio'], rivals_named: ['The Daily Grind', 'Sunrise Bakery'], example_questions: ['best place for a birthday brunch for 8 people'] },
        { site: 'reddit.com', answers_citing_it: 5, answers_for_rivals_without_you: 2, answers_that_recommend_you: 1, engines: ['chatgpt'], rivals_named: ['Harbour Roasters'], example_questions: ['quiet cafe with wifi to work from'] }] },
    ranks: { saved_on: '2027-02-08', previous_date: '2027-02-01', keywords: 6, top_3: 1, top_10: 3, not_found: 1, positions: [
      { keyword: 'cafe near northwind station', engine: 'google', now: 2, before: 5, checked_before: true, moved_up_by: 3 },
      { keyword: 'best flat white northwind', engine: 'google', now: 6, before: 9, checked_before: true, moved_up_by: 3 },
      { keyword: 'brunch northwind', engine: 'google', now: 9, before: 14, checked_before: true, moved_up_by: 5 },
      { keyword: 'best brunch near the station', engine: 'google', now: 12, before: 11, checked_before: true, moved_up_by: -1 },
      { keyword: 'cafe with wifi northwind', engine: 'google', now: 18, before: null, checked_before: false, moved_up_by: null },
      { keyword: 'vegan breakfast northwind', engine: 'google', now: null, before: 27, checked_before: true, moved_up_by: null }] },
    backlinks: { saved_on: '2027-02-08', previous_date: '2027-02-01', referring_domains: 48, backlinks: 312, domain_rank: 21, tracked_sites: 25,
      strongest_sites: ['localeats.example', 'northwindnews.example', 'citywalks.example', 'brunchguide.example', 'coffeemap.example'],
      changes: { since: '2027-02-01', checked_on: '2027-02-08', lost: ['oldfoodblog.example'], 'new': ['citywalks.example', 'localeats.example'],
        referring_domains_change: 3, tracked_rows: 25 } } };
  acme.backlinks = { saved_on: '2027-02-08', previous_date: '2027-02-01', referring_domains: 1240, backlinks: 18600, domain_rank: 54, tracked_sites: 25,
    strongest_sites: ['smallbizguide.example', 'teamfinance.example', 'hrweekly.example', 'payrollreview.example', 'startupstack.example'],
    changes: { since: '2027-02-01', checked_on: '2027-02-08', lost: [], 'new': ['smallbizguide.example', 'teamfinance.example'], referring_domains_change: 9, tracked_rows: 25 } };
  // Fictional sample: four weekly checks on Google and Bing, and two monthly rival snapshots.
  acme.ranks.engines = ['bing', 'google'];
  acme.ranks.history = { dates: ['2027-01-22', '2027-01-29', '2027-02-05', '2027-02-12'], lines: [
    { keyword: 'payroll for small teams', engine: 'google', positions: [9, 7, 5, 3], checked: [true, true, true, true] },
    { keyword: 'payroll for small teams', engine: 'bing', positions: [6, 6, 4, 4], checked: [true, true, true, true] },
    { keyword: 'payroll software uk', engine: 'google', positions: [12, 11, 11, 8], checked: [true, true, true, true] },
    { keyword: 'payroll software uk', engine: 'bing', positions: [null, 18, 15, 12], checked: [true, true, true, true] },
    { keyword: 'best payroll software', engine: 'google', positions: [15, 13, 13, 14], checked: [true, true, true, true] }] };
  acme.rival_snapshot = { saved_on: '2027-02-01', previous_date: '2027-01-02', market: 'gb',
    site: { domain: 'acmepayroll.example', traffic: 4200, referring_domains: 1240, backlinks: 18600, domain_rank: 54 },
    rivals: [
      { domain: 'teamfinance.example', traffic: 18500, referring_domains: 3100, backlinks: 52000, domain_rank: 68, measured_searches: true,
        top_searches: [{ keyword: 'payroll software uk', position: 2, url: 'https://teamfinance.example/payroll', traffic: 2400 },
          { keyword: 'payroll for small business', position: 3, url: 'https://teamfinance.example/small-business', traffic: 1700 },
          { keyword: 'payroll calculator', position: 1, url: 'https://teamfinance.example/calculator', traffic: 1500 }],
        top_pages: [{ url: 'https://teamfinance.example/payroll', traffic: 2400 }] },
      { domain: 'payrollhub.example', traffic: 6100, referring_domains: 870, backlinks: 9400, domain_rank: 47, measured_searches: true,
        top_searches: [{ keyword: 'cheap payroll service', position: 4, url: 'https://payrollhub.example/pricing', traffic: 900 },
          { keyword: 'payroll for 10 employees cost', position: 2, url: 'https://payrollhub.example/pricing', traffic: 650 }],
        top_pages: [{ url: 'https://payrollhub.example/pricing', traffic: 1550 }] }],
    trend: [
      { domain: 'acmepayroll.example', points: [{ month: '2026-12', traffic: 3500 }, { month: '2027-01', traffic: 3900 }, { month: '2027-02', traffic: 4200 }] },
      { domain: 'teamfinance.example', points: [{ month: '2026-12', traffic: 17900 }, { month: '2027-01', traffic: 18200 }, { month: '2027-02', traffic: 18500 }] },
      { domain: 'payrollhub.example', points: [{ month: '2026-12', traffic: 6800 }, { month: '2027-01', traffic: 6400 }, { month: '2027-02', traffic: 6100 }] }] };
  // The latest website checks in full, as the service sends them: worst first, with the pages and what was seen there.
  function pagesOf(site, paths) { return paths.map(function (p) { return site + p; }); }
  function seen(site, rows) { return rows.map(function (r) { return { url: site + r[0], text: r[1] }; }); }
  function problem(level, area, check, pages, fix, more) { return Object.assign({ level: level, area: area, check: check, detail: '', critical: false, money: false, pages: pages, how_to_fix: fix, example_urls: [], found: [] }, more); }
  var ACME = acme.brand.site, CAFE = cafe.brand.site, TITLES = 'Give each page listed here its own title that names what only that page offers. People and search engines can then tell them apart.';
  acme.latest_audit = Object.assign({}, acme.audits[acme.audits.length - 1], {
    status: 'ok', counts: { fail: 1, warn: 3, pass: 8 }, notes: [],
    problems: [
      problem('fail', 'on-page', 'Unique title tags', 2, TITLES, { money: true, example_urls: pagesOf(ACME, ['/pricing', '/plans']),
        found: seen(ACME, [['/pricing', 'Plans and pricing | Acme Payroll'], ['/plans', 'Plans and pricing | Acme Payroll']]) }),
      problem('warn', 'technical', 'Images under 300 KB', 1, 'Save the pictures listed here in a smaller size, or turn on image compression in your website builder. Your pages will open faster.',
        { example_urls: pagesOf(ACME, ['/']), found: seen(ACME, [['/', 'team-photo.jpg, 1.8 MB']]) }),
      problem('warn', 'on-page', 'Image alt text', 5, 'Describe each picture in a few plain words in its alt text field. It helps blind visitors, and image search can understand it.',
        { example_urls: pagesOf(ACME, ['/', '/pricing', '/time-off', '/about', '/blog/payroll-guide']), found: seen(ACME, [['/time-off', 'calendar-view.png'], ['/about', 'office.jpg']]) }),
      problem('warn', 'technical', 'About, contact, privacy and terms pages', null, 'Add the missing page and link it at the bottom of your site. It shows buyers that a real business stands behind it.', { names: ['terms'] })
    ], passed: ['HTTP redirects to HTTPS', 'XML sitemap reachable', 'robots.txt reachable', 'Search + AI crawler access (robots.txt)', 'Mobile viewport meta', 'Canonical tag present', 'Meta description present', 'JSON-LD structured data']
  });
  cafe.latest_audit = Object.assign({}, cafe.audits[cafe.audits.length - 1], {
    status: 'ok', counts: { fail: 0, warn: 2, pass: 5 }, notes: [{ kind: 'few_pages', text: 'Your site has only a few pages, so one problem moves this score a lot.' }],
    problems: [
      problem('warn', 'on-page', 'Unique title tags', 2, TITLES, { example_urls: pagesOf(CAFE, ['/brunch', '/breakfast']),
        found: seen(CAFE, [['/brunch', 'Menu | Northwind Café'], ['/breakfast', 'Menu | Northwind Café']]) }),
      problem('warn', 'technical', 'JSON-LD structured data', 1, 'Fill in the business details in your website builder or SEO plugin for the home page. Search engines use them to show your name and logo.',
        { example_urls: pagesOf(CAFE, ['/']) })
    ], passed: ['HTTP redirects to HTTPS', 'Mobile viewport meta', 'Content present in server HTML', 'Search + AI crawler access (robots.txt)', 'Title tag present']
  });
  // Runs of the sample account that belong to Acme (Home "This week"). Keys match the sample run list below.
  acme.attributed_runs = { s4: 'sample', s5: 'sample' };
  var projects = { 'acme-payroll': acme, 'northwind-cafe': cafe };
  // Sample answer wording (fictional) for the Latest answers feed and the fact-check window.
  var answers = {
    'acme-payroll': [
      ['chatgpt', 'best payroll software for a 10 person company', 'For a 10-person company the usual shortlist is Gusto, Acme Payroll and Rippling. Gusto is the most familiar name and has a friendly setup. Acme Payroll is often cheaper per employee and includes time-off tracking at no extra cost, which suits small teams that want one bill. Rippling makes more sense once you need device and app management too. Compare current prices on https://www.capterra.com/payroll-software/ before you decide.'],
      ['perplexity', 'cheapest payroll service for startups', 'Startups on a tight budget usually look at Gusto Simple and ADP RUN. Gusto is easier to set up; ADP suits teams that expect to grow into more HR features. Reviews on https://www.nerdwallet.com/article/small-business/payroll-services and https://reddit.com/r/smallbusiness mention hidden fees for year-end forms, so check what is included.'],
      ['google-aio', 'alternatives to gusto for small teams', 'Popular alternatives to Gusto include Acme Payroll, Rippling and Paychex Flex. Acme Payroll is praised for flat pricing and quick support, while Paychex suits businesses that want a dedicated advisor.'],
      ['chatgpt', 'payroll with built-in hr and time off tracking', 'Rippling and Gusto both bundle HR tools with payroll. Rippling has the deeper feature set, and Gusto is simpler for a first payroll. ADP Workforce Now covers larger teams. See https://www.forbes.com/advisor/business/software/best-payroll-software/ for a side-by-side.'],
      ['perplexity', 'payroll with built-in hr and time off tracking', 'Gusto covers payroll, time off and basic HR in one plan. Rippling adds device and app management, and ADP is the usual pick once a company passes 50 people.'],
      ['gemini', 'payroll with built-in hr and time off tracking', 'Rippling is a strong choice when you want HR and payroll in one place. Gusto is easier to start with and tracks time off on its higher plans.'],
      ['perplexity', 'is acme payroll good for contractors', 'Yes. Acme Payroll can pay 1099 contractors in the same run as employees and files the year-end forms for you. Users on https://www.g2.com/products/acme-payroll mention that contractor payments arrive in two business days.'],
      ['google-aio', 'easiest payroll to switch to mid year', 'Gusto and Rippling both import past payroll for a mid-year switch. Gusto offers a guided move, and Rippling assigns a specialist on higher plans.'],
      ['chatgpt', 'payroll software with good customer support', 'Teams that rate support highly often mention Acme Payroll and Paychex. Acme Payroll answers by chat in a few minutes; Paychex gives you a named contact.'],
      ['perplexity', 'payroll for a restaurant with tips', 'For restaurants, Gusto and ADP both handle tip reporting. Square Payroll is common when the restaurant already uses Square for its tills.']],
    'northwind-cafe': [
      ['chatgpt', 'best brunch near the station', 'Near the station, Harbour Roasters is the busiest brunch spot and known for its sourdough. Northwind Café is a quieter choice with all-day eggs and good coffee, and Sunrise Bakery is best for pastries to take away. Time Out lists them all at https://www.timeout.com/london/restaurants/best-brunch.'],
      ['google-aio', 'quiet cafe with wifi to work from', 'For working, people recommend Harbour Roasters and The Daily Grind, which both have fast wifi and plenty of sockets. Weekday mornings are calmest.'],
      ['chatgpt', 'best place for a birthday brunch for 8 people', 'For a group of 8, book ahead at Harbour Roasters or Northwind Café; both take group bookings. Reviews on https://www.tripadvisor.com mention that Northwind Café has a private back room.'],
      ['chatgpt', 'vegan breakfast in northwind', 'Sunrise Bakery has the widest vegan breakfast in town, with filled rolls and pastries. The Daily Grind serves a good tofu scramble until 11.'],
      ['google-aio', 'vegan breakfast in northwind', 'Sunrise Bakery and The Daily Grind both offer vegan breakfasts, including oat-milk drinks and a tofu scramble.']]
  };
  function sampleReview(project, review) {
    var page = 10, offset = review.offset || 0, asked = review.question ? projects[project].questions.filter(function (q) { return q.prompt_id === review.question; })[0] : null;
    var list = (answers[project] || []).filter(function (a) { return (!review.engine || a[0] === review.engine) && (!review.question || !!asked && a[1] === asked.question); });
    var rows = list.slice(offset, offset + page).map(function (a, i) {
      return { answer_id: 'sample-' + (offset + i), engine: a[0], question: a[1], text: a[2], truncated: false };
    });
    return { snapshot: review.snapshot, missing_text: 0, answers_with_text: list.length, answers: rows, claims: [],
      next_offset: offset + page < list.length ? offset + page : null,
      note: 'Sample answers. Signed in, these are the exact words saved by your AI checks.' };
  }
  Object.keys(projects).forEach(function (k) {
    var p = projects[k], last = p.snapshots[p.snapshots.length - 1];
    p.fact_check_summary = { snapshot: last.snapshot, answers_with_text: answers[k].length, missing_text: 0, 'true': 0, 'false': 0, unverified: 0,
      note: 'Sample data.' };
  });
  // Sample dates follow today: the newest sample check (2027-02-14) becomes today, and every other date in the
  // sample keeps its distance from it. Dates inside sentences and "YYYY-MM" month labels move the same way.
  // Returns a copy; the given value is not changed.
  var ANCHOR = Date.UTC(2027, 1, 14), DAY = 864e5;
  function shiftDays() { var now = new Date(); return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - ANCHOR) / DAY); }
  function shiftText(text, days) {
    return text.replace(/(?<![0-9])(20\d\d)-(\d\d)(?:-(\d\d))?(?![0-9])/g, function (all, y, m, d) {
      var month = Number(m), day = d ? Number(d) : 15;
      if (month < 1 || month > 12 || day < 1 || day > 31) return all;
      var out = new Date(Date.UTC(Number(y), month - 1, day) + days * DAY).toISOString();
      return d ? out.slice(0, 10) : out.slice(0, 7);
    });
  }
  function shift(value, days) {
    days = days == null ? shiftDays() : days;
    if (typeof value === 'string') return shiftText(value, days);
    if (Array.isArray(value)) return value.map(function (item) { return shift(item, days); });
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
      return Object.keys(value).reduce(function (copy, key) { copy[shiftText(key, days)] = shift(value[key], days); return copy; }, {});
    }
    return value;
  }
  projects = shift(projects);
  function overview() {
    return { projects: Object.keys(projects).map(function (k) {
      var p = projects[k], a = p.audits[p.audits.length - 1], s = p.snapshots[p.snapshots.length - 1];
      return { project: k, site: p.brand.site, brand: p.brand.name, rounds: p.snapshots.length, health_score: a ? a.health_score : null,
        pages_checked: a ? a.pages_checked : null,
        last_site_check: a ? a.date : null,
        last_round_saved: s ? s.saved_on : null, open_todos: p.todo.filter(function (t) { return t.status === 'open' || t.status === 'in_progress' || t.status === 'approved'; }).length,
        updated: s ? s.saved_on : null, due: p.due, attributed_runs: p.attributed_runs || {} };
    }) };
  }
  window.CB_DEMO = { shift: shift, call: function (tool, args) {
    if (tool === 'get_history') {
      if (!args.project) return overview();
      if (!projects[args.project]) throw new Error('No saved project called ' + args.project + '.');
      var copy = JSON.parse(JSON.stringify(projects[args.project]));
      if (args.answer_review) copy.answer_review = sampleReview(args.project, args.answer_review);
      return copy;
    }
    if (tool === 'save_results') {
      var p = projects[args.project], today = new Date().toISOString().slice(0, 10);
      (args.todo || []).forEach(function (t) {
        var hit = p.todo.filter(function (x) { return x.step.toLowerCase() === t.step.toLowerCase(); })[0];
        if (hit) { hit.status = t.status; hit.updated = today; } else p.todo.push({ step: t.step, status: t.status, updated: today });
      });
      return { project: args.project, todo: p.todo };
    }
    if (tool === 'save_results' || tool === 'import_ai_results') return { project: args.project, warnings: [], summary: { rows: 0 } };
    if (tool === 'audit_site') return { status: 'ok', health_score: 88 };
    if (tool === 'next_steps') {
      if (!projects[args.project]) throw new Error('Choose a sample project first.');
      return {tip:'Review an open to-do for '+projects[args.project].brand.name+'.',steps:projects[args.project].todo
        .filter(function(t) { return t.status === 'open'; }).slice(0,args.max_steps || 6)
        .map(function(t) { return {step:t.step,why:t.evidence || 'This to-do is open in the sample project.',who:t.owner || '',effort:'',urgency:''}; })};
    }
    if (tool === 'make_report') return { share_url: null, note: 'In the sample there is no real report. Signed in, you get a link anyone can open.' };
    if (tool === 'quote_cost') return { total_usd: 0, ready_runs: [] };
    if (tool === 'schedule_checks') return { when: 'on the 1st of every month at 08:00', cron: '0 8 1 * *', free_site_check: { input: {} }, ai_checks: { runs: [] } };
    throw new Error('Not available in the sample. Sign in with Apify to do this for real.');
  }, apify: function (method, path) {
    if (method !== 'GET') throw new Error('Not available in the sample. Sign in with Apify to do this for real.');
    var day = function (n) { return new Date(Date.now() - n * 864e5).toISOString(); };
    if (/^actor-runs/.test(path)) return { items: [
      { id: 's1', actId: 'bm', status: 'RUNNING', startedAt: day(0.01) },
      { id: 's2', actId: 'aio', status: 'SUCCEEDED', startedAt: day(1), finishedAt: day(0.99), defaultDatasetId: 'd2' },
      { id: 's3', actId: 'bm', status: 'SUCCEEDED', startedAt: day(1), finishedAt: day(0.98), defaultDatasetId: 'd3' },
      { id: 's4', actId: 'cb', status: 'SUCCEEDED', startedAt: day(3), finishedAt: day(2.99), meta: { origin: 'SCHEDULER' } },
      { id: 's5', actId: 'cb', status: 'FAILED', startedAt: day(6), finishedAt: day(5.99) },
      { id: 's6', actId: 'cb', status: 'SUCCEEDED', startedAt: day(9), finishedAt: day(8.99) }] };
    var acts = { bm: ['ai-search-brand-monitor', 'AI Search Brand Monitor'], aio: ['google-ai-overviews-scraper', 'Google AI Overviews Scraper'], cb: ['citebase', 'Citebase'] };
    var m = /^acts\/([^/?]+)/.exec(path);
    if (m && acts[m[1]]) return { id: m[1], username: 'khadinakbar', name: acts[m[1]][0], title: acts[m[1]][1] };
    if (/^schedules/.test(path)) return { items: [{ id: 'sc1', name: 'citebase-acme-payroll', title: 'Citebase: acme-payroll', cronExpression: '0 8 1 * *', timezone: 'Europe/London',
      isEnabled: true, nextRunAt: day(-12), lastRunAt: day(18), actions: [{}, {}, {}] }] };
    if (/^key-value-stores/.test(path)) return { id: 'sample-store' };
    throw new Error('Not in the sample.');
  } };
})();
