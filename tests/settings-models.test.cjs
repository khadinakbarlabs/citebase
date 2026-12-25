'use strict';
// Settings pages (settings-models.js): automatic check cards, assistant cards, and the settings menu.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {plainText} = require('./browser/_plain_words.cjs');

function load(projectWork = true) {
  const window = {CB: {hasProjectWork: projectWork}};
  const context = vm.createContext({window});
  for (const file of ['nav-map.js', 'settings-models.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  }
  return window.CB;
}
const CB = load(), M = CB.settingsModels;
const plain = value => JSON.parse(JSON.stringify(value));
const entry = {enabled: true, check_status: 'active', scope: 'site_only', frequency: 'weekly', weekday: 0, local_time: '09:00', max_pages: 3,
  planned_next_check: '2027-02-15T09:00:00Z', last_occurrence: {scheduled_at: '2027-02-08T09:00:00Z', status: 'completed'},
  cap_per_occurrence_usd: 0.25, max_month_usd: 1, tracking: {search_terms: ['a', 'b'], search_engines: ['google', 'bing'], linking_sites: 25,
    rivals: ['rival.example'], rivals_cost_usd: 0.4}};
const card = (cards, key) => cards.find(c => c.key === key);

test('with no schedule every check is off and offers Turn on', () => {
  const cards = M.checkCards(null, {enabled: false});
  assert.deepEqual(plain(cards.map(c => c.key)), ['site', 'ai', 'positions', 'links', 'rivals', 'summary']);
  for (const c of cards.filter(c => c.key !== 'summary')) {
    assert.equal(c.state, 'off'); assert.equal(c.action, 'turn_on');
  }
  assert.equal(M.scheduleHeader(null), null);
});

test('a saved schedule turns on only the checks it really holds, with real times', () => {
  const cards = M.checkCards(entry, {enabled: false});
  assert.deepEqual(plain(cards.map(c => [c.key, c.state])), [['site', 'on'], ['ai', 'off'], ['positions', 'on'], ['links', 'on'], ['rivals', 'on'], ['summary', 'off']]);
  assert.equal(card(cards, 'site').how, 'Every Monday at 09:00');
  assert.equal(card(cards, 'site').next, '2027-02-15T09:00:00Z');
  assert.equal(card(cards, 'positions').detail, '2 searches on Google and Bing');
  assert.equal(card(cards, 'site').action, null);
});

test('a paused schedule shows Paused, no next run, and the header offers Resume', () => {
  const paused = {...entry, enabled: false, check_status: 'paused'};
  const c = card(M.checkCards(paused, null), 'site');
  assert.equal(c.state, 'paused'); assert.equal(c.next, '');
  assert.equal(M.scheduleHeader(paused).action, 'resume');
  assert.equal(M.scheduleHeader(entry).action, 'pause');
  assert.equal(M.scheduleHeader({...paused, check_status: 'ended'}).action, null);
});

test('a check that could not save its results says why, until the schedule is confirmed again', () => {
  const last = {scheduled_at: '2027-02-08T09:00:00Z', status: 'blocked', plan_id: 'one', reason: 'Nothing was checked.', fix: 'confirm'};
  const shown = change => { const h = M.scheduleHeader({...entry, plan_id: 'one', last_occurrence: {...last, ...change}}); return [h.problem, h.confirmAgain]; };
  assert.deepEqual(shown({}), ['Nothing was checked.', true]);
  assert.deepEqual(shown({fix: undefined}), ['Nothing was checked.', false]);
  assert.deepEqual(shown({plan_id: 'older'}), ['', false]);
  assert.deepEqual(shown({status: 'completed'}), ['', false]);
  assert.deepEqual(shown({status: 'partial', fix: undefined}), ['Nothing was checked.', false], 'also for a check that finished in part');
});

test('every reason of a check that did not run reaches the screen whole, in plain words', () => {
  const engine = fs.readFileSync(path.join(__dirname, '../connector/work_schedules.py'), 'utf8');
  const reasons = [...engine.matchAll(/^(?:CANNOT_SAVE_WHY|AI_LEFT_OUT|NO_ANSWER|MONTH_USED) = "(.+)"$/gm)].map(m => m[1]);
  assert.equal(reasons.length, 4);
  for (const reason of reasons) assert.equal(plainText(reason), reason);
});

test('the last result is a word a beginner knows', () => {
  const shown = status => card(M.checkCards({...entry, last_occurrence: {scheduled_at: '2027-02-08T09:00:00Z', status}}), 'site').lastStatus;
  assert.deepEqual(['completed', 'partial', 'failed', 'blocked', 'running'].map(shown), ['Finished', 'Partly finished', 'Failed', 'Did not run', 'Running']);
  assert.equal(shown('some_new_state'), 'some new state');
});

test('cards, header, menu and sign-in words never speak about charges, whatever the saved plan holds', () => {
  const seen = JSON.stringify([M.checkCards(entry, {enabled: true}), M.checkCards(null, null), M.scheduleHeader(entry),
    M.landing({projectWork: true}), M.signInAllows(false), M.signInAllows(true)]);
  assert.doesNotMatch(seen, /charge|cost|price|fee\b|paid|spend|bill|credit|usage|budget|\$|\bfree\b|_usd|0\.25|0\.4/i);
});

test('the weekly summary follows its own setting, not the schedule', () => {
  const on = card(M.checkCards(null, {enabled: true}), 'summary');
  assert.equal(on.state, 'on'); assert.equal(on.action, 'summary');
});

test('assistant cards use the existing steps and commands, and four things to ask', () => {
  const clients = {Claude: {steps: ['a'], docs: 'https://x'}, 'Claude Code': {steps: ['b'], command: 'claude mcp add'},
    Cursor: {steps: ['c'], command: '{}', config: true}};
  const cards = M.assistantCards(clients, 'https://mcp.example/');
  assert.deepEqual(plain(cards.map(c => [c.name, c.logo, c.copy, c.copyLabel])), [
    ['Claude', 'claude', 'https://mcp.example/', 'Copy address'], ['Claude Code', 'claude', 'claude mcp add', 'Copy command'], ['Cursor', null, '{}', 'Copy setup']]);
  const asks = M.asks('acme', 'acme.example');
  assert.equal(asks.length, 4);
  assert.ok(asks.every(a => a.text.includes('acme')), 'asks name the project');
  assert.match(asks[3].text, /Do not send anything/);
  assert.ok(M.asks('', '')[0].text.includes('latest saved Citebase project'));
});

test('the settings menu lists every section once and hides project setup without project work', () => {
  assert.deepEqual(plain(M.landing({projectWork: true}).map(r => r.key)), ['setup', 'connections', 'schedules', 'assistants']);
  assert.deepEqual(plain(M.landing({projectWork: false}).map(r => r.key)), ['connections', 'schedules', 'assistants']);
});

test('the Settings page keeps opening on Project setup while All settings is the first tab', () => {
  const full = load(true).nav, basic = load(false).nav;
  assert.deepEqual(plain(full.page('settings').sections.map(s => s[0])), ['all', 'setup', 'connections', 'schedules', 'assistants']);
  assert.equal(full.path('acme', 'settings'), '#/p/acme/settings');
  assert.equal(full.path('acme', 'settings', 'all'), '#/p/acme/settings/all');
  assert.equal(full.resolve('settings').section, 'setup');
  assert.equal(basic.resolve('settings').section, 'connections');
  assert.equal(full.resolve('settings', 'assistants').moved, false);
  assert.equal(full.href('acme', 'schedules'), '#/p/acme/settings/schedules');
  assert.equal(full.redirect('#/p/acme/schedules'), '#/p/acme/settings/schedules');
});

test('what signing in allows has the same two paragraphs for hosted and local sessions', () => {
  assert.equal(M.signInAllows(false).length, 2);
  assert.match(M.signInAllows(false)[0], /up to 90 days/);
  assert.match(M.signInAllows(true)[0], /until you close the tab/);
});

test('the rival snapshot shows its own monthly timing, not the weekly schedule', () => {
  const rivals = card(M.checkCards(entry, null), 'rivals');
  assert.equal(rivals.how, 'First check of each month');
  assert.equal(rivals.next, ''); assert.equal(rivals.last, '');
});
