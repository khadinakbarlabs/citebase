'use strict';
// The setup report as plain data (site/app/setup-report-model.js): two reads of one website, a person's edits on top,
// the draft kept in the browser, and exactly what is sent when the project is saved. No page needed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = {CB: {}};
const context = vm.createContext({window, URL, Intl});
for (const file of ['business-model.js', 'question-drafts.js', 'audit-words.js', 'site-findings.js', 'host-name.js', 'setup-report-model.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
}
const S = window.CB.setupModel;
const plain = value => JSON.parse(JSON.stringify(value));
const ADDRESS = 'https://maplelane.example/';

const business = over => ({host: 'maplelane.example', site: 'https://maplelane.example', name: 'Maple Lane Bakery', name_source: 'schema', other_names: ['Maple Lane'],
  icon: '', summary: 'Bread and cakes baked to order in Leeds.', summary_url: ADDRESS, kind: 'local',
  offers: [{name: 'Sourdough loaf', type: 'product', detail: '', price: '£4.20', url: ADDRESS + 'bread', source: 'schema'}],
  audiences: [], places: [{name: 'Leeds', url: ''}], country: null, language: {code: 'en', name: 'English', why: ''},
  rivals: [{name: 'Crumb and Co', url: 'https://crumb.example', why: 'Named on your compare page'}, {name: 'Oven Street', url: '', why: 'Named on your blog'}],
  profiles: [], topics: ['sourdough bread', 'wedding cakes'],
  questions: [{prompt: 'What is the best sourdough bread in Leeds?', type: 'consideration', topic: 'sourdough bread'},
    {prompt: 'How do I choose a wedding cake maker?', type: 'awareness', topic: 'wedding cakes'}],
  missing: ['country', 'audiences'], pages: [ADDRESS], ...over});
const audit = over => ({site: 'https://maplelane.example', headline: 'x', status: 'ok', pages_checked: 12, health_score: 72, subscores: {technical: 80, 'on-page': 55, 'ai-search': 90},
  counts: {fail: 1, warn: 2, pass: 20}, problems: [
    {level: 'warn', area: 'technical', check: 'XML sitemap', detail: 'No sitemap.', example_urls: [], money: false, how_to_fix: 'Add a sitemap.'},
    {level: 'fail', area: 'on-page', check: 'Title tag present', detail: '2 pages have no title.', example_urls: [ADDRESS + 'bread'], money: true, how_to_fix: 'Give each page its own title.'}],
  passed: ['HTTPS'], limits: '', key_pages: [], saved: null, next: '', business: business(), ...over});
const ready = (quick, full) => S.withRead(S.start(ADDRESS), S.reading(quick, full));

/* ---------- two reads of one site ---------- */
test('the full read wins, and the quick read only fills what the full one left empty', () => {
  const quick = audit({pages_checked: 1, business: business({name: 'Maple', summary: 'From the home page.', kind: 'shop', offers: []})});
  const read = S.reading(quick, audit({business: business({summary: '', kind: ''})}));
  assert.equal(read.scope, 'site');
  assert.equal(read.audit.pages_checked, 12);
  assert.deepEqual([read.business.name, read.business.summary, read.business.kind], ['Maple Lane Bakery', 'From the home page.', 'shop']);
});

test('when only the home page could be read, the report says so and still opens', () => {
  const refused = {status: 'unreadable', headline: 'Citebase could not read it.', problems: [], counts: {}, business: null};
  assert.equal(S.reading(audit({pages_checked: 1}), refused).scope, 'home');
  assert.equal(S.reading(audit({pages_checked: 1}), null).scope, 'home');
  assert.equal(S.reading(null, audit()).scope, 'site');
  assert.equal(S.reading(refused, refused), null);
  assert.equal(S.reading(null, null), null);
});

test('an older service that sends no business facts still gives a report with a name from the address', () => {
  const draft = ready(null, audit({business: undefined}));
  assert.deepEqual([S.view(draft).name, S.view(draft).name_source, S.view(draft).offers.length], ['Maplelane', 'address', 0]);
  assert.equal(S.picked(draft).length, 0);
});

/* ---------- edits ---------- */
test('what a person changed stays when the site is read again', () => {
  let draft = ready(null, audit());
  draft = S.edit(draft, 'summary', 'Bakery for weddings and cafes.');
  draft = S.edit(draft, 'country', {code: 'gb', name: 'United Kingdom', why: ''});
  draft = S.setQuestion(draft, 1, {on: false});
  draft = S.setQuestion(draft, 0, {prompt: 'Who bakes the best sourdough in Leeds?'});
  draft = S.addQuestions(draft, ['Which bakery delivers on Sundays?']);
  draft = S.addRival(S.setRival(draft, 0, true), 'Flour Yard').draft;
  const again = S.withRead(draft, S.reading(null, audit({pages_checked: 15, business: business({summary: 'New words.', kind: 'shop', country: {code: 'ie', name: 'Ireland', why: ''},
    questions: business().questions.concat({prompt: 'How much does a wedding cake cost?', type: 'consideration', topic: 'wedding cakes'})})})));
  const view = S.view(again);
  assert.deepEqual([view.summary, view.country.code, view.kind], ['Bakery for weddings and cafes.', 'gb', 'shop']);
  assert.deepEqual(plain(S.picked(again).map(q => q.prompt)), ['Who bakes the best sourdough in Leeds?', 'Which bakery delivers on Sundays?', 'How much does a wedding cake cost?']);
  assert.deepEqual(plain(S.pickedRivals(again).map(r => r.name)), ['Crumb and Co', 'Flour Yard']);
  assert.equal(again.audit.pages_checked, 15);
});

test('an edit back to what the site says is not an edit any more, and no draft is ever changed in place', () => {
  const first = ready(null, audit());
  const changed = S.edit(first, 'summary', 'Mine.');
  assert.deepEqual(plain(first.edits), {});
  assert.deepEqual(Object.keys(S.edit(changed, 'summary', 'Bread and cakes baked to order in Leeds.').edits), []);
});

/* ---------- questions and competitors ---------- */
test('questions start ticked, group by topic, and keep out repeats and questions that are too short', () => {
  let draft = ready(null, audit());
  assert.deepEqual(plain(S.questionGroups(draft).map(g => [g.topic, g.items.map(i => i.index)])), [['sourdough bread', [0]], ['wedding cakes', [1]]]);
  draft = S.addQuestions(draft, ['how do i choose a wedding cake maker?', 'tiny', 'Where can I buy rye bread in Leeds?', {prompt: 'Which rye bread keeps longest?', type: 'awareness', topic: 'rye bread'}]);
  assert.deepEqual(plain(S.questionGroups(draft).map(g => g.topic)), ['sourdough bread', 'wedding cakes', '', 'rye bread']);
  assert.equal(S.picked(draft).length, 4);
  assert.equal(S.dropQuestion(draft, 2).questions.length, 3);
  const full = S.addQuestions(draft, Array.from({length: 80}, (_, i) => 'Question number ' + i + ' about bread?'));
  assert.equal(full.questions.length, S.MAX_QUESTIONS);
});

test('a question that names the business is spotted, whole words only', () => {
  const draft = ready(null, audit());
  assert.equal(S.namesBusiness(draft, 'Is Maple Lane any good?'), true);
  assert.equal(S.namesBusiness(draft, 'Which bakery has the best maple syrup buns?'), false);
});

test('competitors from the site start unticked; one can be added, never the business itself or twice', () => {
  const draft = ready(null, audit());
  assert.equal(S.pickedRivals(draft).length, 0);
  assert.match(S.addRival(draft, 'crumb and co').error, /already in the list/);
  assert.match(S.addRival(draft, 'Maple Lane').error, /your own name/i);
  assert.match(S.addRival(draft, ' ').error, /name/);
  const out = S.addRival(draft, 'Flour Yard');
  assert.deepEqual(plain(S.pickedRivals(out.draft).map(r => r.name)), ['Flour Yard']);
  assert.equal(S.dropRival(out.draft, 2).rivals.length, 2);
});

/* ---------- the numbers ---------- */
test('problems come worst first with honest counts, and scores are 0 to 100 only', () => {
  const p = S.problems(audit());
  assert.deepEqual(plain(p.list.map(x => x.check)), ['Title tag present', 'XML sitemap']);
  assert.deepEqual([p.fail, p.warn, p.list[0].fix, p.list[0].rows[0].url], [1, 2, 'Give each page its own title.', ADDRESS + 'bread']);
  assert.deepEqual(plain(S.problems(null)), {list: [], critical: 0, fail: 0, warn: 0});
  assert.deepEqual(plain(S.scores(audit())), [{key: 'ai-search', label: 'AI search', value: 90, tone: 'good'}, {key: 'on-page', label: 'On the page', value: 55, tone: 'bad'},
    {key: 'technical', label: 'Technical', value: 80, tone: 'good'}]);
  assert.deepEqual(plain(S.scores(audit({subscores: {technical: null, 'on-page': 140}}))), []);
});

test('the order, the pages and the proof of the service reach the report unchanged', () => {
  const rows = [{check: 'Most pages do not open', level: 'fail', critical: true, pages: 9, example_urls: [ADDRESS + 'a'], found: [{url: ADDRESS + 'a', text: 'Error 404'}], how_to_fix: 'Ask your host.'},
    {check: 'Image alt text', level: 'warn', pages: 2, example_urls: []}, {check: 'Title tag present', level: 'fail', pages: 1, example_urls: []}];
  const p = S.problems(audit({score_version: 2, problems: rows, counts: {fail: 2, warn: 1}}));
  assert.deepEqual(plain(p.list.map(x => x.check)), rows.map(r => r.check));
  assert.deepEqual([p.list[0].critical, p.list[0].where, p.list[0].rows[0].text, p.critical], [true, '9 pages', 'Error 404', 1]);
});

test('a waiting step is ticked only when its own data has arrived', () => {
  const at = (quick, full) => plain(S.steps(ADDRESS, quick, full).map(x => [x.key, x.state, x.found]));
  assert.deepEqual(at(null, null).map(x => x[1]), ['doing', 'waiting', 'waiting', 'waiting', 'waiting']);
  const quick = audit({pages_checked: 1});
  assert.deepEqual(at(quick, null), [['open', 'done', ''], ['pages', 'doing', ''], ['offers', 'waiting', '1 so far'], ['health', 'waiting', ''], ['questions', 'waiting', '']]);
  assert.deepEqual(at(quick, audit()), [['open', 'done', ''], ['pages', 'done', '12 pages read'], ['offers', 'done', '1 thing found'], ['health', 'done', '72/100'], ['questions', 'done', '2 drafted']]);
  assert.equal(at(null, audit({business: business({offers: [], questions: []})}))[2][2], 'None found');
});

/* ---------- the draft in the browser ---------- */
test('a draft comes back with its report and edits, and a broken, old or foreign one does not', () => {
  const now = Date.parse('2026-12-24T10:00:00Z');
  const draft = S.edit(ready(null, audit()), 'summary', 'Mine.');
  const kept = S.pack(draft, now), back = S.unpack(kept, now + 1000);
  assert.equal(S.view(back).summary, 'Mine.');
  assert.equal(back.audit.health_score, 72);
  assert.equal(S.picked(back).length, 2);
  assert.equal(S.unpack(kept, now + 31 * 864e5), null);
  for (const bad of ['', 'x', '{}', '{"v":99}', JSON.stringify({v: 1, address: 'javascript:alert(1)', at: now})]) assert.equal(S.unpack(bad, now), null, bad);
  // Only an address typed so far is worth keeping too.
  assert.equal(S.unpack(S.pack(S.start(ADDRESS), now), now).address, ADDRESS);
});

test('a kept draft is cleaned again when it is read: it may have been changed by hand', () => {
  const raw = JSON.parse(S.pack(ready(null, audit()), Date.now()));
  raw.business.offers = [{name: 'X', url: 'javascript:alert(1)'}];
  raw.edits = {summary: 'ok', evil: {a: 1}, country: {code: '??'}};
  raw.questions = [{prompt: 7}, {prompt: 'Which bakery is best in Leeds?', on: true}];
  raw.rivals = 'none';
  const back = S.unpack(JSON.stringify(raw), Date.now());
  assert.equal(S.view(back).offers[0].url, '');
  assert.deepEqual(plain(back.edits), {summary: 'ok'});
  assert.deepEqual([back.questions.length, back.rivals.length], [1, 0]);
});

/* ---------- saving ---------- */
test('one save creates the project with everything a check needs, and the audit goes along as it came', () => {
  let draft = S.edit(ready(null, audit()), 'country', {code: 'gb', name: 'United Kingdom', why: ''});
  draft = S.setQuestion(S.setRival(draft, 1, true), 0, {on: false});
  const args = plain(S.saveArgs(draft, 'maplelane-example', true));
  assert.deepEqual(Object.keys(args), ['project', 'create_only', 'brand', 'settings', 'panel', 'audit']);
  assert.deepEqual(args.brand, {name: 'Maple Lane Bakery', domain: 'maplelane.example', site: ADDRESS, aliases: ['Maple Lane'], competitors: ['Oven Street']});
  assert.deepEqual(args.settings, {country: 'gb', language: 'en'});
  assert.deepEqual(args.panel, [{prompt_id: 'q1', prompt: 'How do I choose a wedding cake maker?', type: 'awareness', topic: 'wedding cakes'}]);
  assert.deepEqual(args.audit, plain(audit()));
});

test('what is not known is left out of the save, never sent as a guess', () => {
  const bare = S.edit(S.start(ADDRESS), 'name', 'Maple Lane');
  assert.deepEqual(plain(S.saveArgs(bare, 'maplelane-example', false)), {project: 'maplelane-example',
    brand: {name: 'Maple Lane', domain: 'maplelane.example', site: ADDRESS, aliases: [], competitors: []}});
});

test('what the site says is saved first, then the details a person changed as theirs', () => {
  const untouched = plain(S.businessParts(ready(null, audit())));
  assert.deepEqual(untouched.map(p => p.source), ['site', 'person']);
  assert.deepEqual(untouched[1].business, {rivals: []}, 'only the choice of competitors is always the person’s');
  assert.equal('country' in untouched[0].business, false);
  const draft = S.setRival(S.edit(ready(null, audit()), 'audiences', [{name: 'Couples', url: ''}]), 0, true);
  const parts = plain(S.businessParts(draft));
  assert.deepEqual(parts.map(p => p.source), ['site', 'person']);
  assert.deepEqual(parts[1].business, {audiences: [{name: 'Couples', url: ''}], rivals: [{name: 'Crumb and Co', url: 'https://crumb.example/', why: 'Named on your compare page'}]});
  assert.equal(parts[0].business.name, 'Maple Lane Bakery');
  assert.equal('audiences' in parts[0].business || 'rivals' in parts[0].business, false);
});

test('competitors nobody ticked never come back: the saved list is exactly what is ticked or typed', () => {
  const report = audit();
  report.business.rivals = ['Crumb and Co', 'Oven Street', 'Flour Yard'].map(name => ({name, url: '', why: 'Named on the site'}));
  const sent = draft => {
    const [site, person] = plain(S.businessParts(draft));
    assert.equal('rivals' in site.business, false, 'the site part never names competitors');
    return person.business.rivals.map(r => r.name);
  };
  const none = ready(null, report);
  assert.deepEqual(sent(none), []);
  assert.deepEqual(plain(S.saveArgs(none, 'maplelane-example', true)).brand.competitors, []);
  const one = S.setRival(none, 1, true);
  assert.deepEqual(sent(one), ['Oven Street']);
  assert.deepEqual(plain(S.saveArgs(one, 'maplelane-example', true)).brand.competitors, ['Oven Street']);
  assert.deepEqual(sent(S.addRival(one, 'Rye and Shine').draft), ['Oven Street', 'Rye and Shine']);
  assert.deepEqual(sent(S.setRival(one, 1, false)), [], 'unticking takes it out again');
});

test('a name that was emptied is asked for, not guessed again', () => {
  const old = ready(null, audit({business: undefined}));
  assert.equal(S.saveProblem(old), null, 'the guess from the address is shown and may be saved');
  assert.equal(S.saveProblem(S.edit(old, 'name', '')).field, 'name');
  assert.equal(S.saveProblem(S.unpack(S.pack(S.edit(old, 'name', ''), 5), 6)).field, 'name');
});

test('a project needs a name', () => {
  assert.equal(S.saveProblem(ready(null, audit())), null);
  assert.deepEqual(plain(S.saveProblem(S.edit(ready(null, audit()), 'name', ' '))), {field: 'name', message: 'Add your business name first.'});
});

/* ---------- a website that is already saved ---------- */
test('the same website is found with or without www, a path or another project name', () => {
  const list = [{project: 'one', site: 'https://other.example/'}, {project: 'two', brand: 'Maple', site: 'http://www.maplelane.example/shop'}, {project: 'three', site: null}];
  assert.equal(S.findSite(list, ADDRESS).project, 'two');
  assert.equal(S.findSite(list, 'https://shop.maplelane.example/'), null);
  assert.equal(S.findSite([], ADDRESS), null);
});

test('a second project for one website gets the next free short name', () => {
  assert.equal(S.freeName([], ADDRESS), 'maplelane-example');
  assert.equal(S.freeName([{project: 'maplelane-example'}, {project: 'maplelane-example-2'}], ADDRESS), 'maplelane-example-3');
  assert.equal(S.freeName([], 'https://a.b/').length >= 3, true);
  const long = 'https://' + 'very-long-name-'.repeat(4) + 'x.example/';
  assert.ok(S.freeName([{project: S.freeName([], long)}], long).length <= 40);
  assert.match(S.freeName([{project: S.freeName([], long)}], long), /^[a-z0-9][a-z0-9-]+[a-z0-9]$/);
});

/* ---------- a shorter read, the limit of competitors, an older service ---------- */
test('reading again never swaps a fuller report for a shorter one', () => {
  const partial = ready(null, audit({status: 'partial', pages_checked: 9}));
  const home = S.reading(audit({pages_checked: 1, health_score: 40}), null);
  assert.equal(S.withRead(partial, home), partial);
  assert.equal(S.withRead(partial, S.reading(null, audit({status: 'partial', pages_checked: 4}))), partial);
  assert.equal(S.withRead(partial, S.reading(null, audit({status: 'partial', pages_checked: 11}))).audit.pages_checked, 11);
  assert.equal(S.withRead(partial, S.reading(null, audit({pages_checked: 6}))).audit.pages_checked, 6, 'a finished read of a smaller site is the better report');
  const short = S.withRead(S.start(ADDRESS), home);
  assert.equal(S.withRead(short, S.reading(audit({pages_checked: 1, health_score: 55}), null)).audit.health_score, 55);
});

test('20 competitors can be ticked, all of them are saved, and the 21st is refused in words', () => {
  let draft = ready(null, audit({business: business({rivals: []})}));
  for (let i = 1; i <= 20; i++) draft = S.addRival(draft, 'Rival ' + i).draft;
  assert.equal(S.pickedRivals(draft).length, 20);
  assert.equal(S.saveArgs(draft, 'maplelane-example', true).brand.competitors.length, 20);
  assert.equal(plain(S.businessParts(draft)).find(p => p.source === 'person').business.rivals.length, 20);
  assert.match(S.addRival(draft, 'Rival 21').error, /up to 20 competitors/);
  const off = S.setRival(draft, 3, false), more = S.addRival(off, 'Rival 21').draft;
  assert.equal(S.rivalLimit(off), '');
  assert.match(S.rivalLimit(more), /20 competitors/);
  assert.equal(S.setRival(more, 3, true), more, 'ticking one more changes nothing');
  assert.equal(S.setRival(more, 4, false).rivals[4].on, false);
});

test('a service that sends no business facts gets the plain form, and what it cannot keep is named', () => {
  const {business: _, ...before} = audit(), old = ready(null, before);
  assert.equal(S.plainOnly(old), true);
  assert.equal(S.plainOnly(ready(null, audit())), false);
  assert.equal(S.plainOnly(ready(null, audit({business: business({name: '', offers: [], summary: ''})}))), false, 'an empty answer is still an answer');
  assert.equal(S.plainOnly(S.start(ADDRESS)), false);
  const typed = S.edit(S.edit(S.edit(old, 'name', 'Maple Lane'), 'country', {code: 'gb', name: 'United Kingdom', why: ''}), 'summary', 'Bread in Leeds.');
  assert.deepEqual(plain(S.saveArgs(typed, 'maplelane-example', true)).settings, {country: 'gb'});
  assert.deepEqual(plain(S.leftOut(typed)), ['In one line']);
  assert.deepEqual(plain(S.leftOut(S.edit(old, 'name', 'Maple Lane'))), []);
});

/* ---------- where a report is saved ---------- */
const row = (project, site = ADDRESS) => ({project, site});
test('a new report makes a new project, also beside one the person knew about', () => {
  const first = S.knowing(S.start(ADDRESS), []);
  assert.deepEqual(plain(S.placeFor(first, null, [row('other', 'https://other.example')], '')), {create: 'maplelane-example'});
  const again = S.knowing(S.start(ADDRESS), [row('maplelane-example'), row('other', 'https://other.example')]);
  assert.deepEqual(plain(again.known), ['maplelane-example']);
  assert.deepEqual(plain(S.placeFor(again, again, [row('maplelane-example')], '')), {create: 'maplelane-example-2'});
});

test('a project another tab made meanwhile stops the save', () => {
  const draft = S.knowing(S.start(ADDRESS), []);
  assert.deepEqual(plain(S.placeFor(draft, null, [row('maplelane-example')], '')).elsewhere, row('maplelane-example'));
  assert.deepEqual(plain(S.placeFor(S.start(ADDRESS), null, [row('maplelane-example')], '')).elsewhere, row('maplelane-example'), 'also when the list could not be read at the start');
  const named = {...draft, project: 'maplelane-example'};
  assert.deepEqual(plain(S.placeFor(named, null, [row('maplelane-example')], '')).elsewhere, row('maplelane-example'), 'the other tab finished it and cleared the draft');
});

test('a project this setup made itself is finished, after a lost reply and after a reload', () => {
  const named = {...S.knowing(S.start(ADDRESS), []), project: 'maplelane-example'};
  assert.deepEqual(plain(S.placeFor(named, null, [row('maplelane-example')], 'maplelane-example')), {finish: 'maplelane-example'});
  assert.deepEqual(plain(S.placeFor(named, named, [row('maplelane-example')], '')), {finish: 'maplelane-example'});
  assert.deepEqual(plain(S.placeFor(named, named, [], '')), {create: 'maplelane-example'});
  assert.deepEqual(plain(S.knowing(named, [row('maplelane-example')])).project, '', 'adding the site again starts a project of its own');
});

test('what was known at the start is kept with the draft', () => {
  const kept = S.unpack(S.pack(S.knowing(ready(null, audit()), [row('maplelane-example')]), 5), 6);
  assert.deepEqual(plain(kept.known), ['maplelane-example']);
  assert.equal(S.unpack(S.pack(ready(null, audit()), 5), 6).known, null);
});

test('the saved questions are brought up to the ones on the screen', () => {
  let draft = S.addQuestions(ready(null, audit()), ['Which bakery delivers on Sundays?']);
  draft = S.setQuestion(draft, 0, {on: false});
  const saved = [{prompt_id: 'q1', prompt: 'What is the best sourdough bread in Leeds?'}, {prompt_id: 'q2', prompt: 'how do I choose a wedding cake maker?'}];
  const change = plain(S.questionChange(saved, draft));
  assert.deepEqual(change.remove, ['q1']);
  assert.deepEqual(change.add, [{prompt: 'Which bakery delivers on Sundays?', type: 'consideration', topic: ''}]);
  assert.equal(S.questionChange([{prompt_id: 'q2', prompt: 'How do I choose a wedding cake maker?'}, {prompt_id: 'q3', prompt: 'Which bakery delivers on Sundays?'}], draft), null);
  assert.equal(S.questionChange([], S.start(ADDRESS)), null);
});

/* ---------- the optional AI reading ---------- */
const NOTE = 'The AI reading did not work this time, so this report uses Citebase’s own reading.';
const withAi = (ai, over) => audit({business: business({ai, ...over})});
const asked = draft => S.wantAi(draft, true);

test('only the full read may include the AI reading, and only when it is wanted and offered', () => {
  assert.deepEqual(plain(S.readArgs(ADDRESS, S.FULL_PAGES, true)), {url: ADDRESS, max_pages: 15, ai_reading: true});
  assert.deepEqual(plain(S.readArgs(ADDRESS, S.QUICK_PAGES, true)), {url: ADDRESS, max_pages: 1});
  for (const no of [false, undefined, null]) assert.deepEqual(plain(S.readArgs(ADDRESS, S.FULL_PAGES, no)), {url: ADDRESS, max_pages: 15});
});

test('the choice is kept in the draft, and a screen that offered none does not change it', () => {
  const draft = S.start(ADDRESS), back = d => S.unpack(S.pack(d, 5), 6).ai;
  assert.deepEqual([draft.ai, S.wantAi(draft, true).ai, S.wantAi(draft, false).ai], [null, true, false]);
  assert.equal(draft.ai, null, 'the draft is not changed in place');
  assert.equal(S.wantAi(S.wantAi(draft, false), null).ai, false);
  assert.deepEqual([back(draft), back(asked(draft)), back(S.wantAi(draft, false))], [null, true, false]);
  assert.equal(S.unpack(JSON.stringify({...JSON.parse(S.pack(draft, 5)), ai: 'yes'}), 6).ai, null);
  const older = JSON.parse(S.pack(draft, 5));
  delete older.ai; delete older.byAi;
  const opened = S.unpack(JSON.stringify(older), 6);
  assert.deepEqual([opened.ai, opened.byAi], [null, false], 'a draft from before this choice');
});

test('the waiting screen has an AI step only when it was chosen, ticked when the AI answer is in', () => {
  const step = (full, ai) => plain(S.steps(ADDRESS, audit({pages_checked: 1}), full, ai).filter(x => x.key === 'ai').map(x => [x.state, x.found]));
  assert.deepEqual(step(null, false), []);
  assert.deepEqual(step(null, true), [['waiting', '']]);
  assert.deepEqual(step(withAi({used: true, note: '', cost_usd: 0.002}), true), [['done', '']]);
  assert.deepEqual(step(withAi({used: false, note: NOTE, cost_usd: null}), true), [['waiting', 'Did not work']]);
});

test('a report says so when the AI reading was wanted and did not work, and only then', () => {
  const failed = {used: false, note: NOTE, cost_usd: null}, read = (draft, full) => S.withRead(draft, S.reading(audit({pages_checked: 1}), full));
  const note = ai => S.aiNote(read(asked(S.start(ADDRESS)), withAi(ai)));
  assert.deepEqual(plain(note(failed)), {text: NOTE, refused: false});
  assert.match(note({used: false}).text, /did not work this time/, 'a missing sentence is filled in');
  // Ticked, but the service did not say in time that it can: the read went on without AI, and the person is told.
  for (const none of [null, undefined, 'x']) assert.deepEqual(plain(note(none)), {text: NOTE, refused: false});
  assert.equal(note({used: true, note: 'x', cost_usd: 0.002}), null);
  assert.equal(S.aiNote(read(S.start(ADDRESS), withAi(failed))), null, 'nobody asked');
  assert.equal(S.aiNote(read(asked(S.start(ADDRESS)), null)), null, 'only the home page was read');
  assert.equal(S.aiNote(read(asked(S.start(ADDRESS)), audit({business: null}))), null, 'a service without business facts says so itself');
  assert.equal(S.aiNote(S.start(ADDRESS)), null);
});

test('when Apify did not start the AI reading, the note says so without a word about money', () => {
  const none = {used: false, note: "Your Apify account has no credit left for the AI reading, so this report uses Citebase's own reading.", cost_usd: null};
  const first = S.withRead(asked(S.start(ADDRESS)), S.reading(null, withAi(none)));
  assert.deepEqual(plain(S.aiNote(first)), {text: 'Apify did not start the AI reading, so this report uses Citebase\u2019s own reading. Open your Apify account to see why.', refused: true});
  const before = S.withRead(asked(S.start(ADDRESS)), S.reading(null, withAi({used: true})));
  assert.deepEqual(plain(S.aiNote(S.withRead(before, S.reading(null, withAi(none))))), {text: 'Apify did not start the AI reading, so what it found before stays as it was. Open your Apify account to see why.', refused: true});
});

test('reading again without AI never throws away what the AI reading found', () => {
  const offers = [{name: 'Rye subscription', type: 'plan', detail: '', price: '£18', url: '', source: 'page'}];
  const first = S.withRead(asked(S.start(ADDRESS)), S.reading(null, audit({status: 'partial', pages_checked: 9, business: business({ai: {used: true}, offers, places: []})})));
  assert.equal(first.byAi, true);
  const again = S.withRead(first, S.reading(null, withAi({used: false, note: NOTE})));
  assert.deepEqual([again.audit.pages_checked, plain(S.view(again).offers.map(o => o.name)), plain(S.view(again).places.map(p => p.name))], [12, ['Rye subscription'], ['Leeds']]);
  assert.equal(S.aiNote(again).text, 'The AI reading did not work this time, so what it found before stays as it was.');
  assert.equal(S.unpack(S.pack(again, 5), 6).byAi, true);
  const better = S.withRead(again, S.reading(null, withAi({used: true})));
  assert.deepEqual(plain(S.view(better).offers.map(o => o.name)), ['Sourdough loaf'], 'a new AI reading does replace it');
});

test('AI suggestions of competitors start unticked, keep their reason and are never saved unasked', () => {
  const why = 'Suggested by AI (tapeturtle.example). Your site does not mention it.';
  const draft = ready(null, withAi({used: true}, {rivals: [{name: 'Crust Corner', url: '', why}]}));
  assert.deepEqual(plain(draft.rivals), [{name: 'Crust Corner', url: '', why, on: false, own: false}]);
  assert.deepEqual(plain(S.saveArgs(draft, 'maple', true).brand.competitors), []);
});

test('a website that cannot be opened gets the true reason, and a slow one is never called unsafe', () => {
  const said = cause => S.noAnswer({message: 'Cannot reach https://maplelane.example/: ' + cause});
  assert.match(said('<urlopen error _ssl.c:993: The handshake operation timed out>'), /took too long/);
  assert.match(said('timed out'), /took too long/);
  assert.match(said('total deadline exceeded'), /took too long/);
  assert.match(said('<urlopen error [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: certificate has expired (_ssl.c:1000)>'), /certificate is not valid/);
  for (const cause of ['no such host', '<urlopen error [Errno 8] nodename nor servname provided, or not known>', '<urlopen error [Errno -2] Name or service not known>']) {
    assert.match(said(cause), /Check the spelling/);
  }
  for (const cause of ['<urlopen error [SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol>', '[Errno 54] Connection reset by peer', '<urlopen error [Errno -3] Temporary failure in name resolution>']) {
    assert.match(said(cause), /did not answer\. Check the address, or try again/);
  }
  assert.equal(S.noAnswer({message: 'You already have 100 saved projects.'}), '');
  assert.equal(S.noAnswer(null), '');
});
