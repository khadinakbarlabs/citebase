'use strict';
// What AI answers and Competitors say first: the result in a sentence, the one thing to do, and what really changed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = path.join(__dirname, '../site/app');
const NAMES = {chatgpt: 'ChatGPT', gemini: 'Gemini', perplexity: 'Perplexity', claude: 'Claude'};
const window = {CB: {engine: k => NAMES[k] || k, day: d => 'day ' + d, short: String}};
const context = vm.createContext({window, Intl, URL, console});
for (const file of ['days.js', 'compare.js', 'jobs.js', 'page-models.js', 'answers-models.js']) vm.runInContext(fs.readFileSync(path.join(APP, file), 'utf8'), context, {filename: file});
const A = window.CB.answersModels, plain = v => JSON.parse(JSON.stringify(v));

const check = (name, share, tools = ['chatgpt', 'gemini', 'perplexity'], more = {}) => ({snapshot: name, saved_on: '2026-12-0' + (name === 'baseline' ? 1 : 2), prompts: 20,
  recommendation_share: share, engines: tools, by_engine: Object.fromEntries(tools.map(k => [k, {prompts: 20, recommendation_share: share}])), ...more});
const moved = (from, to, clear) => ({previous: 'baseline', engines: ['chatgpt', 'gemini', 'perplexity'], engines_gone: [], engines_new: [], before: from, now: to, questions: 20, by_engine: {}, clear});
const brand = (name, share, more) => ({name, share, answers: Math.round(share * 100), ...more});
const you = (share, more) => brand('Acme', share, {you: true, ...more});

test('AI answers opens with how often the tools recommend you, by name up to three', () => {
  assert.equal(A.verdict({snapshots: [check('baseline', .31)]}).text, 'ChatGPT, Gemini and Perplexity recommend you in 31% of answers to buying questions.');
  assert.equal(A.verdict({snapshots: [check('baseline', .31, ['chatgpt'])]}).text, 'ChatGPT recommends you in 31% of answers to buying questions.');
  assert.match(A.verdict({snapshots: [check('baseline', .31, ['chatgpt', 'gemini', 'perplexity', 'claude'])]}).text, /^The 4 AI tools you asked recommend you in 31%/);
  assert.match(A.verdict({snapshots: [check('baseline', 0)]}).text, /^ChatGPT, Gemini and Perplexity do not recommend you yet when buyers ask\.$/);
  assert.match(A.verdict({snapshots: [check('baseline', .31)]}).note, /^Starting point, .*2026/);
  assert.equal(A.verdict({snapshots: []}), null);
});
test('the second sentence tells a real move from one that can be chance', () => {
  const say = (from, to, clear) => A.verdict({snapshots: [check('baseline', from), check('b', to, undefined, {since_last: moved(from, to, clear)})]}).text.split('questions. ')[1];
  assert.equal(say(.2, .5, true), 'That is up 30 points since the check before.');
  assert.equal(say(.5, .2, true), 'That is down 30 points since the check before.');
  assert.equal(say(.31, .34, false), 'The check before said 31%, a difference that can be chance.');
  assert.equal(say(.31, .31, false), 'The same as the check before.');
});
test('answers nobody could judge give no number', () => {
  const v = A.verdict({snapshots: [check('baseline', 0, ['chatgpt'], {judged: 0, unjudged: 9})]});
  assert.equal(v.text, 'Citebase cannot judge the wording of these answers, so there is no score. You can still see who they name.');
  assert.equal(v.extra, '', 'said once');
});
test('a tool that fell silent is told under the sentence', () => {
  const s = {...moved(.5, .5, false), engines: ['chatgpt'], engines_gone: ['gemini']};
  const v = A.verdict({snapshots: [check('baseline', .5, ['chatgpt', 'gemini']), check('b', .5, ['chatgpt'], {since_last: s})]});
  assert.equal(v.extra, 'Gemini has no answers in this check. The change compares only ChatGPT.');
});

const q = (id, tools, asked = 3, more = {}) => ({prompt_id: id, question: 'question ' + id, type: 'consideration', answers: asked, recommended: 0,
  engines: Object.fromEntries(Object.keys(NAMES).slice(0, asked).map(k => [k, {answers: 1, recommended: 0, named: tools.includes(k) ? 0 : 1}])),
  without_you: tools.length ? {answers: tools.length, tools, rivals: ['Zentro', 'Pipely']} : null, ...more});
const project = (questions, more) => ({snapshots: [check('baseline', .3)], questions, rivals: {brands: [brand('Zentro', .5), you(.3)]}, ...more});

test('the step is the question where most tools name a rival and not you', () => {
  const step = A.step(project([q('a', ['chatgpt']), q('b', ['chatgpt', 'gemini', 'perplexity']), q('c', [])]));
  assert.deepEqual([step.kind, step.question], ['question', 'b']);
  assert.equal(step.title, 'Get into the answers to “question b”');
  assert.equal(step.why, 'ChatGPT, Gemini and Perplexity name Zentro and Pipely there, and not you.');
  assert.match(A.step(project([q('a', ['chatgpt'], 3)])).why, /^1 of the 3 AI tools you asked, ChatGPT, names Zentro and Pipely there, and not you\.$/);
});
test('an older project without that field claims no rival it cannot show', () => {
  const old = {...q('a', ['chatgpt', 'gemini'], 2)}; delete old.without_you;
  assert.equal(A.step(project([old])).why, 'ChatGPT and Gemini answer it without naming you.');
});
test('without rivals the step is to add them; without a gap it is to ask more', () => {
  assert.equal(A.step(project([q('a', [])], {rivals: null})).kind, 'rivals');
  assert.equal(A.step(project([q('a', [], 3, {recommended: 1})])).kind, 'more');
  const never = {...q('a', []), recommended: 0};
  assert.equal(A.step(project([never])).title, 'Get recommended for “question a”');
  assert.equal(A.step(project([{...never, recommended: 3}])).title, 'Ask harder questions');
});

test('one question: how many answers recommend you, and who is named in your place', () => {
  const d = project([q('a', ['chatgpt', 'gemini'], 3)]);
  const one = A.question(d, 'a');
  assert.equal(one.text, 'None of the 3 answers to “question a” recommend you.');
  assert.deepEqual(plain(one.tools.map(t => [t.key, t.answers, t.recommended, t.named])), [['chatgpt', 1, 0, 0], ['gemini', 1, 0, 0], ['perplexity', 1, 0, 1]]);
  assert.equal(A.question(project([q('a', [], 3, {recommended: 2})]), 'a').text, '2 of the 3 answers to “question a” recommend you.');
  assert.equal(A.question(project([q('a', [], 3, {unjudged: 3})]), 'a').text, 'Citebase cannot judge the wording of the answers to “question a”.');
  assert.equal(A.question(d, 'gone'), null);
});

test('Competitors opens with who is named most and your place', () => {
  const say = (...brands) => A.rivalsVerdict({rivals: {round: 'baseline', brands}, snapshots: [check('baseline', .3)]}).text;
  assert.equal(say(brand('Zentro', .57), you(.3), brand('Pipely', .1)), 'Zentro is named most, in 57% of answers. You are 2nd of 3, in 30%.');
  assert.equal(say(you(.6), brand('Zentro', .4)), 'You are named most, in 60% of answers. Zentro is next, in 40%.');
  assert.equal(say(you(.5), brand('Zentro', .5)), 'You and Zentro are named most, each in 50% of answers.');
  assert.equal(say(brand('Zentro', .57), you(0)), 'Zentro is named most, in 57% of answers. You are not named.');
  assert.equal(say(brand('Zentro', 0), you(0)), 'AI answers name neither you nor your competitors yet.');
});
test('the catching up starts at a site that quotes rivals, never at a rival’s own', () => {
  const site = (name, n) => ({site: name, answers_for_rivals_without_you: n, rivals_named: ['Zentro']});
  const d = project([q('a', ['chatgpt'])], {citation_gap: {sites: [site('zentro.example', 9), site('guide.example', 4)]}});
  const step = A.catchUp(d, host => host === 'zentro.example' ? 'rival' : 'other');
  assert.deepEqual([step.kind, step.site], ['site', 'guide.example']);
  assert.equal(step.title, 'Get a fair mention on guide.example');
  assert.equal(step.why, 'AI quoted it in 4 answers that name Zentro, not you.');
  assert.equal(A.catchUp(project([q('a', ['chatgpt'])]), () => 'other').kind, 'question');
});
test('after a check without rivals the page says the true reason', () => {
  assert.match(A.noRivals({snapshots: [check('baseline', .3)], rivals: {brands: [you(.3)], note: 'No other brand was named.'}}, 0).text, /^No other brand was named\./);
  assert.match(A.noRivals({snapshots: [check('baseline', .3)], rivals: null}, 0).text, /no competitors on your list/);
  assert.match(A.noRivals({snapshots: [check('baseline', .3)], rivals: null}, 2).text, /named none of the 2 competitors on your list/);
  assert.equal(A.noRivals({snapshots: []}, 2), null, 'no check yet is another story');
});

test('real changes come first and what did not change is folded', () => {
  const rows = [{name: 'a', by: 0}, {name: 'b', by: -3}, {name: 'c', by: null}, {name: 'd', by: 20, clear: true}, {name: 'e', by: 9}];
  const parts = A.splitMoves(rows, r => r.by, r => r.clear);
  assert.deepEqual([parts.moved.map(r => r.name).join(''), parts.same.map(r => r.name).join('')], ['deb', 'ac']);
});

test('more than nothing is never told as nothing, and a fall to nothing is never told as "not yet"', () => {
  assert.match(A.verdict({snapshots: [check('baseline', .004)]}).text, /recommend you in less than 1% of answers to buying questions\.$/);
  const fell = A.verdict({snapshots: [check('baseline', .3), check('b', 0, undefined, {since_last: moved(.3, 0, true)})]}).text;
  assert.equal(fell, 'ChatGPT, Gemini and Perplexity do not recommend you any more when buyers ask. That is down 30 points since the check before.');
  const say = (...brands) => A.rivalsVerdict({rivals: {round: 'baseline', brands}, snapshots: [check('baseline', .3)]}).text;
  assert.equal(say(brand('Zentro', .004), you(0)), 'Zentro is named most, in less than 1% of answers. You are not named.');
  assert.equal(say(you(.3), brand('Zentro', 0)), 'You are named most, in 30% of answers. No competitor is named.');
});
test('competitors that are level are named together', () => {
  const say = (...brands) => A.rivalsVerdict({rivals: {round: 'baseline', brands}, snapshots: [check('baseline', .3)]}).text;
  assert.equal(say(brand('Deel', .4), brand('Gusto', .4), you(.1)), 'Deel and Gusto are named most, each in 40% of answers. You are 3rd of 3, in 10%.');
  assert.equal(say(brand('Deel', .4), brand('Gusto', .4), you(.4)), 'You, Deel and Gusto are named most, each in 40% of answers.');
  assert.equal(say(you(.5), brand('Deel', .4), brand('Gusto', .4)), 'You are named most, in 50% of answers. Deel and Gusto are next, each in 40%.');
  assert.match(say(...['A', 'B', 'C', 'D'].map(n => brand(n, .4)), you(0)), /^4 competitors are named most, each in 40%/);
});
test('competitors on the list whom nobody named are no reason to ask for competitors', () => {
  const alone = {rivals: {brands: [you(.3)], note: 'No rival was named in these answers, so there is nothing to compare.'}, brand: {competitors: ['A', 'B', 'C']}};
  assert.equal(A.step(project([q('a', [], 3, {recommended: 0})], alone)).kind, 'question');
  assert.equal(A.step(project([q('a', [])], {...alone, brand: {}})).kind, 'rivals');
  assert.match(A.noRivals(project([], alone), 3).text, /^The last AI check named none of the 3 competitors on your list\./);
  assert.match(A.noRivals(project([], alone), 1).text, /^The last AI check did not name the competitor on your list\./);
});
test('nothing is said about answers per question when the check has none', () => {
  assert.equal(A.step(project([])).title, 'Ask more buying questions');
  assert.doesNotMatch(A.step(project([])).why, /no AI tool/);
  assert.equal(A.step(project([q('a', [], 3, {recommended: 1})])).title, 'Ask harder questions');
});
test('the list of sites stops at 15, so a full list says "or more"', () => {
  const sites = n => ({citation_gap: {sites: Array.from({length: n}, (_, i) => ({site: i + '.example'}))}});
  assert.deepEqual([A.siteCount(sites(14)).text, A.siteCount(sites(15)).text, A.siteCount({}).text], ['14', '15+', '0']);
});
test('the to-do about a question is found under every name it was saved with, an open one first', () => {
  const found = [{id: 'find-a', plan_id: 'plan-a', channel: 'answers', prompt_id: 'a'}, {id: 'find-b', channel: 'answers', prompt_id: 'b'}];
  const id = saved => (A.todoOf('a', saved, found) || {}).id;
  assert.equal(id([{id: '1', finding_id: 'question/a'}]), '1');
  assert.equal(id([{id: '1', finding_id: 'question/a', status: 'done'}, {id: '2', finding_id: 'plan-a'}]), '2');
  assert.equal(id([{id: '1', finding_id: 'find-a', status: 'skipped'}]), '1');
  assert.equal(id([{id: '1', finding_id: 'find-b'}]), undefined);
});
