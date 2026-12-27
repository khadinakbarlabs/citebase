'use strict';
// What Citebase remembers when an app's access ends (site/api/_lib/access.js): only the service's own refusal counts, a
// busy or silent service does not, a later good answer or a new sign-in clears it, and it never gets in the way of the work.
const {test, beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {world, reply, ask, connect, use, fresh, names} = require('./_apps.cjs');

const status = async app => (await ask(app, {action: 'status'})).data;
const notes = () => [...world.records].filter(([key]) => key.endsWith('.access'));
const written = () => world.puts.filter(key => key.endsWith('.access')).length;
const NAMES = {google: 'Google', bing: 'Bing', github: 'GitHub', microsoft: 'Microsoft', shopify: 'Shopify', webflow: 'Webflow', wordpress: 'WordPress'};
const quiet = t => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {}); };
beforeEach(fresh);

for (const app of names) {
  test(app + ': access that was taken away is remembered, with the last good date', async t => {
    quiet(t);
    t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-12-20T09:00:00Z')});
    await connect(app);
    const before = await status(app);
    assert.equal(before.access, 'ok');
    if (app !== 'slack') assert.equal(before.last_ok, '2026-12-20T09:00:00.000Z');
    assert.equal((await use(app)).status, 200);
    t.mock.timers.tick(3 * 86400000);
    world.says = 'ended';
    const refused = await use(app);
    assert.equal(refused.data.expired, true, JSON.stringify(refused));
    assert.ok([401, 409].includes(refused.status));
    if (NAMES[app]) assert.match(refused.data.error, new RegExp(NAMES[app] + ' sign-in ended\\. .*[Ss]ign in again'));
    world.calls.length = 0;
    const after = await status(app);
    assert.equal(after.connected, true, 'the card still knows which account this was');
    assert.equal(after.access, 'ended');
    assert.match(after.last_ok, /^2026-12-20T09:00/, 'the last good answer');
    assert.deepEqual(world.calls, [], 'a look at the card asks the service nothing');
  });

  test(app + ': a service that is busy, silent or refuses Citebase itself does not end an access', async t => {
    quiet(t);
    for (const trouble of ['busy', 'silent', ...(['slack', 'webflow', 'wordpress'].includes(app) ? [] : ['not us'])]) {
      fresh();
      world.life = 1; // the saved key is always old, so each use asks for a new one
      await connect(app);
      world.says = trouble;
      const failed = await use(app);
      assert.ok(failed.status >= 400, app + ' ' + trouble);
      assert.ok(!failed.data.expired && !failed.data.reconnect, app + ' ' + trouble + ' ' + JSON.stringify(failed.data));
      assert.doesNotMatch(failed.data.error, /ended|sign in again/i, app + ' ' + trouble);
      const after = await status(app);
      assert.equal(after.access, 'ok', app + ' ' + trouble);
      assert.equal(after.connected, true);
    }
  });

  test(app + ': a good answer later, or a new sign-in, makes it right again', async t => {
    quiet(t);
    await connect(app);
    world.says = 'ended';
    await use(app);
    assert.equal((await status(app)).access, 'ended');
    if (app !== 'github' && app !== 'shopify' && app !== 'slack') { // these three need a new sign-in once they said no
      world.says = 'yes';
      assert.equal((await use(app)).status, 200);
      assert.equal((await status(app)).access, 'ok', 'a good answer clears it');
      world.says = 'ended';
      await use(app);
      assert.equal((await status(app)).access, 'ended');
    }
    await connect(app);
    const after = await status(app);
    assert.equal(after.access, 'ok', 'a new sign-in clears it, before anything is used');
    assert.equal(after.connected, true);
  });

  test(app + ': a note that cannot be kept or read changes nothing about the work', async t => {
    quiet(t);
    await connect(app);
    world.notesBroken = true;
    assert.equal((await use(app)).status, 200);
    const seen = await status(app);
    assert.equal(seen.connected, true);
    if (app !== 'slack') assert.equal(seen.access, 'unknown');
    world.records.delete('key-value-stores/store1/records/p.my-shop.slack-state'); // no waiting between two test messages
    world.says = 'ended';
    assert.equal((await use(app)).data.expired, true);
  });

  test(app + ': not connected, or disconnected, is neither good nor ended', async t => {
    quiet(t);
    const none = await status(app);
    assert.equal(none.connected, false);
    assert.equal(none.access, 'unknown');
    assert.equal(none.last_ok, null);
    await connect(app);
    world.says = 'ended';
    await use(app);
    world.says = 'yes';
    await ask(app, {action: 'disconnect'});
    const gone = await status(app);
    assert.equal(gone.connected, false);
    assert.equal(gone.access, 'unknown');
    assert.equal(gone.last_ok, null);
  });
}

test('the note is written once a day at most, and holds only a date and a fingerprint', async t => {
  quiet(t);
  t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-12-20T09:00:00Z')});
  for (const app of names.filter(one => one !== 'slack')) {
    fresh();
    await connect(app);
    const first = written();
    assert.equal(first, 1, app);
    for (let i = 0; i < 3; i++) await use(app);
    assert.equal(written(), first, app + ': nothing new to write the same day');
    t.mock.timers.tick(25 * 3600000);
    await use(app);
    assert.equal(written(), first + 1, app + ': the date moves on the next day');
    const [[key, note]] = notes();
    assert.match(key, /records\/(oauth\.[a-z]+|wordpress)\.my-shop\.[a-z]+\.access$/, 'it goes when the project goes');
    assert.deepEqual(Object.keys(note).sort(), ['ended', 'ok_at'], app);
    assert.doesNotMatch(JSON.stringify(note), /shop\.example|octo|owner|editor|refresh|access/, app);
  }
});

test('Shopify keeps the store name when the access ends, so the way back is one press', async t => {
  quiet(t);
  world.life = 1;
  await connect('shopify');
  world.says = 'ended';
  await use('shopify');
  const after = await status('shopify');
  assert.equal(after.shop, 'my-store.myshopify.com');
  assert.equal(after.access, 'ended');
});

test('a second request that renewed the key first is not an ended access', async t => {
  quiet(t);
  for (const app of ['github', 'shopify']) {
    fresh();
    world.life = 1;
    await connect(app);
    // While this request was on its way, another one saved a newer pair and used up the old key.
    const key = 'key-value-stores/store1/records/oauth.' + app + '.my-shop.' + (app === 'github' ? 'repo' : 'store');
    const old = world.records.get(key);
    world.life = 28800;
    await use(app);
    const newer = world.records.get(key);
    assert.notDeepEqual(newer, old);
    const real = global.fetch;
    let first = true;
    global.fetch = async (url, options) => {
      if (String(url).endsWith(key.slice(16)) && !options?.method && first) { first = false; return new Response(JSON.stringify(old)); }
      if (/oauth\/access_token/.test(url)) return new Response(JSON.stringify({error: 'bad_refresh_token'}), {status: app === 'github' ? 200 : 400});
      return real(url, options);
    };
    try { assert.equal((await use(app)).status, 200, app); } finally { global.fetch = real; }
    assert.equal((await status(app)).access, 'ok', app);
  }
});

test('only the words for an ended sign-in end it: an unclear no, an error page or a refusal of Citebase itself does not', async t => {
  quiet(t);
  const signIns = {google: /oauth2\.googleapis/, bing: /www\.bing\.com/, microsoft: /microsoftonline/, shopify: /myshopify\.com\/admin\/oauth/, github: /github\.com\/login/};
  const unclear = [[400, {error: 'temporarily_unavailable'}], [400, {error: 'invalid_request'}], [400, '<html>Bad Request</html>'], [401, ''], [400, {error: 'unauthorized_client'}], [400, {error: 'server_error'}]];
  for (const [app, address] of Object.entries(signIns)) for (const [code, body] of unclear) {
    fresh();
    world.life = 1;
    await connect(app);
    world.more = async url => address.test(url) ? reply(body, code) : null;
    const answer = await use(app), said = app + ' ' + code + ' ' + JSON.stringify(body);
    world.more = null;
    assert.ok(answer.status >= 400 && !answer.data.expired, said);
    assert.equal((await status(app)).access, 'ok', said);
  }
  fresh();
  await connect('microsoft');
  world.more = async url => signIns.microsoft.test(url) ? reply({error: 'interaction_required'}, 400) : null;
  assert.equal((await use('microsoft')).data.expired, true, 'Microsoft asks for the person again');
  world.more = null;
});

test('WordPress: a missing permission (403) is not an ended access', async t => {
  quiet(t);
  await connect('wordpress');
  world.says = 'forbidden';
  const answer = await use('wordpress');
  assert.equal(answer.status, 409);
  assert.ok(!answer.data.expired);
  assert.equal((await status('wordpress')).access, 'ok');
});
