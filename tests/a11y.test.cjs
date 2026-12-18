'use strict';
// Keyboard and screen-reader helpers (a11y.js): heading levels never skip a step, and Tab wraps inside an open window.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const window = {CB: {}};
  const context = vm.createContext({window});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app/a11y.js'), 'utf8'), context, {filename: 'a11y.js'});
  return window.CB.a11y;
}
const A = load();

test('a heading that skips a level is announced one level below the one before it', () => {
  assert.deepEqual([...A.headingLevels([1, 3, 3])], [1, 2, 2]);
  assert.deepEqual([...A.headingLevels([1, 2, 4, 4, 3, 5])], [1, 2, 3, 3, 3, 4]);
});

test('headings already in order keep their level', () => {
  assert.deepEqual([...A.headingLevels([1, 2, 3, 2, 3])], [1, 2, 3, 2, 3]);
  assert.deepEqual([...A.headingLevels([2, 3, 3])], [2, 3, 3]);
  assert.deepEqual([...A.headingLevels([])], []);
});

test('Tab wraps from the last control to the first, and Shift+Tab from the first to the last', () => {
  assert.equal(A.wrapTarget(4, 3, false), 0);
  assert.equal(A.wrapTarget(4, 0, true), 3);
  assert.equal(A.wrapTarget(4, 1, false), -1);
  assert.equal(A.wrapTarget(4, 2, true), -1);
});

test('focus outside the list is pulled back in, and an empty window keeps focus where it is', () => {
  assert.equal(A.wrapTarget(3, -1, false), 0);
  assert.equal(A.wrapTarget(3, -1, true), 2);
  assert.equal(A.wrapTarget(0, -1, false), -2);
});
