'use strict';
// Home drawn the earlier way (home-cards.js): what the lists of the newer data layer look like when these cards take them.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const window = {CB: {hasProjectWork: true, h: () => ({}), s: () => ({})}};
  const context = vm.createContext({window});
  for (const file of ['demo.js', 'nav-map.js', 'days.js', 'compare.js', 'proof.js', 'audit-words.js', 'site-findings.js', 'jobs.js', 'journey.js', 'setup-card.js', 'home-data.js', 'home-queue.js', 'home-cards.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  }
  return window.CB;
}
const CB = load(), C = CB.homeCards, Q = CB.homeQueue;
const plain = value => JSON.parse(JSON.stringify(value));
const DAY = 86400000;
const item = n => ({title: 'Row ' + n, action: {label: 'Open', section: 'outreach', query: 'n=' + n}});

test('each group says how many wait, in words, and only the first row of the first group is strong', () => {
  const q = C.dress({total: 4, groups: [
    {key: 'emails', label: 'Emails', items: [item(1), item(2), item(3)]},
    {key: 'connections', label: 'Connections', items: [item(4)]}]});
  assert.deepEqual(plain(q.groups.map(g => g.countLabel)), ['3 emails waiting', '1 connection waiting']);
  assert.deepEqual(plain(q.groups.map(g => g.items.map(i => i.strong))), [[true, false, false], [false]]);
  assert.equal(q.total, 4);
});

test('"Review all" shows from two rows and only opens the first row', () => {
  const q = C.dress({groups: [{key: 'fixes', label: 'Fixes', items: [item(1), item(2)]}, {key: 'emails', label: 'Emails', items: [item(3)]}]});
  assert.deepEqual(plain(q.groups[0].reviewAll), {label: 'Review all 2', action: item(1).action});
  assert.equal(q.groups[1].reviewAll, null);
});

test('the queue it was given is left as it was', () => {
  const given = {groups: [{key: 'emails', label: 'Emails', items: [item(1)]}]}, before = JSON.stringify(given);
  C.dress(given);
  assert.equal(JSON.stringify(given), before);
});

test('suggested next: three jobs at most, without the fall and the automatic checks that have a card of their own', () => {
  const job = (id, kind, score, action) => ({id, kind, title: id, why: 'why ' + id, score, action: action || {label: 'Open to-do', section: 'todo'}});
  const next = C.suggested({all: [job('fall-ai', 'alarm', 99), job('schedule', 'alarm', 95), job('due', 'todo', 60, {label: 'Run AI check', run: 'aiCheck'}),
    job('alert-0', 'alarm', 80), job('todo-1', 'todo', 40), job('todo-2', 'idea', 30)]});
  assert.equal(next.total, 4);
  assert.deepEqual(plain(next.top.map(n => [n.title, n.help, n.time])), [['due', 'Some help', '2 min'], ['alert-0', 'Big help', '10 min'], ['todo-1', 'Some help', '']]);
  assert.equal(next.top[0].text, 'why due');
});

test('suggested next of an empty plan is an empty list', () => {
  assert.deepEqual(plain(C.suggested({})), {total: 0, top: []});
});

test('the last 14 days: a failed check marks its day, a saved check the others', () => {
  const now = Date.UTC(2027, 1, 14, 12), iso = n => new Date(now - n * DAY).toISOString();
  const d = {attributed_runs: {r1: 'x', r2: 'x'}, audits: [{date: iso(3).slice(0, 10), health_score: 80}]};
  const src = {runs: [{id: 'r1', status: 'FAILED', startedAt: iso(5), finishedAt: iso(5), actorTitle: 'Automatic check'},
    {id: 'r2', status: 'SUCCEEDED', startedAt: iso(1), finishedAt: iso(1), actorTitle: 'Automatic check'}]};
  const days = Q.strip(d, src, now);
  assert.equal(days.length, 14);
  const states = plain(days.map(x => x.state));
  assert.equal(states.filter(s => s === 'bad').length, 1);
  assert.equal(states.filter(s => s === 'ok').length, 2);
  assert.equal(days.find(x => x.state === 'bad').label, 'a check failed');
});
