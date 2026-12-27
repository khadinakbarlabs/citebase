'use strict';
// One list of work: the same count on every screen and each job once.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../site/app/jobs.js'), 'utf8'), {window});
const J = window.CB.jobs, plain = v => JSON.parse(JSON.stringify(v));
const job = (id, kind, score, more) => ({id, kind, score, title: id, ...more});

test('an open to-do is one that is not finished, skipped or seen live on the page', () => {
  const actions = [{status: 'open'}, {}, {status: 'in_progress'}, {status: 'approved'}, {status: 'done'}, {status: 'skipped'},
    {status: 'approved', recheck: {status: 'verified'}}, {status: 'open', recheck: {status: 'mismatch'}}, null];
  assert.equal(J.openCount(actions), 5);
  assert.equal(J.openCount(null), 0);
});

test('a to-do takes the place of the finding it came from, and a site problem is there once', () => {
  const jobs = [job('find-1', 'idea', 90), job('act-1', 'todo', 10, {finding: 'find-1'}), job('a', 'idea', 5, {check: 'Title tag', title: 'A title is missing'}),
    job('b', 'idea', 4, {check: 'Title tag', title: 'A title is missing on /x'}), job('c', 'idea', 3, {title: 'Same words'}), job('d', 'idea', 2, {title: 'same words.'})];
  assert.deepEqual(plain(J.once(jobs).map(j => j.id)), ['act-1', 'a', 'c']);
});

test('alarms and setup steps come first, then whatever helps most', () => {
  const plan = J.plan([job('idea', 'idea', 60), job('todo', 'todo', 50), job('setup', 'setup', 1), job('fall', 'alarm', 5)], [{status: 'open'}]);
  assert.equal(plan.next.id, 'fall');
  assert.deepEqual(plain(plan.rest.map(j => j.id)), ['setup', 'idea', 'todo']);
  assert.equal(plan.todos, 1);
  assert.equal(plan.ideas, 1);
});

test('to-dos that could not be read are not known, never none', () => {
  assert.equal(J.plan([], null).todos, null);
  assert.equal(J.plan([], []).todos, 0);
  assert.equal(J.plan([], []).next, null);
});

test('the sentence about the to-dos', () => {
  assert.equal(J.sentence([], '2026-12-27'), 'You have no open to-dos.');
  assert.equal(J.sentence([{status: 'open', due_date: '2026-12-26'}], '2026-12-27'), 'You have 1 open to-do, 1 is late.');
  assert.equal(J.sentence([{status: 'open', due_date: '2026-12-27'}, {}], '2026-12-27'), 'You have 2 open to-dos.');
});

test('two saved to-dos with the same words are two to-dos, and each still covers its idea', () => {
  const jobs = [job('1', 'todo', 50, {title: 'Fix the title'}), job('2', 'todo', 49, {title: 'Fix the title'}), job('2', 'todo', 49, {title: 'Fix the title'}), job('i', 'idea', 90, {title: 'fix the title.'})];
  assert.deepEqual(plain(J.once(jobs).map(j => j.id)), ['1', '2']);
});

test('a to-do saved from the page of a question takes the place of the idea about that question', () => {
  assert.deepEqual(plain(J.once([job('i', 'idea', 90, {prompt: 'q1'}), job('t', 'todo', 5, {finding: 'question/q1'}), job('k', 'idea', 9, {prompt: 'q2'})]).map(j => j.id)), ['t', 'k']);
});
