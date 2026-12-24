// Buying questions drafted from one topic, and the first guess at a brand name (site/app/question-drafts.js).
// No AI: fixed patterns. The setup report and the sample project both use them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');

const window = {CB: {}};
vm.runInNewContext(fs.readFileSync('site/app/question-drafts.js', 'utf8'), {window});
const W = window.CB.questionDrafts;
const plain = value => JSON.parse(JSON.stringify(value));

test('a topic is tidied, and one that cannot be used says why', () => {
  assert.equal(W.cleanTopic('  Payroll   software?? '), 'payroll software');
  assert.equal(W.cleanTopic('HR software'), 'HR software');
  assert.equal(W.cleanTopic('a'), null);
  assert.equal(W.cleanTopic('x'.repeat(61)), null);
  assert.equal(W.topicError('CRM for small teams'), '');
  assert.match(W.topicError('  '), /2 to 60/);
  assert.match(W.topicError('What is the best CRM for a small team?'), /full question/);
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

test('questions read as real questions for any kind of topic', () => {
  const first = (topic, ctx) => plain(W.draft(topic, ctx || {country: 'United States'}).map(r => r.prompt));
  assert.deepEqual(first('best payroll software for small business').slice(0, 2), [
    'What is the best payroll software for small business in the United States?', 'How do I choose the right payroll software for small business?']);
  assert.deepEqual(first('the best brunch').slice(0, 2), ['What is the best brunch in the United States?', 'How do I choose the right brunch?']);
  assert.deepEqual(first('invoicing'), [
    'What is the best way to handle invoicing in the United States?', 'How do I choose the right tool or service for invoicing?',
    'How much does it cost to get help with invoicing in the United States?', 'Which tools or services for invoicing have the best reviews?',
    'What would you recommend for invoicing to a first-time buyer?']);
  assert.equal(first('bookkeeping')[0], 'What is the best way to handle bookkeeping in the United States?');
  assert.equal(first('email marketing', {rivals: ['Mailchimp']})[4], 'What are the best alternatives to Mailchimp for email marketing?');
  assert.deepEqual(first('coffee shop in Leeds'), [
    'What is the best coffee shop in Leeds?', 'How do I choose a good coffee shop in Leeds?', 'Which coffee shop in Leeds has the best reviews?',
    'Which coffee shop in Leeds would you recommend to a first-time visitor?']);
  assert.equal(first('plumber near me')[0], 'What is the best plumber near me?');
  assert.deepEqual(first('running shoes').slice(0, 4), [
    'What are the best running shoes in the United States?', 'How do I choose the right running shoes?',
    'How much do running shoes cost in the United States?', 'Which running shoes have the best reviews?']);
  assert.equal(first('clothing')[0], 'What is the best clothing in the United States?');
  assert.equal(first('web hosting')[0], 'What is the best web hosting in the United States?');
  assert.equal(first('CRM')[2], 'How much does CRM cost in the United States?');
  // No topic ever produces a doubled "best", and every question ends with a question mark.
  ['best CRM', 'best payroll software', 'invoicing tools best for freelancers', 'best invoicing', 'best coffee shop in Leeds', 'the best running shoes'].forEach(topic => {
    first(topic).forEach(q => { assert.doesNotMatch(q, /\bbest\b.*\bbest\b(?! reviews)/i, q); assert.match(q, /\?$/); });
  });
});

test('the address gives a first guess at the name, never the address itself', () => {
  assert.deepEqual(plain(W.brandFrom('WWW.Bakery.example')), {host: 'bakery.example', name: 'Bakery'});
  assert.equal(W.brandFrom('first-relay.example').name, 'First Relay');
  assert.equal(W.brandFrom(''), null);
  assert.equal(W.brandFrom('bakery'), null);
});
