'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Plain wording of the GitHub card and review dialog (site/app/github.js).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

const CB = {...PLAIN_WORDS, day: d => d};
runInNewContext(readFileSync(join(__dirname, '../../site/app/github.js'), 'utf8'), {window: {CB}});
const ui = CB.githubUI;

test('switched off reads Not available, never connected', () => {
  const s = ui.status({configured: false, error: 'GitHub publishing is not switched on for this Citebase website yet.'});
  assert.deepEqual([s.tone, s.label], ['off', 'Not available']);
});

test('signed in without a repository asks to choose one', () => {
  const s = ui.status({configured: true, connected: true, login: 'owner', repo: null});
  assert.deepEqual([s.tone, s.label, s.account], ['action', 'Needs action', 'owner']);
  assert.match(s.detail, /Choose the repository/);
});

test('ready card names the repository and the last change sent in plain words', () => {
  const s = ui.status({configured: true, connected: true, repo: 'acme/site', pulls: [{number: 4, status: 'merged'}]});
  assert.deepEqual([s.tone, s.label, s.account], ['good', 'Connected', 'acme/site']);
  assert.match(s.sync, /#4 · Accepted/);
  assert.match(s.detail, /Your live site stays as it is until you or your developer accept it there/);
  assert.equal(ui.status({configured: true, connected: false}).label, 'Not set up');
  assert.equal(ui.status(null).tone, 'checking');
});

test('review lines say what each file is', () => {
  assert.equal(ui.describe({path: 'about.html', change: 'update', kind: 'fix'}), 'Update about.html (approved title or description fix)');
  assert.equal(ui.describe({path: 'public/k.txt', change: 'add', kind: 'indexnow_key'}), 'Add public/k.txt (IndexNow key file)');
  assert.deepEqual(JSON.parse(JSON.stringify(ui.indexNowFile('abc12345'))), {kind: 'indexnow_key', key: 'abc12345'});
});
