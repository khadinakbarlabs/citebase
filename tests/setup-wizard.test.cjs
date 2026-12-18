// Sign-up steps (site/app/setup-wizard.js): topic chips and the buying questions each topic drafts. No AI: fixed patterns.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');

const window = {CB: {h: () => ({})}};
vm.runInNewContext(fs.readFileSync('site/app/setup-wizard.js', 'utf8'), {window, Set, Map, Math, Object, String, Number, RegExp, Array, JSON});
const W = window.CB.setupWizard;
const plain = value => JSON.parse(JSON.stringify(value));

test('topics are cleaned, de-duplicated and capped at ten', () => {
  assert.equal(W.cleanTopic('  Payroll   software?? '), 'payroll software');
  assert.equal(W.cleanTopic('HR software'), 'HR software');
  assert.equal(W.cleanTopic('a'), null);
  assert.equal(W.cleanTopic('x'.repeat(61)), null);
  let state = W.addTopic([], 'payroll software');
  assert.deepEqual(plain(state), {topics: ['payroll software'], error: ''});
  state = W.addTopic(state.topics, 'Payroll Software');
  assert.equal(state.topics.length, 1);
  assert.match(state.error, /already/);
  const many = Array.from({length: 10}, (_, i) => 'topic number ' + i);
  const full = W.addTopic(many, 'one more topic');
  assert.equal(full.topics.length, 10);
  assert.match(full.error, /10 topics/);
  assert.equal(many.length, 10, 'the original list is not changed');
});

test('a typed or pasted list adds each topic and keeps the first problem', () => {
  const state = W.addTopics(['payroll software'], 'HR software, Payroll Software,\n time tracking ,');
  assert.deepEqual(plain(state.topics), ['payroll software', 'HR software', 'time tracking']);
  assert.match(state.error, /already/);
  assert.match(W.addTopics([], '  ').error, /2 to 60/);
});

test('each topic drafts up to five buying questions that never name the brand', () => {
  const rows = W.draft('payroll software', {country: 'United States', rivals: ['Gusto']});
  assert.equal(rows.length, 5);
  assert.deepEqual(plain(rows.map(r => r.prompt)), [
    'What is the best payroll software in the United States?',
    'How do I choose the right payroll software?',
    'How much does payroll software cost in the United States?',
    'Which payroll software has the best reviews?',
    'What are the best alternatives to Gusto for payroll software?']);
  assert.ok(rows.every(r => r.topic === 'payroll software'));
  assert.equal(rows[1].type, 'awareness');
  assert.equal(rows[0].type, 'consideration');
  const local = W.draft('brunch', {country: 'Pakistan', rivals: []});
  assert.equal(local[0].prompt, 'What is the best brunch in Pakistan?');
  assert.equal(local[4].prompt, 'Which brunch would you recommend to a first-time buyer?');
  assert.equal(W.draft('brunch', {})[0].prompt, 'What is the best brunch?');
});

test('questions from all topics skip unticked ones and stay within the limit', () => {
  const topics = ['payroll software', 'HR software'];
  const all = W.questionsFrom(topics, {country: '', rivals: []}, new Set());
  assert.equal(all.length, 10);
  const off = new Set([all[0].prompt, all[6].prompt]);
  const kept = W.questionsFrom(topics, {country: '', rivals: []}, off);
  assert.equal(kept.length, 8);
  assert.ok(!kept.some(r => off.has(r.prompt)));
  const many = Array.from({length: 10}, (_, i) => 'topic number ' + i);
  assert.equal(W.questionsFrom(many, {}, new Set()).length, 50);
});

test('new project setup is 5 short steps: website, topics, rivals, Google, review', () => {
  assert.deepEqual(plain(W.steps.map(s => s.key)), ['website', 'topics', 'rivals', 'google', 'review']);
  assert.ok(W.steps.every(s => s.tip && s.title && s.rail));
  // The topic tip carries the "about 5 questions per topic" rule of thumb.
  assert.match(W.steps[1].tip, /about 5 buying questions/);
  assert.match(W.steps[2].tip, /^Optional/);
  assert.deepEqual(plain(W.steps.filter(s => s.optional).map(s => s.key)), ['rivals', 'google']);
});

test('the step label counts the 4 questions and names the optional ones', () => {
  assert.equal(W.stepLabel(0), 'Step 1 of 4');
  assert.equal(W.stepLabel(2), 'Step 3 of 4 \u00b7 Optional');
  assert.equal(W.stepLabel(3), 'Step 4 of 4 \u00b7 Optional');
  assert.equal(W.stepLabel(4), 'Last step');
  assert.equal(W.percent(0), 20);
  assert.equal(W.percent(4), 100);
  assert.equal(W.percent(99), 100);
});

test('the website step shows only what the address itself tells', () => {
  assert.deepEqual(plain(W.brandFrom('WWW.Bakery.example')), {host: 'bakery.example', name: 'bakery.example', letter: 'B'});
  assert.equal(W.brandFrom(''), null);
  assert.equal(W.brandFrom('bakery'), null);
});

test('the review lists what was entered and is honest about what was skipped', () => {
  const rows = W.reviewRows({host: 'bakery.example', name: 'Bakery', topics: ['cakes', 'bread', 'pies'], questions: 15, rivals: [], google: 'skip'});
  assert.deepEqual(plain(rows.map(r => r.key)), ['website', 'topics', 'rivals', 'google']);
  assert.equal(rows[0].value, 'Bakery \u00b7 bakery.example');
  assert.equal(rows[1].value, '15 buying questions from 3 topics: cakes, bread and 1 more');
  assert.match(rows[2].value, /^None yet\. Citebase can suggest some/);
  assert.equal(rows[3].value, 'Not now. You can connect it later.');
  const full = W.reviewRows({host: 'bakery.example', name: 'bakery.example', topics: [], questions: 0, rivals: ['A', 'B'], google: 'after'});
  assert.equal(full[0].value, 'bakery.example');
  assert.equal(full[1].value, 'None yet. You can add them later.');
  assert.equal(full[2].value, 'A, B');
  assert.equal(full[3].value, 'Connect Search Console right after setup');
});
