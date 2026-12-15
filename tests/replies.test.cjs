// Email replies on the Outreach and Connections pages (site/app/replies.js).
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

function load() {
  const h = (tag, attrs, ...kids) => ({tag, attrs: attrs || {}, kids: kids.flat().filter(Boolean),
    get text() { return (this.attrs.text || '') + this.kids.map(k => k.text || '').join(''); }});
  const CB = {h, day: d => 'day ' + d};
  runInNewContext(readFileSync(join(__dirname, '../site/app/replies.js'), 'utf8'), {window: {CB}});
  return CB.replies;
}
const R = load();
const sent = {outcome: 'contacted', suppressed: false};
const replied = {outcome: 'replied', suppressed: false,
  lastReply: {date: '2026-12-09', classification: 'interested', source: 'user_assistant', observedOn: '2026-12-10'}};

test('reply line per prospect', () => {
  assert.equal(R.label({outcome: 'new'}), null);
  assert.equal(R.label(sent), 'No reply yet');
  assert.equal(R.label(replied), 'Replied: interested · day 2026-12-09');
  assert.equal(R.label({outcome: 'paid_offer'}), 'Asked for money: you decide');
  assert.equal(R.label({...sent, lastReply: {classification: 'auto_reply', date: '2026-12-08'}}), 'Auto-reply only · day 2026-12-08');
  assert.equal(R.label({outcome: 'hard_bounce', lastReply: {classification: 'bounced'}}), 'Email bounced');
});

test('counts: auto-replies are not replies, suppressed people are not waiting', () => {
  const list = [sent, replied, {...sent, lastReply: {classification: 'auto_reply'}}, {...sent, suppressed: true},
    {outcome: 'paid_offer', lastReply: {classification: 'asked_price'}}, {outcome: 'new'}];
  assert.deepEqual({...R.counts(list)}, {replies: 2, waiting: 2, paidOffers: 1});
});

test('Replies summary on the Outreach page', () => {
  const node = R.summary([sent, replied, {outcome: 'paid_offer', lastReply: {classification: 'asked_price'}}]);
  assert.equal(node.attrs['data-replies'], '2');
  assert.match(node.text, /Replies: 2 replies · 1 waiting for a reply · 1 asks for money \(you decide\)/);
  assert.match(node.text, /Gmail or Outlook/);
});

test('Connections card: checking, not used, not checked, working', () => {
  assert.equal(R.status(null).tone, 'checking');
  const none = R.status([]);
  assert.equal(none.label, 'Not used yet');
  assert.match(none.detail, /never reads your inbox/);
  assert.equal(R.status([sent]).label, 'Not checked yet');
  const ok = R.status([sent, replied]);
  assert.equal(ok.tone, 'good');
  assert.equal(ok.label, 'Working');
  assert.equal(ok.sync, 'Last reply saved day 2026-12-10 · 1 reply');
});
