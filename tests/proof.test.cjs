// Proof of results (site/app/proof.js): dated changes, where they sit between rounds, and the brand leaderboard.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');

// Tiny element stand-in: enough for the leaderboard to build and for tests to read its text.
function h(tag, attrs, ...kids) {
  const el = {tag, attrs: attrs || {}, kids: [], style: {}};
  kids.flat().forEach(k => { if (k != null && k !== false) el.kids.push(k); });
  return el;
}
function text(el) {
  if (el == null) return '';
  if (typeof el === 'string') return el;
  return (el.attrs.text || '') + el.kids.map(text).join('');
}
function find(el, cls, out = []) {
  if (el && typeof el === 'object') {
    if (String(el.attrs.class || '').split(' ').includes(cls)) out.push(el);
    el.kids.forEach(k => find(k, cls, out));
  }
  return out;
}

const window = {CB: {h}};
for (const file of ['days.js', 'compare.js', 'proof.js']) vm.runInNewContext(fs.readFileSync('site/app/' + file, 'utf8'), {window, Date, Number, String, Set, Math, Object});
const proof = window.CB.proof;
const ROUNDS = ['2026-11-14', '2026-12-14', '2027-01-14', '2027-02-14'];

test('collects logged changes, finished to-dos and finished actions once each, oldest first', () => {
  const d = {
    experiments: [{date: '2026-12-20', action: 'Published guide'}, {date: '', action: 'Undated change'}],
    todo: [{step: 'Unblock GPTBot', status: 'done', updated: '2026-11-20'}, {step: 'Open item', status: 'open', updated: '2026-12-01'},
      {step: 'published guide', status: 'done', updated: '2026-12-21'}],
  };
  const actions = [{title: 'Fix image', status: 'done', updated_at: '2027-01-05T10:00:00Z', history: []}];
  const list = proof.changes(d, actions);
  assert.deepEqual(JSON.parse(JSON.stringify(list.map(c => [c.date, c.text]))), [['2026-11-20', 'Unblock GPTBot'], ['2026-12-20', 'Published guide'], ['2027-01-05', 'Fix image']]);
});

test('a logged change and its finished to-do on the same day count once, keeping the logged wording', () => {
  const d = {experiments: [{date: '2026-12-10', action: 'Unblocked GPTBot in robots.txt'}, {date: '2027-01-12', action: 'Published the menu and opening hours as text'}],
    todo: [{step: 'Unblock GPTBot in robots.txt', status: 'done', updated: '2026-12-10'},
      {step: 'Add opening hours and menu as text, not images', status: 'done', updated: '2027-01-12'},
      {step: 'Add FAQ schema', status: 'done', updated: '2026-12-10'}]};
  assert.deepEqual(JSON.parse(JSON.stringify(proof.changes(d, []).map(c => c.text))),
    ['Unblocked GPTBot in robots.txt', 'Add FAQ schema', 'Published the menu and opening hours as text']);
});

test('an action done date is the first save of its latest run of done versions', () => {
  const action = {status: 'done', updated_at: '2027-01-20', history: [
    {status: 'done', updated_at: '2026-12-01'}, {status: 'open', updated_at: '2026-12-10'},
    {status: 'done', updated_at: '2027-01-02'}, {status: 'done', updated_at: '2027-01-15'}]};
  assert.equal(proof.doneDate(action), '2027-01-02');
  assert.equal(proof.doneDate({status: 'open', updated_at: '2027-01-02'}), null);
});

test('changes are placed in the gap between rounds; earlier ones are before, later ones wait', () => {
  const placed = proof.place([
    {t: proof.time('2026-11-01'), date: '2026-11-01', text: 'a'},
    {t: proof.time('2026-11-29'), date: '2026-11-29', text: 'b'},
    {t: proof.time('2027-01-14'), date: '2027-01-14', text: 'c'},
    {t: proof.time('2027-02-14'), date: '2027-02-14', text: 'd'}], ROUNDS);
  assert.deepEqual(placed.map(p => p.where), ['before', 'chart', 'chart', 'pending']);
  assert.equal(placed[1].gap, 0);
  assert.ok(placed[1].at > 0.45 && placed[1].at < 0.55);
  assert.equal(placed[2].gap, 2);
  assert.equal(placed[2].at, 2);
  assert.deepEqual(proof.chartMarks(placed).map(m => m.n), [2, 3]);
});

test('the change list states what the line did across the gap and flags shared gaps', () => {
  const pct = v => Math.round(v * 100) + '%';
  const placed = proof.place([
    {t: proof.time('2026-12-20'), date: '2026-12-20', text: 'Guide'},
    {t: proof.time('2027-01-08'), date: '2027-01-08', text: 'Listing'},
    {t: proof.time('2027-03-01'), date: '2027-03-01', text: 'Later'}], ROUNDS);
  const list = proof.changeList(placed, [0.12, 0.15, 0.23, 0.31], pct, null);
  const effects = find(list, 'proof-effect').map(text);
  assert.equal(effects[0], '15% → 23% by the next check (1 other change in the same gap)');
  assert.equal(effects[2], 'Waiting for the next check');
  assert.ok(find(list, 'proof-effect')[0].attrs.class.includes('flat'), 'an older gap: nobody measured whether it is more than chance');
  // The last gap reads the same as Home: the questions both checks asked, green or red only for a clear move.
  const last = proof.place([{t: proof.time('2027-01-01'), date: '2027-01-01', text: 'Page'}], ROUNDS.slice(0, 3));
  const said = move => find(proof.changeList(last, [0.12, 0.55, 0.62], pct, move), 'proof-effect')[0];
  const down = {from: 55, to: 50, change: -5, clear: false};
  assert.deepEqual([last[0].where, last[0].gap], ['chart', 1]);
  assert.match(text(said(down)), /^55% → 50%/);
  assert.ok(said(down).attrs.class.includes('flat'));
  assert.ok(said({from: 55, to: 20, change: -35, clear: true}).attrs.class.includes('down'));
  assert.equal(proof.changeList([], [], pct, null), null);
});

test('leaderboard ranks by share, marks you and states your rank and change', () => {
  const arrow = (d, u) => h('span', {class: 'delta', text: (d > 0 ? '▲ ' : '▼ ') + Math.abs(Math.round(d)) + u});
  const board = proof.leaderboard({brands: [
    {name: 'Acme', answers: 99, share: 0.5, you: true, before: 0.41},
    {name: 'Gusto', answers: 112, share: 0.566, you: false, before: 0.61},
    {name: 'ADP', answers: 44, share: 0.222, you: false, before: null}]}, v => Math.round(v * 100) + '%', arrow);
  assert.match(text(find(board, 'board-head')[0]), /^#2 of 3 brands · 50% of buying answers name you · ▲ 9 pts since the check before$/);
  const names = find(board, 'board-name').map(text);
  assert.deepEqual(names, ['Gusto', 'AcmeYou', 'ADP']);
  assert.equal(find(board, 'board-bar').filter(b => b.attrs.class.includes('you')).length, 1);
});

test('place shift says how many places you moved since the check before', () => {
  const rv = {brands: [{name: 'Acme', share: 0.5, before: 0.41, you: true}, {name: 'Gusto', share: 0.57, before: 0.61}, {name: 'ADP', share: 0.22, before: 0.45}]};
  assert.deepEqual(JSON.parse(JSON.stringify(proof.placeShift(rv))), {rank: 2, before: 3, delta: 1});
  assert.equal(proof.placeShift({brands: [{name: 'Acme', share: 0.5, you: true}, {name: 'Gusto', share: 0.57, before: 0.6}]}), null);
});

test('scale position, squares and stacked parts', () => {
  assert.equal(proof.scalePos(2.3, 5), 32.5);
  assert.equal(proof.scalePos(9, 5), 100);
  assert.equal(proof.scalePos(0, 5), 0);
  assert.equal(proof.scalePos(NaN, 5), null);
  assert.deepEqual(JSON.parse(JSON.stringify(proof.squares(2, 3, 5))), [true, true, false]);
  assert.deepEqual(JSON.parse(JSON.stringify(proof.squares(5, 10, 5))), [true, true, true, false, false]);
  assert.deepEqual(JSON.parse(JSON.stringify(proof.squares(0, 0, 5))), []);
  const parts = proof.stackParts([{key: 'a', count: 12}, {key: 'b', count: 0}, {key: 'c', count: 2}]);
  assert.deepEqual(parts.map(p => p.key), ['a', 'c']);
  assert.equal(Math.round(parts[0].pct + parts[1].pct), 100);
});
