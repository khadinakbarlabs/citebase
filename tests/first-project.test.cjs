'use strict';
// An empty Projects page (first-project.js): one card, one field, one button, and one press starts the reading.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h, clear, settle} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app'), read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));
function page(loads) {
  const CB = {h, clear, flows: {projectWebsite(v) { if (!/\./.test(v)) throw new Error('Enter a website such as yourbrand.com.'); return new URL('https://' + v); }},
    late: {load: () => loads === false ? Promise.reject(Error('offline')) : Promise.resolve()}};
  CB.aiReading = {box: ticked => { const input = h('input', {type: 'checkbox'}); input.checked = ticked; return {el: h('div', {}, input), choice: () => input.checked}; }};
  const context = vm.createContext({window: {CB}, Promise});
  for (const file of ['parts.js', 'first-project.js']) vm.runInContext(read(file), context, {filename: file});
  const started = [], card = CB.firstProject((address, ai) => started.push([address, ai]), h('button', {text: 'Load a backup'}));
  const inputs = () => all(card).filter(n => n.tag === 'input'), form = all(card).find(n => n.tag === 'form');
  return {CB, card, started, inputs, form};
}

test('one card with one field and one main button', async () => {
  const {card, inputs} = page();
  assert.equal(cls(card, 'p-card').length, 1);
  assert.equal(cls(card, 'is-main').length, 1);
  assert.equal(inputs().length, 1);
  assert.equal(all(card).find(n => n.tag === 'h2').textContent, 'Add your first website');
  await settle();
  // Whether AI reads along is chosen here, before the press: the reading starts with it.
  assert.equal(inputs().length, 2);
});

test('one press starts with the address and the choice about the AI reading', async () => {
  const {inputs, form, started, card} = page();
  await settle();
  await form.fire('submit');
  assert.deepEqual(started, []);
  assert.match(all(card).find(n => n.attrs.role === 'alert').textContent, /Enter a website/);
  inputs()[0].value = 'acme.example'; inputs()[1].checked = false;
  await form.fire('submit');
  assert.deepEqual(started, [['acme.example', false]]);
});

// A service without the AI reading takes the box away (ai-reading.js): nothing is left to choose, so one press is enough.
test('where AI cannot read along, one press still starts the reading, without AI', async () => {
  const {CB, inputs, form, started} = page();
  CB.aiReading.box = () => ({el: h('div', {}), choice: () => null});
  await settle();
  inputs()[0].value = 'acme.example';
  await form.fire('submit');
  assert.deepEqual(started, [['acme.example', false]]);
});

test('without the choice on the page the setup asks it, with the address filled in', async () => {
  const {inputs, form, started} = page(false);
  await settle();
  inputs()[0].value = 'acme.example';
  await form.fire('submit');
  assert.deepEqual(started, [['acme.example', null]]);
});

test('the Projects page of a new account holds that card alone, and guides to an audit only when there is one', () => {
  const app = read('app.js'), guide = read('guide.js');
  assert.match(app, /if \(!list\.length\) main\.appendChild\(CB\.firstProject\(/);
  assert.match(guide, /if\s*\(!next\) return null/);
  assert.doesNotMatch(app + guide, /Start with your website/);
});
