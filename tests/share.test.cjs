'use strict';
// The rules behind the Share window: what starts switched on, what a link says it shows, and the full download.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const plain = value => JSON.parse(JSON.stringify(value));
function load(file, CB) {
  const window = {CB};
  runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), {window, document: {}, Set});
  return window.CB;
}
const M = load('share.js', {h() {}, flows: {}, day: d => 'day ' + d}).share.model;
const F = load('project-file.js', {h() {}}).projectFile.model;

test('a new link starts with AI results only', () => {
  assert.deepEqual(plain(M.startingChoice({links: [], default: ['ai']})), ['ai']);
  assert.deepEqual(plain(M.startingChoice(null)), ['ai']);
});
test('a live link starts from what it shows; an older one starts private', () => {
  assert.deepEqual(plain(M.startingChoice({default: ['ai'], links: [{kind: 'prospect', shows: ['ai']}, {kind: 'report', older: false, shows: ['ai', 'visits']}]})), ['ai', 'visits']);
  assert.deepEqual(plain(M.startingChoice({default: ['ai'], links: [{kind: 'report', older: true, shows: ['ai', 'visits', 'steps']}]})), ['ai']);
});
test('a part with nothing saved is never sent as chosen', () => {
  const parts = [{key: 'ai', saved: true}, {key: 'visits', saved: false}, {key: 'site', saved: true}];
  assert.deepEqual(plain(M.chosen(parts, new Set(['ai', 'visits']))), ['ai']);
});
test('each link says what it shows', () => {
  assert.equal(M.linkLine({kind: 'report', shows: ['ai', 'visits'], updated: '2026-12-23'}), 'AI results, Visits and AI bots. Updated day 2026-12-23');
  assert.match(M.linkLine({kind: 'report', older: true, shows: ['ai']}), /^Everything/);
  assert.match(M.linkLine({kind: 'prospect', shows: ['ai']}), /^AI result totals only/);
});
test('the names in the window match the service', () => {
  const py = readFileSync(join(__dirname, '../connector/sharing.py'), 'utf8'), js = readFileSync(join(__dirname, '../site/app/share.js'), 'utf8');
  const parts = [.../^    "([a-z]+)": "([^"]+)",$/gm[Symbol.matchAll](py)].map(m => [m[1], m[2]]);
  assert.equal(parts.length, 8);
  for (const [key, label] of parts) assert.ok(js.includes(key + ": '" + label + "'"), key);
});
test('the page style is moved onto the preview box only', () => {
  const css = M.previewCss(':root{--a:1}@media (x){:root{--a:2}}*{b:c}body{margin:0}tbody{x:y}');
  assert.equal(css, ':host{display:block}:host{--a:1}@media (x){:host{--a:2}}*{b:c}:host{margin:0}tbody{x:y}');
});

test('the full download reads every page and names sites, drafts and keywords', async () => {
  const pages = {start: {records: {meta: {a: 1}, 'prospect.x': {id: 'x', email: 'ali@example.org'}}, next: 'p2'},
    p2: {records: {'prospect.x.draft': {subject: 'Hi'}, onboarding: {terms: [{term: 'boots', selected: true}, {term: 'hats', selected: false}]}}, too_large: ['big'], next: null}};
  const all = await F.readAll('shop', async (_s, op, data) => { assert.equal(op, 'project_export'); return pages[data.cursor || 'start']; });
  const file = plain(F.build({project: 'shop'}, all));
  assert.deepEqual(file.keywords, ['boots']);
  assert.deepEqual(file.sites_to_contact, [{id: 'x', email: 'ali@example.org', draft: {subject: 'Hi'}}]);
  assert.deepEqual(Object.keys(file.saved_records), ['meta', 'prospect.x', 'prospect.x.draft', 'onboarding']);
  assert.deepEqual(file.left_out_too_large, ['big']);
});
test('a page that fails, or never moves on, stops the download', async () => {
  let n = 0;
  await assert.rejects(F.readAll('shop', async () => { if (n++) throw Error('offline'); return {records: {}, next: 'p2'}; }), /offline/);
  await assert.rejects(F.readAll('shop', async () => ({records: {}, next: 'same'})), /could not be read to the end/);
});
