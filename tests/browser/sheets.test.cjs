'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Export to Google Sheets: the plain status shown on the Connections card, and the only link the page will show.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const CB = {...PLAIN_WORDS, day: d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? MONTHS[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1] : d; }};
runInNewContext(readFileSync(join(__dirname, '../../site/app/sheets.js'), 'utf8'), {window: {CB}});
const ui = CB.sheetsUI;

test('ships switched off: not available until the owner turns Google on', () => {
  const s = ui.status({configured: false, error: 'Google connections are unavailable on this deployment.'});
  assert.equal(s.tone, 'off');
  assert.equal(s.label, 'Not available');
});

test('not connected, connected without and with an export', () => {
  assert.equal(ui.status({configured: true, connected: false}).label, 'Not set up');
  assert.match(ui.status({configured: true, connected: false}).detail, /only open sheets it made/);
  const fresh = ui.status({configured: true, connected: true, sheet: null});
  assert.equal(fresh.label, 'Connected');
  assert.match(fresh.sync, /No export yet/);
  const done = ui.status({configured: true, connected: true, sheet: {url: 'x', exported_at: '2026-12-15T10:00:00Z'}});
  assert.equal(done.sync, 'Last export Dec 15, 2026');
});

test('an error needs action and says how to recover', () => {
  const s = ui.status({error: 'Reconnect Google Sheets and allow Citebase to create its spreadsheet.'});
  assert.equal(s.tone, 'action');
  // The reason already says to reconnect, so the hint is not added a second time.
  assert.equal(s.detail, 'Reconnect Google Sheets and allow Citebase to create its spreadsheet.');
  assert.equal(ui.status(null).tone, 'checking');
});

test('only a Google Sheets link is ever shown', () => {
  const id = 'a'.repeat(44);
  assert.equal(ui.safeSheetUrl('https://docs.google.com/spreadsheets/d/' + id + '/edit'), 'https://docs.google.com/spreadsheets/d/' + id + '/edit');
  for (const bad of ['javascript:alert(1)', 'https://evil.test/spreadsheets/d/' + id + '/edit',
    'https://docs.google.com/spreadsheets/d/short/edit', null, 42]) assert.equal(ui.safeSheetUrl(bad), null, String(bad));
});
