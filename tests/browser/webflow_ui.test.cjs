'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Plain status lines for the Webflow card (site/app/webflow.js) and its place on the Connections page.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

const CB = {...PLAIN_WORDS, day: d => d.slice(0, 10)};
for (const file of ['live-page', 'webflow']) runInNewContext(readFileSync(join(__dirname, '../../site/app', file + '.js'), 'utf8'), {window: {CB}});
const status = CB.webflowUI.status;

test('switched off reads as Not available, never as connected', () => {
  const s = status({configured: false, error: 'Webflow connections are not switched on for this Citebase website yet.'});
  assert.deepEqual([s.tone, s.label], ['off', 'Not available']);
});

test('not signed in, signed in without a site, and ready each say what to do next', () => {
  assert.deepEqual([status({configured: true, connected: false}).label], ['Not set up']);
  const pick = status({configured: true, connected: true, site: null});
  assert.equal(pick.tone, 'action');
  assert.match(pick.detail, /Choose site/);
  const ready = status({configured: true, connected: true, site: 'Example', collection: null, log: []});
  assert.deepEqual([ready.tone, ready.account, ready.sync], ['good', 'Example', 'Nothing sent yet.']);
  assert.match(ready.detail, /choose your blog collection/);
  const sent = status({configured: true, connected: true, site: 'Example', collection: 'Blog Posts',
    log: [{on: '2026-12-15T10:00:00.000Z', text: 'Created a draft post: Hello'}]});
  assert.equal(sent.sync, 'Last send 2026-12-15 · Created a draft post: Hello');
  assert.match(sent.detail, /as drafts\. Nothing goes live without your OK/);
});

test('an error asks for action and points at Reconnect Webflow', () => {
  const s = status({error: 'Webflow no longer allows this.'});
  assert.equal(s.label, 'Needs action');
  assert.match(s.detail, /Reconnect Webflow/);
});

test('send states are plain words', () => {
  assert.equal(CB.webflowUI.sentLabel({status: 'draft_in_webflow'}), 'Draft in Webflow');
  assert.equal(CB.webflowUI.sentLabel({status: 'outcome_unknown'}), 'We don’t know if it arrived.');
  assert.equal(CB.webflowUI.sentLabel({status: 'publish_unknown'}), 'We don’t know if it is live.');
  assert.equal(CB.webflowUI.sentLabel(null), '');
});

test('the fix button only appears for approved title or description changes on a live dashboard', () => {
  CB.hasProjectWork = true;
  assert.equal(CB.webflowUI.fixButton('p', {status: 'open', after_title: 'x', page_url: 'https://a.test/'}), null);
  assert.equal(CB.webflowUI.fixButton('p', {status: 'approved', technical_check: 'x', page_url: 'https://a.test/'}), null);
  CB.demo = true;
  assert.equal(CB.webflowUI.fixButton('p', {status: 'approved', after_title: 'x', page_url: 'https://a.test/'}), null);
});

test('the Connections page lists a Webflow card and the dashboard loads webflow.js before it', () => {
  const page = readFileSync(join(__dirname, '../../site/app/index.html'), 'utf8');
  assert.ok(page.indexOf('src="webflow.js"') > 0 && page.indexOf('src="webflow.js"') < page.indexOf('src="connections.js"'));
  assert.match(readFileSync(join(__dirname, '../../site/app/connections.js'), 'utf8'), /key: 'webflow'/);
});

test('a click right after the question opens is the second half of a double-click and never confirms', () => {
  const {tooSoon, SETTLE_MS} = CB.livePage;
  assert.ok(SETTLE_MS > 500, 'a system double-click may take half a second');
  assert.equal(tooSoon(1000, 1150), true);
  assert.equal(tooSoon(1000, 1000 + SETTLE_MS), false);
  // A click made before the window was drawn, delivered late by a busy page.
  assert.equal(tooSoon(1000, 990), true);
});

test('no Webflow button turns into its own confirmation', () => {
  const code = readFileSync(join(__dirname, '../../site/app/webflow.js'), 'utf8');
  assert.doesNotMatch(code, /confirmButton|armed/);
  // Page changes go through the window that shows now and new, articles through the asking window,
  // and publishing has its own box to tick.
  assert.equal([...code.matchAll(/call\(project, '(article_approve|article_send|article_publish)'/g)].length, 3);
  assert.equal([...code.matchAll(/\bask\('/g)].length, 2);
  assert.doesNotMatch(code, /call\(project, '(send_fix|undo)'/);
});
