'use strict';
// A connection check reads Apify storage several times. A busy answer to a read is asked again; a write never is.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const { apifyStorage } = require(path.join(__dirname, '../site/api/actor.js'));
const reply = (status, data) => ({ status, ok: status >= 200 && status < 300, body: { cancel: async () => {} }, json: async () => ({ data }) });

async function withFetch(replies, run) {
  const original = global.fetch, calls = [];
  global.fetch = async (url, init) => {
    calls.push(init.method);
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  try { return { result: await run(), calls }; } finally { global.fetch = original; }
}

test('a read that Apify answers with 429 is asked again and succeeds', async () => {
  const { result, calls } = await withFetch([reply(429), reply(200, { id: 'me' })], () => apifyStorage('token', 'users/me'));
  assert.deepStrictEqual(result, { id: 'me' });
  assert.strictEqual(calls.length, 2);
});

test('a read survives one dropped connection', async () => {
  const { result, calls } = await withFetch([new Error('network'), reply(200, { id: 'me' })], () => apifyStorage('token', 'users/me'));
  assert.deepStrictEqual(result, { id: 'me' });
  assert.strictEqual(calls.length, 2);
});

test('a read that stays busy fails after three tries', async () => {
  const { calls } = await withFetch([reply(429), reply(503), reply(429)], async () => {
    await assert.rejects(apifyStorage('token', 'users/me'), /could not verify this store/);
  });
  assert.strictEqual(calls.length, 3);
});

test('a refused read is not asked again', async () => {
  const { calls } = await withFetch([reply(403)], async () => {
    await assert.rejects(apifyStorage('token', 'users/me'));
  });
  assert.strictEqual(calls.length, 1);
});

test('a write is never repeated, even when Apify is busy', async () => {
  const { calls } = await withFetch([reply(429)], async () => {
    await assert.rejects(apifyStorage('token', 'key-value-stores/abcde/records/x', { method: 'PUT', body: { a: 1 } }));
  });
  assert.deepStrictEqual(calls, ['PUT']);
});
