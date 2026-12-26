'use strict';
// What the publishing apps share: comparing words, the stamp of a look, and what is said when a service does not answer.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const live = require('../../site/api/_lib/live-page');

test('words are compared as a person reads them', () => {
  assert.ok(live.same('Tips &amp; tricks', ' Tips  & tricks'));
  assert.ok(live.same('It&#8217;s &#x201C;new&#x201D;', 'It’s “new”'));
  assert.ok(!live.same('Pricing', 'pricing'), 'a capital is a change');
  assert.equal(live.plain(undefined), '');
  assert.equal(live.plain('&unknown; &#99999999;'), '&unknown; &#99999999;');
  assert.equal(live.words('<!-- wp:paragraph --><p>Hi <b>you</b></p>'), 'Hi you');
});

test('a site name around the old title is not a change, other words are', () => {
  assert.ok(live.stillSays('Pricing – Acme Payroll', 'Pricing'));
  assert.ok(live.stillSays('Acme Payroll | Pricing', 'Pricing'));
  assert.ok(live.stillSays('It’s ready', "It's ready"));
  assert.ok(!live.stillSays('Pricing – Acme Payroll', 'Pricing: 40% off until 31 January'));
  assert.ok(!live.stillSays('Pricing: 40% off', 'Pricing'));
  assert.ok(!live.stillSays('Pricing', ''));
});

test('only an answer settles a change: no answer is "we do not know", a clear no is a no', async () => {
  const fails = error => live.handOver('Acme', async () => { throw error; });
  for (const error of [Object.assign(Error('x'), {code: 'ECONNRESET'}), new DOMException('slow', 'TimeoutError'), Object.assign(Error('x'), {status: 503}), Error('Not JSON')])
    await assert.rejects(fails(error), e => e.more.lost === true && /^We don’t know if it arrived\. Acme/.test(e.message));
  for (const error of [Object.assign(Error('no'), {status: 422}), Object.assign(Error('no'), {status: 429}), Object.assign(new TypeError('fetch failed'), {cause: {code: 'ECONNREFUSED'}})])
    await assert.rejects(fails(error), e => e === error);
  assert.equal(live.busy('Acme').message, 'Acme is not answering. Nothing was changed. Try again in a minute.');
});

test('undo opens the to-do again with a note, but leaves newer approved words alone', async () => {
  const saved = [], work = item => async (operation, data) => { if (operation === 'actions_list') return {actions: [item]}; saved.push(data); return {}; };
  const receipt = {action_id: 'a', approval_revision: 3};
  await live.reopen(work({id: 'a', revision: 4, status: 'done', approval_revision: 3, outcome: 'Sent.'}), receipt, 'Back.');
  await live.reopen(work({id: 'a', revision: 9, status: 'approved', approval_revision: 9}), receipt, 'Back.');
  assert.deepEqual(saved, [{id: 'a', expected_revision: 4, status: 'open', outcome: 'Sent.\nBack.'}, {id: 'a', expected_revision: 9, outcome: 'Back.'}]);
  await assert.rejects(live.reopen(async () => ({actions: []}), receipt, 'Back.'));
});
