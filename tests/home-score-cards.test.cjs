'use strict';
// The score cards, the rivals bars and "Suggested next" of Home as they are drawn (home-cards.js): one chart for every
// score, each AI tool by name, a long brand name that stays inside its cell, and no second count of the to-dos.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h, clear} = require('./browser/_dom.cjs');

Object.defineProperty(El.prototype, 'style', {get() { return this._style = this._style || {}; }, configurable: true});
const NAMES = {chatgpt: 'ChatGPT', 'google-aio': 'Google AI Overviews', perplexity: 'Perplexity', gemini: 'Gemini'};
const window = {CB: {hasProjectWork: true, h, s: h, clear, icon: () => new El('svg'), logoTile: () => new El('span'), ecls: () => 'e1',
  pct: v => Math.round(v * 100) + '%', short: day => String(day), engine: k => NAMES[k] || k}};
const context = vm.createContext({window, Intl});
for (const file of ['demo.js', 'nav-map.js', 'loading.js', 'days.js', 'compare.js', 'proof.js', 'audit-words.js', 'site-findings.js', 'jobs.js', 'journey.js', 'setup-card.js', 'home-data.js', 'home-queue.js', 'home-cards.js'])
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
const CB = window.CB, C = CB.homeCards, HD = CB.homeData;
const d = window.CB_DEMO.call('get_history', {project: 'acme-payroll'});
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));
const score = more => ({key: 'site', label: 'Site health', unit: '/100', has: true, value: 50, tone: 'good', help: 'Help.', changeText: 'No change', max: 100, ...more});

test('every score draws the same chart: the first and last value with their dates, and each check says its own', () => {
  const drawn = HD.scores(d).filter(sc => sc.has && sc.trend.length > 1);
  assert.equal(drawn.length, 3, 'the sample has a line for every score');
  const boxes = new Set();
  for (const sc of drawn) {
    const card = C.scoreCard(sc, 'acme-payroll', d), chart = cls(card, 'home-spark')[0], ends = cls(card, 'home-trend-ends')[0];
    const said = all(chart).filter(n => n.tag === 'title').map(n => n.textContent);
    boxes.add(chart.attrs.viewBox);
    assert.equal(said.length, sc.trend.length, sc.key);
    const worth = v => sc.key === 'ai' ? Math.round(v * 100) + '%' : String(v);
    assert.equal(sc.trendDates.length, sc.trend.length, sc.key + ': a date for every value');
    assert.deepEqual(said, [...sc.trend].map((v, i) => CB.short(CB.days.saved(sc.trendDates[i])) + ': ' + worth(v)), sc.key + ': each check says its own day and value');
    for (const line of said) assert.ok(chart.attrs['aria-label'].includes(line), sc.key + ': the spoken name carries every check');
    const [first, last] = ends.children.map(n => n.textContent);
    assert.deepEqual([first, last], [said[0], said[said.length - 1]].map(line => line.split(': ').reverse().join(' ')), sc.key);
  }
  assert.equal(boxes.size, 1, 'one size of chart for all three');
});

test('the line of every score starts from zero at the bottom', () => {
  const card = C.scoreCard(score({trend: [0, 50, 100], trendDates: ['2027-01-01', '2027-01-08', '2027-01-15']}), 'p', {});
  const line = all(cls(card, 'home-spark')[0]).filter(n => n.tag === 'path')[1];
  assert.equal(line.attrs.d, 'M0.0 29.0 L60.0 16.0 L120.0 3.0');
});

test('the top of a chart sits just above its highest value, and never past the most possible', () => {
  const line = more => all(cls(C.scoreCard(score(more), 'p', {}), 'home-spark')[0]).filter(n => n.tag === 'path')[1].attrs.d;
  assert.equal(line({key: 'ai', max: 1, trend: [0.1, 0.3], trendDates: ['2027-01-01', '2027-01-08']}), 'M0.0 22.5 L120.0 9.5', '30% is drawn on a chart of 0 to 40%');
  assert.equal(line({trend: [71, 88], trendDates: ['2027-01-01', '2027-01-08']}), 'M0.0 10.5 L120.0 6.1', '88 of 100 stays on a chart of 0 to 100');
  assert.equal(line({trend: [0, 0], trendDates: ['2027-01-01', '2027-01-08']}), 'M0.0 29.0 L120.0 29.0', 'a line of zeros lies on the bottom');
});

test('a score with one check has no chart, and says when the line starts', () => {
  const card = C.scoreCard(score({trend: [50], trendDates: ['2027-01-01']}), 'p', {});
  assert.equal(cls(card, 'home-spark').length, 0);
  assert.match(cls(card, 'home-trend-note')[0].textContent, /starts after your next check/);
});

test('each AI tool is named beside its logo', () => {
  const ai = HD.scores(d).find(sc => sc.key === 'ai'), card = C.scoreCard(ai, 'acme-payroll', d);
  const names = cls(card, 'home-eng-name').map(n => n.textContent);
  assert.ok(names.length >= 2);
  for (const name of names) assert.ok(Object.values(NAMES).includes(name), name);
  assert.equal(names.length, cls(card, 'home-eng')[0].children.length, 'no tool is a logo alone');
});

test('a rival name keeps its full text for a hover, and the spoken "(you)" stays inside the name', () => {
  const cells = cls(C.rivalsCard(d, 'acme-payroll'), 'home-bar-name');
  assert.ok(cells.length >= 2);
  for (const cell of cells) assert.equal(cell.attrs.title, cell.children[0].textContent);
  const you = cells.filter(cell => cls(cell, 'sr-only').length);
  assert.equal(you.length, 1);
  assert.equal(cls(you[0], 'sr-only')[0].parentNode, you[0]);
});

test('"Suggested next" carries no count of its own: the To-do page counts the to-dos', () => {
  const card = C.nextCard({slug: 'acme-payroll', run: {}});
  const job = n => ({title: 'Job ' + n, text: '', help: 'Some help', time: '', action: {label: 'Open to-do', section: 'todo'}});
  card.fill({total: 15, top: [job(1), job(2), job(3)]});
  assert.doesNotMatch(card.textContent, /\b15\b|\bof \d+ to-dos/);
  assert.match(card.textContent, /See all to-dos/);
  assert.equal(all(card).filter(n => n.attrs.class === 'home-next-item').length, 3);
});
