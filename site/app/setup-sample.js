/* A made-up bakery for the practice setup in the sample dashboard, and the business facts of the two sample projects.
   Nothing here is read from a real website or saved. Same shape as the service's audit_site answer. */
(function () {
  'use strict';
  var CB = window.CB, HOME = 'https://maplelane.example/';
  var HOME_MS = 1400, SITE_MS = 4200;

  function offer(name, type, price, detail, page) { return { name: name, type: type, detail: detail, price: price, url: HOME + page, source: 'page' }; }
  function ask(prompt, topic, type) { return { prompt: prompt, type: type || 'consideration', topic: topic }; }
  var OFFERS = [offer('Sourdough loaf', 'product', '£4.20', 'Baked every morning', 'bread'), offer('Seeded rye loaf', 'product', '£4.80', '', 'bread'),
    offer('Celebration cakes', 'product', 'From £38', 'Two days’ notice', 'cakes'), offer('Wedding cakes', 'service', 'From £280', 'Tasting included', 'weddings'),
    offer('Office breakfast delivery', 'service', '£6.50 a person', 'Weekdays in central Leeds', 'offices'), offer('Saturday bread class', 'service', '£55', '', 'classes')];
  var BUSINESS = { host: 'maplelane.example', site: 'https://maplelane.example', name: 'Maple Lane Bakery', name_source: 'schema', other_names: ['Maple Lane'], icon: '',
    summary: 'Neighbourhood bakery in Leeds for daily bread, wedding cakes and office breakfasts.', summary_url: HOME, kind: 'local', offers: OFFERS,
    audiences: [{ name: 'Couples planning a wedding', url: HOME + 'weddings' }, { name: 'Offices in Leeds', url: HOME + 'offices' }], places: [{ name: 'Leeds', url: HOME + 'contact' }],
    country: { code: 'gb', name: 'United Kingdom', why: 'From the address on the contact page' }, language: { code: 'en', name: 'English', why: '' },
    rivals: [{ name: 'Crumb and Co', url: 'https://crumbandco.example/', why: 'Named on the page “Why couples pick us”' }, { name: 'Oven Street Bakehouse', url: '', why: 'Named in a blog post' }],
    profiles: [], topics: ['sourdough bread', 'wedding cakes', 'office breakfast'],
    questions: [ask('Where can I buy the best sourdough bread in Leeds?', 'sourdough bread'), ask('Which bakery in Leeds has the best reviews?', 'sourdough bread'), ask('Who makes the best wedding cakes in Leeds?', 'wedding cakes'),
      ask('How do I choose a wedding cake maker?', 'wedding cakes', 'awareness'), ask('How much does a wedding cake cost in the United Kingdom?', 'wedding cakes'), ask('Who delivers breakfast to offices in Leeds?', 'office breakfast')],
    missing: [], pages: [HOME, HOME + 'weddings'] };
  // pages: how many it concerns, null for the whole site. rows: [page, what was found there].
  function problem(level, area, check, pages, fix, rows, more) {
    return Object.assign({ level: level, area: area, check: check, detail: '', critical: false, money: false, pages: pages, how_to_fix: fix, example_urls: rows.map(function (r) { return HOME + r[0]; }),
      found: rows.filter(function (r) { return r[1]; }).map(function (r) { return { url: HOME + r[0], text: r[1] }; }) }, more);
  }
  var AUDIT = { site: 'https://maplelane.example', headline: '', status: 'ok', pages_checked: 12, health_score: 72, score_version: 2, subscores: { technical: 84, 'on-page': 61, 'ai-search': 70 }, counts: { fail: 2, warn: 4, pass: 21 },
    notes: [{ kind: 'few_pages', text: 'Citebase found 12 pages, so this covers your whole site.' }],
    problems: [problem('fail', 'ai-search', 'Pages blocked for Google or AI search bots', 1, 'Remove the block for this page in your robots settings.', [['menu', 'Closed to ChatGPT and Perplexity']]),
      problem('fail', 'on-page', 'Title tag present', 2, 'Give each page its own title, such as “Wedding cakes in Leeds”.', [['weddings', 'No title'], ['offices', 'No title']]),
      problem('warn', 'on-page', 'Image alt text', 4, 'Describe each picture in a few plain words. It helps blind visitors, and image search can understand it.', [['cakes', 'three-tier-cake.jpg'], ['bread', 'seeded-rye.jpg'], ['', 'shop-front.jpg'], ['classes', '']]),
      problem('warn', 'technical', 'Images under 300 KB', 1, 'Save the picture in a smaller size. Your home page then opens faster on a phone.', [['', 'shop-front.jpg, 2.4 MB']]),
      problem('warn', 'on-page', 'Unique meta descriptions', 3, 'Write one line for each page that says what is on it.', [['classes', 'Neighbourhood bakery in Leeds.'], ['cakes', 'Neighbourhood bakery in Leeds.'], ['bread', 'Neighbourhood bakery in Leeds.']]),
      problem('warn', 'technical', 'About, contact, privacy and terms pages', null, 'Add the missing pages and link them at the bottom of your site.', [], { names: ['privacy', 'terms'] })],
    passed: [], limits: '', key_pages: [], saved: null, next: '', business: BUSINESS };

  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function read(pages) {
    var home = pages === 1, answer = copy(AUDIT);
    if (home) { answer.pages_checked = 1; answer.business.offers = answer.business.offers.slice(0, 3); answer.business.questions = []; }
    return new Promise(function (resolve) { setTimeout(function () { resolve(answer); }, home ? HOME_MS : SITE_MS); });
  }
  // What a first AI check looks like, from the first sample project.
  async function result() {
    var first = ((await CB.history()).projects || [])[0];
    var data = first && await CB.history(first.project), model = data && CB.firstResult ? CB.firstResult.model(data) : null;
    return model ? { project: first.project, model: model, name: (data.brand || {}).name } : null;
  }

  // Settings › Project setup of the sample projects. They are read-only, like the rest of the sample.
  function plan(name, price, detail) { return { name: name, type: 'plan', detail: detail, price: price, url: '', source: 'page' }; }
  var SAVED = {
    'acme-payroll': { name: 'Acme Payroll', other_names: ['Acme'], summary: 'Payroll, HR and time-off software for small teams.', kind: 'software',
      offers: [plan('Starter', 'USD 29 a month', 'Up to 10 people'), plan('Team', 'USD 79 a month', 'Up to 50 people'), { name: 'Payroll setup', type: 'service', detail: 'Done with you in one call', price: 'USD 199', url: '', source: 'page' }],
      audiences: [{ name: 'Small businesses' }, { name: 'Accountants' }], places: [], country: { code: 'us' }, language: { code: 'en' } },
    'northwind-cafe': { name: 'Northwind Cafe', other_names: ['Northwind'], summary: 'Neighbourhood café serving brunch and coffee by the station.', kind: 'local',
      offers: [{ name: 'Weekend brunch', type: 'product', detail: 'Until 3 pm', price: 'From £9', url: '', source: 'page' }, { name: 'Office coffee orders', type: 'service', detail: '', price: '', url: '', source: 'page' }],
      audiences: [{ name: 'Commuters' }, { name: 'Families' }], places: [{ name: 'Leeds' }], country: { code: 'gb' }, language: { code: 'en' } }
  };
  function facts(project) { return { business: SAVED[project] ? copy(SAVED[project]) : null, revision: SAVED[project] ? 1 : 0, read_on: null, edited: [] }; }

  CB.setupSample = { address: HOME, read: read, result: result, facts: facts };
})();
