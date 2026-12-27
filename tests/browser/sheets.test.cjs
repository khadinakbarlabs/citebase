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

test('a sheet that was made and not filled yet is no export', () => {
  assert.match(ui.status({configured: true, connected: true, sheet: {url: 'x', exported_at: null}}).sync, /No export yet/);
});

const {h, byText, all, settle} = require('./_dom.cjs');
const {small} = require('./_retry.cjs');
const SHEET = 'https://docs.google.com/spreadsheets/d/' + 'a'.repeat(44) + '/edit';
function screen(answers, opts) {
  const sent = [], states = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body); sent.push(body);
    const answer = await answers[body.action];
    if (answer instanceof Error) throw answer;
    return {ok: answer.status === undefined || answer.status < 400, status: answer.status || 200, json: async () => { if (!answer.data) throw Error('no JSON'); return answer.data; }};
  };
  const Own = small({...PLAIN_WORDS, h, day: d => d, token: 't', sessionId: () => 1});
  for (const file of ['connect-steps.js', 'sheets.js']) runInNewContext(readFileSync(join(__dirname, '../../site/app', file), 'utf8'), {window: {CB: Own}, fetch});
  return {box: Own.sheetsUI.controls('shop', {setState: s => states.push(s), ...opts}), sent, states, watched: Own.retry.watched};
}
const ON = {data: {configured: true, connected: true, sheet: null}};

test('contacts go into the sheet only with the tick, and the tick is gone after each export', async () => {
  const s = screen({status: ON, export: {data: {url: SHEET, created: true}}});
  await settle();
  const tick = all(s.box).find(n => n.attrs.type === 'checkbox');
  assert.equal(tick.checked, false);
  assert.ok(byText(s.box, 'Include contacts and their email addresses'));
  const press = () => byText(s.box, 'Export to Google Sheets').fire('click');
  tick.checked = true; await press(); await settle();
  assert.equal(tick.checked, false);
  await press(); await settle();
  assert.deepEqual(s.sent.filter(b => b.action === 'export').map(b => b.contacts), [true, false]);
});

test('a busy Google is no broken connection, and a lost answer has one button that looks', async () => {
  const busy = 'Google is not answering. Nothing was changed. Try again in a minute.';
  const s = screen({status: ON, export: {status: 503, data: {error: busy}}});
  await settle(); await byText(s.box, 'Export to Google Sheets').fire('click'); await settle();
  assert.ok(byText(s.box, busy));
  assert.equal(s.states.some(state => state && state.error), false);
  const lost = screen({status: ON, export: new TypeError('Failed to fetch')});
  await settle(); await byText(lost.box, 'Export to Google Sheets').fire('click'); await settle();
  assert.match(lost.box.textContent, /We don’t know if your Google Sheet was updated/);
  assert.ok(byText(lost.box, 'Look again'));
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

test('on Reports the card asks again by itself, also after an answer that is not one', async () => {
  const answers = {status: {}}, at = screen(answers, {compact: true}); await settle();
  assert.equal(at.states.at(-1).unchecked, true);
  assert.equal(at.watched.length, 1);
  answers.status = ON; await at.watched[0][1](); await settle();
  assert.equal(at.states.at(-1).connected, true);
  assert.deepEqual([...new Set(at.sent.map(b => b.action))], ['status'], 'only ever a look');
});

test('a second look that answers late takes back no tick and no news', async () => {
  let first, second;
  const answers = {status: new Promise(done => { first = done; })}, at = screen(answers, {compact: true}); await settle();
  answers.status = new Promise(done => { second = done; }); at.watched[0][1](); await settle();
  first(ON); await settle();
  const tick = all(at.box).find(n => n.attrs.type === 'checkbox'); tick.checked = true;
  second(ON); await settle();
  assert.equal(at.sent.length, 2); assert.equal(tick.checked, true);
});
