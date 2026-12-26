'use strict';
// Look settings follow the account: the browser side (site/appearance.js with site/app/account-settings.js).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../../site', file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const A = 'a'.repeat(16), B = 'b'.repeat(16);
const memory = seed => { const m = new Map(Object.entries(seed || {})); return {m, getItem:k => (m.has(k) ? m.get(k) : null), setItem:(k, v) => m.set(k, String(v)), removeItem:k => m.delete(k)}; };

// One Apify account shared by several browsers.
function account(tag) {
  const cloud = {tag, settings:null, calls:[], fail:false, gate:null};
  cloud.answer = async (tool, args) => {
    cloud.calls.push([tool, plain(args)]);
    if (cloud.gate) await cloud.gate;
    if (cloud.fail) throw Error('offline');
    if (tool === 'dashboard_settings_read') return {account:cloud.tag, settings:plain(cloud.settings)};
    assert.equal(tool, 'dashboard_settings_save');
    assert.equal(args.account, cloud.tag, 'a save for another account must never be sent');
    if (cloud.settings && cloud.settings.changed_at > args.changed_at) return {account:cloud.tag, saved:false, settings:plain(cloud.settings)};
    cloud.settings = {prefs:plain(args.prefs), changed_at:args.changed_at};
    return {account:cloud.tag, saved:true, settings:plain(cloud.settings)};
  };
  cloud.saves = () => cloud.calls.filter(c => c[0] === 'dashboard_settings_save');
  return cloud;
}
function browser(cloud, {storage = memory(), demo = false, available = !demo} = {}) {
  const listeners = {}, documentListeners = {}, timers = new Map();
  let nextTimer = 1, session = 1, applied = 0;
  const dataset = new Proxy({}, {set(target, key, value) { if (key === 'accent') applied++; target[key] = value; return true; }});
  const document = {documentElement:{dataset}, hidden:false, activeElement:null, querySelector:() => null, querySelectorAll:() => [],
    addEventListener:(name, run) => { documentListeners[name] = run; }};
  const window = {addEventListener:(name, run) => { (listeners[name] ||= []).push(run); },
    dispatchEvent:event => (listeners[event.type] || []).forEach(run => run(event))};
  const tab = {storage, redraws:0, document, applied:() => applied};
  window.CB = {demo, hasProjectWork:available, cfg:{oauth:{session:true}}, api:'https://khadinakbar--citebase.apify.actor', sessionId:() => session, tool:(name, args) => cloud.answer(name, args),
    fullUI:{changed:() => { tab.redraws++; }}};
  const context = vm.createContext({window, document, localStorage:storage, location:{search:demo ? '?demo=1' : ''},
    Event:class { constructor(type) { this.type = type; } },
    setTimeout:run => { timers.set(nextTimer, run); return nextTimer++; }, clearTimeout:id => timers.delete(id)});
  vm.runInContext(read('appearance.js'), context, {filename:'appearance.js'});
  vm.runInContext(read('app/redraw.js'), context, {filename:'redraw.js'});
  vm.runInContext(read('app/account-settings.js'), context, {filename:'account-settings.js'});
  return Object.assign(tab, {prefs:window.CitebasePrefs, settings:window.CB.accountSettings,
    choose:patch => window.CitebasePrefs.set(Object.assign(window.CitebasePrefs.get(), patch)),
    open:async () => { window.CB.accountSettings.start(); await settle(); },
    pause:async () => { const due = [...timers.values()]; timers.clear(); due.forEach(run => run()); await settle(); },
    waiting:() => timers.size, hide:async () => { document.hidden = true; documentListeners.visibilitychange(); await settle(); },
    leave:() => { session++; }});
}

test('a choice made in one browser appears in another', async () => {
  const cloud = account(A), first = browser(cloud), second = browser(cloud);
  await first.open();
  first.choose({accent:'teal', projects:'table'});
  await first.pause();
  await second.open();
  assert.equal(second.document.documentElement.dataset.accent, 'teal');
  assert.equal(second.prefs.get().projects, 'table');
  assert.equal(second.redraws, 1);
  // Kept for the next first paint, before any answer from Apify.
  assert.equal(browser(cloud, {storage:second.storage}).document.documentElement.dataset.accent, 'teal');
});

test('several quick changes are one save', async () => {
  const cloud = account(A), tab = browser(cloud);
  await tab.open();
  for (const accent of ['teal', 'rose', 'blue']) tab.choose({accent});
  assert.equal(cloud.saves().length, 0);
  await tab.pause();
  assert.equal(cloud.saves().length, 1);
  assert.equal(cloud.settings.prefs.accent, 'blue');
});

test('an equal account copy changes nothing on the page', async () => {
  const cloud = account(A), first = browser(cloud);
  await first.open(); first.choose({accent:'rose'}); await first.pause();
  const again = browser(cloud, {storage:first.storage}), painted = again.applied();
  await again.open();
  assert.equal(again.applied(), painted);
  assert.equal(again.redraws, 0);
  assert.equal(again.waiting(), 0);
});

test('the same choices listed in another order are not saved again when a page opens', async () => {
  const cloud = account(A), first = browser(cloud);
  await first.open(); first.choose({accent:'rose', projects:'table'}); await first.pause();
  cloud.settings.prefs = Object.fromEntries(Object.entries(cloud.settings.prefs).reverse());
  for (const storage of [first.storage, memory()]) {
    const tab = browser(cloud, {storage});
    await tab.open(); await tab.pause();
    assert.equal(tab.prefs.get().accent, 'rose');
  }
  assert.equal(cloud.saves().length, 1);
});

test('a visitor who never chose anything gets nothing stored anywhere', async () => {
  const cloud = account(A), tab = browser(cloud);
  await tab.open(); await tab.pause();
  assert.equal(cloud.saves().length, 0);
  assert.equal(tab.storage.m.size, 0);
});

test('the choice kept by an older version is taken over by the first account only', async () => {
  const cloud = account(A), old = memory({'citebase.prefs':JSON.stringify({accent:'graphite', resultSeen:['acme']})});
  const tab = browser(cloud, {storage:old});
  await tab.open(); await tab.pause();
  assert.equal(cloud.settings.prefs.accent, 'graphite');
  assert.deepEqual(cloud.settings.prefs.resultSeen, ['acme']);
});

test('switching accounts never carries one look into the other', async () => {
  const first = account(A), second = account(B), storage = memory();
  const mine = browser(first, {storage});
  await mine.open(); mine.choose({accent:'rose', setupHidden:['secret-client']}); await mine.pause();
  const theirs = browser(second, {storage});
  await theirs.open(); await theirs.pause();
  assert.equal(theirs.prefs.get().accent, 'violet');
  assert.deepEqual(plain(theirs.prefs.get().setupHidden), []);
  assert.equal(second.saves().length, 0);
  theirs.choose({accent:'blue'}); await theirs.pause();
  const back = browser(first, {storage});
  await back.open(); await back.pause();
  assert.equal(back.prefs.get().accent, 'rose');
  assert.equal(first.settings.prefs.accent, 'rose');
  assert.equal(second.settings.prefs.accent, 'blue');
});

test('a change waiting to be saved is dropped when the sign-in changes', async () => {
  const cloud = account(A), tab = browser(cloud);
  await tab.open(); tab.choose({accent:'teal'}); tab.leave();
  await tab.pause();
  assert.equal(cloud.saves().length, 0);
});

test('a change before the account is known is never handed to a later sign-in', async () => {
  const first = account(A), second = account(B), storage = memory();
  first.fail = true;
  const tab = browser(first, {storage});
  await tab.open(); tab.choose({accent:'teal', setupHidden:['secret-client']}); await tab.pause();
  assert.equal(tab.prefs.get().accent, 'teal');
  const other = browser(second, {storage});
  await other.open(); await other.pause();
  assert.equal(second.saves().length, 0);
  assert.equal(other.prefs.get().accent, 'violet');
});

test('a change made while the account copy is loading is laid over it', async () => {
  const cloud = account(A);
  cloud.settings = {prefs:browser(cloud).prefs.fresh(), changed_at:Date.now() + 5};
  cloud.settings.prefs = {...plain(cloud.settings.prefs), density:'compact', resultSeen:['acme']};
  let open; cloud.gate = new Promise(resolve => { open = resolve; });
  const tab = browser(cloud);
  await tab.open(); tab.choose({accent:'rose'});
  open(); cloud.gate = null; await settle(); await tab.pause();
  assert.equal(tab.prefs.get().accent, 'rose');
  assert.equal(tab.prefs.get().density, 'compact');
  assert.equal(cloud.settings.prefs.accent, 'rose');
  assert.deepEqual(cloud.settings.prefs.resultSeen, ['acme']);
});

test('a failed save keeps the local choice, says nothing, and goes out on the next visit', async () => {
  const cloud = account(A), tab = browser(cloud);
  await tab.open(); cloud.fail = true;
  tab.choose({accent:'teal'}); await tab.pause();
  assert.equal(tab.prefs.get().accent, 'teal');
  cloud.fail = false;
  const later = browser(cloud, {storage:tab.storage});
  await later.open(); await later.pause();
  assert.equal(later.prefs.get().accent, 'teal');
  assert.equal(cloud.settings.prefs.accent, 'teal');
});

test('an older device takes the newer choice instead of undoing it', async () => {
  const cloud = account(A), tab = browser(cloud);
  await tab.open(); tab.choose({accent:'teal'});
  cloud.settings = {prefs:{...plain(tab.prefs.get()), accent:'rose', view:'full'}, changed_at:Date.now() + 60000};
  await tab.pause();
  assert.equal(tab.prefs.get().accent, 'rose');
  assert.equal(tab.redraws, 1);
});

test('closing the tab right after a change still sends it', async () => {
  const cloud = account(A), tab = browser(cloud);
  await tab.open(); tab.choose({accent:'blue'}); await tab.hide();
  assert.equal(cloud.settings.prefs.accent, 'blue');
});

test('the sample and a dashboard without the relay make no calls', async () => {
  for (const opts of [{demo:true}, {available:false}]) {
    const cloud = account(A), tab = browser(cloud, opts);
    await tab.open(); tab.choose({accent:'teal'}); await tab.pause(); await tab.hide();
    assert.equal(cloud.calls.length, 0);
    assert.equal(tab.prefs.get().accent, 'teal');
    assert.equal(tab.settings.settled(), true);
  }
});

test('playing with the sample does not overrule the account', async () => {
  const cloud = account(A), storage = memory(), tab = browser(cloud, {storage});
  await tab.open(); tab.choose({accent:'rose'}); await tab.pause();
  browser(cloud, {storage, demo:true}).choose({accent:'graphite'});
  const back = browser(cloud, {storage});
  await back.open(); await back.pause();
  assert.equal(back.prefs.get().accent, 'rose');
  assert.equal(cloud.settings.prefs.accent, 'rose');
});

test('deleted projects are dropped from the saved lists', async () => {
  const cloud = account(A), tab = browser(cloud);
  await tab.open(); tab.choose({setupHidden:['one', 'gone'], resultSeen:['two', 'gone']}); await tab.pause();
  tab.settings.keepOnly([]);   // an empty answer proves nothing
  assert.deepEqual(plain(tab.prefs.get().setupHidden), ['one', 'gone']);
  tab.settings.keepOnly(['one', 'two']); await tab.pause();
  assert.deepEqual(cloud.settings.prefs.setupHidden, ['one']);
  assert.deepEqual(cloud.settings.prefs.resultSeen, ['two']);
  tab.settings.drop('two'); await tab.pause();
  assert.deepEqual(cloud.settings.prefs.resultSeen, []);
});

test('a one-time panel waits for the account, then the page draws once more', async () => {
  const cloud = account(A);
  let open; cloud.gate = new Promise(resolve => { open = resolve; });
  const tab = browser(cloud);
  await tab.open();
  assert.equal(tab.settings.settled(), false);
  open(); await settle();
  assert.equal(tab.settings.settled(), true);
  assert.equal(tab.redraws, 1);
});

test('an open window or a half-typed field is not redrawn', async () => {
  const cloud = account(A), first = browser(cloud), second = browser(cloud);
  await first.open(); first.choose({view:'full'}); await first.pause();
  second.document.activeElement = {tagName:'INPUT', matches:picks => picks.includes('input')};
  await second.open();
  assert.equal(second.prefs.get().view, 'full');
  assert.equal(second.redraws, 0);
});
