'use strict';
// The setup report opens with the verdict (setup-report-model.js, setup-report.js): the score, one sentence and the three
// fixes that matter most. Everything else waits in closed rows, and a row opens by itself only when it needs the person.
// What is corrected inside a row is saved exactly as before. The page here is the small one of tests/browser/_dom.cjs.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h, clear} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app'), read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

/* ---------- what the small page needs on top: finding parts by tag, class, id or attribute ---------- */
function matches(node, compound) {
  const tag = (/^[a-z0-9]+/i.exec(compound) || [''])[0], id = (/#([\w-]+)/.exec(compound) || [])[1];
  const classes = [...compound.matchAll(/\.([\w-]+)/g)].map(m => m[1]), attrs = [...compound.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)];
  return node.tag !== '#text' && (!tag || node.tag === tag) && (!id || node.attrs.id === id) && classes.every(c => node.classList.contains(c)) &&
    attrs.every(([, name, value]) => name in node.attrs && (value === undefined || node.attrs[name] === value));
}
function inside(node, steps) {
  if (!matches(node, steps[steps.length - 1])) return false;
  let at = node.parentNode;
  for (let i = steps.length - 2; i >= 0; i--) {
    while (at && !matches(at, steps[i])) at = at.parentNode;
    if (!at) return false;
    at = at.parentNode;
  }
  return true;
}
function find(root, selector) {
  const ways = selector.split(',').map(s => s.match(/(?:\[[^\]]*\]|[^\s>[\]])+/g));   // a space inside [name="a b"] is part of the name
  return all(root).slice(1).filter(node => ways.some(steps => inside(node, steps)));
}
Object.assign(El.prototype, {
  querySelectorAll(selector) { return find(this, selector); },
  querySelector(selector) { return find(this, selector)[0] || null; },
  closest(selector) { let at = this; while (at && !matches(at, selector)) at = at.parentNode; return at || null; },
  contains(node) { return all(this).includes(node); },
  scrollIntoView() {}, select() {}
});
Object.defineProperty(El.prototype, 'elements', {get() { return all(this).filter(n => ['input', 'select', 'textarea'].includes(n.tag)); }});
Object.defineProperty(El.prototype, 'isConnected', {get() { return true; }});
Object.defineProperty(El.prototype, 'style', {get() { return this._style || (this._style = {setProperty() {}}); }});
const press = node => node.fire('click');
const send = (node, type) => Promise.all((node.listeners[type] || []).map(run => run({target: node, preventDefault() {}, stopPropagation() {}})));

/* ---------- the dashboard's own files ---------- */
function load() {
  const CB = {h, clear, icon: name => h('i', {'data-icon': name}), journey: {badge: name => h('span', {class: 'jr-badge', text: name.slice(0, 2)})},
    pagesRead: n => n + ' pages read', aiReading: {note: text => [text]},
    siteReport: {pages: p => p.rows.length ? h('div', {class: 'sf-pages'}) : null, notes: list => list.length ? h('div', {class: 'sf-notes'}, list.map(n => h('p', {text: n.text}))) : null}};
  // The practice bakery answers after a pause, as a real website does. Here it answers at once.
  const window = {CB}, context = vm.createContext({window, URL, Intl, Set, Map, setTimeout: run => setImmediate(run), document: {activeElement: null}, matchMedia: () => ({matches: true})});
  for (const file of ['business-model.js', 'question-drafts.js', 'audit-words.js', 'site-findings.js', 'host-name.js', 'setup-report-model.js', 'setup-sample.js', 'business-card.js', 'setup-report.js']) {
    vm.runInContext(read(file), context, {filename: file});
  }
  return CB;
}
const CB = load(), S = CB.setupModel;
// The practice bakery, as the full read of it answers.
async function bakery(change) {
  const answer = plain(await CB.setupSample.read(S.FULL_PAGES));
  if (change) change(answer);
  return S.withRead(S.start(CB.setupSample.address), S.reading(null, answer));
}
const problem = (level, check, more) => ({level, area: 'on-page', check, detail: '', critical: false, pages: 1, how_to_fix: 'Do this.', example_urls: [], found: [], ...more});

/* ---------- the verdict, as plain data ---------- */
test('the verdict is the score, one sentence built from the check\'s own numbers, and at most three fixes', async () => {
  const v = S.verdict(await bakery());
  assert.deepEqual([v.score, v.tone], [72, 'warn']);
  assert.equal(v.sentence, 'Citebase read 12 pages and found 2 things to fix first and 4 to fix soon.');
  assert.deepEqual(plain(v.fixes.map(f => [f.title, f.when])), [['Key pages are closed to Google or AI tools', 'Fix first'], ['Some pages have no title', 'Fix first'], ['Some pictures have no description', 'Fix soon']]);
  assert.ok(v.fixes.every(f => f.fix), 'each one says how to fix it');
});

test('the sentence only says what was counted: nothing to fix, nothing urgent, or what to fix now', async () => {
  const said = async change => S.verdict(await bakery(change)).sentence;
  assert.equal(await said(a => { a.problems = []; a.counts = {fail: 0, warn: 0}; }), 'Citebase read 12 pages and found nothing to fix.');
  assert.equal(await said(a => { a.problems = a.problems.slice(2); a.counts = {fail: 0, warn: 4}; }), 'Citebase read 12 pages and found nothing urgent, only 4 things to fix soon.');
  assert.equal(await said(a => { a.problems = [problem('fail', 'Most pages do not open', {critical: true}), problem('fail', 'Title tag present'), problem('warn', 'Image alt text')]; a.counts = {fail: 2, warn: 1}; }),
    'Citebase read 12 pages and found 1 thing to fix now, 1 to fix first and 1 to fix soon.');
  assert.equal(await said(a => { a.pages_checked = 1; a.problems = [problem('fail', 'Title tag present')]; a.counts = {fail: 1, warn: 0}; }), 'Citebase read 1 page and found 1 thing to fix first.');
  const home = S.withRead(S.start(CB.setupSample.address), S.reading(plain(await CB.setupSample.read(1)), null));
  assert.match(S.verdict(home).sentence, /^Citebase read your home page and found /);
});

test('a website that was not read has no score, no sentence and no fixes', () => {
  const v = S.verdict(S.edit(S.start('https://oat.example/'), 'name', 'Oat'));
  assert.deepEqual(plain(v), {score: null, tone: '', sentence: '', fixes: []});
});

/* ---------- the rows, as plain data ---------- */
test('five rows, each with a count, and all closed when the read found something for each', async () => {
  const rows = S.rows(await bakery());
  assert.deepEqual(plain(rows.map(r => [r.id, r.title, r.count, r.open])), [['offers', 'What you sell', '6', false], ['business', 'Your business', '8 of 8 filled in', false],
    ['fixes', 'All fixes', '6', false], ['rivals', 'Competitors', '0 of 2 ticked', false], ['questions', 'Buying questions', '6 of 6 ticked', false]]);
});

test('a row opens by itself when nothing was found for it', async () => {
  const open = async change => plain(S.rows(await bakery(change)).filter(r => r.open).map(r => r.id));
  assert.deepEqual(await open(a => { a.business.offers = []; }), ['offers']);
  assert.deepEqual(await open(a => { a.business.rivals = []; }), ['rivals']);
  assert.deepEqual(await open(a => { a.business.questions = []; }), ['questions']);
  assert.deepEqual(plain(S.rows(await bakery(a => { a.business.rivals = []; })).find(r => r.id === 'rivals').count), '0');
});

test('a row opens by itself when the report is unsure: a guessed name, no country, or a question that names the business', async () => {
  const open = draft => plain(S.rows(draft).filter(r => r.open).map(r => r.id));
  assert.deepEqual(open(await bakery(a => { a.business.name = ''; })), ['business'], 'the name is a guess from the address');
  assert.deepEqual(open(await bakery(a => { a.business.country = null; })), ['business']);
  assert.deepEqual(open(await bakery(a => { a.business.language = null; })), ['business']);
  assert.deepEqual(open(S.addQuestions(await bakery(), ['Is Maple Lane Bakery any good?'])), ['questions']);
  const fixed = S.edit(await bakery(a => { a.business.country = null; }), 'country', {code: 'gb', name: 'United Kingdom', why: ''});
  assert.deepEqual(open(fixed), [], 'answered: nothing is asked any more');
});

test('a website that was not read: no fixes row, and the business row is open to be filled in', () => {
  const rows = S.rows(S.edit(S.start('https://oat.example/'), 'name', 'Oat'));
  assert.deepEqual(plain(rows.map(r => [r.id, r.open])), [['offers', true], ['business', true], ['rivals', true], ['questions', true]]);
});

test('a service that sends no business facts has no row for what you sell', async () => {
  const rows = S.rows(await bakery(a => { delete a.business; }));
  assert.deepEqual(plain(rows.map(r => r.id)), ['business', 'fixes', 'rivals', 'questions']);
  assert.equal(rows[0].open, true);
  assert.equal(rows[0].count, '1 of 3 filled in');
});

/* ---------- the page ---------- */
function mount(draft, over) {
  const state = {draft, changes: 0};
  const report = CB.setupReport.mount(Object.assign({said: '', again: null, draft: () => state.draft, change: next => { state.draft = next; state.changes += 1; }}, over));
  const rows = () => find(report.el, '.su-row').map(row => {
    const button = find(row, 'button.su-row-btn')[0], region = find(row, '[role="region"]')[0];
    return {row, button, region, title: find(button, '.su-row-title')[0].textContent, count: find(button, '.su-row-count')[0].textContent, open: button.attrs['aria-expanded'] === 'true'};
  });
  return {report, state, rows, row: title => rows().find(r => r.title === title)};
}

test('the report opens with the verdict: name, address, one line, score, one sentence, three fixes', async () => {
  const {report} = mount(await bakery()), order = all(report.el).filter(n => n.attrs.class).map(n => n.attrs.class.split(' ')[0]);
  const at = name => order.indexOf(name);
  assert.ok(at('su-id') < at('su-summary') && at('su-summary') < at('su-verdict') && at('su-verdict') < at('su-top') && at('su-top') < at('su-rows'), order.join(' '));
  assert.equal(find(report.el, 'h2')[0].textContent, 'Maple Lane Bakery');
  assert.equal(find(report.el, 'a.su-host')[0].textContent, 'maplelane.example');
  assert.equal(find(report.el, '.su-big')[0].textContent, '72/100');
  assert.equal(find(report.el, '.su-stand')[0].textContent, 'Citebase read 12 pages and found 2 things to fix first and 4 to fix soon.');
  const fixes = find(report.el, '.su-top li');
  assert.equal(fixes.length, 3);
  assert.match(fixes[0].textContent, /^Key pages are closed to Google or AI tools.*How to fix it: Remove the block/);
  assert.deepEqual(find(report.el, '.su-top a, .su-top button, .su-top details'), [], 'the three fixes are read, not operated');
  assert.deepEqual(find(report.el, 'nav'), [], 'the side menu is gone');
});

test('every row is a real button with its region, closed until it is pressed', async () => {
  const {rows, row} = mount(await bakery());
  assert.deepEqual(rows().map(r => r.title), ['What you sell', 'Your business', 'All fixes', 'Competitors', 'Buying questions']);
  for (const r of rows()) {
    assert.deepEqual([r.button.tag, r.button.attrs.type, r.button.parentNode.tag, r.button.attrs['aria-expanded']], ['button', 'button', 'h3', 'false'], r.title);
    assert.equal(r.button.attrs['aria-controls'], r.region.attrs.id);
    assert.equal(find(r.row, '#' + r.region.attrs['aria-labelledby'])[0].textContent, r.title, 'the region is named by the title alone');
    assert.equal(r.region.hidden, true);
    assert.equal(r.button.attrs['aria-label'], r.title + ': ' + r.count, 'read out as "Competitors: 0 of 2 ticked"');
  }
  assert.deepEqual(find(rows()[0].button, '.sr-only'), [], 'the name carries the colon, no hidden mark beside it');
  await press(row('Competitors').button);
  assert.deepEqual([row('Competitors').open, row('Competitors').region.hidden, row('What you sell').open], [true, false, false]);
  await press(row('Competitors').button);
  assert.deepEqual([row('Competitors').open, row('Competitors').region.hidden], [false, true]);
});

test('a row that needs the person is open from the start', async () => {
  const {row} = mount(await bakery(a => { a.business.rivals = []; }));
  assert.deepEqual([row('Competitors').open, row('Competitors').region.hidden, row('Buying questions').open], [true, false, false]);
  assert.match(row('Competitors').region.textContent, /No competitors were found on your site/);
});

test('a fact corrected inside a row that started closed is saved as the person\'s own words', async () => {
  const {report, state, row} = mount(await bakery()), about = row('Your business');
  assert.equal(about.open, false);
  await press(about.button);
  await press(find(about.region, 'button[aria-label="Edit in one line"]')[0]);
  const form = find(about.region, 'form')[0], field = find(form, 'textarea')[0];
  field.value = 'Bread, cakes and breakfasts for Leeds.';
  await send(form, 'submit');
  assert.equal(S.view(state.draft).summary, 'Bread, cakes and breakfasts for Leeds.');
  assert.equal(find(report.el, '.su-summary')[0].textContent, 'Bread, cakes and breakfasts for Leeds.', 'the verdict shows the new line at once');
  const parts = plain(S.businessParts(state.draft));
  assert.equal(parts.find(p => p.source === 'person').business.summary, 'Bread, cakes and breakfasts for Leeds.');
  assert.equal(parts.find(p => p.source === 'site').business.summary, undefined);
});

// A note of the site check ("this covers your whole site", "robots.txt could not be read") is not a thing to fix: it
// says how far the verdict reaches, so it stands with the verdict, in the open.
test('the notes of the site check stand under the verdict sentence, not inside a closed row', async () => {
  const {report, row} = mount(await bakery());
  const said = find(report.el, '.su-verdict .su-said')[0];
  assert.deepEqual(said.children.map(n => n.attrs.class), ['su-stand', 'sf-notes']);
  assert.equal(find(said, '.sf-notes')[0].textContent, 'Citebase found 12 pages, so this covers your whole site.');
  assert.deepEqual(find(row('All fixes').region, '.sf-notes'), []);
  assert.equal(find(row('All fixes').region, '.su-bars').length, 1, 'the scores by area stay in the row');
  const none = mount(await bakery(a => { a.notes = []; }));
  assert.deepEqual(find(none.report.el, '.sf-notes'), []);
  assert.deepEqual(find(none.report.el, '.su-said')[0].children.map(n => n.attrs.class), ['su-stand']);
});

test('no part of the report file is longer than fifty lines', () => {
  const lines = read('setup-report.js').split('\n'), long = [];
  let name = null, from = 0;
  lines.forEach((line, n) => {
    const start = /^  function (\w+)\(/.exec(line);
    if (start && !/\}\s*$/.test(line)) { name = start[1]; from = n; }
    if (name && line === '  }') { if (n - from + 1 > 50) long.push(name + ': ' + (n - from + 1)); name = null; }
  });
  assert.deepEqual(long, []);
});

test('a tick inside a closed row changes its count and what is saved', async () => {
  const {state, row} = mount(await bakery());
  await press(row('Competitors').button);
  const box = find(row('Competitors').region, 'input[type="checkbox"]')[0];
  box.checked = true;
  await send(box, 'change');
  assert.equal(row('Competitors').count, '1 of 2 ticked');
  assert.equal(row('Competitors').button.attrs['aria-label'], 'Competitors: 1 of 2 ticked', 'the name follows the count');
  assert.deepEqual(plain(S.saveArgs(state.draft, 'maple', true).brand.competitors), ['Crumb and Co']);
  const asked = find(row('Buying questions').region, 'input[type="checkbox"]')[0];
  asked.checked = false;
  await send(asked, 'change');
  assert.equal(row('Buying questions').count, '5 of 6 ticked');
  assert.equal(S.saveArgs(state.draft, 'maple', true).panel.length, 5);
});

test('a move to a section opens its row, also the move that asks for a name', async () => {
  const {report, row} = mount(await bakery());
  report.go('questions');
  assert.deepEqual([row('Buying questions').open, row('Buying questions').region.hidden], [true, false]);
  report.go('business'); report.openFact('name');
  assert.equal(row('Your business').open, true);
  assert.equal(find(row('Your business').region, 'form[aria-label="Edit name"]').length, 1);
});

test('words typed in a row and not added yet go in with the save, also when the row was closed again', async () => {
  const {report, state, row} = mount(await bakery());
  await press(row('Competitors').button);
  find(row('Competitors').region, 'input[aria-label="Add a competitor"]')[0].value = 'Flour Yard';
  await press(row('Competitors').button);
  assert.equal(report.commit(), true);
  assert.deepEqual(plain(S.pickedRivals(state.draft).map(r => r.name)), ['Flour Yard']);
  await press(row('Buying questions').button); await press(row('Buying questions').button);
  find(row('Buying questions').region, 'input[aria-label="Add a question"]')[0].value = 'tiny';
  assert.equal(report.commit(), false);
  assert.equal(row('Buying questions').open, true, 'the row with the field that cannot be added is opened');
});

test('all fixes, with the scores by area, wait in their row', async () => {
  const {row} = mount(await bakery()), fixes = row('All fixes');
  assert.equal(find(fixes.region, '.su-problem').length, 5);
  assert.equal(find(fixes.region, '.su-bar').length, 3);
  assert.doesNotMatch(fixes.region.textContent, /this covers your whole site/, 'that note stands with the verdict');
});

test('a website that was not read says so, shows no score and opens the rows to fill in', () => {
  const {report, rows} = mount(S.edit(S.start('https://oat.example/'), 'name', 'Oat'));
  assert.deepEqual(find(report.el, '.su-verdict, .su-top'), []);
  assert.match(find(report.el, '.su-notice')[0].textContent, /Citebase has not read this website/);
  assert.deepEqual(rows().map(r => [r.title, r.open]), [['What you sell', true], ['Your business', true], ['Competitors', true], ['Buying questions', true]]);
});

/* ---------- the first screen and the bar at the bottom ---------- */
// can: what the service says about the AI reading, or a promise of it. kept: what this browser kept of an earlier setup.
function addressScreen(can, opts = {}) {
  const sent = [], first = load();
  Object.assign(first, {flows: {projectWebsite: text => new URL('https://' + text)}, waitNote: () => h('p', {}), setupDraft: {read: async () => opts.kept || null, drop() {}}});
  // The line asks without a time limit. The limit of four seconds belongs to the read alone (setup-flow.js).
  first.aiReading.offered = () => Promise.resolve(can);
  first.aiReading.ready = () => { throw new Error('the line must not use the answer with a time limit'); };
  vm.runInContext(read('setup-screens.js'), vm.createContext({window: {CB: first}, URL, Set}), {filename: 'setup-screens.js'});
  const screen = first.setupScreens.address('', {practice: false, withAi: opts.withAi !== false, active: () => true, projects: async () => [], read: (...args) => sent.push(args), resume() {}, openSaved() {}});
  const line = () => find(screen.el, '.su-ai')[0], toggle = () => find(line(), 'button')[0];
  const audit = async address => { find(screen.el, 'input')[0].value = address; await screen.send(); return plain(sent[sent.length - 1]); };
  return {screen, line, toggle, audit, S: first.setupModel};
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('the address screen is one field and one button, with one line under it that says AI reads along', async () => {
  const {screen, line, toggle, audit} = addressScreen(true);
  await tick();
  assert.deepEqual(find(screen.el, 'input').map(n => n.attrs.type), ['text'], 'no tick box');
  assert.deepEqual(find(screen.el, 'button').map(n => n.textContent), ['Audit my website', 'Turn off'], 'the line stands under the button');
  assert.deepEqual([line().tag, line().hidden, line().textContent], ['p', false, 'Citebase uses AI to read what you sell. Turn off']);
  assert.deepEqual([toggle().tag, toggle().attrs.type, toggle().attrs['aria-label']], ['button', 'button', 'Turn off AI reading']);
  assert.deepEqual(await audit('oat.example'), ['https://oat.example/', null, true, []], 'the same value the tick box gave');
});

test('"Turn off" says so in words, sends a no with the read, and "Turn on" brings it back', async () => {
  const {line, toggle, audit} = addressScreen(true);
  await tick();
  await press(toggle());
  assert.equal(line().textContent, 'AI reading is off for this website. Turn on');
  assert.equal(toggle().attrs['aria-label'], 'Turn on AI reading', 'the state is in the name of the button');
  assert.equal(find(line(), '[role="status"]')[0].textContent, 'AI reading is off for this website.');
  assert.equal((await audit('oat.example'))[2], false);
  await press(toggle());
  assert.equal(line().textContent, 'Citebase uses AI to read what you sell. Turn off');
  assert.equal((await audit('oat.example'))[2], true);
});

// The tick box never took a slow answer for a no. Neither does the line: it stands from the first moment, so nobody
// has AI read their site without having seen the words and the way to turn it off.
test('the line and "Turn off" are there before the service answers, and a slow answer turns nothing off', async () => {
  let answer;
  const slow = addressScreen(new Promise(resolve => { answer = resolve; }));
  assert.deepEqual([slow.line().hidden, slow.line().textContent], [false, 'Citebase uses AI to read what you sell. Turn off'], 'from the first paint');
  await tick();
  assert.equal(slow.line().hidden, false);
  const sent = await slow.audit('oat.example');
  assert.equal(sent[2], true, 'a press does not wait, and asks for AI as the ticked box did');
  assert.equal(slow.S.wantAi(slow.S.start('https://oat.example/'), sent[2]).ai, true, 'nothing false is kept with the setup');
  answer(true); await tick();
  assert.deepEqual([slow.line().hidden, slow.line().textContent], [false, 'Citebase uses AI to read what you sell. Turn off']);
  assert.equal((await slow.audit('oat.example'))[2], true);
});

test('turned off before the service answers stays off: it is sent as off, also after a late yes', async () => {
  let answer;
  const early = addressScreen(new Promise(resolve => { answer = resolve; }));
  await press(early.toggle());
  assert.equal(early.line().textContent, 'AI reading is off for this website. Turn on');
  const sent = await early.audit('oat.example');
  assert.equal(sent[2], false);
  assert.equal(early.S.wantAi(early.S.start('https://oat.example/'), sent[2]).ai, false);
  answer(true); await tick();
  assert.deepEqual([early.line().hidden, early.line().textContent], [false, 'AI reading is off for this website. Turn on']);
  assert.equal((await early.audit('oat.example'))[2], false);
});

test('a person who turned AI off sends a no, and that no is kept with the setup', async () => {
  const {toggle, audit, S: model} = addressScreen(true);
  await tick();
  await press(toggle());
  const sent = await audit('oat.example');
  assert.equal(sent[2], false);
  assert.equal(model.wantAi(model.start('https://oat.example/'), sent[2]).ai, false);
});

test('only a real no from the service takes the line away, and then "nothing chosen" is sent, as the hidden tick box did', async () => {
  for (const can of [() => false, () => Promise.reject(new Error('offline'))]) {
    const none = addressScreen(can());
    assert.equal(none.line().hidden, false, 'there until the service says no');
    await tick();
    assert.equal(none.line().hidden, true);
    const sent = await none.audit('oat.example');
    assert.equal(sent[2], null, 'nothing was chosen, so nothing is promised');
    assert.equal(none.S.wantAi(none.S.start('https://oat.example/'), sent[2]).ai, null);
  }
});

test('AI reading starts off where this person turned it off before', async () => {
  const off = addressScreen(true, {withAi: false});
  await tick();
  assert.equal(off.line().textContent, 'AI reading is off for this website. Turn on');
  const kept = addressScreen(true);
  const earlier = kept.S.wantAi(kept.S.start('https://oat.example/'), false);
  const again = addressScreen(true, {kept: earlier});
  await tick();
  assert.equal(find(again.screen.el, 'input')[0].value, 'oat.example');
  assert.equal(again.line().textContent, 'AI reading is off for this website. Turn on');
});

test('only an AI reading that was asked for is sent, and only one that was asked for can be said to have failed', () => {
  const flow = read('setup-flow.js'), fresh = S.start('https://oat.example/');
  assert.match(flow, /CB\.aiReading\.ready\(before\.ai === true\)/);
  assert.match(flow, /withAi: \(draft \|\| resume \|\| begin \|\| \{\}\)\.ai !== false/);
  assert.match(flow, /if \(begin && typeof begin\.ai === 'boolean'\) view\.send\(\)/, 'a press on the empty Projects page starts the reading at once');
  assert.deepEqual([S.wantAi(fresh, true).ai, S.wantAi(fresh, false).ai, S.wantAi(fresh, null).ai], [true, false, null]);
});

test('one main button at the end of the report, and "Save only" beside it as words', () => {
  const flow = read('setup-flow.js'), screens = read('setup-screens.js');
  assert.doesNotMatch(screens + read('first-project.js'), /aiReading\.box/);
  assert.doesNotMatch(screens + read('first-project.js'), /aiReading\.ready/, 'the line never takes a slow answer for a no');
  assert.match(screens, /CB\.aiReading\.offered\(\)/);
  assert.match(flow, /V\.main\('Save and set up the AI check'/);
  assert.match(flow, /V\.quiet\('Save only'/);
  assert.doesNotMatch(flow, /Save project'/);
  assert.match(screens, /function quiet\(label, run\) \{ return h\('button', \{ type: 'button', class: 'btn link'/);
});

test('the privacy page names the control that is on the screen', () => {
  const page = fs.readFileSync(path.join(APP, '../privacy.html'), 'utf8');
  assert.match(page, /<strong>An AI model:<\/strong> while AI reading is on, the public text of your website pages is sent to an AI model/);
  assert.doesNotMatch(page, /Let AI read what you sell/);
});

/* ---------- the sheets ---------- */
test('the report has its own placing sheet, loaded by the page, and the side menu left the older sheet', () => {
  assert.match(read('index.html'), /<link rel="stylesheet" href="page-setup\.css">/);
  assert.match(read('page-setup.css'), /\.su-row-btn\s*\{[^}]*min-height:\s*(4[4-9]|[5-9]\d)px/);
  assert.doesNotMatch(read('setup-report.css'), /\.su-nav/);
  assert.match(read('parts.css'), /\.su-row-btn:focus-visible/);
  assert.match(read('page-setup.css'), /\.su-ai\[hidden\]\s*\{\s*display:\s*none/, 'a line that is taken away is really gone');
});

test('the tag of a top fix never breaks, reaches the right edge, and the address under the name gives a finger 44px', () => {
  const look = read('parts.css'), place = read('page-setup.css'), phone = sheet => sheet.slice(sheet.indexOf('@media (max-width: 640px)', sheet.indexOf('.su-verdict')));
  assert.match(look, /\.su-top \.su-when\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(place, /\.su-top \.su-top-what\s*\{[^}]*max-width:\s*none/, 'the line is as wide as the rows, so the tag ends where their counts end');
  assert.match(phone(place), /\.su-top-what\s*\{[^}]*flex-direction:\s*column/, 'on a phone the tag has a line of its own');
  // 20px of words and 12px above and below; the margin takes the same 12px back, so the words stay where they were.
  assert.match(phone(look), /\.su-report a\.su-host\s*\{\s*margin:\s*-8px 0 -12px;\s*padding:\s*12px 0;\s*line-height:\s*20px;/);
  assert.match(phone(place), /\.su-report a\.su-host\s*\{[^}]*min-width:\s*44px/);
});
