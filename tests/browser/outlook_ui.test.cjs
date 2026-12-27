'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

function element(tag, attributes, ...children) {
  return {tag, ...attributes, children: children.flat().filter(Boolean),
    replaceChildren(...nodes) { this.children = nodes; }, append(...nodes) { this.children.push(...nodes); },
    appendChild(n) { this.children.push(n); }, addEventListener() {}, showModal() { this.open = true; this.isConnected = true; }};
}
const nodes = root => [root, ...(root.children || []).flatMap(nodes)];
function load(file, CB, extra = {}) {
  runInNewContext(readFileSync(join(__dirname, '../../site/app', file), 'utf8'), {window: {CB}, ...extra});
  return CB;
}

test('Outlook card status: off until switched on, then set up, then connected with the mailbox', () => {
  const {status} = load('outlook.js', {...PLAIN_WORDS, h: element}).outlookUI;
  assert.equal(status(null).tone, 'checking');
  assert.deepEqual([status({configured: false}).tone, status({configured: false}).label], ['off', 'Not available']);
  assert.equal(status({configured: true, connected: false}).label, 'Not set up');
  const err = status({error: 'Your Microsoft sign-in ended. Open Connections and choose Reconnect Outlook.'});
  assert.equal(err.tone, 'action'); assert.match(err.detail, /Reconnect Outlook/);
  const good = status({configured: true, connected: true, account: 'owner@contoso.test'});
  assert.equal(good.tone, 'good'); assert.equal(good.account, 'owner@contoso.test');
  assert.match(good.detail, /only looks at replies to emails it sent/);
});

test('Outreach review offers Outlook next to Gmail and sends only the exact approved draft', async () => {
  const body = element('body'), sent = [];
  const draft = {approved: true, to: 'editor@example.org', subject: 'Source', body: 'Exact body', version: 'abc'};
  const CB = {...PLAIN_WORDS, sessionId: () => 1, h: element, safeUrl: u => u,
    work: async (_p, op) => op === 'outreach_status' ? {status: 'unclaimed'} : draft,
    googleUI: {gmail: {status: async () => ({configured: true, connected: false}), connect: async () => {}}},
    outlookUI: {state: async () => ({configured: true, connected: true, account: 'owner@contoso.test'}),
      send: async (project, message) => { sent.push([project, JSON.parse(JSON.stringify(message))]); return {status: 'provider_accepted', messageId: 'f'.repeat(40), receiptSaved: true}; }}};
  load('citation-outreach.js', CB, {document: {body}});
  CB.citationOutreach.review('example', {sourceUrl: 'https://example.org/a', readerFit: 'Q', id: 'pid', draft});
  await new Promise(resolve => setImmediate(resolve));
  const labels = nodes(body).map(n => n.text).filter(Boolean);
  assert(labels.includes('Connect Gmail for this project'));
  const button = nodes(body).find(n => n.text === 'Send from Outlook to editor@example.org');
  assert(button, 'Outlook send button shown');
  assert.equal(sent.length, 0, 'nothing is sent before the click');
  await button.onclick();
  assert.deepEqual(sent, [['example', {prospectId: 'pid', version: 'abc', to: draft.to, subject: 'Source', body: 'Exact body', confirm: true}]]);
  assert(nodes(body).some(n => n.text?.startsWith('Outlook accepted this message')));
});

test('Outreach review offers to connect Outlook when it is switched on but not connected', async () => {
  const body = element('body');
  const draft = {approved: true, to: 'editor@example.org', subject: 'Source', body: 'Exact body', version: 'abc'};
  const CB = {...PLAIN_WORDS, sessionId: () => 1, h: element, safeUrl: u => u,
    work: async (_p, op) => op === 'outreach_status' ? {status: 'unclaimed'} : draft,
    outlookUI: {state: async () => ({configured: true, connected: false})}};
  load('citation-outreach.js', CB, {document: {body}});
  CB.citationOutreach.review('example', {sourceUrl: 'https://example.org/a', readerFit: 'Q', id: 'pid', draft});
  await new Promise(resolve => setImmediate(resolve));
  assert(nodes(body).some(n => n.text === 'Connect Outlook for this project'));
  assert(!nodes(body).some(n => n.text?.startsWith('Send from Outlook')));
});

test('what a look for replies found is said in full, also when some are still unread', () => {
  const said = load('outlook.js', {...PLAIN_WORDS, h: element}).outlookUI.checkedWords;
  assert.equal(said({checked: 3, left: 0, added: 0}), 'No new replies.');
  assert.equal(said({checked: 0, left: 0, added: 0}), 'No emails sent from Outlook yet.');
  assert.equal(said({checked: 5, left: 7, added: 0, busy: true}), 'Outlook stopped answering. 7 conversations are not read yet. Check again to go on.');
  assert.equal(said({checked: 9, left: 0, added: 2, stopped: 1, to_read: 1}), '2 new replies saved. 1 person will get no more emails. 1 reply may ask you to stop. Read it before you write again.');
});

const dom = require('./_dom.cjs'), {small} = require('./_retry.cjs');
function replies(status, saved) {
  const CB = small({...PLAIN_WORDS, h: dom.h, token: 't', sessionId: () => 1, day: d => d,
    work: async () => { if (saved instanceof Error) throw saved; return saved; }});
  load('outlook.js', CB, {fetch: async () => ({ok: true, json: async () => { if (!status) throw new SyntaxError('x'); return status; }})});
  return {box: CB.outlookUI.repliesCard('shop'), retry: CB.retry};
}
const buttons = box => dom.all(box).filter(n => n.tag === 'button' && n.textContent === 'Try again').length;

test('replies that could not be read never look like no replies, and ask again', async () => {
  const lost = replies({configured: true, connected: true}, Object.assign(new Error('x'), {status: 502})); await dom.settle();
  assert.match(lost.box.textContent, /Could not load your saved replies/); assert.doesNotMatch(lost.box.textContent, /No replies saved/);
  assert.equal(buttons(lost.box), 1); assert.equal(lost.retry.watched.length, 1);
  const both = replies(null, new Error('x')); await dom.settle();
  assert.equal(buttons(both.box), 1); assert.doesNotMatch(both.box.textContent, /No replies saved/);
  const none = replies({configured: true, connected: true}, {replies: []}); await dom.settle();
  assert.match(none.box.textContent, /No replies saved yet/); assert.equal(none.retry.watched.length, 0);
  const off = replies({configured: false}, new Error('x')); await dom.settle();
  assert.equal(off.box.hidden, true); assert.equal(off.retry.watched.length, 1, 'there may be saved replies');
});
