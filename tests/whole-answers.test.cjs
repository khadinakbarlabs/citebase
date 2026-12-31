'use strict';
// An AI check that reads whole answers finds more recommendations than one that saw only their start. No page may call that growth.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
const pct = v => v == null ? '–' : Math.round(v * 100) + '%';
function load(files) {
  const window = {CB: {h, s: h, pct, num: String, day: String, short: String, engine: k => k, ecls: k => k, icon: () => h('i', {})}};
  const context = vm.createContext({window, document: {activeElement: null, addEventListener() {}, getElementById: () => new El('div')}, Intl, URL, console});
  for (const file of files) vm.runInContext(fs.readFileSync(path.join(APP, file), 'utf8'), context, {filename: file});
  return window.CB;
}
const round = (name, share, whole, more) => ({snapshot: name, saved_on: '2026-12-01', prompts: 20, judged: 60, recommendation_share: share, read_in_full: whole, engines: ['chatgpt'], by_engine: {}, ...more});
const text = node => node.textContent;

test('checks are counted alike when their answers were read alike, over all and for each AI tool', () => {
  const {sameCounting} = load(['days.js', 'compare.js']).compare;
  const tool = (read, judged = 10) => ({prompts: 10, judged, read_in_full: read});
  assert.equal(sameCounting(round('a', .3, 60), round('b', .3, 58)), true);
  assert.equal(sameCounting(round('a', .3, 0), round('b', .3, 60)), false);
  assert.equal(sameCounting(round('a', .3, 40), round('b', .3, 41)), false); // half read says nothing about the other half
  assert.equal(sameCounting(round('a', .3, undefined), round('b', .3, 0)), true); // an older service says nothing
  assert.equal(sameCounting(round('a', .3, 0, {judged: 0}), round('b', .3, 60)), true);
  const was = round('a', 1, 60, {by_engine: {chatgpt: tool(10), gemini: tool(10)}}), now = round('b', .9, 54, {by_engine: {chatgpt: tool(4), gemini: tool(10)}});
  assert.equal(sameCounting(was, now), false);
  assert.equal(sameCounting(was, now, ['gemini']), true);
  assert.equal(sameCounting(was, now, ['chatgpt']), false);
});

test('Google Sheets gets both numbers of a question counted the same way', () => {
  const {buildTabs} = require('../site/api/_lib/google-sheets.js');
  const tab = buildTabs({history: {questions: [{question: 'Which inbox?', type: 'consideration', answers: 1, recommended: 1, before: {answers: 1, recommended: 0, now_answers: 1, now_recommended: 0}}]}}).find(t => t.title === 'AI answers').values;
  assert.deepEqual(tab[0].slice(3), ['Answers that recommend you', 'Recommended in the round before', 'Recommended now, counted the same way']);
  assert.deepEqual(tab[1].slice(3), [1, 0, 0]);
});

test('the first check that reads whole answers says how its change is counted', () => {
  const CB = load(['days.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'home-data.js']);
  const now = round('dec', .45, 60, {since_last: {previous: 'nov', engines: ['chatgpt'], engines_gone: [], engines_new: [], questions: 20, before: .22, now: .23, change: .01, clear: false, by_engine: {chatgpt: .01}, saved_part_only: true}});
  const moved = CB.compare.since([round('nov', .22, 0), now]);
  assert.deepEqual([moved.change, moved.clear], [1, false]);
  assert.match(moved.text, /read in full/);
  assert.equal(CB.compare.since([round('nov', .22, 0), {...now, since_last: {...now.since_last, saved_part_only: false}}]).text, '');
  const tile = CB.homeData.scores ? CB.homeData.scores({snapshots: [round('nov', .22, 0), now]}).find(s => s.key === 'ai') : null;
  if (tile) assert.deepEqual([tile.word, tile.value, tile.trend.length], ['No clear change', 45, 1]);
});

test('the list of changes gives no number across two ways of counting', () => {
  const CB = load(['days.js', 'compare.js', 'proof.js']);
  const placed = CB.proof.place([['2026-11-15', 'New page'], ['2026-12-10', 'New list']].map(([date, text]) => ({t: CB.proof.time(date), date, text})), ['2026-11-01', '2026-12-01', '2026-12-20']);
  const list = breaks => text(CB.proof.changeList(placed, [.2, .45, .5], pct, {from: 45, to: 50, change: 5, clear: false}, breaks));
  assert.match(list([1]), /Counted another way by the next check/);
  assert.doesNotMatch(list([1]), /20% → 45%/);
  assert.match(list([1]), /45% → 50%/);
  assert.match(list([]), /20% → 45%/);
});

test('the line of the chart starts anew where the counting changed', () => {
  const core = fs.readFileSync(path.join(APP, 'charts.js'), 'utf8'), [trend, compare] = ['answers-trend.js', 'answers-compare.js'].map(f => fs.readFileSync(path.join(APP, f), 'utf8'));
  const draw = (vals, breaks) => { // the pen of paintLineChart
    let d = '', pen = 'M';
    const o = {breaks}, x = i => i, y = v => v;
    const body = /se\.vals\.forEach\(function \(v, i\) \{(.*?)lastI = i; \}\);/.exec(core)[1];
    vals.forEach((v, i) => { [d, pen] = new Function('v', 'i', 'o', 'x', 'y', 'd', 'pen', '(function () {' + body + '}()); return [d, pen];')(v, i, o, x, y, d, pen); });
    return d.trim();
  };
  assert.equal(draw([1, 2, 3], []), 'M0 1 L1 2 L2 3');
  assert.equal(draw([1, 2, 3], [1]), 'M0 1 M1 2 L2 3');
  assert.match(trend, /breaks: breaks/);
  assert.match(compare, /sameCounting\(A, B\)/);
});
