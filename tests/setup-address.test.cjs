'use strict';
// The address a new project is saved with (site/app/setup-report-model.js): the one the website really uses.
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
// What audit_site answers: site is the host the read ended on, first the page it opened, part the business's own folder.
const audit = (site, first, part, names) => ({site, status: 'ok', pages_checked: 3, health_score: 70, subscores: {}, counts: {}, problems: [], key_pages: [first || site + '/'],
  business: {name: 'Oat Bakery', other_names: names || [], site: part || site}});
const draftOf = (typed, reply) => S.withRead(S.start(typed), S.reading(null, reply));
const saved = (typed, reply) => { const b = plain(S.saveArgs(draftOf(typed, reply), 'oat', true)).brand; return [b.domain, b.site, b.aliases]; };

test('www. or https: the address the website really uses is saved, with the typed folder', () => {
  assert.deepEqual(saved('https://oat.example/', audit('https://www.oat.example')), ['oat.example', 'https://www.oat.example/', []]);
  assert.deepEqual(saved('http://www.oat.example/', audit('https://oat.example')), ['oat.example', 'https://oat.example/', []]);
  assert.deepEqual(saved('https://oat.example/leeds?a=1', audit('https://www.oat.example', 'https://www.oat.example/leeds')), ['oat.example', 'https://www.oat.example/leeds?a=1', []]);
  assert.deepEqual(saved('http://oat.example./', audit('https://oat.example')), ['oat.example', 'https://oat.example/', []]);
  assert.deepEqual(saved('http://oat.example/', audit('http://oat.example')), ['oat.example', 'http://oat.example/', []], 'a website without https keeps http');
  assert.deepEqual(saved('https://market.example/maker/oat', audit('https://market.example', 'https://market.example/maker/oat', 'https://market.example/maker/oat')), ['market.example', 'https://market.example/maker/oat', []]);
});
test('another domain: the project is saved with it, and the typed one stays as another name of the business', () => {
  const reply = audit('https://oat.agency', '', '', ['Oat']);
  assert.deepEqual(saved('https://www.oldoat.example/', reply), ['oat.agency', 'https://oat.agency/', ['Oat', 'oldoat.example']]);
  for (const front of ['/en-gb/', '/home', '/index.php', '/us/en/']) {
    assert.deepEqual(saved('https://oldoat.example/', audit('https://oat.agency', 'https://oat.agency' + front)), ['oat.agency', 'https://oat.agency/', ['oldoat.example']], front);
  }
  const parts = plain(S.businessParts(draftOf('https://oldoat.example/', reply)));
  assert.deepEqual(parts.map(p => [p.source, p.business.other_names]), [['site', undefined], ['person', ['Oat', 'oldoat.example']]]);
  const dropped = S.edit(draftOf('https://oldoat.example/', reply), 'other_names', ['Oat']);
  assert.deepEqual(plain(S.saveArgs(dropped, 'oat', true)).brand.aliases, ['Oat'], 'the person can take the old address out');
  const many = Array.from({length: 20}, (_, i) => 'Oat ' + i);
  assert.deepEqual([saved('https://oldoat.example/', audit('https://oat.agency', '', '', many))[2].length, saved('https://oldoat.example/', audit('https://oat.agency', '', '', many))[2][19]], [20, 'oldoat.example']);
});
test('a shop page on a website many share: its folder is the website, and the customer\'s own domain stays the domain', () => {
  assert.deepEqual(saved('https://oat.example/', audit('https://www.etsy.com', 'https://www.etsy.com/shop/oat', 'https://www.etsy.com/shop/oat')), ['oat.example', 'https://www.etsy.com/shop/oat', ['oat.example']]);
  assert.deepEqual(saved('https://oat.example/shop', audit('https://www.etsy.com', 'https://www.etsy.com/shop/oat', 'https://www.etsy.com/shop/oat')), ['oat.example', 'https://www.etsy.com/shop/oat', []]);
  assert.deepEqual(saved('https://oatshop.example/', audit('https://linktr.ee', 'https://linktr.ee/oatbakery', 'https://linktr.ee/oatbakery')).slice(0, 2), ['oatshop.example', 'https://linktr.ee/oatbakery']);
});
test('a sign-in page or a page inside a stranger\'s website never becomes the address', () => {
  for (const [site, first] of [['https://accounts.google.com', 'https://accounts.google.com/v3/signin/identifier'], ['https://login.oat.example', 'https://login.oat.example/'],
    ['https://www.youtube.com', 'https://www.youtube.com/@oat'], ['https://parking.example', 'https://parking.example/buy/oat.example']]) {
    assert.deepEqual(saved('https://www.oat.example/', audit(site, first)), ['oat.example', 'https://www.oat.example/', []], site);
  }
});
test('nothing read, an address with no page list, or one that is too long: the typed address stays', () => {
  assert.deepEqual(saved('https://oat.example/', {...audit('https://oat.agency'), key_pages: []}), ['oat.example', 'https://oat.example/', []]);
  assert.equal(S.website(S.start('https://oat.example/')).address, 'https://oat.example/');
  assert.equal(S.website({...S.start('https://oat.example/'), audit: {site: 'https://www.oat.example', status: 'unreadable'}}).address, 'https://oat.example/');
  const long = 'https://oat.example/' + 'a'.repeat(180);
  assert.equal(S.website({...S.start(long), audit: audit('https://www.oat.example')}).address, long);
});
test('a sub-domain of the same business keeps the main domain', () => {
  assert.deepEqual(saved('https://oat.example/', audit('https://shop.oat.example')), ['oat.example', 'https://shop.oat.example/', []]);
  assert.deepEqual(saved('https://blog.oat.example/', audit('https://www.oat.example')), ['oat.example', 'https://www.oat.example/', []]);
});
test('Save pressed again after a lost reply finishes the project it made; another project of that website is offered', () => {
  const draft = S.knowing(draftOf('https://oldoat.example/', audit('https://oat.agency')), []);
  const first = plain(S.placeFor(draft, null, [], '')), kept = {...draft, project: first.create};
  const list = [{project: first.create, site: plain(S.saveArgs(kept, first.create, true)).brand.site}];
  assert.deepEqual(plain(S.placeFor(kept, kept, list, first.create)), {finish: first.create});
  const before = S.knowing(S.start('https://oldoat.example/'), [{project: 'oat', site: 'https://oat.agency/'}]);
  const read = S.withRead(before, S.reading(null, audit('https://oat.agency')));
  assert.deepEqual(plain(S.placeFor(read, null, [{project: 'oat', site: 'https://oat.agency/'}], '')), {elsewhere: {project: 'oat', site: 'https://oat.agency/'}, sure: false});
});
test('a typed address is known by where it leads: the draft that is kept here knows it before anything is read', () => {
  const other = [{project: 'oat', site: 'https://oat.agency/'}], draft = draftOf('https://oldoat.example/', audit('https://oat.agency'));
  assert.equal(S.findSite(other, 'https://oldoat.example/', draft).project, 'oat');
  assert.equal(S.findSite(other, 'https://oldoat.example/', null), null);
  assert.equal(S.findSite(other, 'https://www.oat.agency/about', null).project, 'oat');
  assert.equal(S.findSite([], 'https://oldoat.example/', draft), null);
});
test('two domains that lead to two shops on one website are two websites', () => {
  const jane = {project: 'jane', site: 'https://www.etsy.com/shop/OatJane'};
  const leadsTo = (typed, shop) => S.withRead(S.knowing(S.start(typed), []), S.reading(null, audit('https://www.etsy.com', shop, shop)));
  assert.deepEqual(plain(S.placeFor(leadsTo('https://beanbob.example/', 'https://www.etsy.com/shop/beanbob'), null, [jane], '')), {create: 'etsy-com'});
  assert.deepEqual(plain(S.placeFor(leadsTo('https://oat-jane.example/', 'https://www.etsy.com/shop/oatjane'), null, [jane], '')).elsewhere, jane, 'a second domain of the same shop');
});
test('every page of a website asks about the project that is saved for it, whatever page that one was saved with', () => {
  for (const [saved, typed] of [['https://oat.example/', '/shop/oats'], ['https://oat.example/bread.html', '/about.html'], ['https://oat.example/collections/oats', '/collections/rye?utm_source=mail'], ['https://www.oat.example/bread.html', '/']]) {
    const oat = {project: 'oat', site: saved}, address = 'https://oat.example' + typed;
    assert.equal((S.findSite([oat], address) || {}).project, 'oat', saved + ' and ' + typed);
    assert.deepEqual(plain(S.placeFor(S.knowing(draftOf(address, audit('https://oat.example', address)), []), null, [oat], '')).elsewhere, oat, 'also at Save');
  }
});
test('a website that sends some countries elsewhere: the person can stay with the typed address', () => {
  const kept = S.keepTyped(draftOf('https://oat.example/', audit('https://oat.agency', '', '', ['Oat'])));
  assert.deepEqual(plain(S.saveArgs(kept, 'oat', true)).brand, {name: 'Oat Bakery', domain: 'oat.example', site: 'https://oat.example/', aliases: ['Oat'], competitors: []});
  assert.equal(S.website(kept).led, 'oat.agency', 'the report still says where the facts come from');
  assert.deepEqual(plain(S.businessParts(kept)).map(p => p.business.other_names), [['Oat'], undefined], 'the other names are what the website says');
  const again = S.withRead(S.unpack(S.pack(kept, 5), 6), S.reading(null, audit('https://oat.agency')));
  assert.deepEqual([S.website(again).address, plain(S.view(again).other_names)], ['https://oat.example/', []], 'after a reload and another read too');
});
test('the check says that the address forwards: the new address is saved and the old one still counts', () => {
  const forwards = (to, more) => ({...audit('https://oat.agency'), key_pages: [], score_version: 2, notes: [{kind: 'forwarded', text: 'This address forwards to oat.agency.', to}], ...more});
  assert.deepEqual(saved('https://oldoat.example/', forwards('https://oat.agency/')), ['oat.agency', 'https://oat.agency/', ['oldoat.example']]);
  assert.deepEqual(saved('https://oldoat.example/home', forwards('https://oat.agency/')), ['oat.agency', 'https://oat.agency/', ['oldoat.example']], 'a front page typed in full is the same website');
  assert.deepEqual(saved('https://oldoat.example/', forwards('https://oat.agency/en', {site: ''})), ['oat.agency', 'https://oat.agency/', ['oldoat.example']]);
  assert.deepEqual(saved('https://oldoat.example/', forwards('https://login.oat.agency/', {site: 'https://login.oat.agency'})), ['oldoat.example', 'https://oldoat.example/', []]);
  assert.deepEqual(saved('https://oldoat.example/', forwards('https://parking.example/buy/oldoat', {site: 'https://parking.example'})), ['oldoat.example', 'https://oldoat.example/', []]);
  assert.deepEqual(saved('https://oldoat.example/', forwards('javascript:alert(1)', {site: ''})), ['oldoat.example', 'https://oldoat.example/', []]);
});
test('a name in another alphabet is shown as typed and saved as the address the web uses', () => {
  const draft = S.start(new URL('https://bäckerei.example/').href);
  assert.equal(S.shownHost(draft.address), 'bäckerei.example');
  assert.equal(S.hostOf(draft.address), 'xn--bckerei-5wa.example');
  assert.doesNotMatch(S.view(draft).name, /xn/i);
});
