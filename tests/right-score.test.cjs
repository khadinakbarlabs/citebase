'use strict';
// The right score on every page: one length per percentage, words that say what a number counts, one verdict per card,
// and no "All done" beside a number that went down.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h, settle} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
Object.defineProperty(El.prototype, 'style', {get() { return this._style = this._style || {setProperty(name, value) { this[name] = value; }}; }, configurable: true});
El.prototype.querySelectorAll = () => [];
El.prototype.querySelector = () => null;
Object.defineProperty(El.prototype, 'isConnected', {value: true, configurable: true});
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));
const pct = v => v == null ? '–' : Math.round(v * 100) + '%';
function load(files, more = {}) {
  const window = {CB: {h, s: h, pct, num: String, day: String, short: String, hasProjectWork: true, engine: k => k, ecls: k => k, icon: () => h('i', {}),
    nav: {href: (slug, page) => '#/p/' + slug + '/' + page}, journey: {badge: () => h('i', {}), icon: () => h('i', {}), emptyState: o => h('p', {text: o.title})}, ...more}};
  const context = vm.createContext({window, document: {activeElement: null, addEventListener() {}}, Event: class {}, Intl, URL, console});
  for (const file of files) vm.runInContext(read(file), context, {filename: file});
  return window.CB;
}
const brands = [{name: 'Gusto', share: .57, answers: 57}, {name: 'Acme', you: true, share: .5, answers: 50}, {name: 'Deel', share: 0, answers: 0}];
const rivals = {brands, answers: 100, note: ''};
const round = (name, share, more) => ({snapshot: name, saved_on: '2026-12-01', prompts: 20, recommendation_share: share, engines: ['chatgpt'], by_engine: {}, ...more});

/* ---------- bars ---------- */
test('a bar beside a percentage fills that part of its track, on every page', () => {
  const CB = load(['compare.js', 'proof.js', 'page-models.js', 'home-data.js', 'first-result.js', 'answers-page.js']);
  assert.deepEqual([0, .005, .5, 1, 2].map(CB.compare.barWidth), ['0%', '1%', '50%', '100%', '100%']);
  const table = CB.answersPage.rivalsBoard(rivals), older = CB.proof.leaderboard(rivals, pct, () => null);
  for (const board of [table, older]) assert.deepEqual(cls(board, 'board-bar').map(n => n.style.width), ['57%', '50%', '0%']);
  const first = CB.firstResult.panel(CB.firstResult.model({snapshots: [round('baseline', .3)], rivals}), {practice: true});
  assert.deepEqual(cls(first, 'fr-bar-fill').map(n => n.style.width), ['57%', '50%', '0%']);
  for (const file of fs.readdirSync(APP).filter(f => f.endsWith('.js'))) {
    assert.doesNotMatch(read(file), /share \/ (top|scale|max)\b/, file + ' draws a percentage against the biggest one');
  }
});

/* ---------- competitors ---------- */
async function competitors(d) {
  const body = h('div', {}), seen = [];
  const CB = load(['compare.js', 'competitors.js'], {addBox: {guard: () => ({changed: () => false, saved() {}, discard() {}, stop() {}}), free() {}, unsure: () => false},
    loadingView: () => ({stop() {}}), work: async () => null, safeUrl: x => x});
  CB.competitorsUI.render(body, d, 'shop', {rivalsCard: got => { seen.push(got); return h('div', {class: 'ranking'}); }, gapCard: () => h('i', {}), aiCheck() {}});
  await settle();
  return {body, seen};
}
test('Competitors hands the whole project to its ranking, on one scale from 0 to 100 with the You marker', async () => {
  const d = {rivals, snapshots: [round('baseline', .3)], brand: {competitors: ['Gusto', 'Deel']}}, {body, seen} = await competitors(d);
  assert.equal(seen[0], d, 'the card needs the project, not only its rivals');
  assert.equal(cls(body, 'cx-grid')[0].style['--you'], '0.5');
  assert.deepEqual(cls(body, 'cx-bar-fill').map(n => n.style['--cx-w']), ['0.57', '0']);
  assert.match(cls(body, 'cx-you-head')[0].textContent, /Named in AI answers.*You 50%/);
});
test('a rival named as often as you is level, not behind', async () => {
  const same = {brands: [{name: 'Acme', you: true, share: .502}, {name: 'Gusto', share: .498}, {name: 'Deel', share: .1}]};
  const {body} = await competitors({rivals: same, brand: {competitors: ['Gusto', 'Deel']}});
  assert.deepEqual(cls(body, 'cx-lead').map(n => n.children[1].textContent), ['Level', 'You lead']);
});
