'use strict';
// Latest answers, one row per question: what a row says, what opening it asks for, and every state a person can meet.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h, settle} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));
let focused = null;
El.prototype.focus = function () { focused = this; };
El.prototype.querySelector = () => null;
Object.defineProperty(El.prototype, 'isConnected', {get() { return !this.gone; }, configurable: true});

const NAMES = {chatgpt: 'ChatGPT', gemini: 'Gemini', perplexity: 'Perplexity', claude: 'Claude'};
const cell = (answers, recommended, named, unjudged = 0) => ({answers, recommended, named, linked: 0, unjudged});
const question = (id, text, engines) => ({prompt_id: id, question: text, engines});
const QUESTIONS = () => [
  question('a1', 'best shop tool', {gemini: cell(1, 0, 1), chatgpt: cell(3, 2, 2), perplexity: cell(2, 0, 0), claude: cell(1, 0, 0, 1)}),
  question('b2', 'cheap shop tool', {chatgpt: cell(3, 0, 0), gemini: cell(1, 0, 0)}),
  question('c3', 'shop tool for teams', {chatgpt: cell(1, 1, 1)})
];
const many = n => Array.from({length: n}, (_, i) => question('q' + i, 'question ' + i, {chatgpt: cell(1, 0, 0)}));
const project = more => ({project: 'shop', brand: {name: 'Acme', domain: 'acme.example'}, fact_check_summary: {snapshot: '2026-12', answers_with_text: 12},
  rivals: {brands: [{name: 'Acme', you: true}, {name: 'Zentro'}]}, citation_gap: {sites: [{site: 'reviews.example'}]}, questions: QUESTIONS(), ...more});
const ANSWERS = [
  {engine: 'chatgpt', question: 'best shop tool', text: 'Acme is the best pick for a small shop.', counted_as: 'recommended'},
  {engine: 'gemini', question: 'best shop tool', text: 'Some people use Acme. Others use Zentro.'},
  {engine: 'perplexity', question: 'best shop tool', text: 'Zentro.'}
];
const page = (answers, next = null) => ({answer_review: {answers, next_offset: next}});

function load(tool) {
  const calls = [], opened = [];
  const CB = {h, s: h, ENGINES: Object.entries(NAMES), engine: k => NAMES[k] || k, ecls: k => k, icon: (name, c) => h('i', {class: c || 'ic', 'data-icon': name}), logoTile: () => h('i', {class: 'lt'}), safeUrl: x => x,
    clear: el => { el.replaceChildren(); el._text = ''; return el; }, hasProjectWork: true, nav: {href: (slug, at) => '#/p/' + slug + '/' + at}, journey: {badge: () => h('i', {})},
    sidePanel: {open: o => { opened.push(o); return o; }},
    tool: (name, args) => { calls.push([name, JSON.parse(JSON.stringify(args))]); return Promise.resolve().then(() => tool ? tool(args.answer_review, calls.length) : page(ANSWERS)); }};
  require('./browser/_retry.cjs').real(CB);
  const window = {CB};
  const context = vm.createContext({window, location: {hash: ''}, document: {activeElement: null, addEventListener() {}}, URLSearchParams, URL, Intl, console,
    setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref(); return t; }, clearTimeout});
  for (const file of ['loading.js', 'days.js', 'compare.js', 'page-models.js', 'cited-sources.js', 'answers-page.js', 'answers-grouped.js']) vm.runInContext(read(file), context, {filename: file});
  return {CB, calls, opened};
}
function draw(d = project(), tool, view = {engines: null}) {
  const app = load(tool), made = app.CB.answersGrouped.latest(d, 'shop', view);
  return {...app, view, made, node: made.node};
}
const rows = node => cls(node, 'ag-row');
const panel = (node, row) => all(node).find(n => n.attrs.id === row.attrs['aria-controls']);
const marks = row => cls(row, 'ag-mark');
const lines = node => cls(node, 'ag-answer');
const button = (root, label) => all(root).find(n => n.tag === 'button' && n.textContent === label);
const shownStatus = node => cls(node, 'ag-status').filter(n => !n.hidden).map(n => n.textContent);
const open = async row => { await row.fire('click'); await settle(); };

test('one row per question in the order given, closed, and no request for a closed row', async () => {
  const {node, calls} = draw();
  await settle();
  assert.deepEqual(rows(node).map(r => cls(r, 'ag-q')[0].textContent), ['best shop tool', 'cheap shop tool', 'shop tool for teams']);
  for (const row of rows(node)) {
    assert.equal(row.tag, 'button'); assert.equal(row.attrs.type, 'button'); assert.equal(row.attrs['aria-expanded'], 'false');
    assert.equal(panel(node, row).hidden, true);
  }
  assert.equal(new Set(rows(node).map(r => r.attrs['aria-controls'])).size, 3);
  assert.equal(calls.length, 0);
});
test('each AI tool that answered has a mark with words, not colour alone', () => {
  const {node} = draw(), mine = marks(rows(node)[0]);
  assert.deepEqual(mine.map(m => m.attrs['data-tool']), ['chatgpt', 'gemini', 'perplexity', 'claude'], 'the tools in their usual order');
  assert.deepEqual(mine.map(m => cls(m, 'c4-pill')[0].textContent), ['Recommended', 'Named', 'Not named', 'Not judged']);
  assert.deepEqual(mine.map(m => m.attrs.title), ['ChatGPT: recommends you in 2 of 3 answers', 'Gemini: names you in 1 of 1 answer',
    'Perplexity: does not name you in 2 answers', 'Claude: 1 answer, not judged']);
  for (const m of mine) {
    assert.equal(cls(m, 'sr-only')[0].textContent, m.attrs.title, 'screen readers hear the same words');
    assert.equal(cls(m, 'lt').length, 1, 'the logo of the tool');
    assert.equal(cls(m, 'c4-pill')[0].attrs['aria-hidden'], 'true', 'not read twice');
  }
});
test('opening a row reads that question once, follows the pages, and reopening does not ask again', async () => {
  const {node, calls} = draw(project(), review => review.offset ? page(ANSWERS.slice(2)) : page(ANSWERS.slice(0, 2), 10));
  const row = rows(node)[0];
  await open(row);
  assert.equal(row.attrs['aria-expanded'], 'true'); assert.equal(panel(node, row).hidden, false);
  assert.deepEqual(calls, [0, 10].map(offset => ['get_history', {project: 'shop', answer_review: {snapshot: '2026-12', offset, question: 'a1'}}]));
  assert.equal(lines(node).length, 3);
  await open(row);
  assert.equal(row.attrs['aria-expanded'], 'false'); assert.equal(panel(node, row).hidden, true);
  await open(row);
  assert.equal(calls.length, 2); assert.equal(lines(node).length, 3);
});
test('a line shows the tool, the first words and the verdict, and opens the side panel like today', async () => {
  const long = 'Zentro ' + 'and more words '.repeat(20);
  const {node, opened} = draw(project(), () => page([ANSWERS[0], ANSWERS[1], {...ANSWERS[2], text: long}]));
  await open(rows(node)[0]);
  const [first, second, third] = lines(node);
  assert.equal(first.attrs['aria-haspopup'], 'dialog');
  assert.equal(first.attrs['aria-label'], 'ChatGPT, recommends you: Acme is the best pick for a small shop. Read the full answer.');
  assert.deepEqual(lines(node).map(l => cls(l, 'c4-pill')[0].textContent), ['Recommended', 'Named', 'Not named']);
  assert.equal(cls(second, 'ag-name')[0].textContent, 'Gemini');
  assert.ok(cls(third, 'ag-words')[0].textContent.endsWith('…') && cls(third, 'ag-words')[0].textContent.length <= 111);
  await first.fire('click');
  assert.equal(opened.length, 1); assert.equal(opened[0].title, 'best shop tool'); assert.match(opened[0].sub, /^ChatGPT/);
});
test('the side panel gets the brand, the rivals, the gap sites and the way to Outreach', async () => {
  const {node, CB} = draw();
  let seen; const check = CB.sources.checkAnswer;
  CB.sources.checkAnswer = (text, ctx) => { seen = ctx; return check(text, ctx); };
  await open(rows(node)[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), {brand: 'Acme', domain: 'acme.example', rivals: ['Zentro'], gapSites: [{site: 'reviews.example'}], outreachHref: '#/p/shop/outreach'});
});
test('several rows may be open, and an older service that sends every answer is cut to the question', async () => {
  const every = [...ANSWERS, {engine: 'chatgpt', question: 'cheap shop tool', text: 'Zentro is cheapest.'}];
  const {node} = draw(project(), () => page(every));
  await open(rows(node)[0]); await open(rows(node)[1]);
  assert.equal(lines(panel(node, rows(node)[0])).length, 3);
  assert.equal(lines(panel(node, rows(node)[1])).length, 1);
  assert.deepEqual(rows(node).map(r => r.attrs['aria-expanded']), ['true', 'true', 'false']);
});
test('All, Names you and Leaves you out filter the questions without a request', async () => {
  const d = project(); d.questions.push(question('d4', 'unjudged only', {claude: cell(2, 0, 0, 2)}));
  const {node, calls} = draw(d), texts = () => rows(node).map(r => cls(r, 'ag-q')[0].textContent);
  assert.equal(button(node, 'All').attrs['aria-pressed'], 'true');
  await button(node, 'Names you').fire('click');
  assert.deepEqual(texts(), ['best shop tool', 'shop tool for teams']);
  assert.equal(button(node, 'Names you').attrs['aria-pressed'], 'true'); assert.equal(button(node, 'All').attrs['aria-pressed'], 'false');
  await button(node, 'Leaves you out').fire('click');
  assert.deepEqual(texts(), ['best shop tool', 'cheap shop tool']);
  await button(node, 'All').fire('click');
  assert.equal(texts().length, 4); assert.equal(calls.length, 0);
});
test('a tool filter narrows marks, answers and questions, and sync keeps open rows open', async () => {
  const {node, view, made, calls} = draw();
  const first = rows(node)[0];
  await open(first);
  view.engines = ['gemini']; made.sync();
  assert.deepEqual(rows(node).map(r => cls(r, 'ag-q')[0].textContent), ['best shop tool', 'cheap shop tool'], 'no Gemini answer, no row');
  assert.equal(rows(node)[0], first); assert.equal(first.attrs['aria-expanded'], 'true'); assert.equal(panel(node, first).hidden, false);
  assert.deepEqual(marks(first).map(m => m.attrs['data-tool']), ['gemini']);
  assert.deepEqual(lines(node).map(l => cls(l, 'ag-name')[0].textContent), ['Gemini']);
  await button(node, 'Leaves you out').fire('click');
  assert.deepEqual(rows(node).map(r => cls(r, 'ag-q')[0].textContent), ['cheap shop tool'], 'judged by the shown tools only');
  view.engines = null; made.sync();
  await button(node, 'All').fire('click');
  assert.equal(lines(node).length, 3); assert.equal(calls.length, 1);
});
test('nothing matching the filter says so', async () => {
  const {node, view, made} = draw();
  view.engines = ['claude']; made.sync();
  await button(node, 'Names you').fire('click');
  assert.equal(rows(node).length, 0);
  assert.deepEqual(shownStatus(node), ['No questions match this filter.']);
  await button(node, 'All').fire('click');
  assert.deepEqual(shownStatus(node), []);
});
test('six questions at first, six more on a press, and focus moves to the first new one', async () => {
  const {node} = draw(project({questions: many(14)})), more = button(node, 'Show more questions');
  assert.equal(rows(node).length, 6); assert.equal(more.hidden, false);
  await more.fire('click');
  assert.equal(rows(node).length, 12); assert.equal(focused, rows(node)[6]);
  await more.fire('click');
  assert.equal(rows(node).length, 14); assert.equal(focused, rows(node)[12]); assert.equal(more.hidden, true);
  assert.equal(button(draw().node, 'Show more questions').hidden, true);
});
test('a row says it is loading', async () => {
  const {node} = draw(project(), () => new Promise(() => {}));
  await open(rows(node)[0]);
  assert.deepEqual(shownStatus(panel(node, rows(node)[0])), ['Reading saved answers…']);
  await open(rows(node)[0]); await open(rows(node)[0]);
});
test('a failed read offers Try again in the row, and keeps the pages already read', async () => {
  let down = true;
  const {node, calls} = draw(project(), review => {
    if (!review.offset) return page(ANSWERS.slice(0, 2), 10);
    if (down) throw new Error('boom');
    return page(ANSWERS.slice(2));
  });
  const row = rows(node)[0];
  await open(row);
  assert.equal(lines(node).length, 2);
  assert.ok(button(panel(node, row), 'Try again'));
  assert.deepEqual(shownStatus(node), []);
  down = false;
  await button(panel(node, row), 'Try again').fire('click'); await settle();
  assert.equal(button(panel(node, row), 'Try again'), undefined);
  assert.equal(lines(node).length, 3);
  assert.deepEqual(calls.map(c => c[1].answer_review.offset), [0, 10, 10]);
});
test('a late answer does not land in a page that is gone, and an odd answer never throws', async () => {
  let arrive, fail;
  const late = draw(project(), () => new Promise(done => { arrive = done; }));
  await open(rows(late.node)[0]);
  late.node.gone = true; arrive(page(ANSWERS, 10)); await settle();
  assert.equal(lines(late.node).length, 0); assert.equal(late.calls.length, 1, 'and no further page is asked');
  const lost = draw(project(), () => new Promise((done, no) => { fail = no; }));
  await open(rows(lost.node)[0]);
  lost.node.gone = true; fail(new Error('boom')); await settle();
  assert.equal(button(lost.node, 'Try again'), undefined);
  for (const odd of [null, {}, {answer_review: {answers: [null]}}]) {
    const app = draw(project(), () => odd);
    await open(rows(app.node)[0]);
    assert.deepEqual(shownStatus(app.node), ['No saved answers for this question.']);
  }
});
test('an answer without wording and a very long question are shown in full', async () => {
  const long = 'which shop tool '.repeat(40).trim();
  const d = project({questions: [question('a1', long, {chatgpt: cell(1, 0, 0)})]});
  const {node} = draw(d, () => page([{engine: 'chatgpt', question: long, text: ''}]));
  assert.equal(cls(node, 'ag-q')[0].textContent, long);
  await open(rows(node)[0]);
  assert.equal(cls(node, 'ag-words')[0].textContent, 'No wording was saved for this answer.');
  assert.equal(lines(node)[0].attrs['aria-label'], 'ChatGPT, leaves you out: No wording was saved for this answer. Read the full answer.');
});
test('without saved wording it says so, and without questions it falls back to the earlier list', async () => {
  const none = draw(project({fact_check_summary: {snapshot: 'x', answers_with_text: 0}}));
  assert.equal(none.node.textContent, 'The exact wording of AI answers shows here after your next AI check.');
  none.made.sync();
  const old = draw(project({questions: []}));
  await settle();
  assert.equal(cls(old.node, 'c4-ans-list').length, 1); assert.equal(rows(old.node).length, 0);
  assert.deepEqual(old.calls[0][1].answer_review, {snapshot: '2026-12', offset: 0});
});
test('the sheet only places things, on the 4px grid, with targets of at least 44px', () => {
  const css = read('page-answers-grouped.css');
  assert.doesNotMatch(css, /[{;]\s*(color|background[\w-]*|font[\w-]*|padding[\w-]*|border[\w-]*|box-shadow|transform|cursor)\s*:/);
  assert.match(css, /\.ag-row, \.ag-answer \{ min-height: 48px/);
  assert.match(css, /pointer: coarse[\s\S]*min-height: 44px/);
});
test('a closed row points right, an open one down, without moving anything by colour', async () => {
  const {node} = draw(), row = rows(node)[0], icon = () => cls(row, 'c4-chev')[0].attrs['data-icon'];
  assert.equal(icon(), 'chev');
  await open(row); assert.equal(icon(), 'desc');
  await open(row); assert.equal(icon(), 'chev');
});
