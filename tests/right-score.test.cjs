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
  const CB = load(['days.js', 'compare.js', 'proof.js', 'page-models.js', 'home-data.js', 'first-result.js', 'answers-page.js']);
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
  const CB = load(['days.js', 'compare.js', 'competitors.js'], {addBox: {guard: () => ({changed: () => false, saved() {}, discard() {}, stop() {}}), free() {}, unsure: () => false},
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

/* ---------- what a number counts ---------- */
test('the share is said as a part of the answers, not as a number of questions', () => {
  const CB = load(['days.js', 'compare.js', 'proof.js', 'home-data.js', 'home-queue.js', 'first-result.js']);
  const d = {snapshots: [round('baseline', .31)], rivals};
  assert.match(CB.homeData.weekSentence(d), /^AI tools recommend you in 31% of their answers to buying questions\./);
  assert.match(CB.homeQueue.week(d, {}, Date.parse('2026-12-02T12:00:00Z'))[0].text, /recommended in 31% of answers to buying questions$/);
  assert.equal(CB.firstResult.model(d).headline.join(''), 'AI tools recommend you in 31% of their answers to buying questions.');
  for (const file of fs.readdirSync(APP).filter(f => f.endsWith('.js'))) assert.doesNotMatch(read(file), /% of buying questions/, file);
});
test('Home and Competitors say named beside a named share', () => {
  assert.match(read('home.js'), /'How often AI names you and your rivals'/);
  assert.match(read('competitors.js'), /stat\('AI names you'/);
});
test('the range under the big number is called likely, with one line on why, and named is never under recommended', () => {
  const CB = load(['days.js', 'compare.js', 'home-data.js', 'home-queue.js', 'page-models.js', 'answers-page.js']);
  const card = (share, named) => CB.answersPage.leadCard({snapshots: [round('baseline', share, {rs_low: .16, rs_high: .44})],
    rivals: {brands: [{name: 'Acme', you: true, share: named}, {name: 'Gusto', share: .2}]}}, {}, () => {}).node;
  assert.equal(cls(card(.3, .5), 'c4-range')[0].textContent, 'Likely 16% to 44%');
  assert.match(cls(card(.3, .5), 'c4-why')[0].textContent, /answer a little differently each time/);
  assert.match(cls(card(.3, .5), 'c4-yard')[0].textContent, /^Named in 50%/);
  assert.equal(cls(card(.67, .4), 'c4-yard').length, 0, 'recommended counts per question and named per answer: two sums that do not fit on one card');
});

/* ---------- one verdict ---------- */
test('the first result never praises a place beside "AI tools do not recommend you yet"', () => {
  const {firstResult} = load(['days.js', 'compare.js', 'home-data.js', 'first-result.js']);
  const line = (value, mine, theirs) => firstResult.model({snapshots: [round('baseline', value)], rivals: {brands: [{name: 'Acme', you: true, share: mine}, {name: 'Gusto', share: theirs}, {name: 'Deel', share: 0}]}}).line;
  assert.equal(line(.3, .5, .4), 'You are 1st of 3 brands. Great start.');
  assert.equal(line(.3, .5, .5), 'AI names you and Gusto most often of 3 brands.');
  assert.equal(line(0, .5, .5), 'They do name you, as often as Gusto.');
  assert.equal(line(0, .5, .4), 'They do name you, more often than any rival.');
  assert.match(line(0, 0, 0), /starting point/);
  assert.equal(line(0, .1, .4), 'Gusto is 1st. You are 2nd of 3 brands.');
});
test('two brands with one share have one place', () => {
  const CB = load(['days.js', 'compare.js', 'page-models.js', 'home-data.js', 'first-result.js']);
  const tie = {brands: [{name: 'Acme', you: true, share: .5}, {name: 'Gusto', share: .5}, {name: 'Deel', share: .1}]};
  assert.deepEqual(plain(CB.pageModels.place(tie).rows.map(r => r.rank)), [1, 1, 3]);
  assert.equal(CB.pageModels.place(tie).text, 'You are 1st of 3. Gusto is level with you, named in 50% of answers.');
  assert.deepEqual(plain(CB.firstResult.model({snapshots: [round('baseline', .3)], rivals: tie}).rows.map(r => r.place)), [1, 1, 3]);
});

/* ---------- "All done" ---------- */
const lost = {saved_on: '2026-12-01', positions: [[4, 14], [6, 12], [2, 2], [3, 3], [30, 9]].map(([before, now], i) => ({keyword: 'search ' + i, engine: 'google', before, now, checked_before: true}))};
const clicks = (before, now) => ({start_date: '2026-11-03', end_date: '2026-11-30', rows: [], daily: [], totals: {clicks: now, impressions: 9}, previous: {start_date: '2026-10-06', end_date: '2026-11-02', totals: {clicks: before, impressions: 9}}});
test('nothing that went down stands beside "All done"', () => {
  const CB = load(['days.js', 'compare.js', 'search-data.js', 'home-data.js', 'home-queue.js']), {drops} = CB.homeData, ready = {snapshots: [{}], audits: [{}]};
  assert.deepEqual(plain(drops({ranks: lost}, null, null)), ['2 searches dropped off Google page one.']);
  assert.deepEqual(plain(drops({snapshots: [round('a', .34), round('b', .31)]}, null, null)), ['AI recommendations went down 3 points, to 31%.']);
  assert.deepEqual(plain(drops({audits: [{date: '2026-11-01', health_score: 90}, {date: '2026-12-01', health_score: 89}]}, null, null)), ['Site health went down 1 point, to 89.']);
  assert.deepEqual(plain(drops({}, clicks(100, 86), null)), ['Google clicks went down 14%.']);
  assert.deepEqual(plain(drops({}, clicks(100, 96), null)), [], 'a few clicks fewer is a normal week');
  const alerts = {alerts: [{kind: 'rank_drop', severity: 'medium', title: '2 Google positions dropped.'}, {kind: 'backlinks_lost', severity: 'medium', title: 'Backlinks changed: 1 lost.'}, {kind: 'backlinks_new', severity: 'good', title: 'New links.'}]};
  assert.deepEqual(plain(drops({ranks: lost}, null, alerts)), ['2 searches dropped off Google page one.', 'Backlinks changed: 1 lost.']);
  assert.deepEqual(plain(drops({}, null, alerts)), ['2 Google positions dropped.', 'Backlinks changed: 1 lost.']);
  assert.equal(CB.homeQueue.emptyState(ready, {complete: true}, {missed: [], falls: [], drops: ['x']}), 'dropped');
  assert.equal(CB.homeQueue.emptyState(ready, {complete: true}, {missed: [], falls: [], drops: []}), 'done');
});
