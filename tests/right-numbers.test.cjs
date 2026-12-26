'use strict';
// Right numbers in the dashboard: what is compared with what, which answers have a score, and the name of each check.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const NAMES = {chatgpt: 'ChatGPT', gemini: 'Gemini', perplexity: 'Perplexity', claude: 'Claude'};
const read = file => fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8');
function load(...files) {
  const window = {CB: {engine: k => NAMES[k] || k}};
  const context = vm.createContext({window, Intl, URL, console});
  files.forEach(f => vm.runInContext(read(f), context, {filename: f}));
  return window.CB;
}
const plain = value => JSON.parse(JSON.stringify(value));
const CB = load('days.js', 'compare.js', 'page-models.js'), C = CB.compare, M = CB.pageModels;
const round = (name, share, tools, more) => ({snapshot: name, saved_on: '2026-12-01', prompts: 10, recommendation_share: share, engines: Object.keys(tools),
  by_engine: Object.fromEntries(Object.entries(tools).map(([k, v]) => [k, {prompts: 5, recommendation_share: v}])), ...more});

test('the change is the one the service worked out on the AI tools both checks have', () => {
  const rounds = [round('baseline', .4, {chatgpt: .5, gemini: .3}),
    round('2026-12-24', .5, {chatgpt: .5}, {since_last: {previous: 'baseline', engines: ['chatgpt'], engines_gone: ['gemini'], engines_new: [], before: .5, now: .5, by_engine: {chatgpt: 0}}})];
  const top = M.lead(rounds);
  assert.equal(top.pct, 50, 'the score itself is this check’s own');
  assert.equal(top.change, 0, 'a missing tool is not a gain');
  assert.equal(top.note, 'Gemini has no answers in this check. The change compares only ChatGPT.');
});

test('a new AI tool is named, and nothing in common means no change is shown', () => {
  const first = round('baseline', .4, {chatgpt: .4});
  const added = {previous: 'baseline', engines: ['chatgpt'], engines_gone: [], engines_new: ['claude'], before: .4, now: .6, by_engine: {chatgpt: .2}};
  assert.equal(C.since([first, round('b', .5, {chatgpt: .6, claude: .4}, {since_last: added})]).text, 'Claude is new in this check. The change compares only ChatGPT.');
  const none = {previous: 'baseline', engines: [], engines_gone: ['chatgpt'], engines_new: ['gemini'], before: null, now: null, by_engine: {}};
  const moved = C.since([first, round('b', .9, {gemini: .9}, {since_last: none})]);
  assert.equal(moved.change, null);
  assert.match(moved.text, /asked other AI tools than the one before, so there is no change to show/);
});

test('without a comparison from the service only equal AI tools are compared', () => {
  assert.equal(C.since([round('a', .2, {chatgpt: .2}), round('b', .31, {chatgpt: .31})]).change, 11);
  const uneven = C.since([round('a', .2, {chatgpt: .2}), round('b', .6, {chatgpt: .4, gemini: .8})]);
  assert.equal(uneven.change, null);
  assert.deepEqual(plain(uneven.byTool), {});
  assert.equal(C.since([round('a', .2, {chatgpt: .2})]), null);
});

test('a comparison made with another check than the one before is not used', () => {
  const stale = {previous: 'older', engines: ['chatgpt'], engines_gone: [], engines_new: [], before: .1, now: .9, by_engine: {chatgpt: .8}};
  assert.equal(C.since([round('a', .2, {chatgpt: .2}), round('b', .3, {chatgpt: .3}, {since_last: stale})]).change, null);
});

test('answers nobody can judge give no score, never 0%', () => {
  const rounds = [round('baseline', .4, {chatgpt: .4}), round('b', 0, {chatgpt: 0}, {judged: 0, unjudged: 10})];
  const top = M.lead(rounds);
  assert.deepEqual([top.value, top.pct, top.change], [null, null, null]);
  assert.match(top.note, /cannot judge the wording of these answers, so there is no score/);
  assert.deepEqual(plain(M.toolBars(rounds)), []);
  const some = round('c', .5, {chatgpt: .5}, {judged: 7, unjudged: 3});
  assert.match(M.lead([some]).note, /^Citebase cannot judge the wording of 3 answers\. They are left out of the score\.$/);
  assert.equal(C.judgedAnswers({answers: 5, unjudged: 2}), 3);
  assert.equal(M.VERDICTS['not judged'], 'Names you, not judged');
});

const H = load('days.js', 'compare.js', 'proof.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js', 'first-result.js');
const uneven = [round('baseline', .4, {chatgpt: .8, gemini: 0}, {saved_on: '2026-12-01', prompts: 40}),
  round('b', .5, {chatgpt: .5}, {saved_on: '2026-12-20', prompts: 20, since_last: {previous: 'baseline', engines: ['chatgpt'], engines_gone: ['gemini'], engines_new: [],
    questions: 20, before: .8, now: .5, by_engine: {chatgpt: -.3}}})];

test('Home shows the change on the AI tools both checks have, and says what was left out', () => {
  const ai = H.homeData.scores({snapshots: uneven})[0];
  assert.deepEqual([ai.value, ai.change, ai.word], [50, -30, 'Dropping'], 'the total alone would have said +10');
  assert.match(ai.note, /Gemini has no answers in this check/);
  assert.deepEqual(plain(ai.trend), [.5], 'the line does not join checks of different AI tools');
  const fall = H.homeData.bigFalls({snapshots: uneven})[0];
  assert.equal(fall.title, 'AI recommendations fell from 80% to 50%');
  const worked = H.homeQueue.worked({snapshots: uneven, experiments: [{date: '2026-12-10', action: 'Published the guide'}]}, []);
  assert.deepEqual([worked.from, worked.to, worked.delta], [80, 50, -30]);
});

test('Home says a check has no score when nobody could judge its answers', () => {
  const d = {snapshots: [round('baseline', 0, {chatgpt: 0}, {judged: 0, unjudged: 10})], brand: {name: 'Acme'}};
  const ai = H.homeData.scores(d)[0];
  assert.deepEqual([ai.has, ai.none], [false, 'Not judged']);
  assert.match(H.homeData.weekSentence(d), /^Your last AI check has no score, because Citebase cannot judge the wording of its answers\./);
  assert.equal(H.firstResult.model(d), null, 'no first result panel with 0%');
  assert.equal(H.homeQueue.week(d, {}, Date.parse('2026-12-02T12:00:00Z'))[0].text, 'AI check saved, without a score');
});

test('of two checks saved on one day the later one is the latest line', () => {
  const day = {saved_on: '2026-12-24'}, d = {snapshots: [round('2026-12-24', .2, {chatgpt: .2}, day), round('2026-12-24-2', .6, {chatgpt: .6}, day)]};
  assert.match(H.homeQueue.week(d, {}, Date.parse('2026-12-24T12:00:00Z'))[0].text, /recommended in 60%/);
});

test('the first result counts every brand in your place', () => {
  const m = H.firstResult.model({snapshots: [round('baseline', .2, {chatgpt: .2})], rivals: {place: {rank: 14, of: 17, before: null, now: null},
    brands: [{name: 'Deskly', share: .9, rank: 1}, {name: 'Deskora', share: .8, rank: 2}, {name: 'Acme', you: true, share: .1, rank: 14}]}});
  assert.equal(m.line, 'Deskly is 1st. You are 14th of 17 brands.');
  assert.deepEqual(plain(m.rows).map(r => r.place), [1, 2, 14]);
});

test('a check without a score is no share at all, and the next one is compared with the last scored one', () => {
  const none = round('b', null, {chatgpt: null, gemini: null}, {judged: 0, unjudged: 10});
  none.by_engine = {chatgpt: {prompts: 5, recommendation_share: null, judged: 0}, gemini: {prompts: 5, recommendation_share: null, judged: 0}};
  assert.equal(C.unjudged([none]).snapshot, 'b');
  assert.equal(H.homeData.scores({snapshots: [none]})[0].none, 'Not judged');
  const first = round('baseline', .6, {chatgpt: .6}), last = round('c', .1, {chatgpt: .1},
    {since_last: {previous: 'baseline', engines: ['chatgpt'], engines_gone: [], engines_new: [], before: .6, now: .1, questions: 10, by_engine: {chatgpt: -.5}}});
  assert.equal(C.since([first, none, last]).change, -50);
  const half = round('d', .5, {chatgpt: .5}, {judged: 5, unjudged: 5});
  half.by_engine.gemini = {prompts: 5, recommendation_share: null, judged: 0};
  assert.deepEqual(plain(M.toolBars([half])).map(b => [b.key, b.pct]), [['chatgpt', 50], ['gemini', null]]);
});

test('a question is compared on the same AI tools as before', () => {
  assert.deepEqual(plain(C.question({recommended: 5, before: {recommended: 2, now_recommended: 2}})), {before: 2, now: 2, change: 0});
  assert.deepEqual(plain(C.question({recommended: 5, before: {recommended: 2}})), {before: 2, now: 5, change: 3});
  assert.equal(C.question({recommended: 5}), null);
});

test('your place counts every brand, also the ones too far down to be listed', () => {
  const brands = Array.from({length: 11}, (_, i) => ({name: 'Rival ' + (i + 1), share: .9 - i * .05, rank: i + 1}));
  const rivals = {brands: [...brands, {name: 'Acme', you: true, share: .05, rank: 17}], place: {rank: 17, of: 17, before: 15, now: 17}};
  const spot = M.place(rivals);
  assert.equal(spot.head, 'You are 17th of 17.');
  assert.equal(spot.rows.at(-1).rank, 17);
  assert.equal(C.shareMove({share: .6, before: .4, now: .4}), 0, 'a rival did not grow because a tool dropped out');
});

test('every check gets its own name', () => {
  const at = new Date('2026-12-24T10:00:00Z'), next = names => C.nextRound(names.map(snapshot => ({snapshot})), at);
  assert.equal(next([]), 'baseline');
  assert.equal(next(['baseline']), '2026-12-24');
  assert.equal(next(['baseline', '2026-12']), '2026-12-24', 'an earlier check of the month is never added to');
  assert.equal(next(['baseline', '2026-12-24']), '2026-12-24-2');
  assert.equal(next(['baseline', '2026-12-24', '2026-12-24-2']), '2026-12-24-3');
});

/* ---------- where the questions are asked from ---------- */
class El {
  constructor(tag, attrs) { this.tag = tag; this.attrs = attrs || {}; this.kids = []; this.on = {}; this.value = this.attrs.value || ''; this.text = this.attrs.text || ''; if (this.attrs.onclick) this.on.click = this.attrs.onclick; }
  set textContent(v) { this.text = v; this.kids = []; }
  get textContent() { return this.text + this.kids.map(k => typeof k === 'string' ? k : k.textContent).join(''); }
  replaceChildren(...kids) { this.kids = kids; }
  addEventListener(type, fn) { this.on[type] = fn; }
  focus() { El.focused = this; }
}
const all = el => typeof el === 'string' ? [] : [el, ...el.kids.flatMap(all)];
function placeView(from, had) {
  const saved = [], changed = [], editing = [], saving = [];
  const window = {CB: {engine: k => NAMES[k] || k, sessionId: () => 1, refresh() {}, tool: async (name, args) => { saved.push([name, plain(args)]); },
    h: (tag, attrs, ...kids) => { const el = new El(tag, attrs); el.kids = kids.flat(Infinity).filter(Boolean); return el; }}};
  const context = vm.createContext({window, Intl, URL, console});
  ['business-model.js', 'check-place.js'].forEach(f => vm.runInContext(read(f), context, {filename: f}));
  const view = window.CB.checkPlace.view({project: 'acme', from, tools: ['chatgpt', 'google-aio'], had, changed: () => changed.push(1), editing: on => editing.push(on), saving: on => saving.push(on)});
  return {view, saved, changed, editing, saving, find: label => all(view.node).find(el => el.tag === 'button' && el.text === label), selects: () => all(view.node).filter(el => el.tag === 'select'), text: () => view.node.textContent};
}

test('a project with a country says where its questions are asked from', () => {
  const p = placeView({country: 'de', language: 'de', chosen: true, assistants: 'de'}, true);
  assert.equal(p.view.ready, true);
  assert.match(p.text(), /^Asked from Germany, with Google in German\./);
  p.find('Change').on.click();
  assert.equal(p.selects().length, 2);
  assert.deepEqual(p.editing, [true], 'the check cannot start while the country is open');
  assert.equal(El.focused, p.selects()[0], 'the keyboard stays with the lists');
  p.find('Keep Germany').on.click();
  assert.deepEqual(p.editing, [true, false]);
  assert.equal(El.focused, p.find('Change'));
  p.view.lock(true);
  assert.equal(p.find('Change').disabled, true, 'a check that is starting keeps its country');
  p.view.lock(false);
  assert.equal(p.find('Change').disabled, false);
  assert.deepEqual(p.saved, []);
});

test('a project without a country chooses one before anything can start', async () => {
  const p = placeView({country: 'us', language: 'en', chosen: false, assistants: 'us'}, true);
  assert.equal(p.view.ready, false);
  assert.match(p.text(), /Where are your buyers\?/);
  assert.match(p.text(), /Your earlier checks were asked from the United States, in English\./);
  p.find('Save').on.click();
  assert.equal(p.saved.length, 0, 'a country is needed');
  assert(p.selects()[0].kids.some(o => o.attrs.value === 'fr'), 'the list uses the same codes as the service');
  assert.match(p.text(), /Choose a country\./);
  const [country, language] = p.selects();
  country.value = 'fr'; language.value = 'fr';
  p.find('Save').on.click();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(p.saved, [['save_results', {project: 'acme', settings: {country: 'fr', language: 'fr'}}]]);
  assert.equal(p.changed.length, 1, 'the check is planned again for the new country');
});

test('AI tools that cannot be asked from a country say so', () => {
  const p = placeView({country: 'is', language: 'is', chosen: true, assistants: 'us'}, false);
  assert.match(p.text(), /ChatGPT cannot be asked from Iceland yet, so they are asked from the United States\. Google is asked from Iceland\./);
});
