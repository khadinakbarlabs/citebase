'use strict';
// Look settings in the visitor's own Apify account: the server side (site/api/_lib/settings.js).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {accountSettings} = require('../site/api/_lib/settings');
const NAME = 'citebase-dashboard-settings';
const look = change => ({accent:'violet',density:'comfortable',tips:false,hide:[],projects:'cards',view:'simple',
  viewAsked:false,setupHidden:[],resultSeen:[],...change});

function account(owner = 'Ownr1234abcdefghX') {
  const world = {store:null, records:new Map(), writes:[], owner};
  world.api = async (path, opts = {}) => {
    if (opts.method) world.writes.push([opts.method, path]);
    if (path==='users/me') return {id:world.owner, username:'fixture'};
    if (path==='key-value-stores/fixture~'+NAME) return world.store;
    if (path==='key-value-stores' && opts.method==='POST') return {id:'Store1234', userId:world.owner};
    if (path==='key-value-stores/Store1234' && opts.method==='PUT') return world.store={id:'Store1234', userId:world.owner, ...opts.body};
    const key = path.split('/records/')[1];
    if (key && opts.method==='PUT') { world.records.set(key, opts.body); return null; }
    if (key) return world.records.get(key) ?? null;
    throw Error('Unexpected route '+path);
  };
  world.read = () => accountSettings('dashboard_settings_read', {}, world.api);
  world.save = async args => accountSettings('dashboard_settings_save', {account:(await world.read()).account, ...args}, world.api);
  return world;
}

test('a first read creates nothing; a save lands in a store that was made private first', async () => {
  const mine = account();
  const first = await mine.read();
  assert.match(first.account, /^[a-f0-9]{16}$/);
  assert.equal(first.settings, null);
  assert.deepEqual(mine.writes, []);
  const at = Date.now() - 1000;
  assert.equal((await mine.save({prefs:look({accent:'teal'}), changed_at:at})).saved, true);
  assert.equal(mine.store.generalAccess, 'RESTRICTED');
  assert.deepEqual(mine.writes.map(w => w[0]), ['POST','PUT','PUT']);
  assert.deepEqual((await mine.read()).settings, {prefs:look({accent:'teal'}), changed_at:at});
});

test('the newest change wins and the older device is told what counts', async () => {
  const mine = account(), now = Date.now();
  await mine.save({prefs:look({accent:'rose'}), changed_at:now});
  const late = await mine.save({prefs:look({accent:'blue'}), changed_at:now - 5000});
  assert.equal(late.saved, false);
  assert.equal(late.settings.prefs.accent, 'rose');
  assert.equal((await mine.read()).settings.prefs.accent, 'rose');
});

test('a clock that runs ahead cannot lock out later changes', async () => {
  const mine = account(), saved = await mine.save({prefs:look(), changed_at:Date.now() + 9e9});
  assert.ok(saved.settings.changed_at <= Date.now());
});

test('settings of one account are refused by another', async () => {
  const first = account('OwnerA'), second = account('OwnerB');
  const tag = (await first.read()).account;
  assert.notEqual(tag, (await second.read()).account);
  await assert.rejects(accountSettings('dashboard_settings_save', {account:tag, prefs:look(), changed_at:1}, second.api), /another account/);
  assert.deepEqual(second.writes, []);
});

test('anything unexpected is refused before a write', async () => {
  const mine = account();
  const bad = [look({accent:'black'}), look({tips:'yes'}), look({hide:['journey','journey']}), look({hide:['other']}),
    look({setupHidden:['Not A Slug']}), look({resultSeen:Array.from({length:201}, (_, i) => 'project-'+i)}), {...look(), token:'x'}, {}, [], null];
  for (const prefs of bad) await assert.rejects(mine.save({prefs, changed_at:1}));
  for (const changed_at of [-1, 1.5, '1', undefined]) await assert.rejects(mine.save({prefs:look(), changed_at}));
  await assert.rejects(mine.save({prefs:look(), changed_at:1, extra:1}));
  await assert.rejects(accountSettings('dashboard_settings_read', {project:'x'}, mine.api));
  assert.deepEqual(mine.writes, []);
});

test('a store that is shared or belongs to someone else is never used', async () => {
  for (const change of [{generalAccess:'ANYONE_WITH_ID_CAN_READ'}, {userId:'Someone'}, {name:'other'}]) {
    const mine = account();
    await mine.save({prefs:look(), changed_at:1});
    mine.store = {...mine.store, ...change};
    const count = mine.writes.length;
    await assert.rejects(mine.read());
    assert.equal(mine.writes.length, count);
  }
});

test('an unreadable record counts as nothing saved', async () => {
  const mine = account();
  await mine.save({prefs:look(), changed_at:1});
  mine.records.set('look-v1', {prefs:{accent:'black'}, changed_at:5});
  assert.equal((await mine.read()).settings, null);
});
