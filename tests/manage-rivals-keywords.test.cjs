'use strict';
// Plain rules behind the competitor list (competitors.js) and the keyword editor (keywords-editor.js),
// and the checks that keep to-do reads honest and the lists refreshed after a save.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
function load(files, CB) {
  const window = {CB: CB || {}};
  const context = vm.createContext({window});
  for (const file of files) vm.runInContext(read(file), context, {filename: file});
  return window.CB;
}
const plain = value => JSON.parse(JSON.stringify(value));
const R = load(['competitors.js']).competitorsUI;
const K = load(['keywords-editor.js']).keywordsEditor;
const rivals = [{name: 'Acme', selected: true, domain: 'acme.com', source: 'user'}, {name: 'Bolt', selected: false, domain: '', source: 'website'},
  {name: 'crumb.io', selected: true, domain: '', source: 'project'}];

test('a competitor needs a name that is not on the list and a plain website or none', () => {
  assert.match(R.nameError(' a ', rivals), /name/);
  assert.match(R.nameError('x'.repeat(161), rivals), /under 160/);
  assert.equal(R.nameError('  ACME ', rivals), 'ACME is already on the list.');
  // Renaming a row to its own name in other letters is fine.
  assert.equal(R.nameError('ACME', rivals, rivals[0]), null);
  assert.equal(R.nameError('Dough  and  Co', rivals), null);
  assert.equal(R.cleanSite(' https://www.Acme.com/pricing?x=1 '), 'acme.com');
  assert.equal(R.siteError(''), null);
  assert.equal(R.siteError('https://www.acme.com/'), null);
  assert.match(R.siteError('acme'), /example\.com/);
});

test('each action sends only what changes', () => {
  assert.deepEqual(plain(R.addChange(rivals, ' Dough  Co ', 'https://www.dough.co/')),
    {competitors: ['Acme', 'crumb.io', 'Dough Co'], competitor_domains: {'Dough Co': 'dough.co'}});
  assert.deepEqual(plain(R.addChange(rivals, 'Dough', '')), {competitors: ['Acme', 'crumb.io', 'Dough']});
  assert.equal(R.editChange(rivals[0], 'Acme', 'acme.com'), null);
  assert.deepEqual(plain(R.editChange(rivals[0], 'Acme Ltd', 'acme.com')), {rename: {Acme: 'Acme Ltd'}});
  // The website belongs to the new name, and an emptied field clears it.
  assert.deepEqual(plain(R.editChange(rivals[0], 'Acme Ltd', 'acme.io')), {rename: {Acme: 'Acme Ltd'}, competitor_domains: {'Acme Ltd': 'acme.io'}});
  assert.deepEqual(plain(R.editChange(rivals[0], 'Acme', '')), {competitor_domains: {Acme: ''}});
  // A rival saved as a website address shows that address, so leaving it alone sends nothing.
  assert.equal(R.editChange(rivals[2], 'crumb.io', 'crumb.io'), null);
  assert.deepEqual(plain(R.pauseChange(rivals, rivals[0], false)), {competitors: ['crumb.io']});
  assert.deepEqual(plain(R.pauseChange(rivals, rivals[1], true)), {competitors: ['Acme', 'Bolt', 'crumb.io']});
});

test('the sample applies a competitor change to a copy, in the order the service uses', () => {
  const state = {revision: 0, competitors: rivals};
  const out = R.practise(state, {rename: {Acme: 'Acme Ltd'}, competitors: ['Acme Ltd', 'Dough'], remove: ['crumb.io'], competitor_domains: {Dough: 'dough.co'}});
  assert.deepEqual(plain(out.competitors.map(r => [r.name, r.selected, r.domain])),
    [['Acme Ltd', true, 'acme.com'], ['Bolt', false, ''], ['Dough', true, 'dough.co']]);
  assert.deepEqual(plain(state.competitors), plain(rivals), 'the saved sample list is untouched');
});

const terms = {revision: 3, terms: [{term: 'work boots', selected: true, source: 'user'}, {term: 'Work Boots', selected: true, source: 'panel'},
  {term: 'wellies', selected: true, source: 'website'}, {term: 'clogs', selected: false, source: 'website', recommended: true, ai_checked: true},
  {term: 'socks', selected: false, source: 'website', ai_checked: true}, {term: 'typo', selected: false, source: 'user'}]};

test('keywords are listed once, with suggestions the person has not picked', () => {
  assert.deepEqual(plain(K.tracked(terms).map(r => r.term)), ['work boots', 'wellies']);
  assert.equal(K.room(terms), 18);
  // With an AI review only recommended terms are suggested; a typed and removed one never is.
  assert.deepEqual(plain(K.ideas(terms).map(r => r.term)), ['clogs']);
  assert.deepEqual(plain(K.ideas({terms: [{term: 'laces', selected: false, source: 'website'}]}).map(r => r.term)), ['laces']);
  const many = {terms: Array.from({length: 30}, (_, i) => ({term: 'topic ' + i, selected: true, source: 'panel'}))};
  assert.equal(K.tracked(many).length, 20);
  assert.equal(K.room(many), 0);
});

test('a keyword needs 2 to 100 characters, and pasted lines are sorted', () => {
  assert.match(K.termError(' a '), /at least 2/);
  assert.match(K.termError('x'.repeat(101)), /under 100/);
  assert.equal(K.termError('payroll software'), null);
  const parsed = K.parseLines('WORK BOOTS\nsandals, trainers\nx\n\nsandals', terms);
  assert.deepEqual(plain(parsed), {add: ['sandals', 'trainers'], known: 2, invalid: 1, over: 0});
  assert.equal(K.linesSummary(parsed), '2 to add · 2 already listed · 1 too short or long');
  const full = {terms: Array.from({length: 19}, (_, i) => ({term: 'k' + i, selected: true}))};
  assert.deepEqual(plain(K.parseLines('one\ntwo\nthree', full)), {add: ['one'], known: 0, invalid: 0, over: 2});
});

test('a keyword save always manages the list directly and never names the questions', () => {
  assert.deepEqual(plain(K.change(terms, {add: [' clogs ', 'Wellies']})), {step: 'terms', manage: true, terms: ['work boots', 'wellies', 'clogs']});
  // A typed keyword leaves the list; a found one only loses its tick and can be suggested again.
  assert.deepEqual(plain(K.change(terms, {remove: 'work boots'})), {step: 'terms', manage: true, terms: ['wellies'], remove: ['work boots']});
  assert.deepEqual(plain(K.change(terms, {remove: 'wellies'})), {step: 'terms', manage: true, terms: ['work boots']});
  const out = K.practise(terms, K.change(terms, {remove: 'wellies'}));
  assert.deepEqual(plain(K.tracked(out).map(r => r.term)), ['work boots']);
  assert.equal(terms.terms[2].selected, true, 'the saved sample list is untouched');
  assert.equal(K.staleList({raw: 'The project setup revision has changed. Reload and try again.'}), true);
  assert.equal(K.staleList(new Error('Choose at least one term for research.')), false);
});

test('Keywords is a tab on the Google page, not a new menu item', () => {
  const full = load(['nav-map.js'], {hasProjectWork: true}), basic = load(['nav-map.js'], {hasProjectWork: false});
  assert.equal(full.nav.pages.length, 7);
  assert.equal(full.nav.href('acme', 'keywords'), '#/p/acme/google/keywords');
  assert.equal(full.nav.redirect('#/p/acme/keywords'), '#/p/acme/google/keywords');
  assert.equal(basic.nav.href('acme', 'keywords'), '#/p/acme/google');
  const html = read('index.html');
  assert.ok(html.indexOf('questions-editor.js') < html.indexOf('keywords-editor.js') && html.indexOf('keywords-editor.js') < html.indexOf('app.js'));
});

test('lists refresh after a save and a failed to-do read is never shown as an empty list', () => {
  const writes = /var workWrites = new Set\(\[([^\]]+)\]\)/.exec(read('core.js'))[1];
  for (const file of ['competitors.js', 'keywords-editor.js']) {
    const used = [...read(file).matchAll(/CB\.work\(slug, '(\w+)'/g)].map(m => m[1]).filter(op => !/_get$/.test(op));
    assert.deepEqual(used.filter(op => !writes.includes("'" + op + "'")), [], file + ' saves with an operation that does not refresh the lists');
    assert.ok(used.length, file + ' saves through the service');
  }
  for (const file of ['plan.js', 'work.js']) {
    assert.equal(/'actions_list'\)\.catch\(\(\) => \(\{actions:\s*\[\]\}\)\)/.test(read(file)), false, file + ' turns a failed to-do read into an empty list');
  }
  assert.match(read('work.js'), /'your to-dos'\)/);
  assert.match(read('plan.js'), /CB\.retry\.note\(read && read\.error, 'your saved to-dos'/);
  assert.match(read('work.js'), /button\('Reopen', \(\) => quickStatus\(project,item,'open',refresh\)\)/);
});

test('the Questions tile counts the tracked list, like the editor', () => {
  const app = read('app.js');
  assert.match(app, /stat\('Questions', String\(trackedCount == null \?/);
  assert.match(app, /onLoad: counted/);
  assert.match(read('questions-editor.js'), /opts\.onLoad\(state\)/);
});

test('the You marker is drawn only when a listed rival has a bar to compare with', () => {
  const code = read('competitors.js');
  assert.match(code, /var compared = !!you && rows\.some\(function \(r\) \{ return !!share\[String\(r\.name\)\.toLowerCase\(\)\]; \}\);/);
  assert.match(code, /compared \? h\('li', \{ class: 'cx-you-head'/);
  assert.equal(/you \? h\('li', \{ class: 'cx-you-head'/.test(code.replace(/compared \? h/g, '')), false);
});
