'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// IndexNow dashboard pieces (site/app/indexnow.js) with a tiny fake DOM and a fake CB.work.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

function el(tag, attrs, ...kids) {
  const node = {tag, attrs: attrs || {}, children: [], listeners: {}, text: (attrs || {}).text || '', disabled: false,
    addEventListener(type, fn) { this.listeners[type] = fn; },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...list) { this.children = list; }};
  kids.flat().filter(Boolean).forEach(k => node.children.push(k));
  return node;
}
function texts(node) {
  if (!node || typeof node !== 'object') return [];
  return [node.text, ...node.children.flatMap(texts)].filter(Boolean);
}
function buttons(node) {
  if (!node || typeof node !== 'object') return [];
  return [...(node.tag === 'button' ? [node] : []), ...node.children.flatMap(buttons)];
}
function load(replies) {
  const calls = [], toasts = [];
  const CB = {...PLAIN_WORDS, h: el, day: d => String(d).slice(0, 10), toast: (t, bad) => toasts.push([t, Boolean(bad)]),
    done: () => {}, work: async (slug, op, data) => { calls.push([slug, op, data]); return replies[op]; }};
  require('./_retry.cjs').small(CB);
  runInNewContext(readFileSync(join(__dirname, '../../site/app/indexnow.js'), 'utf8'), {window: {CB}});
  return {CB, calls, toasts};
}
const FILE = {path: 'k.txt', content: 'abc123', url: 'https://acme.io/k.txt'};

test('status: not set up, needs file, ready, and errors read plainly', () => {
  const {CB} = load({});
  const s = CB.indexNow.status;
  assert.equal(s(null).tone, 'checking');
  assert.equal(s({set_up: false}).label, 'Not set up');
  assert.match(s({set_up: false}).detail, /No sign-in/);
  const pending = s({set_up: true, verified: false, check_message: 'The file address answered with code 404.', checked_at: '2026-12-15'});
  assert.equal(pending.tone, 'action');
  assert.match(pending.detail, /404.*Check file/);
  const ready = s({set_up: true, verified: true, host: 'acme.io',
    log: [{at: '2026-12-15T10:00:00+00:00', count: 3, message: 'Sent. The search engines have the list.'}]});
  assert.equal(ready.label, 'Ready');
  assert.equal(ready.account, 'acme.io');
  assert.equal(ready.sync, 'Last send 2026-12-15 · 3 pages · Sent. The search engines have the list.');
  assert.equal(s({set_up: true, verified: true, log: []}).sync, 'Nothing sent yet.');
  assert.equal(s({error: 'Boom'}).tone, 'action');
});

test('sent text counts pages or shows the server message', () => {
  const {CB} = load({});
  assert.equal(CB.indexNow.sentText({sent: 1}), '1 page sent to Bing and other search engines.');
  assert.equal(CB.indexNow.sentText({sent: 0, message: 'Already sent 10 times today.'}), 'Already sent 10 times today.');
});

test('card walks through set up, file steps and check', async () => {
  const replies = {indexnow_status: {set_up: false, verified: false, log: []},
    indexnow_setup: {set_up: true, verified: false, file: FILE, log: []},
    indexnow_verify: {set_up: true, verified: true, host: 'acme.io', file: FILE, log: []}};
  const {CB, calls} = load(replies);
  const states = [];
  const card = {slot: el('div'), set: s => states.push(s)};
  await CB.indexNow.manage(card, 'alpha');
  assert.equal(states.at(-1).label, 'Not set up');
  await buttons(card.slot).find(b => b.text === 'Set up').listeners.click();
  const shown = texts(card.slot).join(' ');
  assert.match(shown, /k\.txt/);
  assert.match(shown, /https:\/\/acme\.io\/k\.txt/);
  assert.match(shown, /abc123/);
  await buttons(card.slot).find(b => b.text === 'Check file').listeners.click();
  assert.equal(states.at(-1).label, 'Ready');
  assert.deepEqual(buttons(card.slot).map(b => b.text), ['Send key pages', 'Send pages changed in sitemap', 'Check file again']);
  assert.deepEqual(calls.map(c => c[1]), ['indexnow_status', 'indexnow_setup', 'indexnow_verify']);
});

test('tell search engines sends only the given page and reports the result', async () => {
  const {CB, calls, toasts} = load({indexnow_submit: {sent: 1, verified: true}});
  const b = CB.indexNow.tellButton('alpha', ['https://acme.io/fixed']);
  assert.equal(b.text, 'Tell search engines');
  await b.listeners.click();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['alpha', 'indexnow_submit', {source: 'urls', urls: ['https://acme.io/fixed']}]);
  assert.deepEqual(toasts[0], ['1 page sent to Bing and other search engines.', false]);
  assert.equal(b.disabled, false);
});

test('tell search engines before set up points to Connections', async () => {
  const {CB, toasts} = load({indexnow_submit: {sent: 0, verified: false, message: 'The file address answered with code 404.'}});
  await CB.indexNow.tellButton('alpha', ['https://acme.io/x']).listeners.click();
  assert.match(toasts[0][0], /^Set up IndexNow first, in Connections\./);
  assert.equal(toasts[0][1], true);
});
