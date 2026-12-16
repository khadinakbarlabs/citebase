// Actions page tags (site/app/action-tags.js): kind of work, priority, who fixes it, job size, proof line.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');

function load() {
  const window = {CB: {}};
  vm.runInNewContext(fs.readFileSync('site/app/action-tags.js', 'utf8'), {window});
  return window.CB.actionTags;
}
const tags = load();
const TODAY = '2027-02-10';
const pick = d => [d.who, d.size];

test('kind comes from the saved finding channel first', () => {
  assert.equal(tags.describe({title: 'x'}, {channel: 'off_page'}, TODAY).kind, 'off_page');
  assert.equal(tags.describe({title: 'x'}, {channel: 'technical'}, TODAY).kind, 'technical');
  assert.equal(tags.describe({title: 'x'}, {channel: 'answers'}, TODAY).kind, 'on_page');
  assert.equal(tags.describe({title: 'x'}, {channel: 'search'}, TODAY).kind, 'on_page');
});

test('without a finding, kind comes from the action fields', () => {
  assert.equal(tags.describe({technical_check: 'canonical'}, null, TODAY).kind, 'technical');
  assert.equal(tags.describe({after_title: 'New title'}, null, TODAY).kind, 'on_page');
  assert.equal(tags.describe({finding_id: 'sample/publisher/timeout.com'}, null, TODAY).kind, 'off_page');
  assert.equal(tags.describe({finding_id: 'sample/site/Slow image'}, null, TODAY).kind, 'technical');
  assert.equal(tags.describe({title: 'Claim the profile'}, null, TODAY).kind, 'general');
});

test('priority: overdue, serious site problem or many answers is high', () => {
  assert.equal(tags.describe({due_date: '2027-02-01'}, null, TODAY).priority.key, 'high');
  assert.equal(tags.describe({}, {channel: 'technical', severity: 'error'}, TODAY).priority.key, 'high');
  const many = tags.describe({}, {channel: 'off_page', observations: 7}, TODAY).priority;
  assert.equal(many.key, 'high');
  assert.match(many.why, /7 saved answers/);
});

test('priority: saved proof is medium, nothing saved is low, closed actions have none', () => {
  assert.equal(tags.describe({evidence: 'Four answers cited it.'}, null, TODAY).priority.key, 'medium');
  assert.equal(tags.describe({}, {channel: 'search', observations: 2}, TODAY).priority.key, 'medium');
  // A search finding's number is impressions, not AI answers, so it never makes an action high.
  assert.equal(tags.describe({}, {channel: 'search', observations: 2100}, TODAY).priority.key, 'medium');
  assert.equal(tags.describe({title: 'x'}, null, TODAY).priority.key, 'low');
  assert.equal(tags.describe({status: 'done', evidence: 'x'}, null, TODAY).priority, null);
  assert.equal(tags.describe({status: 'skipped'}, null, TODAY).priority, null);
});

test('who fixes it and job size follow the kind of work', () => {
  assert.deepEqual(pick(tags.describe({technical_check: 'http_status'}, null, TODAY)), ['Developer', 'Medium job']);
  assert.deepEqual(pick(tags.describe({technical_check: 'canonical'}, null, TODAY)), ['Developer', 'Small job']);
  assert.deepEqual(pick(tags.describe({after_title: 'T'}, null, TODAY)), ['Writer', 'Small job']);
  assert.deepEqual(pick(tags.describe({}, {channel: 'search'}, TODAY)), ['Writer', 'Bigger job']);
  assert.deepEqual(pick(tags.describe({}, {channel: 'off_page'}, TODAY)), ['You (outreach)', 'Medium job']);
  assert.deepEqual(pick(tags.describe({owner: 'Sam'}, null, TODAY)), ['Sam', null]);
});

test('proof line prefers the action evidence, then the finding coverage', () => {
  assert.equal(tags.describe({evidence: 'E', rationale: 'R'}, {coverage: 'C'}, TODAY).evidence, 'E');
  assert.equal(tags.describe({}, {channel: 'off_page', coverage: 'C'}, TODAY).evidence, 'C');
  assert.equal(tags.describe({}, null, TODAY).evidence, '');
});

test('isOpen treats open, in progress and approved as still to do', () => {
  assert.equal(tags.isOpen({status: 'open'}), true);
  assert.equal(tags.isOpen({status: 'approved'}), true);
  assert.equal(tags.isOpen({status: 'done'}), false);
  assert.equal(tags.isOpen({}), true);
});
