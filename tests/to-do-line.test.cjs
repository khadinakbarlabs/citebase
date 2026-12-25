'use strict';
// The plain to-do list of an older service (history-ui.js): a to-do that was typed and not added yet comes back, and the page says so.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {El, all, h, clear} = require('./browser/_dom.cjs');

El.prototype.before = function (node) { if (this.parentNode) this.parentNode.insertBefore(node, this); };

test('the line about words that came back stands above the form', () => {
  const said = [];
  const CB = {h, clear, flows: {}, typed: {guard: (root, key, opts) => {
    said.push(key); opts.note(h('p', {text: 'Your unsaved text is back.'})); // the words are known at once, as after a click to another page
    return {saved() {}};
  }}};
  runInNewContext(readFileSync(join(__dirname, '../site/app/history-ui.js'), 'utf8'), {window: {CB}, Intl, Date});
  const body = h('div', {});
  CB.historyUI.actions(body, {todo: []}, 'shop', () => {});
  assert.deepEqual(said, ['shop/to-do-line']);
  const nodes = all(body), line = nodes.findIndex(n => n.textContent === 'Your unsaved text is back.');
  assert.ok(line > 0 && line < nodes.findIndex(n => n.tag === 'form'));
});
