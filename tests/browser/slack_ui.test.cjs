'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Slack card status text on the Connections page (site/app/slack.js).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

function load() {
  const CB = {...PLAIN_WORDS, day: d => 'day:' + d.slice(0, 10)};
  runInNewContext(readFileSync(join(__dirname, '../../site/app/slack.js'), 'utf8'), {window: {CB}, location: {hash: ''}, setTimeout});
  return CB.slackUI.status;
}
const status = load();

test('Slack: switched off reads as not available', () => {
  const s = status({configured: false});
  assert.equal(s.tone, 'off'); assert.equal(s.label, 'Not available');
});
test('Slack: not connected says how to start', () => {
  const s = status({configured: true, connected: false});
  assert.equal(s.label, 'Not set up'); assert.match(s.detail, /Add to Slack/);
});
test('Slack: connected shows the channel and last message', () => {
  const s = status({configured: true, connected: true, channel: '#seo', team: 'Acme', last_sent: '2027-01-02T10:00:00Z'});
  assert.equal(s.tone, 'good'); assert.equal(s.account, '#seo in Acme'); assert.equal(s.sync, 'Last message day:2027-01-02');
});
test('Slack: a removed channel needs action', () => {
  const s = status({configured: true, connected: true, channel: '#seo', needs_reconnect: true});
  assert.equal(s.tone, 'action'); assert.match(s.detail, /Sign in again\.$/);
});
test('Slack: waiting alerts are sent when a project is opened, although this file arrives after the page', () => {
  for (const ready of ['complete', 'interactive']) {
    const heard = {}, timers = [];
    const CB = {...PLAIN_WORDS, token: 't', hasProjectWork: true, day: d => d};
    const context = {window: {CB, addEventListener: (type, run) => { heard[type] = run; }}, document: {readyState: ready}, location: {hash: '#/p/acme-payroll/home'},
      setTimeout: run => { timers.push(run); }};
    runInNewContext(readFileSync(join(__dirname, '../../site/app/slack.js'), 'utf8'), context);
    assert.equal(timers.length, ready === 'complete' ? 1 : 0);
    if (heard.load && ready !== 'complete') heard.load();
    assert.equal(timers.length, 1, ready);
  }
});
test('Slack: errors suggest reconnecting', () => {
  assert.match(status({error: 'Sign in again.'}).detail, /Sign in again\. .*Reconnect Slack/);
  assert.equal(status(null).tone, 'checking');
});
