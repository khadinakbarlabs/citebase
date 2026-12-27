'use strict';
// The rules behind words that stay on a page: when a page may redraw itself, what a setup step sends, and which failed
// saves may have worked. tests/browser/kept_words_journey.py walks through all of it in a browser.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createContext, runInContext} = require('node:vm');
const {join} = require('node:path');

const load = (file, extra = {}) => {
  const window = extra.window || {CB: {}};
  runInContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), createContext({...extra, window}), {filename: file});
  return window.CB;
};
const field = (type, value) => ({type, value, checked: value, defaultValue: '', matches: picks => picks.includes('input') && !(type === 'checkbox' && picks.includes(':not'))});

// A page for redraw.js: what is on it is changed by each test.
function page(values = {}) {
  const on = {}, state = {open: null, fields: []}, CB = {};
  const window = {CB, scrollY: 0, picked: '', ...values, getSelection: () => ({isCollapsed: !window.picked, toString: () => window.picked})};
  const document = {activeElement: null, addEventListener: (type, run) => { on[type] = run; },
    querySelector: () => state.open, querySelectorAll: () => state.fields};
  load('redraw.js', {window, document});
  return {state, document, on, busy: () => CB.redraw.busy(), free: () => CB.redraw.free()};
}

test('a page may redraw itself only when nobody is in the middle of something', () => {
  const p = page();
  assert.equal(p.busy(), false);
  p.state.open = {}; assert.equal(p.busy(), true, 'an open window or menu'); p.state.open = null;
  const box = field('text', ''), tick = field('checkbox', false);
  p.state.fields = [box, tick];
  p.document.activeElement = box; assert.equal(p.busy(), true, 'the cursor in a field');
  p.document.activeElement = tick; assert.equal(p.busy(), false, 'a box to tick has no cursor');
  p.document.activeElement = null;
  p.on.focusin({target: box}); box.value = 'Which'; p.on.input({target: box});
  assert.equal(p.busy(), true, 'typed words, with the cursor somewhere else');
  box.value = ''; assert.equal(p.busy(), false, 'typed and taken out again');
  tick.checked = true; p.on.input({target: tick}); assert.equal(p.busy(), true, 'ticked without a cursor, as Safari does');
  tick.checked = false; assert.equal(p.busy(), false);
});

test('a page that repairs itself waits for an open window, for typed words and for a press that is still being answered', () => {
  const p = page({scrollY: 900}), main = {contains: () => true, querySelectorAll: () => p.state.fields, querySelector: () => p.state.sending || null};
  p.document.querySelector = pick => pick === 'main' ? main : p.state.open;
  assert.equal(p.free(), true, 'reading further down is no reason to wait');
  p.state.open = {}; assert.equal(p.free(), false); p.state.open = null;
  p.state.sending = {}; assert.equal(p.free(), false, 'a sign-in that is starting'); p.state.sending = null;
  p.document.activeElement = field('text', ''); assert.equal(p.free(), false);
});

test('a page that somebody reads or marks text on waits too', () => {
  for (const [values, waits] of [[{scrollY: 40}, false], [{scrollY: 300}, true], [{scrollY: 0, picked: 'some words'}, true], [{picked: '  '}, false]]) {
    assert.equal(page(values).busy(), waits, JSON.stringify(values));
  }
});

test('a setup step sends each choice once and says when there are too many', () => {
  const {chosen, tooMuch, MAX} = load('onboarding.js').setupChoices;
  assert.deepEqual(Array.from(chosen(['Letter Loft'], ' Payday Partners\n\nletter loft\nPayday Partners')), ['Letter Loft', 'Payday Partners']);
  const names = n => Array.from({length: n}, (_, i) => 'Rival ' + i);
  assert.equal(MAX, 20);
  assert.equal(tooMuch(names(20)), '');
  assert.equal(tooMuch(names(23)), '23 chosen. Citebase keeps up to 20. Take out 3 to save.');
  assert.match(tooMuch(['x'.repeat(161)]), /under 160 characters/);
});

test('a save without a clear no may have worked, so the saved list is read again', () => {
  const {unsure} = load('add-box.js').addBox;
  assert.equal(unsure(new Error('Could not reach Citebase.')), true, 'the answer was lost');
  assert.equal(unsure({message: 'Bad gateway', raw: 'Bad gateway', status: 502}), true);
  assert.equal(unsure({message: 'Too long', raw: 'Too long', status: 400}), false, 'the service said no');
  assert.equal(unsure({message: 'signed out'}), false);
});
