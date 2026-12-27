'use strict';
// Activity lists the checks Citebase ran, not its own reads and not the visitor's other tools (site/app/pages.js).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {h, clear} = require('./browser/_dom.cjs');

const ACTORS = {
  engine: {username: 'khadinakbar', name: 'citebase', title: 'Citebase: AI search and SEO'},
  answers: {username: 'khadinakbar', name: 'ai-search-brand-monitor', title: 'AI Search Brand Monitor'},
  other: {username: 'khadinakbar', name: 'udemy-coupon-engine', title: 'Udemy coupons'},
  stranger: {username: 'someone', name: 'ai-search-brand-monitor', title: 'Copy'}
};
const RUNS = [
  {id: 'r1', actId: 'answers', status: 'SUCCEEDED', meta: {origin: 'API'}},
  {id: 'r2', actId: 'engine', status: 'RUNNING', meta: {origin: 'STANDBY'}},
  {id: 'r3', actId: 'engine', status: 'SUCCEEDED', meta: {origin: 'API'}},
  {id: 'r4', actId: 'engine', status: 'SUCCEEDED', meta: {origin: 'SCHEDULER'}},
  {id: 'r5', actId: 'other', status: 'SUCCEEDED', meta: {origin: 'WEB'}},
  {id: 'r6', actId: 'stranger', status: 'SUCCEEDED', meta: {origin: 'WEB'}},
  {id: 'r7', actId: 'engine', status: 'SUCCEEDED'}
];
function pages(config) {
  const CB = {h, clear, flows: {}, async apify(method, url) {
    if (url.startsWith('actor-runs?')) return {items: RUNS};
    return ACTORS[url.split('/')[1]];
  }};
  const window = {CB, __CB: config};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../site/app/pages.js'), 'utf8'), {window});
  return CB.pages;
}

test('only checks are listed: no engine reads, no other tools, no copies by someone else', async () => {
  const runs = await pages({dataTools: ['ai-search-brand-monitor', 'citebase']}).citebaseRuns();
  assert.deepEqual(Array.from(runs, r => r.id), ['r1', 'r4']);
  assert.equal(runs[1].actorTitle, 'Automatic check');
});

test('a page without the list of data tools still leaves out other tools of the same maker', async () => {
  const runs = await pages({}).citebaseRuns();
  assert.deepEqual(Array.from(runs, r => r.id), ['r1', 'r4']);
});
