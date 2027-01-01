'use strict';
// The shared parts of a page (site/app/parts.js) and the rules of their look (parts.css).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
Object.defineProperty(El.prototype, 'style', {get() { return this._style = this._style || {}; }, configurable: true});
const window = {CB: require('./browser/_charts.cjs').real({h, icon: () => h('i', {})})}; // the bar is the plain bar of charts.js
vm.runInNewContext(fs.readFileSync(path.join(APP, 'parts.js'), 'utf8'), {window, Object, Math, Array, Number});
const P = window.CB.parts;
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));

test('a move shows its direction in words too, and is only coloured when it is bigger than chance', () => {
  assert.match(String(P.change(8).attrs.class), /is-good/);
  assert.match(String(P.change(-1).attrs.class), /is-bad/);
  assert.doesNotMatch(String(P.change(-8, {clear: false}).attrs.class), /is-/);
  assert.match(P.change(-8, {clear: false}).textContent, /Down 8 points, can be chance/);
  assert.equal(P.change(0).textContent, 'No change');
  assert.equal(P.change(null).textContent, 'First check');
  assert.match(P.change(1).textContent, /1 point$/);
});

test('a bar is always drawn on 0 to 100', () => {
  const width = v => cls(P.bar(v), 'p-bar-fill')[0].style.width;
  assert.deepEqual([0, 31, 100, 140, null].map(width), ['0%', '31%', '100%', '100%', '0%']);
});

test('a tile with a page behind it is one link; a strip holds four at most', () => {
  const strip = P.strip([{label: 'A', value: '1', href: '#/a'}, null, {label: 'B', value: '2'}, {label: 'C', value: '3'}, {label: 'D', value: '4'}, {label: 'E', value: '5'}]);
  const tiles = cls(strip, 'p-tile');
  assert.equal(tiles.length, 4);
  assert.equal(tiles[0].attrs.href, '#/a');
  assert.equal(tiles[1].attrs.href == null, true);
});

test('a long list shows ten rows and one way to the rest', () => {
  const box = P.rows(Array.from({length: 12}, (_, i) => i), i => String(i));
  assert.equal(cls(box, 'p-row').length, 10);
  assert.match(cls(box, 'p-btn')[0].textContent, /Show all 12/);
  assert.equal(cls(P.rows([1, 2], String), 'p-btn').length, 0);
});

test('bars show a few values under each other, each on 0 to 100, and a line with a page behind it is one link', () => {
  const list = P.bars([{name: 'ChatGPT', value: 39.4, you: true, href: '#/chatgpt', label: 'ChatGPT recommends you in 39% of its answers'}, {name: 'Gusto', value: 57}]);
  const lines = cls(list, 'p-bars-row');
  assert.deepEqual(lines.map(n => [n.tag, n.attrs.href || null]), [['a', '#/chatgpt'], ['div', null]]);
  assert.deepEqual(cls(list, 'p-bars-value').map(n => n.textContent), ['39%', '57%']);
  assert.deepEqual(cls(list, 'p-bar-fill').map(n => n.style.width), ['39.4%', '57%']);
});

test('a fold is one line that opens, and a field has its name above the box', () => {
  const fold = P.fold('What stayed the same', 'Site health');
  assert.equal(fold.tag, 'details');
  assert.deepEqual([fold.children[0].tag, fold.children[0].textContent, fold.children[1].textContent], ['summary', 'What stayed the same', 'Site health']);
  const box = h('input', {}), field = P.field('Compare with', box);
  assert.deepEqual([field.tag, field.children[0].textContent, field.children[1] === box, box.classList.contains('p-field')], ['label', 'Compare with', true, true]);
});

test('a part folded on a phone is one copy: a closed row with a real button, named after the part', () => {
  const part = h('section', {class: 'card'}, h('div', {class: 'card-top'}, h('h3', {text: 'Top pages'})), h('p', {text: '31 clicks'}));
  const fold = P.phoneFold(part), btn = cls(fold, 'p-pfold-btn')[0], body = cls(fold, 'p-pfold-body')[0];
  assert.equal(cls(fold, 'p-pfold-head')[0].tag, 'h3');
  assert.deepEqual([btn.tag, btn.attrs.type, btn.textContent, btn.attrs['aria-expanded'], btn.attrs['aria-controls']], ['button', 'button', 'Top pages', 'false', body.attrs.id]);
  assert.equal(body.children[0], part, 'the part itself is inside, not a copy');
  btn.listeners.click.forEach(fn => fn());
  assert.deepEqual([btn.attrs['aria-expanded'], fold.classList.contains('is-open')], ['true', true]);
  btn.listeners.click.forEach(fn => fn());
  assert.deepEqual([btn.attrs['aria-expanded'], fold.classList.contains('is-open')], ['false', false]);
  assert.equal(P.phoneFold(h('div', {}), 'Devices').children[0].textContent, 'Devices');
  assert.notEqual(cls(P.phoneFold(h('div', {}), 'A'), 'p-pfold-body')[0].attrs.id, body.attrs.id);
});

test('parts.css keeps to the text sizes, spaces and corners of the design', () => {
  const css = fs.readFileSync(path.join(APP, 'parts.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const SPACES = new Set([0, 1, 2, 3, 4, 8, 12, 16, 24, 32, 48]);
  for (const [, prop, value] of css.matchAll(/(?:^|[\s;{])(padding(?:-\w+)*|margin(?:-\w+)*|gap):\s*([^;}]+)/g))
    for (const [, n] of value.matchAll(/(-?\d*\.?\d+)px/g)) assert.ok(SPACES.has(Math.abs(Number(n))), prop + ': ' + value);
  for (const [, value] of css.matchAll(/border-radius:\s*([^;}]+)/g)) assert.match(value.trim(), /^var\(--r(-sm|-pill)?\)$/);
  for (const [, size] of css.matchAll(/var\(--fs-([\w]+)\)/g)) assert.ok(['xs', 'md', 'body', '2xl', '3xl', '4xl'].includes(size), size);
  for (const [, weight] of css.matchAll(/font:\s*(\d+)/g)) assert.ok(['400', '500', '600'].includes(weight), weight);
  assert.doesNotMatch(css, /!important/);
});

test('a part folded on a phone is named once: by its row there, by its own title on a wide screen', () => {
  const css = fs.readFileSync(path.join(APP, 'page-rows.css'), 'utf8'), at = css.indexOf('/* A part folded on a phone'), phone = css.indexOf('@media (max-width: 640px)', at);
  assert.ok(at > 0 && phone > at);
  const wide = css.slice(at, phone), small = css.slice(phone);
  assert.match(wide, /\.p-pfold-head \{ display: none; \}/, 'wide: the row is not drawn, the part keeps its own title');
  assert.doesNotMatch(wide, /card-top h3/);
  assert.match(small, /\.p-pfold-head \{ display: block;/, 'phone: the row with the title is always drawn, open or closed');
  assert.match(small, /\.p-pfold-body > \.card > \.card-top h3 \{ display: none; \}/, 'phone: the part does not say the title again');
  const part = h('section', {class: 'card'}, h('div', {class: 'card-top'}, h('h3', {text: 'Countries'}))), fold = P.phoneFold(part);
  assert.deepEqual([cls(fold, 'p-pfold-head')[0].tag, cls(fold, 'p-pfold-btn')[0].textContent, part.attrs['aria-label']], ['h3', 'Countries', undefined]);
});
