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
// can: whether the service lets AI read along, or a promise of that answer.
function page(loads, can = true) {
  const CB = {h, clear, flows: {projectWebsite(v) { if (!/\./.test(v)) throw new Error('Enter a website such as yourbrand.com.'); return new URL('https://' + v); }},
    late: {load: () => loads === false ? Promise.reject(Error('offline')) : Promise.resolve()}};
  CB.aiReading = {offered: () => Promise.resolve(can), ready() { throw new Error('the line must not use the answer with a time limit'); }};
  const context = vm.createContext({window: {CB}, Promise});
  // setup-screens.js comes with the setup; here it is there from the start, and late.load says when it may be used.
  for (const file of ['parts.js', 'setup-screens.js', 'first-project.js']) vm.runInContext(read(file), context, {filename: file});
  const backup = h('button', {type: 'button', class: 'btn ghost load-entry', text: 'Load a backup'});
  const started = [], card = CB.firstProject((...said) => started.push(said), backup);
  const inputs = () => all(card).filter(n => n.tag === 'input'), form = all(card).find(n => n.tag === 'form');
  const buttons = () => all(form).filter(n => n.tag === 'button');
  return {CB, card, started, inputs, form, backup, buttons};
}

test('one card with one field and one main button, no tick box, and one line under the button about AI', async () => {
  const {card, inputs, form, buttons} = page();
  assert.equal(cls(card, 'p-card').length, 1);
  assert.equal(cls(card, 'is-main').length, 1);
  assert.equal(all(card).find(n => n.tag === 'h2').textContent, 'Add your first website');
  await settle();
  assert.deepEqual(inputs().map(n => n.attrs.type), ['text']);
  assert.deepEqual(buttons().map(n => n.textContent), ['Audit my website', 'Turn off']);
  assert.equal(cls(form, 'su-ai')[0].textContent, 'Citebase uses AI to read what you sell. Turn off');
});

test('one press starts the reading with the address and the choice about AI', async () => {
  const {inputs, form, started, card, buttons} = page();
  await settle();
  await form.fire('submit');
  assert.deepEqual(started, []);
  assert.match(all(card).find(n => n.attrs.role === 'alert').textContent, /Enter a website/);
  inputs()[0].value = 'acme.example';
  await form.fire('submit');
  await buttons()[1].fire('click');
  assert.equal(cls(form, 'su-ai')[0].textContent, 'AI reading is off for this website. Turn on');
  await form.fire('submit');
  assert.deepEqual(started, [['acme.example', true], ['acme.example', false]]);
});

// A service without the AI reading takes the line away: nothing is left to choose, so one press is enough.
test('where AI cannot read along, the line goes and one press still starts the reading, without AI', async () => {
  const {inputs, form, started} = page(true, false);
  await settle();
  assert.equal(cls(form, 'su-ai')[0].hidden, true);
  inputs()[0].value = 'acme.example';
  await form.fire('submit');
  assert.deepEqual(started, [['acme.example', false]]);
});

// The tick box never took a slow answer for a no: AI stayed on. The line does the same, and it stands from the start,
// so nobody has AI read their site without having seen the words and the way to turn it off.
test('the line and "Turn off" are there before the service answers, and a slow answer turns nothing off', async () => {
  let answer;
  const {inputs, form, started, buttons} = page(true, new Promise(resolve => { answer = resolve; }));
  await settle();
  assert.equal(cls(form, 'su-ai')[0].hidden, false);
  assert.deepEqual(buttons().map(n => n.textContent), ['Audit my website', 'Turn off']);
  inputs()[0].value = 'acme.example';
  await form.fire('submit');
  await buttons()[1].fire('click');
  await form.fire('submit');
  assert.deepEqual(started, [['acme.example', true], ['acme.example', false]], 'on unless turned off, and off is sent as off');
  answer(true); await settle();
  assert.equal(cls(form, 'su-ai')[0].textContent, 'AI reading is off for this website. Turn on');
});

test('without the choice on the page the setup asks it, with the address filled in', async () => {
  const {inputs, form, started, buttons} = page(false);
  await settle();
  assert.deepEqual(buttons().map(n => n.textContent), ['Audit my website']);
  inputs()[0].value = 'acme.example';
  await form.fire('submit');
  assert.deepEqual(started, [['acme.example', null]]);
});

test('the way in for a backup is a line of words under the form, and still the same button', async () => {
  const {card, form, backup} = page();
  assert.equal(all(form).includes(backup), false, 'not beside the main button');
  assert.ok(all(card).indexOf(backup) > all(card).indexOf(form), 'under the form');
  assert.deepEqual([backup.tag, backup.attrs.type, backup.textContent], ['button', 'button', 'Load a backup']);
  assert.equal(backup.classList.contains('is-text'), true);
  assert.equal(backup.classList.contains('ghost'), false);
  assert.equal(backup.classList.contains('load-entry'), true, 'the name other parts find it by stays');
  assert.equal(cls(page().CB.firstProject(() => {}, null), 'first-project-more').length, 0, 'no backup button, no empty line');
});

test('the Projects page of a new account holds that card alone, and guides to an audit only when there is one', () => {
  const app = read('app.js'), guide = read('guide.js');
  assert.match(app, /if \(!list\.length\) main\.appendChild\(CB\.firstProject\(/);
  assert.match(guide, /if\s*\(!next\) return null/);
  assert.doesNotMatch(app + guide, /Start with your website/);
});
