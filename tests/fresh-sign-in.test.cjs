'use strict';
// Apify can refuse an account's first requests for a short while right after it signs in. That is not a sign-in
// problem, so the page waits and asks again, and never tells the person to sign in once more.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const CB = require('./browser/_plain_words.cjs');

const core = fs.readFileSync(path.join(__dirname, '..', 'site/app/core.js'), 'utf8');
const source = /\/\/ fresh-sign-in:start([\s\S]*?)\/\/ fresh-sign-in:end/.exec(core);
const load = () => { const box = {}; vm.runInNewContext(source[1] + ';this.wait = refusalWait;', box); return box.wait; };

test('a refused read right after signing in is asked again, a little later each time, then given up', () => {
  const wait = load();
  const waits = [0, 1, 2, 3, 4].map(tries => wait({ status: 403, readOnly: true, tries, sinceSignIn: 1000 }));
  assert.ok(waits[0] > 0 && waits[1] > waits[0] && waits[2] > waits[1] && waits[3] > waits[2]);
  assert.ok(waits[0] + waits[1] + waits[2] + waits[3] >= 30000, 'covers a refusal of half a minute');
  assert.equal(waits[4], 0);
});

test('a change is never sent twice, and other answers and older sign-ins are not repeated', () => {
  const wait = load();
  assert.equal(wait({ status: 403, readOnly: false, tries: 0, sinceSignIn: 1000 }), 0);
  assert.equal(wait({ status: 500, readOnly: true, tries: 0, sinceSignIn: 1000 }), 0);
  assert.equal(wait({ status: 403, readOnly: true, tries: 0, sinceSignIn: 10 * 60 * 1000 }), 0);
  assert.equal(wait({ status: 403, readOnly: true, tries: 0, sinceSignIn: Infinity }), 0);
});

test('a call that saves nothing may be asked again after a refusal, though it is not a read', () => {
  const wait = load();
  assert.ok(wait({ status: 403, readOnly: false, savesNothing: true, tries: 0, sinceSignIn: 1000 }) > 0);
  assert.equal(wait({ status: 403, readOnly: false, savesNothing: false, tries: 0, sinceSignIn: 1000 }), 0);
  assert.equal(wait({ status: 500, readOnly: false, savesNothing: true, tries: 0, sinceSignIn: 1000 }), 0);
  assert.equal(wait({ status: 403, readOnly: false, savesNothing: true, tries: 0, sinceSignIn: 10 * 60 * 1000 }), 0);
});

test('a refusal is explained as a refusal, an ended sign-in as an ended sign-in', () => {
  const refused = CB.explainError({ message: 'The Actor cannot be run.', status: 403 });
  assert.equal(refused.kind, 'refused');
  assert.doesNotMatch(refused.title + ' ' + refused.hint, /sign in (with Apify )?again|needs a refresh/i);
  assert.match(refused.hint, /signed in/i);
  assert.equal(CB.explainError({ message: 'x', status: 401 }).kind, 'auth');
});
