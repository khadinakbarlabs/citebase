'use strict';
// One saved record nobody can read hides only itself: the project queue (site/app/focus.js) and the content drafts
// (site/app/google-docs.js) show the others and say what is missing. A failed read stays an error with "Try again".
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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
const item = (n, extra) => ({id: 'a' + n, record_id: 'a' + n, kind: 'action', section: 'todo', title: 'Job ' + n, priority: 'open', reason: 'It is open.', next_step: 'Do it.', ...extra});
const reply = (items, extra) => ({items, counts: {review: 0, overdue: 0, open: items.length, opportunity: 0}, total: items.length, matched_total: items.length, as_of: '2026-12-25', ...extra});
async function queue(work) {
  const body = node('div'), CB = load('focus.js', {work});
  await CB.focusUI.mount(body, null, 'shop');
  return body;
}

test('the queue shows every sound entry and names what was left out', async () => {
  const named = text(await queue(async () => reply([item(1), item(2)], {left_out: ['AI check 2026-11', 'one to-do']})));
  assert.match(named, /Job 1.*Job 2.*not in this list: AI check 2026-11, one to-do\. Nothing was deleted\./);
  // An engine from before this can still send a blank title: the entry goes, the list stays.
  const old = text(await queue(async () => reply([item(1), item(2, {title: ' '}), item(3)])));
  assert.match(old, /Job 1.*Job 3.*not in this list: one next step\./);
  assert.doesNotMatch(text(await queue(async () => reply([item(1), item(2)]))), /Could not be read/);
  assert.match(text(await queue(async () => reply([], {left_out: ['AI check 2026-11']}))), /No next steps yet.*not in this list: AI check 2026-11/);
});

test('a queue that could not be loaded is an error with Try again, not a damaged project', async () => {
  let down = true;
  const body = await queue(async () => { if (down) throw new Error('Could not reach Citebase.'); return reply([item(1)]); });
  assert.match(text(body), /Could not load your next steps.*Try again/);
  assert.doesNotMatch(text(body), /Could not be read|damaged/);
  down = false;
  const again = all(body).find(el => el.textContent === 'Try again');
  await again.on.click({type: 'click'});
  assert.match(text(body), /Job 1/);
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
  const card = load('google-docs.js', {workUI: {kit}}).googleDocs.contentCard('shop');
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
