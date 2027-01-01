'use strict';
// AI answers, one question, Competitors and Questions as a person sees them: the result, one strip, one thing to do.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, byText, byLabel, h, settle} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));
Object.defineProperty(El.prototype, 'style', {get() { return this._style = this._style || {setProperty(name, value) { this[name] = value; }}; }, configurable: true});
Object.defineProperty(El.prototype, 'isConnected', {value: true, configurable: true});
El.prototype.replaceWith = function (node) { const box = this.parentNode; box.insertBefore(node, this); this.remove(); };
El.prototype.scrollIntoView = () => {};
const wanted = {'.p-title': n => /\bp-title\b/.test(n.attrs.class || '')};
El.prototype.querySelector = function (s) {
  const engine = /^\[data-engine="(.+)"\]$/.exec(s), match = engine ? n => n.attrs['data-engine'] === engine[1] : wanted[s] || (() => false);
  return all(this).find(match) || null;
};
El.prototype.querySelectorAll = () => [];

const NAMES = {chatgpt: 'ChatGPT', gemini: 'Gemini', perplexity: 'Perplexity'};
function load(hash = '#/p/shop/answers', more = {}) {
  const location = {hash, pathname: '/app/', search: ''}, calls = [], charts = [];
  const CB = {h, s: h, ENGINES: Object.entries(NAMES), engine: k => NAMES[k] || k, ecls: k => k, icon: () => h('i', {}), logoTile: () => h('i', {}), safeUrl: x => x, clear: el => { el.replaceChildren(); el._text = ''; return el; },
    pct: v => v == null ? '–' : Math.round(v * 100) + '%', num: v => v == null ? '–' : String(v), day: String, short: String, roundName: r => r.snapshot === 'baseline' ? 'Starting point' : String(r.snapshot), roundLabel: r => r.snapshot,
    hasProjectWork: true, nav: {href: (slug, page, query) => '#/p/' + slug + '/' + page + (query ? '?' + query : '')}, journey: {badge: () => h('i', {})}, loadingView: () => ({stop() {}}), toast() {}, refresh() {},
    addBox: {guard: () => ({changed: () => false, saved() {}, discard() {}, stop() {}}), free() {}, unsure: () => false},
    work: async (slug, operation, data) => { calls.push([operation, data]); return {}; },
    tool: async (name, args) => { calls.push([name, args.answer_review]); return {answer_review: {answers: answers(args.answer_review), next_offset: null}}; },
    lineChart: o => { charts.push(o); return h('div', {class: 'chart', 'aria-label': o.aria}); }, ...more};
  const window = {CB, innerWidth: 1400, location};
  require('./browser/_retry.cjs').real(CB);
  require('./browser/_charts.cjs').real(CB); // the plain bar of charts.js; the line chart stays the stand-in above
  const context = vm.createContext({window, location, history: {state: null, replaceState(a, b, url) { location.hash = url.slice(url.indexOf('#')); }}, document: {activeElement: null, addEventListener() {}},
    URLSearchParams, URL, Intl, console, setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref(); return t; }, clearTimeout, Event: class {}});
  for (const file of ['loading.js', 'days.js', 'compare.js', 'jobs.js', 'proof.js', 'page-models.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js', 'parts.js', 'answers-models.js', 'cited-sources.js', 'competitors.js', 'answers-page.js',
    'answers-trend.js', 'answers-compare.js', 'page-answers.js', 'page-competitors.js', 'questions-editor.js', 'page-questions.js']) vm.runInContext(read(file), context, {filename: file});
  if (!more.questionsEditor) window.CB.questionsEditor.mount = () => h('section', {'aria-label': 'Tracked questions'});
  return {CB: window.CB, location, calls, charts};
}
let saved = [];
const answers = review => saved.slice(review.offset, review.offset + 10);

const button = (root, label) => all(root).find(n => n.tag === 'button' && n.textContent === label);
const round = (name, share, more) => ({snapshot: name, saved_on: name === 'baseline' ? '2026-12-01' : '2026-12-20', prompts: 20, recommendation_share: share, rs_low: .16, rs_high: .44, mentioned_rate: .5, engines: ['chatgpt', 'gemini'],
  context: {chatgpt: {answers: 40}, gemini: {answers: 20}}, by_engine: {chatgpt: {prompts: 20, recommendation_share: share, mentioned_rate: .5}, gemini: {prompts: 20, recommendation_share: .1, mentioned_rate: .2}}, ...more});
const cell = (n, recommended, named) => ({answers: n, recommended, named, linked: 0});
const project = more => ({project: 'shop', brand: {name: 'Acme', domain: 'acme.example', competitors: ['Zentro', 'Pipely']}, snapshots: [round('baseline', .3)],
  fact_check_summary: {snapshot: 'baseline', answers_with_text: 12, true: 0, false: 0, unverified: 0},
  questions: [{prompt_id: 'a1', question: 'best shop tool', type: 'consideration', answers: 4, recommended: 2, engines: {chatgpt: cell(3, 2, 2), gemini: cell(1, 0, 1)}, without_you: null},
    {prompt_id: 'b2', question: 'cheap shop tool', type: 'consideration', answers: 4, recommended: 0, engines: {chatgpt: cell(3, 0, 0), gemini: cell(1, 0, 0)}, without_you: {answers: 4, tools: ['chatgpt', 'gemini'], rivals: ['Zentro']}}],
  rivals: {round: 'baseline', note: '', brands: [{name: 'Zentro', share: .57, answers: 34}, {name: 'Acme', you: true, share: .5, answers: 30}, {name: 'Pipely', share: 0, answers: 0}]},
  citation_gap: {sites: [{site: 'reviews.example', answers_for_rivals_without_you: 4, rivals_named: ['Zentro'], engines: ['chatgpt']}]}, ...more});
async function draw(page, d, hash, more) {
  const app = load(hash, more), body = h('div', {}), run = {ran: 0, aiCheck() { run.ran++; }}, own = {asked: 0};
  app.CB[page].render(body, d, 'shop', run, () => { own.asked++; });
  await settle();
  return {...app, body, run, own, tile: key => all(body).find(n => n.attrs['data-tile'] === key), main: cls(body, 'is-main')};
}

/* ---------- AI answers ---------- */
test('AI answers says the result, four numbers that open a page, and one main button', async () => {
  const {body, tile, main} = await draw('answersView', project());
  assert.match(cls(body, 'p-verdict-text')[0].textContent, /^ChatGPT and Gemini recommend you in 30% of answers to buying questions\./);
  assert.match(tile('recommended').textContent, /30%.*First check.*Likely between 16% and 44%/);
  assert.match(tile('named').textContent, /^Named50%/);
  assert.match(tile('place').textContent, /2nd of 3/);
  assert.match(tile('answers').textContent, /60.*from 2 AI tools, 20 questions/);
  assert.ok(['recommended', 'named', 'place', 'answers'].every(k => tile(k).attrs.href), 'every number opens the page behind it');
  assert.equal(main.length, 1);
  assert.equal(main[0].attrs.href, '#/p/shop/answers?question=b2');
  assert.match(cls(body, 'p-step')[0].textContent, /cheap shop tool.*ChatGPT and Gemini name Zentro there, and not you\./);
});
test('named and recommended are explained in view, with why there is a range, and named is never under recommended', async () => {
  const {body} = await draw('answersView', project()), line = cls(body, 'p-note').find(n => /^Recommended:/.test(n.textContent));
  assert.match(line.textContent, /Named: your name is in the answer\. AI tools answer a little differently each time/);
  assert.equal(all(body).some(n => n.tag === 'details' && n.textContent.includes(line.textContent)), false, 'not behind a tap');
  const low = await draw('answersView', project({snapshots: [round('baseline', .67)]}));
  assert.equal(low.tile('named'), undefined, 'recommended counts per question and named per answer: two sums that do not fit side by side');
});
test('one AI tool can be opened by its address, and choosing one keeps the address true', async () => {
  saved = [{answer_id: '1', engine: 'gemini', question: 'best shop tool', text: 'Acme.'}, {answer_id: '2', engine: 'chatgpt', question: 'best shop tool', text: 'Zentro.'}];
  const {body, location, calls, charts} = await draw('answersView', project({snapshots: [round('baseline', .3), round('2026-12', .4)]}), '#/p/shop/answers?tool=gemini');
  assert.deepEqual({...calls[0][1]}, {snapshot: 'baseline', offset: 0, engine: 'gemini'});
  assert.equal(cls(body, 'pa-answer').length, 1, 'an older service sends every answer: only the ones that fit are shown');
  assert.match(charts[charts.length - 1].aria, /Gemini: 10%, 10%/);
  await byLabel(body, 'ChatGPT: recommends you in 40% of answers. Show only ChatGPT').fire('click'); await settle();
  assert.equal(location.hash, '#/p/shop/answers?tool=chatgpt');
  assert.deepEqual(calls.filter(c => c[0] === 'get_history').map(c => c[1].engine), ['gemini', 'chatgpt']);
  await button(body, 'Show all AI tools').fire('click'); await settle();
  assert.equal(location.hash, '#/p/shop/answers');
  assert.equal(cls(body, 'pa-answer').length, 2);
});
test('the first ten answers show, and more come on a tap', async () => {
  saved = Array.from({length: 23}, (_, i) => ({answer_id: String(i), engine: 'chatgpt', question: 'question ' + i, text: i % 2 ? 'Acme is good.' : 'Zentro.'}));
  const pages = {tool: async (name, args) => ({answer_review: {answers: answers(args.answer_review), next_offset: args.answer_review.offset + 10 < 23 ? args.answer_review.offset + 10 : null}})};
  const {body} = await draw('answersView', project(), undefined, pages), more = button(body, 'Show more');
  assert.equal(cls(body, 'pa-answer').length, 10);
  assert.match(cls(body, 'pa-answer')[1].attrs['aria-label'], /^ChatGPT, names you: question 1\. Read the full answer\.$/);
  await more.fire('click'); await settle();
  assert.equal(cls(body, 'pa-answer').length, 20);
  await button(body, 'Leave you out').fire('click');
  assert.equal(cls(body, 'pa-answer').length, 10);
  assert.ok(cls(body, 'pa-answer').every(n => /leaves you out/.test(n.attrs['aria-label'])));
});
test('the chart draws you in one line, the rivals named most in grey, on a scale from 0, with the same numbers as a table', async () => {
  const d = project({snapshots: [round('baseline', .3), round('2026-12', .4)]});
  d.rivals.trend = [{round: 'baseline', you: .4, rivals: {Zentro: .6}}, {round: '2026-12', you: .5, rivals: {Zentro: .57}}];
  const {body, charts} = await draw('answersView', d), select = byLabel(body, 'What the chart shows');
  assert.equal(charts[0].max, .6);
  assert.match(body.textContent, /The scale goes from 0 to 60%\./);
  select.value = 'mentioned_rate'; await select.fire('change');
  const chart = charts[charts.length - 1];
  assert.equal(chart.series.map(s => s.name + ' ' + s.cls).join(), 'You is-you,Zentro is-rival');
  assert.equal(chart.max, .6); assert.equal(chart.endLabels, true, 'readable without colour');
  await button(body, 'Show as table').fire('click');
  assert.match(cls(body, 'pa-trend')[0].textContent, /AI checkYouZentro.*50%57%.*40%60%/, 'the newest check first');
  assert.ok(byText(body, 'Show as chart'));
  const zero = await draw('answersView', project({snapshots: [round('baseline', 0), round('2026-12', 0)]}));
  assert.equal(zero.charts.length, 0); assert.match(zero.body.textContent, /Recommended: 0% in all 2 checks so far\./);
});
test('the scale starts at 0 and ends at the next fifth above everything drawn', () => {
  const {CB} = load();
  assert.deepEqual([[], [0], [.05], [.2], [.201], [.4, .1], [.57], [.81], [1]].map(CB.answersTrend.scaleOf), [1, 1, .2, .2, .4, .4, .6, 1, 1]);
});
test('without a check the page has its own Run AI check, and the header steps back', async () => {
  const {body, own, run, main} = await draw('answersView', project({snapshots: [], rivals: null}));
  assert.equal(own.asked, 1); assert.equal(main.length, 1); assert.match(body.textContent, /No AI check yet/);
  await main[0].fire('click'); assert.equal(run.ran, 1);
});

/* ---------- one question ---------- */
test('one question has its own address with its answers and one thing to do', async () => {
  saved = [{answer_id: '1', engine: 'gemini', question: 'cheap shop tool', text: 'Zentro is the cheapest.'}, {answer_id: '2', engine: 'gemini', question: 'best shop tool', text: 'Acme.'}];
  const {body, calls, main} = await draw('answersView', project(), '#/p/shop/answers?question=b2');
  assert.match(cls(body, 'p-verdict-text')[0].textContent, /None of the 4 answers to “cheap shop tool” recommend you\./);
  assert.equal(calls[0][1].question, 'b2');
  assert.equal(cls(body, 'pa-answer').length, 1); assert.match(cls(body, 'pa-answer')[0].textContent, /Zentro is the cheapest\./);
  assert.equal(main.length, 1);
  await main[0].fire('click'); await settle();
  assert.equal(calls[1][0], 'action_save'); assert.match(calls[1][1].title, /cheap shop tool/);
  const gone = await draw('answersView', project(), '#/p/shop/answers?question=zz');
  assert.match(gone.body.textContent, /not in your last AI check/);
});

/* ---------- compare and changes ---------- */
test('comparing two checks shows what moved first and folds what stayed the same', () => {
  const {CB} = load(), was = round('baseline', .3), now = round('2026-12', .4);
  const body = CB.answersCompare.body({project: 'shop', snapshots: [was, now]}, ['chatgpt', 'gemini']);
  const [moved, same] = all(body).filter(n => n.tag === 'table');
  assert.match(moved.textContent, /All AI tools, recommended30%40%▲ 10.*ChatGPT, recommended30%40%/);
  assert.doesNotMatch(moved.textContent, /named|Gemini/);
  assert.ok(all(body).some(n => n.tag === 'details' && n.textContent.includes(same.textContent) && /4 numbers without a change/.test(n.textContent)));
  assert.match(CB.answersCompare.caution(was, {...now, prompts: 30}), /asked different questions or AI tools/);
  assert.equal(CB.answersCompare.rows(was, {...now, prompts: 30}, [])[0].by, null, 'no change is shown for two checks that are not alike');
  assert.equal(CB.answersCompare.body({snapshots: [was]}, []), null);
});
test('the findings list and the Google list put real changes first too', () => {
  const window = {CB: {h}};
  const source = read('work.js'), at = source.indexOf('  const movements = new Set'), end = source.indexOf('  const comparisonLabels');
  const UI = vm.runInNewContext('(function (UI) {' + source.slice(at, end) + 'return UI; })')({});
  const parts = UI.changedFirst([{status: 'unchanged'}, {status: 'increased'}, {status: 'missing_baseline'}, {status: 'lost'}]);
  assert.deepEqual(Array.from(parts.moved, q => q.status), ['lost', 'increased']);
  assert.deepEqual(Array.from(parts.same, q => q.status), ['unchanged', 'missing_baseline']);
  const search = read('search.js'), list = search.slice(search.indexOf('  function insightList'), search.indexOf('  function meterBar'));
  const make = items => vm.runInNewContext('(function (h, D, card) {' + list + 'return insightList({}, 28); })')(h, {insights: () => items}, (title, sub) => h('section', {}, h('h3', {text: title}), h('p', {text: sub})));
  const one = (tone, label) => ({tone, big: '1', label, text: label + '.'}), mixed = make([one('info', 'clicks, normal'), one('bad', 'out of top 10')]);
  const folded = all(mixed).find(n => n.tag === 'details');
  assert.match(folded.textContent, /clicks, normal/); assert.doesNotMatch(folded.textContent, /top 10/);
  assert.match(make([one('info', 'clicks, normal')]).textContent, /Nothing moved more than normal\./);
  assert.ok(window);
});

/* ---------- Competitors ---------- */
test('Competitors says who is named most, where you stand, and one place to catch up', async () => {
  const {body, tile, main} = await draw('competitorsPage', project());
  assert.match(cls(body, 'p-verdict-text')[0].textContent, /^Zentro is named most, in 57% of answers\. You are 2nd of 3/);
  assert.match(tile('sites').textContent, /1$/);
  assert.equal(main.length, 1); assert.equal(main[0].attrs.href, '#/p/shop/outreach?add=reviews.example');
  const table = cls(body, 'cp-table')[0], mine = cls(table, 'is-you').filter(n => n.tag === 'tr');
  assert.deepEqual(cls(table, 'p-bar-fill').map(n => n.style.width), ['57%', '50%', '0%'], 'from 0 to 100, never against the biggest');
  assert.equal(mine.length, 1, 'your row is marked on the line itself'); assert.match(mine[0].textContent, /AcmeYou/);
  assert.equal(cls(body, 'cx-steps').length, 0);
});
test('brands level with you stand on one place, and a long table keeps you in it', () => {
  const {CB} = load(), tie = {brands: [{name: 'Acme', you: true, share: .502, answers: 5}, {name: 'Zentro', share: .498, answers: 5}, {name: 'Pipely', share: .1, answers: 1}]};
  assert.deepEqual(cls(CB.competitorsPage.table(tie), 'cp-place').filter(n => n.tag === 'td').map(n => n.textContent), ['1', '1', '3']);
  const many = {brands: [...Array.from({length: 7}, (_, i) => ({name: 'Rival ' + i, share: .9 - i / 10, answers: 9})), {name: 'Acme', you: true, share: .05, answers: 1}]};
  const short = CB.competitorsPage.table(many, 5);
  assert.equal(cls(short, 'cp-brand').length, 5); assert.match(short.textContent, /8AcmeYou/);
});
test('a check that found no rival says the true reason and offers to add one; no check offers a check', async () => {
  const alone = {brands: [{name: 'Acme', you: true, share: .5, answers: 30}]};
  const none = await draw('competitorsPage', project({rivals: alone, brand: {name: 'Acme', competitors: []}}));
  assert.match(none.body.textContent, /had no competitors on your list to look for/); assert.doesNotMatch(none.body.textContent, /Needs an AI check/);
  assert.equal(none.main.length, 1); assert.equal(none.main[0].textContent, 'Add a competitor'); assert.equal(none.own.asked, 0);
  const tracked = await draw('competitorsPage', project({rivals: alone}));
  assert.match(tracked.body.textContent, /named none of the 2 competitors on your list/);
  const start = await draw('competitorsPage', project({rivals: null, snapshots: []}));
  assert.equal(start.main[0].textContent, 'Run AI check'); assert.equal(start.own.asked, 1);
  assert.equal(cls(start.body, 'cp-table').length, 0);
});

/* ---------- Questions ---------- */
test('the Questions tab counts the tracked list, shows ten rows at first and links each question to its answers', async () => {
  let loaded; const editor = {mount: (slug, o) => { loaded = o.onLoad; return h('section', {}); }, savedCount: s => s.questions.length, shownText: (rows, n) => n > rows ? 'This table shows ' + rows + ' of your ' + n + ' questions.' : ''};
  const tables = {table: (cols, rows) => { const el = h('div', {}); el.redraw = list => { el.replaceChildren(...list.map(r => h('tr', {}, cols.map(c => h('td', {}, c.render(r)))))); }; el.redraw(rows); return el; }};
  const app = load('#/p/shop/questions', tables), body = h('div', {});
  app.CB.questionsEditor = editor;
  const d = project(); d.questions = Array.from({length: 12}, (_, i) => ({...d.questions[i % 2], prompt_id: 'q' + i, question: 'question ' + i}));
  app.CB.questionsPage.render(body, d, 'shop', {aiCheck() {}}, () => {});
  assert.match(all(body).find(n => n.attrs['data-tile'] === 'questions').textContent, /12$/);
  loaded({questions: Array(15).fill({})});
  assert.match(all(body).find(n => n.attrs['data-tile'] === 'questions').textContent, /15$/);
  assert.match(cls(body, 'q-shown')[0].textContent, /12 of your 15/);
  assert.ok(cls(body, 'is-short').length); await button(body, 'Show all 12').fire('click'); assert.equal(cls(body, 'is-short').length, 0);
  assert.ok(all(body).some(n => n.attrs.href === '#/p/shop/answers?question=q3'));
  assert.equal(cls(body, 'is-main').length, 0, 'the one purple button is Add, in the editor');
  assert.match(read('page-answers.css'), /\.pq-table\.is-short tbody tr:nth-child\(n\+11\)[^{]*\{ display: none; \}/);
});

/* ---------- bars that stayed empty ---------- */
test('no entrance animation touches a bar, so a bar is never left empty', () => {
  // A bar that starts at no width and grows stayed unpainted in Chrome inside a track that hides what sticks out.
  assert.doesNotMatch(read('motion.css'), /board-bar|p-bar/);
  assert.doesNotMatch(read('parts.css'), /\.p-bar-fill[^}]*animation/);
});

/* ---------- the to-do about a question ---------- */
const kit = (actions, opportunities = []) => ({workUI: {kit: {get: async (slug, op) => op === 'actions_list' ? {actions} : {opportunities}}}});
const hash = '#/p/shop/answers?question=b2';
test('a question that is on your list already opens that to-do instead of saving a second one', async () => {
  const {main} = await draw('answersView', project(), hash, kit([{id: 'act-1', finding_id: 'find-b', status: 'open'}], [{id: 'find-b', channel: 'answers', prompt_id: 'b2'}]));
  assert.deepEqual([main[0].textContent, main[0].attrs.href], ['See it in your To-do', '#/p/shop/todo?record=act-1']);
});
test('a finished to-do is put back on the list, and only then the page says it is there', async () => {
  const app = await draw('answersView', project(), hash, kit([{id: 'act-1', finding_id: 'question/b2', status: 'done', revision: 4}]));
  app.CB.work = async (slug, operation, data) => { app.calls.push([operation, data]); return {action: {id: 'act-1', status: 'open'}}; };
  assert.equal(app.main[0].textContent, 'Put it back on your To-do');
  await app.main[0].fire('click'); await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(app.calls.at(-1))), ['action_save', {id: 'act-1', expected_revision: 4, status: 'open'}]);
  assert.equal(cls(app.body, 'is-main')[0].attrs.href, '#/p/shop/todo?record=act-1');
});
test('a later check with other AI tools is not called the first one', async () => {
  const d = project({snapshots: [round('baseline', .3), round('2026-12-20', .3)]});
  const {tile} = await draw('competitorsPage', d, '#/p/shop/competitors');
  assert.doesNotMatch(tile('you').textContent, /First check/);
});
