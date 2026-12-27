'use strict';
// One saved record nobody can read hides only itself: the To-do page (site/app/page-todo.js) and the content drafts
// (site/app/google-docs.js) show the others and say what is missing. A failed read stays an error with "Try again".
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {todoPage, engine} = require('./browser/_todo_page.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
function node(tag, attrs, ...children) {
  const el = {tag, attrs: attrs || {}, hidden: !!(attrs && attrs.hidden), value: tag === 'select' ? 'all' : '', on: {}, children: [], isConnected: true,
    textContent: (attrs && attrs.text) || '', append(...more) { this.children.push(...more.flat(Infinity).filter(Boolean)); },
    appendChild(child) { this.append(child); return child; }, replaceChildren(...more) { this.children = []; this.textContent = ''; this.append(...more); },
    addEventListener(type, run) { this.on[type] = run; }, setAttribute() {}, focus() {}, querySelector: () => null};
  if (attrs && attrs.onclick) el.on.click = attrs.onclick;
  el.append(...children);
  el.contains = other => all(el).includes(other);
  return el;
}
const all = el => typeof el === 'object' ? [el, ...el.children.flatMap(all)] : [];
const text = el => typeof el === 'object' ? [el.textContent, ...el.children.map(text)].filter(Boolean).join(' ') : String(el);
function load(file, CB) {
  const window = {CB: {h: node, s: node, num: String, day: String, nav: {href: (p, s) => '#/p/' + p + '/' + s}, ...CB}};
  require('./browser/_retry.cjs').small(window.CB);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'),
    vm.createContext({window, document: {activeElement: null}, URL, setTimeout, clearTimeout, console, fetch: null, location: {}}), {filename: file});
  return window.CB;
}
const item = (n, extra) => ({id: 'a' + n, title: 'Job ' + n, ...extra});

test('the To-do page shows every sound to-do and names what was left out', async () => {
  const named = (await todoPage(engine([item(1), item(2)], {left_out: ['AI check 2026-11', 'one to-do']}))).text();
  assert.match(named, /not in this list: AI check 2026-11, one to-do\. Nothing was deleted\..*Job 1.*Job 2/);
  // An engine that only counts them, and a to-do whose title is blank: it stays on the list, so it can be opened.
  assert.match((await todoPage(engine([item(1)], {list: {left_out: 2}}))).text(), /2 to-dos could not be read\. Nothing was deleted\./);
  assert.match((await todoPage(engine([item(1), item(2, {title: ' '}), item(3)]))).text(), /Job 1.*To-do without a title.*Job 3/);
  assert.doesNotMatch((await todoPage(engine([item(1), item(2)]))).text(), /ould not be read/);
  assert.match((await todoPage(engine([], {left_out: ['AI check 2026-11']}))).text(), /not in this list: AI check 2026-11.*Nothing is open/);
});

test('to-dos that could not be loaded are an error with Try again, not a damaged project or an empty list', async () => {
  let down = true;
  const page = await todoPage(op => { if (down) throw new Error('Could not reach Citebase.'); return engine([item(1)])(op); });
  assert.match(page.text(), /Could not load your to-dos.*Try again/);
  assert.doesNotMatch(page.text(), /ould not be read|damaged|no open to-dos/);
  down = false;
  await page.button('Try again').fire('click');
  await new Promise(setImmediate);
  assert.match(page.text(), /Job 1/);
});

test('when only the to-dos fail the ideas still show, without a way to add one twice', async () => {
  const found = [{id: 'f1', channel: 'answers', prompt_id: 'q1', job: 'Answer: best cafe', question: 'best cafe', title: 'x', coverage: '0 of 4 answers'}];
  const page = await todoPage(op => { if (op === 'actions_list') throw new Error('Could not reach Citebase.'); return engine([], {found})(op); });
  assert.match(page.text(), /Your to-dos could not be loaded just now\..*Try again.*Answer: best cafe/);
  assert.equal(page.button('Add to my to-dos'), undefined);
  assert.doesNotMatch(page.text(), /no open to-dos|Nothing is open/);
});

test('a half saved draft hides only itself, and a long one is read before it is changed', async () => {
  const sent = [], forms = [];
  const whole = {id: 'cd-1', type: 'answer_article', title: 'Long', body: 'All of the words', target_search: '', status: 'in_progress', revision: 4};
  const kit = {
    card: title => node('section', {}, node('h2', {text: title})), note: words => node('p', {text: words}), heading: words => node('h3', {text: words}),
    details: () => node('dl'), row: (...parts) => node('article', {}, ...parts), actions: (...parts) => node('div', {}, ...parts),
    button: (label, run) => node('button', {text: label, onclick: run}), formDialog: (title, nodes, label, save) => forms.push(save),
    fields: (list, value) => { forms.push(value); return {nodes: [], controls: {body: {}}, data: () => ({title: value.title, body: value.body})}; },
    reader: (box, read, draw) => read().then(data => draw(box, data, () => {})),
    get: async (project, operation, data) => { sent.push([operation, data]); return operation === 'doc_draft_get' ? {draft: whole} :
      {drafts: [{id: 'cd-1', type: 'answer_article', title: 'Long', status: 'in_progress'}, {...whole, id: 'cd-2', title: 'Short', body: 'Few'}], left_out: 1}; },
    write: async (project, operation, data) => { sent.push([operation, data]); }};
  const parts = {button: (label, run) => node('button', {text: label, onclick: run}), card: (o, ...more) => node('section', {}, node('h2', {text: o.title}), o.action, ...more), rows: (items, draw) => node('ol', {}, items.map(draw))};
  const card = load('google-docs.js', {parts, workUI: {kit}}).googleDocs.contentCard('shop');
  await new Promise(setImmediate);
  assert.match(text(card), /One draft could not be read\..*Long.*Short/);
  const [edit] = all(card).filter(el => el.textContent === 'Edit');
  edit.on.click();
  await new Promise(setImmediate);
  assert.equal(forms[0].body, 'All of the words');
  const newest = await forms[1].find({}, () => false);
  assert.deepEqual([newest.body, newest.revision], ['All of the words', 4], 'the version to compare with is whole, too');
  await forms[1].send({title: 'Long', body: 'All of the words'}, forms[1].base);
  assert.deepEqual(plain(sent.at(-1)), ['content_draft_save', {title: 'Long', body: 'All of the words', id: 'cd-1', expected_revision: 4}]);
  const [approve] = all(card).filter(el => el.textContent === 'Check and approve');
  await approve.on.click({currentTarget: {}});
  assert.deepEqual(plain(sent.at(-1)), ['content_draft_save', {id: 'cd-1', status: 'approved', expected_revision: 4}]);
});
