'use strict';
// Plain rules behind the tracked-question editor (questions-editor.js) and Brand details (brand-details.js),
// and the checks that keep one editor on both pages and the AI tool choice tied to the price.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
function load(files) {
  const window = {CB: {}};
  const context = vm.createContext({window});
  for (const file of files) vm.runInContext(read(file), context, {filename: file});
  return window.CB;
}
const Q = load(['questions-editor.js']).questionsEditor;
const B = load(['brand-details.js']).brandDetails;
const tracked = [{prompt_id: 'a', prompt: 'Which boots last longest?', type: 'awareness', topic: 'boots'},
  {prompt_id: 'b', prompt: 'Best boots for farmers?', type: 'consideration', topic: 'Best boots for farmers?'}];

test('a question needs 8 to 300 characters after spaces are tidied', () => {
  assert.equal(Q.tidy('  Which   boots\tlast? '), 'Which boots last?');
  assert.match(Q.wordingError('  short  '), /at least 8/);
  assert.match(Q.wordingError('x'.repeat(301)), /under 300/);
  assert.equal(Q.wordingError('Which boots last longest?'), null);
});

test('pasted lines are sorted into to add, already tracked, wrong length and over the limit', () => {
  const parsed = Q.parseLines('BEST BOOTS FOR FARMERS?\n\ntiny\nWhere to buy work boots?\nwhere to buy work boots?\n  Which boots suit wide feet?  ', tracked);
  assert.deepEqual(Array.from(parsed.add), ['Where to buy work boots?', 'Which boots suit wide feet?']);
  assert.deepEqual([parsed.known, parsed.invalid, parsed.over], [2, 1, 0]);
  assert.equal(Q.linesSummary(parsed), '2 to add · 2 already tracked · 1 too short or long');
  // The list holds 50: lines past the room that is left are counted, not sent.
  const nearlyFull = Array.from({length: 49}, (_, i) => ({prompt_id: 'q' + i, prompt: 'Tracked question number ' + i + '?'}));
  const tight = Q.parseLines('First new question here?\nSecond new question here?', nearlyFull);
  assert.deepEqual([Array.from(tight.add), tight.over], [['First new question here?'], 1]);
  assert.equal(Q.room(nearlyFull), 1);
  assert.equal(Q.room(nearlyFull.concat(tracked)), 0);
});

test('a long paste is saved in parts of at most 20, the most one save accepts', () => {
  const parts = Q.chunks(Array.from({length: 45}, (_, i) => i), Q.PER_SAVE);
  assert.deepEqual(Array.from(parts, part => part.length), [20, 20, 5]);
  assert.equal(Q.MAX, 50);
});

test('rewording sends the question ID and new wording; an older service gets remove and add in one save', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(Q.rewordChange(tracked[0], ' Which work boots  last longest? '))),
    {edit: [{prompt_id: 'a', prompt: 'Which work boots last longest?'}]});
  assert.deepEqual(JSON.parse(JSON.stringify(Q.rewordFallback(tracked[0], 'Which work boots last longest?'))),
    {remove: ['a'], add: [{prompt: 'Which work boots last longest?', type: 'awareness', topic: 'boots'}]});
  // A topic that only copied the old wording follows the new wording.
  assert.equal(Q.rewordFallback(tracked[1], 'Best boots for hill farmers?').add[0].topic, 'Best boots for hill farmers?');
});

test('the two refusals the editor handles itself are recognised from the service wording', () => {
  const stale = {raw: 'This revision has changed or was omitted. Reload the project and review the latest version.', message: 'Something else'};
  assert.equal(Q.staleList(stale), true);
  assert.equal(Q.staleList(new Error('Track up to 50 questions.')), false);
  assert.equal(Q.rewordUnsupported(new Error('Use only the supported fields for this project operation.')), true);
  assert.equal(Q.rewordUnsupported(stale), false);
});

test('an empty list is offered real searches after the setup ideas, without repeats or fragments', () => {
  const state = {questions: tracked, question_ideas: [{prompt: 'Which boots suit wide feet?'}]};
  const offered = Q.offers(state, ['which boots suit wide feet?', 'boots', ' best boots  for roofing ', tracked[0].prompt.toUpperCase()]);
  assert.deepEqual(offered.map(q => q.prompt), ['Which boots suit wide feet?', 'best boots for roofing']);
  assert.equal(offered[1].type, 'consideration');
  assert.equal(Q.offers({}, Array.from({length: 40}, (_, i) => 'search number ' + i)).length, 10);
  assert.deepEqual(Array.from(Q.offers({})), []);
});

test('suggested questions that were never saved are not counted as tracked, and one save keeps them as they are', () => {
  assert.equal(Q.unsaved({questions: tracked, questions_saved: false}), true);
  assert.equal(Q.unsaved({questions: tracked, questions_saved: true}), false);
  assert.equal(Q.unsaved({questions: tracked}), false, 'an older service does not say, so nothing changes');
  assert.equal(Q.unsaved({questions: [], questions_saved: false}), false);
  assert.equal(Q.savedCount({questions: tracked, questions_saved: false}), 0);
  assert.equal(Q.savedCount({questions: tracked, questions_saved: true}), 2);
  assert.deepEqual(JSON.parse(JSON.stringify(Q.keepChange({questions: tracked}))), {add: [tracked[0].prompt]});
});

test('practice in the sample changes a copy and never the saved state', () => {
  const state = {revision: 3, questions: tracked, question_ideas: [{prompt: 'Which boots suit wide feet?'}, {prompt: 'Are leather boots worth it?'}]};
  const next = Q.practise(state, {remove: ['b'], edit: [{prompt_id: 'a', prompt: 'Which work boots last longest?'}],
    add: [{prompt: 'Which boots suit wide feet?', type: 'consideration'}]}, 7);
  assert.deepEqual(next.questions.map(q => q.prompt), ['Which work boots last longest?', 'Which boots suit wide feet?']);
  assert.notEqual(next.questions[0].prompt_id, 'a');
  assert.deepEqual(next.question_ideas.map(q => q.prompt), ['Are leather boots worth it?']);
  assert.deepEqual(state.questions, tracked);
  assert.equal(state.question_ideas.length, 2);
});

test('other brand names: commas split, repeats and the brand name itself are left out, 20 at most', () => {
  assert.deepEqual(Array.from(B.addNames(['Shoppe'], ' The Shop ,shoppe, Shop, Shop Ltd ', 'Shop')), ['Shoppe', 'The Shop', 'Shop Ltd']);
  const many = B.addNames([], Array.from({length: 30}, (_, i) => 'Name ' + i).join(','), 'Shop');
  assert.equal(many.length, B.MAX_NAMES);
  assert.equal(B.addNames([], 'x'.repeat(120), 'Shop')[0].length, 80);
});

test('brand details send only the name, other names, country and language', () => {
  const saved = {brand: {name: 'Shop', competitors: ['Rival'], site: 'https://shop.example/'}, settings: {country: 'gb', language: 'en', device: 'mobile'}};
  const out = B.payload('shop', saved, {name: '  Shop  Ltd ', aliases: ['Shoppe'], country: 'ie', language: 'ga'});
  assert.deepEqual(JSON.parse(JSON.stringify(out.args)), {project: 'shop', brand: {name: 'Shop Ltd', aliases: ['Shoppe']}, settings: {country: 'ie', language: 'ga'}});
  // Rivals, website and device are never sent, so the service keeps them as they are.
  assert.equal('competitors' in out.args.brand || 'site' in out.args.brand || 'device' in out.args.settings, false);
  assert.equal(B.payload('shop', saved, {name: ' ', aliases: [], country: 'ie', language: 'ga'}).problem, 'name');
  // The service cannot empty a saved country or language, so the page asks for one instead of pretending.
  assert.equal(B.payload('shop', saved, {name: 'Shop', aliases: [], country: '', language: 'en'}).problem, 'country');
  assert.equal(B.payload('shop', saved, {name: 'Shop', aliases: [], country: 'gb', language: ''}).problem, 'language');
  // A project with no market saved can stay that way: no settings are sent at all.
  assert.equal('settings' in B.payload('shop', {brand: {name: 'Shop'}}, {name: 'Shop', aliases: [], country: '', language: ''}).args, false);
});

test('the brand summary reads saved values and says so when none are saved', () => {
  const names = code => ({gb: 'United Kingdom'})[code] || '';
  const full = B.summary({brand: {name: 'Shop', site: 'https://shop.example/', aliases: ['Shoppe']}, settings: {country: 'gb', language: 'en'}}, names);
  assert.deepEqual([full.countryLabel, full.languageLabel, Array.from(full.aliases)], ['United Kingdom', 'en', ['Shoppe']]);
  const bare = B.summary({brand: {name: 'Shop', domain: 'shop.example'}}, names);
  assert.deepEqual([bare.site, bare.countryLabel, bare.languageLabel, bare.aliases.length], ['shop.example', 'Any country', 'Any language', 0]);
});

test('Questions and Project setup share one editor, and a question save clears the saved reads', () => {
  const onboarding = read('onboarding.js'), app = read('app.js');
  assert.match(onboarding, /CB\.questionsEditor\.card\(/);
  assert.match(app, /CB\.questionsEditor\.mount\(/);
  // The only place that sends a question change is the shared editor.
  for (const file of fs.readdirSync(APP).filter(name => name.endsWith('.js') && name !== 'questions-editor.js' && name !== 'core.js')) {
    assert.equal(read(file).includes("'questions_update'"), false, file + ' must use the shared question editor');
  }
  const writes = /var workWrites = new Set\(\[([^\]]+)\]/.exec(read('core.js'))[1];
  assert.match(writes, /'questions_update'/);
  const html = read('index.html');
  assert.ok(html.indexOf('questions-editor.js') < html.indexOf('onboarding.js') && html.indexOf('brand-details.js') < html.indexOf('onboarding.js'));
});

test('the AI check reads its tools from the priced runs and only the newest price can start', () => {
  const window = {CB: {ENGINES: [['chatgpt', 'ChatGPT'], ['google-aio', 'Google AI Overviews'], ['perplexity', 'Perplexity'], ['google-aimode', 'Google AI Mode']],
    h() { return {}; }, sessionId() { return 1; }}};
  const flows = read('flows.js');
  const start = flows.indexOf('  function quotedEngines(runs)'), end = flows.indexOf('  F.quotedEngines = quotedEngines;');
  const quotedEngines = vm.runInContext('(function (CB) {' + flows.slice(start, end) + 'return quotedEngines; })', vm.createContext({}))(window.CB);
  const runs = [{name: 'AI assistants, questions 1 of 2', input: {platforms: ['perplexity', 'chatgpt']}},
    {name: 'AI assistants, questions 2 of 2', input: {platforms: ['perplexity', 'chatgpt']}}, {name: 'Google AI Overviews', input: {queries: ['x']}}];
  assert.deepEqual(Array.from(quotedEngines(runs)), ['chatgpt', 'google-aio', 'perplexity']);
  assert.deepEqual(Array.from(quotedEngines([])), []);
  const check = flows.slice(flows.indexOf('  F.aiCheck = function'), flows.indexOf('  function openPrior('));
  // Chosen tools travel with the price request, and a start checks it still holds the newest price.
  assert.match(check, /args\.platforms = platforms/);
  assert.match(check, /if \(submitting \|\| go\.disabled \|\| turn !== asked\) return;/);
  assert.match(check, /!dlg\.el\.open \|\| turn !== asked\) return;/);
  // The runs that start are the runs of that same price.
  assert.match(check, /runs\.forEach\(function \(r\) \{ for \(var i = 0; i < \(r\.times \|\| 1\); i\+\+\) starts\.push\(r\); \}\);/);
});
