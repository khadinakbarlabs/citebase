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
require('./browser/_charts.cjs').real(window.CB); // the plain bar of charts.js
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

test('the AI score says its change in words, with the day of the check it is measured from', () => {
  const ai = HD.scores(d).find(sc => sc.key === 'ai'), moved = CB.compare.since(d.snapshots);
  assert.ok(ai.change > 0, 'the sample grew');
  const chip = sc => cls(C.scoreCard(sc, 'acme-payroll', d), 'home-delta-chip')[0];
  assert.equal(chip(ai).textContent, 'Up ' + ai.change + ' points since ' + CB.short(CB.days.saved(moved.before.saved_on)));
  assert.equal(chip(ai).attrs.title, ai.changeText, 'the full sentence of the service stays behind it');
  assert.equal(chip({...ai, change: -1}).textContent.split(' since ')[0], 'Down 1 point');
  // No change, a first check and the other scores keep the words the data gives: nothing is made up.
  assert.equal(chip({...ai, change: 0, changeText: 'No change since last check'}).textContent, 'No change');
  assert.equal(chip({...ai, change: null, changeText: 'First AI check, nothing to compare yet'}).textContent, 'First check');
  assert.equal(chip(score({changeText: '▲ 3 since last check'})).textContent, '▲ 3 pts');
});

test('on a phone the AI score is moved before what waits for a yes, in the page itself, and back on a wide screen', () => {
  const build = (empty) => {
    const card = h('section', {class: 'home-score' + (empty ? ' is-empty' : ''), 'data-tile': 'ai'}), site = h('section', {class: 'home-score', 'data-tile': 'site'});
    // A real page takes a part that is moved out of its old place; the small page of the tests is told to.
    const moving = box => { const put = box.insertBefore.bind(box); box.insertBefore = (node, next) => { if (node.parentNode) node.parentNode.removeChild(node); return put(node, next); }; return box; };
    const queue = h('section', {class: 'home-queue'}), first = moving(h('div', {class: 'home-first'}, queue)), scores = moving(h('div', {class: 'home-scores'}, card, site));
    return {card, first, scores, order: () => [first, scores].map(box => box.children.map(n => n.attrs['data-tile'] || 'queue').join(' '))};
  };
  const media = matches => ({matches, heard: [], addEventListener(type, fn) { this.heard.push(fn); }, removeEventListener(type, fn) { this.heard = this.heard.filter(f => f !== fn); }});
  const page = build(), phone = media(true);
  C.phoneFirst(page.card, page.first, page.scores, phone);
  assert.deepEqual(page.order(), ['ai queue', 'site'], 'the Tab key meets the AI score first, as the eye does');
  phone.matches = false; phone.heard[0]();
  assert.deepEqual(page.order(), ['queue', 'ai site'], 'a wide screen gets the card back among the scores, in its first place');
  phone.matches = true; phone.heard[0](); phone.heard[0]();
  assert.deepEqual(page.order(), ['ai queue', 'site'], 'and it is never there twice');
  page.card.isConnected = false; phone.heard[0]();
  assert.equal(phone.heard.length, 0, 'a page that was left keeps no listener');

  const wide = build(), desk = media(false);
  C.phoneFirst(wide.card, wide.first, wide.scores, desk);
  assert.deepEqual(wide.order(), ['queue', 'ai site']);
  const none = build(true), small = media(true);
  C.phoneFirst(none.card, none.first, none.scores, small);
  assert.deepEqual([none.order(), small.heard.length], [['queue', 'ai site'], 0], 'no AI score yet: the setup steps stay first');
  assert.doesNotThrow(() => C.phoneFirst(undefined, wide.first, wide.scores, small));
  const css = fs.readFileSync(path.join(__dirname, '../site/app/page-rows.css'), 'utf8');
  assert.doesNotMatch(css, /\.home-(layout|scores|side|first|rest)[^{]*\{[^}]*(\border:|display:\s*contents)/, 'Home is not reordered by the sheet: sight and keyboard would part');
});

test('however often Home is drawn, one width listener is kept, and it is the one of the Home on screen', () => {
  const card = () => h('section', {class: 'home-score', 'data-tile': 'ai'});
  const box = (...kids) => { const el = h('div', {}, ...kids), put = el.insertBefore.bind(el); el.insertBefore = (node, next) => { if (node.parentNode) node.parentNode.removeChild(node); return put(node, next); }; return el; };
  const phone = {matches: false, heard: [], addEventListener(type, fn) { this.heard.push(fn); }, removeEventListener(type, fn) { this.heard = this.heard.filter(f => f !== fn); }};
  const homes = [1, 2, 3].map(() => { const ai = card(), first = box(), scores = box(ai); C.phoneFirst(ai, first, scores, phone); return {ai, first, scores}; });
  assert.equal(phone.heard.length, 1, 'three draws leave one listener');
  phone.matches = true; phone.heard[0]();
  assert.deepEqual(homes.map(home => home.ai.parentNode === home.first), [false, false, true], 'only the Home on screen is moved; the older ones are let go');
  const empty = h('section', {class: 'home-score is-empty', 'data-tile': 'ai'});
  C.phoneFirst(empty, box(), box(empty), phone);
  assert.equal(phone.heard.length, 0, 'a Home with no AI score to move keeps none');
});
