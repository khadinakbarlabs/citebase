'use strict';
// What a business is, as plain data (site/app/business-model.js): reading what the service sends about a website,
// the pick lists in words, inline edits of lists, and what a new read of the site may suggest. No page needed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = {CB: {}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../site/app/business-model.js'), 'utf8'), {window, URL, Intl});
const M = window.CB.businessModel;
const plain = value => JSON.parse(JSON.stringify(value));

const bakery = () => ({
  host: 'maplelane.example', site: 'https://maplelane.example', name: 'Maple Lane Bakery', name_source: 'schema', other_names: ['Maple Lane'],
  icon: 'https://maplelane.example/favicon.svg', summary: 'Bread and cakes baked to order in Leeds.', summary_url: 'https://maplelane.example/',
  kind: 'local', offers: [
    {name: 'Wedding cakes', type: 'service', detail: 'Made to order', price: 'From £180', url: 'https://maplelane.example/weddings', source: 'page'},
    {name: 'Sourdough loaf', type: 'product', detail: '', price: '£4.20', url: 'https://maplelane.example/bread', source: 'schema'}],
  audiences: [{name: 'Couples', url: 'https://maplelane.example/weddings'}], places: [{name: 'Leeds', url: ''}],
  country: {code: 'gb', name: 'United Kingdom', why: 'The address on the contact page'}, language: {code: 'en', name: 'English', why: ''},
  rivals: [{name: 'Crumb and Co', url: 'https://crumb.example', why: 'Named on your compare page'}], profiles: [{kind: 'instagram', url: 'https://social.example/maple'}],
  topics: ['wedding cakes'], questions: [{prompt: 'What is the best wedding cake maker in Leeds?', type: 'consideration', topic: 'wedding cakes'}],
  missing: [], pages: ['https://maplelane.example/']
});

test('a full record keeps every fact and an empty one is safe to show', () => {
  const b = M.clean(bakery());
  assert.equal(b.name, 'Maple Lane Bakery');
  assert.deepEqual(plain(b.offers[1]), {name: 'Sourdough loaf', type: 'product', detail: '', price: '£4.20', url: 'https://maplelane.example/bread', source: 'schema'});
  assert.deepEqual(plain(b.country), {code: 'gb', name: 'United Kingdom', why: 'The address on the contact page'});
  const none = M.clean(null);
  assert.deepEqual([none.name, none.offers.length, none.country, none.questions.length, none.summary], ['', 0, null, 0, '']);
});

test('text from a website is only ever text: links are web links, wrong shapes and extra long values are cut', () => {
  const b = M.clean({name: '  <img src=x>\n Bad   Name ', summary: 'x'.repeat(900), kind: 'spaceship', other_names: 'nope', offers: [
    {name: 'Good', url: 'javascript:alert(1)', type: 'weird'}, {name: '  '}, null, 'text', {name: 'Two', url: 'https://user:pass@site.example/'}],
    country: {code: 'zzz'}, language: {code: 'e'}, rivals: [{name: 'R', url: 'data:text/html,x', why: 7}], questions: [{prompt: 'short'}, {prompt: 'Which bakery is best in Leeds?', type: 'odd'}],
    topics: ['a', {}, 'bread'], profiles: [{kind: 'x', url: 'ftp://a.example'}], pages: ['https://ok.example/', 'nope']});
  assert.equal(b.name, '<img src=x> Bad Name');   // shown with textContent, never as markup
  assert.equal(b.summary.length, 240);
  assert.equal(b.kind, '');
  assert.deepEqual(plain(b.other_names), []);
  assert.deepEqual(plain(b.offers.map(o => [o.name, o.type, o.url])), [['Good', 'product', ''], ['Two', 'product', '']]);
  assert.deepEqual([b.country, b.language], [null, null]);
  assert.deepEqual(plain(b.rivals), [{name: 'R', url: '', why: ''}]);
  assert.deepEqual(plain(b.questions), [{prompt: 'Which bakery is best in Leeds?', type: 'consideration', topic: ''}]);
  assert.deepEqual(plain([b.topics, b.profiles, b.pages]), [['bread'], [], ['https://ok.example/']]);
});

test('countries, languages and kinds are picked in words', () => {
  assert.equal(M.countryName('gb'), 'United Kingdom');
  assert.equal(M.countryName('xx1'), '');
  assert.equal(M.languageName('de'), 'German');
  const countries = M.countries();
  assert.ok(countries.length > 190 && countries.some(c => c.code === 'pk' && c.name === 'Pakistan'));
  assert.deepEqual(plain(countries.map(c => c.name)), plain(countries.map(c => c.name).slice().sort((a, b) => a.localeCompare(b))));
  assert.ok(M.languages().some(l => l.code === 'ur' && l.name === 'Urdu'));
  // A saved code outside the list still has its own line, so picking nothing never changes it.
  assert.ok(M.languages('gsw').some(l => l.code === 'gsw'));
  assert.equal(M.kindName('shop'), 'Online shop');
  assert.equal(M.kindName(''), '');
});

test('what is still missing is listed in the order the page asks for it', () => {
  assert.deepEqual(plain(M.missing(M.clean(null))), ['name', 'offers', 'summary', 'kind', 'audiences', 'country', 'language', 'places']);
  assert.deepEqual(plain(M.missing(M.clean(bakery()))), []);
});

test('offers are grouped by type, best first inside each group, and keep their place in the list', () => {
  const groups = M.offerGroups(M.clean(bakery()).offers);
  assert.deepEqual(plain(groups.map(g => [g.title, g.items.map(i => i.offer.name), g.items.map(i => i.index)])),
    [['Products', ['Sourdough loaf'], [1]], ['Services', ['Wedding cakes'], [0]]]);
});

test('a typed list keeps the page a name was read on, drops repeats and stays inside the limit', () => {
  const old = [{name: 'Couples', url: 'https://maplelane.example/weddings'}];
  assert.equal(M.listText(old.concat({name: 'Cafes', url: ''})), 'Couples, Cafes');
  assert.deepEqual(plain(M.parseList(' couples , Offices, offices,, ', old, 6)), [{name: 'Couples', url: 'https://maplelane.example/weddings'}, {name: 'Offices', url: ''}]);
  assert.equal(M.parseList('a1,b1,c1,d1', [], 2).length, 2);
  assert.deepEqual(plain(M.parseNames('Maple, Maple Lane Bakery, maple', 'Maple Lane Bakery')), ['Maple']);
});

test('an offer needs a name; an edit keeps the rest of it', () => {
  const offers = M.clean(bakery()).offers;
  const out = M.putOffer(offers, 1, {name: ' Rye  loaf ', price: '£5', type: 'product'});
  assert.deepEqual(plain(out[1]), {name: 'Rye loaf', type: 'product', detail: '', price: '£5', url: 'https://maplelane.example/bread', source: 'schema'});
  assert.equal(offers[1].name, 'Sourdough loaf', 'the given list is not changed');
  assert.equal(M.putOffer(offers, null, {name: 'Buns', type: 'product'}).length, 3);
  assert.equal(M.offerError({name: ' '}, offers, null), 'Give it a name.');
  assert.match(M.offerError({name: 'sourdough LOAF'}, offers, null), /already in the list/);
  assert.equal(M.offerError({name: 'Sourdough loaf'}, offers, 1), '');
});

test('a new read of the site suggests, and never replaces', () => {
  const saved = M.clean({...bakery(), summary: 'My own words.', country: null, offers: [bakery().offers[0]], rivals: []});
  const list = M.suggestions(saved, M.clean(bakery()));
  const by = Object.fromEntries(list.map(s => [s.field, s]));
  assert.deepEqual(plain(list.map(s => s.field)), ['summary', 'offers', 'country', 'rivals']);
  assert.deepEqual([by.summary.kind, by.summary.now, by.summary.next], ['different', 'My own words.', 'Bread and cakes baked to order in Leeds.']);
  assert.deepEqual([by.offers.kind, by.offers.next, by.offers.value.length], ['new', 'Sourdough loaf', 2]);
  assert.deepEqual([by.country.kind, by.country.next, by.country.value.code], ['new', 'United Kingdom', 'gb']);
  assert.deepEqual(plain(by.rivals.value.map(r => r.name)), ['Crumb and Co']);
  assert.deepEqual(plain(M.suggestions(M.clean(bakery()), M.clean(bakery()))), []);
  assert.deepEqual(plain(M.suggestions(M.clean(bakery()), M.clean(null))), [], 'an empty read never offers to empty a field');
});

/* ---------- a change put on top of the newest facts ---------- */
const named = (...names) => names.map(name => ({name, url: ''}));
const names = list => plain(list.map(x => x.name || x));

test('removing one row twice in a row keeps both out, though the second press still saw the first row', () => {
  const seen = named('A', 'B', 'C');
  const first = M.applyChange(seen, named('B', 'C'), seen);
  assert.deepEqual(names(first), ['B', 'C']);
  assert.deepEqual(names(M.applyChange(seen, named('A', 'C'), first)), ['C']);
});

test('a change leaves alone what somebody else added, removed or edited meanwhile', () => {
  const seen = named('A', 'B');
  assert.deepEqual(names(M.applyChange(seen, named('A'), named('A', 'B', 'Added elsewhere'))), ['A', 'Added elsewhere']);
  assert.deepEqual(names(M.applyChange(seen, named('A', 'B', 'Mine'), named('B', 'Added elsewhere'))), ['B', 'Mine', 'Added elsewhere']);
  const now = [{name: 'A', url: '', price: '5'}, {name: 'B', url: ''}];
  assert.equal(M.applyChange(seen, named('A'), now)[0].price, '5');
});

test('a new name for a row keeps its place and never makes a second one', () => {
  const seen = named('A', 'B', 'C');
  assert.deepEqual(names(M.applyChange(seen, named('A', 'B2', 'C'), named('A', 'B', 'C', 'D'))), ['A', 'B2', 'C', 'D']);
  assert.deepEqual(names(M.applyChange(seen, named('A', 'D', 'C'), named('A', 'B', 'C', 'D'))), ['A', 'D', 'C']);
  assert.deepEqual(names(M.applyChange(seen, named('A', 'B2', 'C'), named('A', 'C'))), ['A', 'B2', 'C'], 'edited here, removed elsewhere: the edit stays');
});

test('plain lists of names and single values follow the same rule, and nothing is changed in place', () => {
  const seen = ['Maple', 'ML'], now = ['Maple', 'ML', 'Maple Bakery'];
  assert.deepEqual(plain(M.applyChange(seen, ['ML', 'Lane'], now)), ['ML', 'Lane', 'Maple Bakery']);
  assert.deepEqual(plain(M.applyChange(seen, ['maple', 'ML'], now)), ['maple', 'ML', 'Maple Bakery']);
  assert.deepEqual([seen, now], [['Maple', 'ML'], ['Maple', 'ML', 'Maple Bakery']]);
  assert.equal(M.applyChange('Old words.', 'New words.', 'Theirs.'), 'New words.');
  assert.equal(M.applyChange({code: 'gb'}, null, {code: 'ie'}), null);
  assert.deepEqual(plain(M.applyChange(null, named('A'), undefined)), named('A'));
});

/* ---------- the optional AI reading ---------- */
test('what the service says about the AI reading is read as plain data', () => {
  assert.equal(M.aiReading(null), null);
  for (const none of [{}, {ai: null}, {ai: 'x'}, {ai: undefined}]) assert.equal(M.aiReading(none), null);
  assert.deepEqual(plain(M.aiReading({ai: {used: true, note: 'x', cost_usd: 0.002}})), {used: true, note: '', refused: false}, 'what it cost is dropped here');
  assert.deepEqual(plain(M.aiReading({ai: {used: false, note: '  It  failed. '}})), {used: false, note: 'It failed.', refused: false});
  assert.match(M.aiReading({ai: {used: 'yes'}}).note, /did not work this time/);
});

test('a note about the account says where to look, without a word about money', () => {
  const REFUSED = 'Apify did not start the AI reading, so this report uses Citebase\u2019s own reading. Open your Apify account to see why.';
  for (const note of ["Your Apify account has no credit left for the AI reading, so this report uses Citebase's own reading.", 'It would cost $0.05.', 'Your usage limit is reached.', 'Billing is off.']) {
    assert.deepEqual(plain(M.aiReading({ai: {used: false, note, cost_usd: null}})), {used: false, note: REFUSED, refused: true}, note);
  }
  for (const note of ["Your pages have too little text for the AI reading, so this report uses Citebase's own reading.", 'The AI service is busy right now, so this report uses Citebase\'s own reading.']) {
    assert.deepEqual(plain(M.aiReading({ai: {used: false, note}})), {used: false, note, refused: false});
  }
});

test('a new competitor is suggested with the reason it is in the list, one line for each reason', () => {
  const why = 'Suggested by AI (tapeturtle.example). Your site does not mention it.';
  const fresh = M.clean({rivals: [{name: 'Crust Corner', why}, {name: 'Oven Street', why: 'Named on your blog'}, {name: 'Bun Yard', why}, {name: 'Loaf Lab'}]});
  const row = plain(M.suggestions(M.clean({name: 'Maple'}), fresh))[0];
  assert.deepEqual(row.whys, ['Crust Corner, Bun Yard: ' + why, 'Oven Street: Named on your blog']);
  assert.deepEqual(plain(M.suggestions(M.clean(null), M.clean({offers: [{name: 'Rye loaf'}]})))[0].whys, []);
});
