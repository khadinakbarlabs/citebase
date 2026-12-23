'use strict';
// Right results in the dashboard: project names, how an answer counted, page counts beside the site score, and what
// a corrected brand name changed. No browser needed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(...files) {
  const window = {CB: {}};
  const context = vm.createContext({window, URL, Intl, console});
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'site', 'app', f), 'utf8'), context);
  return window.CB;
}
const plain = value => JSON.parse(JSON.stringify(value));

test('a site score says how many pages it read', () => {
  const HD = load('home-data.js').homeData;
  const site = pages => HD.scores({audits: [{date: '2026-12-22', health_score: 100, pages_checked: pages}]})[2];
  assert.equal(site(1).changeText, 'First site check · from 1 page');
  assert.match(site(1).help, /1 page says little about a whole site/);
  assert.equal(site(12).changeText, 'First site check · from 12 pages');
  assert.equal(site(null).changeText, 'First site check');
  assert.match(HD.weekSentence({audits: [{date: '2026-12-22', health_score: 100, pages_checked: 1}]}), /good \(100 of 100, from 1 page\)/);
});

test('the projects table keeps the page count and the project’s own name', () => {
  const FD = load('home-data.js', 'full-data.js').fullData;
  const row = FD.row({project: 'acme', brand: 'Acme', label: 'Client: Acme', site: 'https://acme.example', health_score: 90, pages_checked: 1}, null, null);
  assert.equal(row.name, 'Client: Acme');
  assert.equal(row.pages, 1);
  assert.equal(FD.row({project: 'acme', brand: 'Acme'}, null, null).name, 'Acme');
});

test('an answer shows how it counted and the words that made it count', () => {
  const M = load('page-models.js').pageModels;
  const panel = (counted, because) => plain(M.answerPanel({text: 'x', counted_as: counted, because}, {namesYou: false, links: []}, {}));
  assert.deepEqual([panel('recommended', 'My top pick is Acme.').verdict, panel('recommended', 'My top pick is Acme.').because], ['Recommends you', 'My top pick is Acme.']);
  assert.deepEqual([panel('named', '').verdict, panel('named', '').namesYou, panel('named', '').because], ['Names you', true, '']);
  assert.equal(panel('not named', '').verdict, 'Leaves you out');
  assert.equal(M.answerPanel({text: 'x'}, {namesYou: true, links: []}, {}).verdict, 'Names you');  // older service: read from the text
});

test('correcting a name says in plain words what it changed', () => {
  const B = load('brand-details.js').brandDetails;
  const counts = {answers: 3, recommended_before: 0, recommended_after: 2, named_before: 1, named_after: 3, unread: 0};
  assert.equal(B.rescoreText(counts), 'Read 3 saved answers again. 2 recommend you (was 0) and 3 name you (was 1).');
  assert.equal(B.rescoreText({...counts, unread: 1}), 'Read 3 saved answers again. 2 recommend you (was 0) and 3 name you (was 1). 1 was saved only in part and keeps its old result.');
  assert.equal(B.rescoreText({answers: 1, recommended_before: 1, recommended_after: 1, named_before: 1, named_after: 1, unread: 0}), 'Read 1 saved answer again. Nothing changed.');
  assert.equal(B.rescoreText(null), '');
  assert.equal(B.previewText(counts), 'With these names, 2 of 3 saved answers recommend you (now 0) and 3 name you (now 1).');
  assert.equal(B.previewText({...counts, answers: 0}), 'There are no saved answers to try these names on yet.');
});

test('the first result says which name was looked for when nothing was found', () => {
  const FR = load('home-data.js', 'first-result.js').firstResult;
  const d = share => ({brand: {name: 'acme.example'}, snapshots: [{prompts: 1, recommendation_share: share, saved_on: '2026-12-22'}]});
  assert.match(FR.model(d(0)).note, /looked for “acme\.example”/);
  assert.equal(FR.model(d(0.5)).note, '');
});

test('setup proposes a brand name, not a web address, and refuses a question as a topic', () => {
  const W = load('setup-wizard.js').setupWizard;
  assert.deepEqual(plain(W.brandFrom('www.mailotter.com')), {host: 'mailotter.com', name: 'Mailotter', letter: 'M'});
  assert.equal(W.brandFrom('first-relay.example').name, 'First Relay');
  const out = W.addTopic([], 'What is the best CRM for a small team?');
  assert.deepEqual(plain(out.topics), []);
  assert.match(out.error, /full question/);
  assert.deepEqual(plain(W.addTopic([], 'CRM for small teams').topics), ['CRM for small teams']);
});
