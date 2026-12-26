'use strict';
// Site check findings in plain words (site/app/audit-words.js). The setup report never shows a check's code name.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const window = {CB: {}};
vm.runInNewContext(fs.readFileSync(path.join(root, 'site/app/audit-words.js'), 'utf8'), {window});
const W = window.CB.auditWords;
const plain = value => JSON.parse(JSON.stringify(value));

test('a check is told as a problem, without codes, and counts the pages it concerns', () => {
  assert.deepEqual(plain(W.say({check: 'XML sitemap reachable', detail: 'https://a.example/sitemap.xml -> x (404, 0 urls)', example_urls: []})),
    {title: 'Your site has no sitemap search engines can open', detail: '', pages: 0});
  const urls = ['https://a.example/1', 'https://a.example/2', 'https://a.example/3'];
  assert.equal(W.say({check: 'Broken internal pages (4xx/5xx)', detail: '7 found', example_urls: urls}).pages, 7);
  assert.equal(W.say({check: 'Image alt text', detail: '12 images missing alt on 4 pages', example_urls: urls}).pages, 4);
  assert.equal(W.say({check: 'Exactly one H1', detail: '0 missing, 4 multiple', example_urls: urls}).pages, 0, 'no number is better than a wrong one');
  assert.equal(W.say({check: 'Title tag present', detail: '2 missing', example_urls: urls.slice(0, 2)}).pages, 2);
});

test('the longer check name wins over the shorter one it starts with', () => {
  assert.equal(W.say({check: 'Meta description present'}).title, 'Your home or selling pages have no summary for search results');
  assert.equal(W.say({check: 'Meta description 70-160 chars'}).title, 'Some search summaries are too short or too long');
});

test('a check nobody has words for keeps its name and drops a coded detail', () => {
  assert.deepEqual(plain(W.say({check: 'Opening hours', detail: 'The page shows two different times.'})), {title: 'Opening hours', detail: 'The page shows two different times.', pages: 0});
  assert.equal(W.say({check: 'Opening hours', detail: 'GET /hours -> 500'}).detail, '');
});

test('every check the service can explain has plain words here', () => {
  const file = path.join(root, 'connector/fix_rules.py');
  const rules = fs.readFileSync(fs.existsSync(file) ? file : path.join(root, 'connector/tools.py'), 'utf8').split('STEP_RULES = [')[1].split('\n]')[0];
  const names = [...rules.matchAll(/^ {4}\("([^"]+)",/gm)].map(m => m[1]);
  assert.ok(names.length > 40);
  assert.deepEqual(names.filter(name => !W.known(name)), []);
  // First match counts, so a short name must never stand in front of a longer one it would swallow.
  for (const name of names) assert.equal(W.known(name)[0], name);
});

test('the three checks that can hide a whole site have words, and say they are fine when they pass', () => {
  for (const check of ['Site hidden from search engines', 'Site names another website as the original', 'Most pages do not open']) {
    assert.notEqual(W.say({check}).title, check);
    assert.notEqual(W.passed(check), check);
  }
});

test('the missing pages are named', () => {
  const say = names => W.say({check: 'About, contact, privacy and terms pages', names}).title;
  assert.equal(say(['privacy']), 'Your site has no privacy page');
  assert.equal(say(['privacy', 'contact']), 'Your site has no contact or privacy page');
  assert.equal(say(['about', 'contact', 'privacy', 'terms']), 'Your site has no about, contact, privacy or terms page');
  assert.equal(say(undefined), 'An about, contact, privacy or terms page is missing');
  assert.equal(say(['<b>shop</b>']), 'An about, contact, privacy or terms page is missing', 'only the four names of the contract');
});

test('the number of pages comes from the check itself; nothing means the whole site', () => {
  const urls = ['https://a.example/1', 'https://a.example/2', 'https://a.example/3'];
  assert.equal(W.say({check: 'Title length 30-60 chars', detail: '9 outside range', pages: 4, example_urls: urls}).pages, 4);
  assert.equal(W.say({check: 'XML sitemap reachable', detail: '12 pages', pages: null, example_urls: urls}).pages, 0);
});

test('prices are only blamed on a pricing page when there is one', () => {
  assert.equal(/pricing page/.test(W.say({check: 'Prices shown as text', example_urls: []}).title), false);
  assert.equal(W.say({check: 'Prices shown as text', example_urls: ['https://a.example/pricing']}).title, 'Your pricing page shows no price as text');
});

test('a missing default language page is optional, never wrong', () => {
  const title = W.say({check: 'hreflang x-default'}).title;
  assert.match(title, /optional/);
  assert.equal(/wrong/.test(title), false);
  assert.match(W.say({check: 'hreflang return links'}).title, /language versions/);
});

test('every check that passed is said in plain words too', () => {
  for (const [name] of W.all) assert.equal(/H1|JSON|robots\.txt|hreflang|noindex|canonical|E-E-A-T|byte|schema/i.test(W.passed(name)), false, name);
  assert.equal(W.passed('Opening hours'), 'Opening hours');
  assert.equal(W.passed('Product structured data has its required fields'), 'Business details for search engines are complete');
});
