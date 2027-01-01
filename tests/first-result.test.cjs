'use strict';
// First result (site/app/first-result.js): when it is due and what it says. Real saved data only.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(storage) {
  const document = {documentElement: {dataset: {}}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}};
  const window = {CB: {hasProjectWork: true, h: () => ({}), s: () => ({})}, addEventListener() {}, matchMedia: () => ({matches: false, addEventListener() {}})};
  const context = vm.createContext({window, document, localStorage: storage});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/appearance.js'), 'utf8'), context, {filename: 'appearance.js'});
  for (const file of ['demo.js', 'nav-map.js', 'days.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'first-result.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  }
  return window;
}
const plain = value => JSON.parse(JSON.stringify(value));
const memory = () => { const m = new Map(); return {getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}; };
const win = load(memory()), FR = win.CB.firstResult;
const sample = win.CB_DEMO.call('get_history', {project: 'acme-payroll'});

test('the first result is due only with exactly one saved AI check that was not seen yet', () => {
  assert.equal(FR.due('acme', {snapshots: [{}]}, []), true);
  assert.equal(FR.due('acme', {snapshots: []}, []), false);
  assert.equal(FR.due('acme', {}, []), false);
  assert.equal(FR.due('acme', {snapshots: [{}, {}]}, []), false);
  assert.equal(FR.due('acme', {snapshots: [{}]}, ['acme']), false);
  assert.equal(FR.due('acme', {snapshots: [{}]}, ['other']), true);
  assert.equal(FR.due('', {snapshots: [{}]}, []), false);
});

test('seen is remembered per project with the other display choices', () => {
  assert.deepEqual(plain(FR.seenList()), []);
  FR.markSeen('acme');
  FR.markSeen('acme');
  assert.deepEqual(plain(FR.seenList()), ['acme']);
  assert.deepEqual(plain(win.CitebasePrefs.get().resultSeen), ['acme']);
});

test('a project with no AI number has no first result', () => {
  assert.equal(FR.model({}), null);
  assert.equal(FR.model({brand: {name: 'Acme'}, snapshots: []}), null);
});

test('the model reads the saved score and the place among rivals', () => {
  const m = FR.model(sample);
  const ai = win.CB.homeData.scores(sample)[0];
  assert.equal(m.value, ai.value);
  assert.deepEqual(plain(m.headline), ['AI tools recommend you in ', ai.value + '%', ' of their answers to buying questions.']);
  assert.ok(m.rows.length >= 2);
  assert.equal(m.rows.filter(r => r.you).length, 1);
  assert.equal(m.rows.find(r => r.you).place, m.place);
  assert.deepEqual(plain(m.rows.map(r => r.share)), plain(m.rows.map(r => r.share)).sort((a, b) => b - a));
  assert.match(m.line, m.place === 1 ? /^You are 1st of \d+ brands/ : /is 1st\. You are \d+(st|nd|rd|th) of \d+ brands\.$/);
});

test('with no rivals the result is a starting point, with no made-up place', () => {
  const alone = Object.assign({}, sample, {rivals: {brands: []}});
  const m = FR.model(alone);
  assert.equal(m.place, null);
  assert.equal(m.rows.length, 0);
  assert.match(m.line, /starting point/);
});

test('no confetti: the ring is the celebration, and it is told the length it draws in from', () => {
  const drawn = [], lengths = [];
  const piece = (tag, attrs) => { drawn.push((attrs && attrs.class) || tag);
    return {style: {setProperty(name, value) { if (name === '--ring-len') lengths.push(Number(value)); }}, appendChild() {}, remove() {}}; };
  Object.assign(win.CB, {h: piece, s: piece, icon: () => null});
  const some = FR.model(sample);
  assert.ok(some.value > 0);
  for (const m of [some, {...some, value: 0}]) { drawn.length = 0; FR.panel(m); assert.ok(!drawn.some(c => /confetti/.test(c)), 'confetti'); assert.ok(drawn.includes('fr-ring-value')); }
  const round = 2 * Math.PI * 52;
  assert.deepEqual(lengths.map(l => Math.round(l)), [Math.round(round * some.value / 100), 0]);
  // Home below it has the one strong button: the next step.
  assert.ok(drawn.includes('btn big ghost fr-go'));
});

test('place words', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map(FR.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
});
