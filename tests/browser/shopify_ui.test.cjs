'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Shopify card on Connections: plain status wording and the "Send to Shopify" result notes.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

const CB = {...PLAIN_WORDS, };
runInNewContext(readFileSync(join(__dirname, '../../site/app/shopify.js'), 'utf8'), {window: {CB}});
const ui = CB.shopifyUI;

test('not switched on reads as Not available, never as connected', () => {
  const s = ui.status({configured: false});
  assert.equal(s.tone, 'off');
  assert.equal(s.label, 'Not available');
});

test('switched on but no store yet is Not set up and promises nothing changes without OK', () => {
  const s = ui.status({configured: true, connected: false});
  assert.equal(s.label, 'Not set up');
  assert.match(s.detail, /without your OK/);
});

test('connected shows the store address', () => {
  const s = ui.status({configured: true, connected: true, shop: 'my-store.myshopify.com'});
  assert.equal(s.tone, 'good');
  assert.equal(s.account, 'my-store.myshopify.com');
});

test('errors need action and point to Reconnect Shopify; loading is Checking', () => {
  const s = ui.status({error: 'Shopify refused access.'});
  assert.equal(s.tone, 'action');
  assert.match(s.detail, /Reconnect Shopify/);
  assert.equal(ui.status(null).tone, 'checking');
});

test('send result notes are plain and honest about the activity record', () => {
  assert.equal(ui.sentNote({already: true}), 'Already sent earlier. Nothing changed.');
  assert.match(ui.sentNote({kind: 'product', handle: 'blue-shirt'}), /^Sent\. Product “blue-shirt”/);
  assert.match(ui.sentNote({kind: 'page', handle: 'about', activity_saved: false}), /mark it done in To-do/);
});

test('the Connections page has a Shopify card in Live connections', () => {
  const page = readFileSync(join(__dirname, '../../site/app/connections.js'), 'utf8');
  assert.match(page, /key: 'shopify', name: 'Shopify'/);
  assert.match(page, /group\('Live connections'[^\n]*\[[^\]]*\bshopify\b[^\]]*\]/);
  const html = readFileSync(join(__dirname, '../../site/app/index.html'), 'utf8');
  assert.ok(html.indexOf('src="shopify.js"') > 0 && html.indexOf('src="shopify.js"') < html.indexOf('src="connections.js"'));
  assert.match(html, /href="shopify.css"/);
});
