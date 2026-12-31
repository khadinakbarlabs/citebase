'use strict';
// A paid AI check survives a closed tab: its receipt is kept in the visitor's Apify account (site/app/check-job.js).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const checkJobs = require('./_check_jobs.cjs');

const source = name => fs.readFileSync(path.join(__dirname, '../../site/app', name), 'utf8');
const turn = () => new Promise(resolve => setImmediate(resolve));
const RUN = n => 'aBcD1234efGh5678' + n;
const plain = value => JSON.parse(JSON.stringify(value));
const lost = () => { throw new Error('Could not reach Citebase. Review the project or Activity to see whether the change went through.'); };
const refusal = text => Object.assign(new Error(text), {raw: text, status: 400});

// One Apify account: its saved receipts, its runs and what was imported. Tabs and devices share it.
function account(name = 'owner') {
  const clock = {now: Date.parse('2026-12-22T09:00:00Z')};
  const world = {name, clock, jobs: checkJobs(() => clock.now), runs: new Map(), started: [], imports: [], held: new Set(), fail: {}};
  world.account = {limits: {maxMonthlyUsageUsd: 100}, current: {monthlyUsageUsd: 1}};
  world.status = value => { for (const run of world.runs.values()) run.status = value; };
  return world;
}

// What Apify answers when the account's plan or limit does not allow a start.
const REFUSED_BY_APIFY = {status: 403, type: 'not-enough-usage-to-run-paid-actor'};

// One browser tab with its own tab storage. `values` passes a duplicated or reloaded tab's storage on.
function tab(world, {values = new Map(), storageFails = false, demo = false, work = true} = {}) {
  const calls = [], buttons = new Map(), dialogs = [];
  let session = world.name + '-session';
  const node = (tag, attrs = {}, ...children) => {
    const el = {get firstChild() { return this.children[0] || null; },
      insertBefore(child, next) { const at = this.children.indexOf(next); this.children.splice(at < 0 ? this.children.length : at, 0, child); return child; },
      tag, attrs: attrs || {}, textContent: (attrs && attrs.text) || '', children: children.flat(Infinity).filter(Boolean), disabled: false,
      listeners: {}, classList: {add() {}, remove() {}}, append(...more) { this.children.push(...more); }, appendChild(child) { this.children.push(child); return child; },
      addEventListener(type, handler) { this.listeners[type] = handler; }, setAttribute() {}, focus() {}, isConnected: true};
    if (tag === 'button') buttons.set(el.textContent, el);
    return el;
  };
  const CB = {
    demo, hasProjectWork: work, ENGINES: [['chatgpt', 'ChatGPT'], ['google-aio', 'Google AI Overviews'], ['perplexity', 'Perplexity']], sessionId: () => session, refreshed: 0, toasts: [],
    h: node, clear(el) { el.children = []; el.textContent = ''; return el; }, toast(text) { CB.toasts.push(text); }, refresh() { CB.refreshed++; },
    roundName: r => r.snapshot, plainText: String,
    async work(project, operation, data) {
      calls.push(operation);
      await turn();
      const fail = world.fail[operation];
      if (fail) { const how = typeof fail === 'function' ? fail : fail.shift(); if (how) return how(() => world.jobs.run(project, operation, data)); }
      return world.jobs.run(project, operation, data);
    },
    async tool(name, args) {
      calls.push(name);
      await turn();
      if (name === 'quote_cost') (world.asked = world.asked || []).push(plain(args));
      if (name === 'quote_cost' && typeof world.quote === 'function') return {ready_runs: world.quote(args)};
      if (name === 'quote_cost') return {asked_from: world.askedFrom, ready_runs: world.quote || [{name: 'ChatGPT', actor: 'owner/check', times: 2, max_cost_per_run_usd: 1, input: {}}]};
      const save = () => {
        const again = args.dataset_ids.filter(id => world.held.has(id));
        if (again.length) throw refusal(`These results are already in this round: ${again.join(', ')}. Nothing was added. To load them again from scratch, pass replace=true with the user's yes.`);
        args.dataset_ids.forEach(id => world.held.add(id));
        world.imports.push(plain(args));
        return {saved: {}};
      };
      const fail = world.fail.import;
      const how = fail && (typeof fail === 'function' ? fail : fail.shift());
      return how ? how(save) : save();
    },
    async history() { if (world.fail.history) throw new Error('no answer'); return {snapshots: world.savedElsewhere || []}; },
    async apify(method, url) {
      calls.push(method + ' ' + url.split('?')[0]);
      await turn();
      if (url === 'users/me/limits') return world.account;
      const abort = method === 'POST' && /^actor-runs\/([^/]+)\/abort\?gracefully=true$/.exec(url);
      if (abort) {
        (world.aborted = world.aborted || []).push(abort[1]);
        const how = world.fail.abort && world.fail.abort(abort[1]);
        if (how) return how();
        return Object.assign(world.runs.get(abort[1]), {status: 'ABORTING'});
      }
      if (method === 'POST') {
        world.recordedAtStart = world.recordedAtStart || plain(world.jobs.record('coffee').job);
        if (world.fail.start && world.started.length >= world.fail.start.after) throw world.fail.start.error;
        const id = RUN(world.started.length + 1);
        world.started.push(id);
        world.runs.set(id, {id, status: 'RUNNING', defaultDatasetId: 'dataset' + id});
        return world.runs.get(id);
      }
      return {...world.runs.get(url.split('/')[1])};
    }
  };
  const window = {CB, addEventListener() {}};
  const context = vm.createContext({window, document: {body: node('body'), querySelectorAll: () => []}, location: {hash: ''}, setTimeout, clearTimeout,
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [world.clock.now])); } static now() { return world.clock.now; } },
    sessionStorage: {getItem: k => values.get(k) ?? null, setItem(k, v) { if (storageFails) throw new Error('blocked'); values.set(k, String(v)); }, removeItem: k => values.delete(k)}});
  vm.runInContext(source('usage.js'), context);
  vm.runInContext(source('days.js'), context);
  vm.runInContext(source('compare.js'), context);
  vm.runInContext(source('loading.js'), context);
  vm.runInContext(source('check-job.js'), context);
  vm.runInContext(source('flows.js'), context);
  const flows = CB.flows;
  flows.dialog = (title, body, controls) => {
    const el = {open: true, isConnected: true};
    const dialog = {title, body, controls, el, foot: node('div'), close() { el.open = false; }};
    dialogs.push(dialog);
    return dialog;
  };
  return {CB, flows, calls, buttons, dialogs, values, switchAccount(name) { session = name; },
    local: () => JSON.parse(values.get('cb.pending') || '[]'), count: what => calls.filter(c => c === what).length,
    async open() { flows.aiCheck('coffee', {snapshots: []}); for (let i = 0; i < 6; i++) await turn(); return buttons.get('Start the AI check'); },
    async start() { const go = await this.open(); await go.listeners.click(); }};
}
const text = el => [el.textContent, ...(el.children || []).map(text)].join(' ');

test('the account is checked and the receipt is saved before the first start and after every accepted run', async () => {
  const world = account(), first = tab(world);
  await first.start();
  assert.deepEqual(world.recordedAtStart, {at: '2026-12-22T09:00:00.000Z', round: 'baseline', append: false, runs: [], start_state: 'starting', import_state: null});
  assert.deepEqual(first.calls, ['quote_cost', 'GET users/me/limits', 'GET users/me/limits', 'check_job_save', 'POST acts/owner~check/runs', 'check_job_save', 'POST acts/owner~check/runs', 'check_job_save']);
  const saved = world.jobs.record('coffee').job;
  assert.deepEqual(saved.runs, [RUN(1), RUN(2)]);
  assert.equal(saved.start_state, null);
  assert.equal(JSON.stringify(saved).includes('session'), false);
});

test('a closed tab: another device shows the progress, then imports the finished runs once', async () => {
  const world = account();
  await tab(world).start();
  const phone = tab(world);   // empty tab storage
  const going = await phone.flows.watch('coffee');
  assert.deepEqual([going.done, going.total, going.error], [0, 2, undefined]);
  world.status('SUCCEEDED');
  const done = await phone.flows.watch('coffee');
  assert.ok(done.imported);
  assert.deepEqual(world.imports, [{project: 'coffee', dataset_ids: ['dataset' + RUN(1), 'dataset' + RUN(2)], save: true, snapshot: 'baseline', append: false}]);
  assert.equal(world.jobs.record('coffee').job, null);
  assert.deepEqual(phone.local(), []);
  assert.equal(await tab(world).flows.watch('coffee'), null);
  assert.equal(world.started.length, 2, 'watching never starts anything');
});

test('a project with no saved check asks once a minute, not on every page', async () => {
  const world = account(), one = tab(world);
  for (let i = 0; i < 4; i++) assert.equal(await one.flows.watch('coffee'), null);
  assert.equal(one.count('check_job_get'), 1);
  world.clock.now += 61000;
  await one.flows.watch('coffee');
  assert.equal(one.count('check_job_get'), 2);
});

test('an import cut off by a closed tab is finished on the next visit without counting anything twice', async () => {
  for (const reached of [false, true]) {
    const world = account(), first = tab(world);
    await first.start();
    world.status('SUCCEEDED');
    let reply;
    world.fail.import = [save => { if (reached) save(); return new Promise(() => { reply = true; }); }];   // no answer ever comes
    first.flows.watch('coffee');
    for (let i = 0; i < 12; i++) await turn();
    assert.ok(reply);
    assert.equal(world.jobs.record('coffee').job.import_state, 'submitted');
    // Another device leaves a recent import alone, and takes it over when it is clearly abandoned.
    const phone = tab(world);
    const waiting = await phone.flows.watch('coffee');
    assert.deepEqual([waiting.done, waiting.total, waiting.error], [2, 2, undefined]);
    assert.equal(phone.count('import_ai_results'), 0);
    world.clock.now += 121000;
    assert.ok((await phone.flows.watch('coffee')).imported);
    assert.equal(world.imports.length, 1, 'stored once');
    assert.equal(world.jobs.record('coffee').job, null);
  }
});

test('the same tab after a reload finishes its own import at once', async () => {
  const world = account(), first = tab(world);
  await first.start();
  world.status('SUCCEEDED');
  world.fail.import = [() => new Promise(() => {})];
  first.flows.watch('coffee');
  for (let i = 0; i < 12; i++) await turn();
  const reloaded = tab(world, {values: new Map(first.values)});
  assert.ok((await reloaded.flows.watch('coffee')).imported);
  assert.equal(world.imports.length, 1);
});

test('a lost import reply is checked again while the project is open', async () => {
  const world = account(), one = tab(world);
  await one.start();
  world.status('SUCCEEDED');
  world.fail.import = [save => { save(); return lost(); }];
  const first = await one.flows.watch('coffee');
  assert.equal(first.retry, true);
  assert.match(first.error, /Could not confirm that the results were saved/);
  const second = await one.flows.watch('coffee');
  assert.deepEqual(plain(second.imported), {already: true});
  assert.equal(world.imports.length, 1);
  assert.equal(world.jobs.record('coffee').job, null);
});

test('a refused import waits for a person on every device and is not sent again', async () => {
  const world = account(), one = tab(world);
  await one.start();
  world.status('SUCCEEDED');
  world.fail.import = () => { throw refusal("This project's question list is frozen."); };
  assert.match((await one.flows.watch('coffee')).error, /Review the saved AI check/);
  const phone = tab(world);
  assert.match((await phone.flows.watch('coffee')).error, /earlier import needs review/);
  assert.equal(phone.count('import_ai_results'), 0);
  phone.flows.aiCheck('coffee', {});
  for (let i = 0; i < 4; i++) await turn();
  const notice = phone.dialogs.at(-1);
  assert.equal(notice.title, 'Previous AI check');
  assert.match(text(notice.body), new RegExp(RUN(1)));
  notice.controls[1].onclick(() => {});
  for (let i = 0; i < 4; i++) await turn();
  assert.equal(world.jobs.record('coffee').job, null);
  // The first tab still holds the notice. It reads the receipt again before showing it.
  world.clock.now += 61000;
  assert.equal(await one.flows.watch('coffee'), null);
  assert.deepEqual(one.local(), []);
});

test('results only partly in the round are never taken as finished', async () => {
  const world = account(), one = tab(world);
  await one.start();
  world.status('SUCCEEDED');
  world.held.add('dataset' + RUN(1));
  const state = await one.flows.watch('coffee');
  assert.equal(state.imported, undefined);
  assert.match(state.error, /Review the saved AI check/);
  assert.equal(world.jobs.record('coffee').job.import_state, 'refused');
});

test('nothing starts when the receipt cannot be saved in the account', async () => {
  for (const [name, fail] of [['no answer', () => lost()], ['refused', () => { throw refusal('Choose an existing project.'); }]]) {
    const world = account(), one = tab(world);
    world.fail.check_job_save = fail;
    await one.start();
    assert.equal(world.started.length, 0, name);
    assert.match(text(one.dialogs.at(-1).body), /could not record the confirmation in your Apify account\. Nothing was started/, name);
    assert.deepEqual(one.local(), [], name);
    assert.equal(world.jobs.record('coffee').job, null, name);
  }
});

test('a receipt that arrived although its reply was lost is recognised, and the check starts once', async () => {
  const world = account(), one = tab(world);
  world.fail.check_job_save = [save => { save(); return lost(); }];
  await one.start();
  assert.equal(world.started.length, 2);
  assert.deepEqual(world.jobs.record('coffee').job.runs, [RUN(1), RUN(2)]);
});

test('nothing starts when this browser cannot keep its own copy', async () => {
  const world = account(), one = tab(world, {storageFails: true});
  await one.start();
  assert.equal(world.started.length, 0);
  assert.match(text(one.dialogs.at(-1).body), /Your browser could not record the confirmation/);
  assert.equal(one.count('check_job_save'), 0);
});

test('a window closed while the receipt is being saved starts nothing and leaves no notice', async () => {
  const world = account(), one = tab(world), go = await one.open();
  world.fail.check_job_save = [save => { one.dialogs.at(-1).close(); return save(); }];
  await go.listeners.click();
  for (let i = 0; i < 6; i++) await turn();
  assert.equal(world.started.length, 0);
  assert.equal(world.jobs.record('coffee').job, null);
  assert.deepEqual(one.local(), []);
});

test('a second tab or device cannot start a check while one is recorded', async () => {
  const world = account(), one = tab(world), two = tab(world);
  const go = await two.open();   // opened before the first check started
  world.clock.now += 5;
  await one.start();
  world.clock.now += 5;
  await go.listeners.click();
  assert.equal(world.started.length, 2, 'only the first tab started runs');
  assert.equal(two.dialogs.at(-1).title, 'Previous AI check');
  assert.deepEqual(two.local()[0].runs, [RUN(1), RUN(2)]);
});

test('two tabs that see the runs finish together import once', async () => {
  const world = account(), one = tab(world);
  await one.start();
  const two = tab(world, {values: new Map(one.values)});
  world.status('SUCCEEDED');
  const states = await Promise.all([one.flows.watch('coffee'), two.flows.watch('coffee')]);
  assert.equal(world.imports.length, 1);
  assert.equal(states.filter(s => s && s.imported).length, 1);
  // The other tab learns that the check is over and shows the saved results.
  const late = (states[0].imported ? two : one);
  const next = states.find(s => !s.imported).gone ? null : await late.flows.watch('coffee');
  assert.ok(next === null || next.gone);
  assert.deepEqual(late.local(), []);
});

test('a tab left open cannot wipe or bring back a check that moved on elsewhere', async () => {
  const world = account(), old = tab(world);
  await old.start();
  world.status('SUCCEEDED');
  await tab(world).flows.watch('coffee');
  world.clock.now += 1000;
  await tab(world).start();
  const recorded = plain(world.jobs.record('coffee').job);
  assert.equal(recorded.runs.length, 2);
  await old.CB.checkJob.clear(old.local()[0]);
  assert.deepEqual(plain(world.jobs.record('coffee').job), recorded);
  assert.equal(old.local()[0].at, recorded.at, 'the old tab now shows the newer check');
});

test('an unknown start outcome and a declined start are shown for review on every device', async () => {
  for (const [error, wanted, state] of [[Object.assign(new Error('declined'), REFUSED_BY_APIFY), /started only part of this check/, 'partial'],
    [new Error('Could not reach Apify.'), /previous start needs review/, 'uncertain']]) {
    const world = account(), one = tab(world);
    world.fail.start = {after: 1, error};
    await one.start();
    assert.equal(world.jobs.record('coffee').job.start_state, state);
    const phone = tab(world);
    world.status('SUCCEEDED');
    assert.match((await phone.flows.watch('coffee')).error, wanted);
    assert.equal(phone.count('import_ai_results'), 0);
    assert.equal(world.started.length, 1, 'the declined start is not repeated');
  }
});

test('a check that was refused before any run leaves no receipt', async () => {
  const world = account(), one = tab(world);
  world.fail.start = {after: 0, error: Object.assign(new Error('declined'), REFUSED_BY_APIFY)};
  await one.start();
  assert.equal(world.jobs.record('coffee').job, null);
  assert.deepEqual(one.local(), []);
});

test('a clear no for any other reason clears the lock, says nothing started and lets the person try again', async () => {
  for (const [status, says] of [[429, /Apify is busy right now, so nothing was started\. Try again in a minute\./], [400, /did not accept this check, so nothing was started/]]) {
    const world = account(), one = tab(world);
    world.fail.start = {after: 0, error: Object.assign(new Error('no'), {status})};
    await one.start();
    assert.equal(world.jobs.record('coffee').job, null, String(status));
    assert.deepEqual(one.local(), []);
    assert.match(text(one.dialogs.at(-1).body), says);
    delete world.fail.start;
    world.clock.now += 1000;
    await tab(world).start();
    assert.equal(world.started.length, 2, 'the next try starts');
  }
});

test('a fault on the side of Apify keeps the lock, because the run may exist', async () => {
  for (const status of [500, 502, 408]) {
    const world = account(), one = tab(world);
    world.fail.start = {after: 0, error: Object.assign(new Error('fault'), {status})};
    await one.start();
    assert.equal(world.jobs.record('coffee').job.start_state, 'uncertain', String(status));
  }
});

test('while a check starts, its country and its AI tools are fixed; while a country is saved, the AI tools are', async () => {
  const world = account(), one = tab(world), locks = [];
  let place = null;
  world.askedFrom = {country: 'de', language: 'de', chosen: true, assistants: 'de'};
  one.CB.checkPlace = {view(options) { place = options; return {node: one.CB.h('div'), ready: true, focus() {}, lock: on => locks.push(on)}; }};
  world.account = {limits: {maxMonthlyUsageUsd: 1}, current: {monthlyUsageUsd: 1}};
  const go = await one.open(), tools = one.dialogs.at(-1).body.children[0];
  place.saving(true);
  assert.equal(tools.disabled, true);
  place.saving(false);
  assert.equal(tools.disabled, false);
  await go.listeners.click();   // the account has no room: nothing starts and everything can be changed again
  assert.deepEqual([locks, tools.disabled, world.started.length], [[true, false], false, 0]);
  world.account = {limits: {maxMonthlyUsageUsd: 100}, current: {monthlyUsageUsd: 1}};
  await go.listeners.click();
  assert.deepEqual([locks, world.started.length], [[true, false, true], 2]);
});

test('a no from Citebase after Apify accepted a run is not taken for a no from Apify', async () => {
  const world = account(), one = tab(world);
  const busy = () => { throw Object.assign(new Error('busy'), {status: 429}); };
  world.fail.check_job_save = [null, busy, busy, busy, busy];
  world.fail.check_job_get = busy;
  await one.start();
  assert.equal(world.started.length, 1);
  assert.doesNotMatch(text(one.dialogs.at(-1).body), /Apify started 1 of|nothing was started/);
  assert.equal(one.local()[0].startState, 'uncertain');
});

test('a note that could not be cleared after a clear no is told to the person', async () => {
  const world = account(), one = tab(world);
  world.fail.start = {after: 0, error: Object.assign(new Error('no'), {status: 429})};
  world.fail.check_job_clear = () => lost();
  await one.start();
  assert.match(text(one.dialogs.at(-1).body), /nothing was started\. Try again in a minute\..*could not clear its note of this start/);
});

test('a check saved somewhere else since this page opened never gets the same name', async () => {
  const world = account(), one = tab(world), go = await one.open();
  world.savedElsewhere = [{snapshot: 'baseline'}, {snapshot: '2026-12-22'}];
  await go.listeners.click();
  assert.equal(world.recordedAtStart.round, '2026-12-22-2');
  const offline = account(), two = tab(offline);
  offline.fail.history = true;
  await two.start();
  assert.equal(offline.recordedAtStart.round, 'baseline', 'without an answer the list of this page counts');
});

test('a full project is told so before anything is planned, and again before anything starts', async () => {
  const many = n => Array.from({length: n}, (_, i) => ({snapshot: 'round-' + i}));
  const world = account(), full = tab(world);
  full.flows.aiCheck('coffee', {snapshots: many(160)});
  for (let i = 0; i < 6; i++) await turn();
  assert.match(text(full.dialogs.at(-1).body), /This project is full\. It holds 160 AI checks.*Nothing was started\. Make a new project/);
  assert.deepEqual([full.calls, full.buttons.has('Start the AI check')], [[], false]);

  const near = tab(account());
  near.flows.aiCheck('coffee', {snapshots: many(150)});
  for (let i = 0; i < 6; i++) await turn();
  assert.match(text(near.dialogs.at(-1).body), /nearly full: 150 of 160 AI checks/);
  assert.ok(near.buttons.get('Start the AI check'));
  assert.equal(tab(account()).flows.room(149), null);

  // Filled by a schedule or another tab while this window was open.
  const later = account(), open = tab(later), go = await open.open();
  later.savedElsewhere = many(160);
  await go.listeners.click();
  assert.match(text(open.dialogs.at(-1).body), /This project is full/);
  assert.deepEqual([later.started, open.count('check_job_save')], [[], 0]);
});

test('a second check is saved on its own, never added to an earlier one', async () => {
  const world = account(), one = tab(world);
  one.flows.aiCheck('coffee', {snapshots: [{snapshot: 'baseline'}, {snapshot: '2026-12'}, {snapshot: '2026-12-22'}]});
  for (let i = 0; i < 6; i++) await turn();
  await one.buttons.get('Start the AI check').listeners.click();
  assert.deepEqual([world.recordedAtStart.round, world.recordedAtStart.append], ['2026-12-22-2', false]);
});

test('a start that is still being recorded shows as progress elsewhere, and as a notice when it was abandoned', async () => {
  const world = account(), one = tab(world), go = await one.open();
  let release;
  const post = one.CB.apify;
  one.CB.apify = async (...args) => { if (args[0] === 'POST') await new Promise(resolve => { release = resolve; }); return post(...args); };
  go.listeners.click();
  for (let i = 0; i < 6; i++) await turn();
  const phone = tab(world);
  assert.equal((await phone.flows.watch('coffee')).error, undefined);
  world.clock.now += 121000;
  assert.match((await phone.flows.watch('coffee')).error, /previous start needs review/);
  release();
});

test('when a step cannot be recorded, no further run starts', async () => {
  const world = account(), one = tab(world);
  world.fail.check_job_save = [null, () => lost(), () => lost(), () => lost()];
  world.fail.check_job_get = () => lost();
  await one.start();
  assert.equal(world.started.length, 1);
  assert.match(text(one.dialogs.at(-1).body), /Start interrupted.*aBcD1234efGh56781/);
  assert.equal(one.local()[0].startState, 'uncertain');
  // The account copy catches up on the next visit from this tab.
  world.fail = {};
  assert.match((await one.flows.watch('coffee')).error, /previous start needs review/);
  assert.deepEqual(world.jobs.record('coffee').job.runs, [RUN(1)]);
  assert.equal(world.jobs.record('coffee').job.start_state, 'uncertain');
});

test('another sign-in in the same tab never sees, imports or clears the first account’s check', async () => {
  const world = account(), one = tab(world);
  await one.start();
  world.status('SUCCEEDED');
  const watching = one.flows.watch('coffee');
  one.switchAccount('someone-else');
  assert.equal(await watching, null);
  assert.equal(world.imports.length, 0);
  assert.ok(world.jobs.record('coffee').job);
});

test('a failed read is reported, not taken for "no check"', async () => {
  const world = account(), one = tab(world);
  world.fail.check_job_get = () => lost();
  await assert.rejects(one.flows.watch('coffee'), /Could not reach Citebase/);
  world.fail.check_job_get = () => { throw refusal("Set 'operation' to one of: project_focus."); };
  assert.equal(await one.flows.watch('coffee'), null, 'a service one version behind has no receipts');
});

test('the sample and a history-only service never ask for a receipt', async () => {
  for (const options of [{demo: true}, {work: false}]) {
    const one = tab(account(), options);
    assert.equal(await one.flows.watch('coffee'), null);
    assert.equal(one.calls.length, 0);
  }
});

test('a check started before receipts were saved is still finished', async () => {
  const world = account(), values = new Map();
  world.runs.set(RUN(1), {status: 'SUCCEEDED', defaultDatasetId: 'dataset1'});
  values.set('cb.pending', JSON.stringify([{project: 'coffee', round: 'baseline', append: false, runs: [RUN(1)], at: '2026-12-22T08:00:00.000Z'}]));
  assert.ok((await tab(world, {values}).flows.watch('coffee')).imported);
  assert.equal(world.imports.length, 1);
});

/* ---------- the AI check window ---------- */
const MONEY = /charge|cost|price|\bfee|paid|spend|bill|credit|usage|budget|allowance|\$/i;
const seen = el => [el.textContent, (el.attrs && (el.attrs['aria-label'] || el.attrs.title)) || '', ...(el.children || []).map(seen)].join(' ');
const nodes = el => [el, ...(el.children || []).flatMap(nodes)];
const QUOTE = [{name: 'Assistants', actor: 'owner/check', times: 1, max_cost_per_run_usd: 1,
  input: {platforms: ['chatgpt', 'perplexity'], customQueries: ['best payroll tool', 'payroll for startups']}},
{name: 'Google AI Overviews', actor: 'owner/google', times: 2, max_cost_per_run_usd: 0.5, input: {queries: ['best payroll tool']}}];

test('the window lists the questions, the answers it collects and one start button, without a word about charges', async () => {
  const world = Object.assign(account(), {quote: QUOTE}), one = tab(world), go = await one.open();
  const dialog = one.dialogs[0], words = seen(dialog.body);
  assert.match(words, /Up to 6 answers from 3 AI tools/);
  assert.match(words, /2 questions/);
  assert.deepEqual(nodes(dialog.body).filter(n => n.tag === 'li').map(n => n.textContent), ['best payroll tool', 'payroll for startups']);
  assert.doesNotMatch(words + seen(dialog.foot), MONEY);
  assert.deepEqual(dialog.foot.children.map(n => n.textContent), ['About this check', 'Cancel', 'Start the AI check']);
  const about = dialog.foot.children[0].attrs;
  assert.deepEqual([about.href, about.target, about.rel], ['../glossary/#checks', '_blank', 'noopener noreferrer']);
  await go.listeners.click();
  assert.equal(world.started.length, 3);
});

test('every run starts with its own cap', async () => {
  const world = Object.assign(account(), {quote: QUOTE}), one = tab(world), urls = [], send = one.CB.apify;
  one.CB.apify = (method, url, body) => { if (method === 'POST') urls.push(url); return send(method, url, body); };
  await one.start();
  assert.deepEqual(urls, ['acts/owner~check/runs?maxTotalChargeUsd=1', 'acts/owner~google/runs?maxTotalChargeUsd=0.5', 'acts/owner~google/runs?maxTotalChargeUsd=0.5']);
});

test('a check with a run that has no cap offers no start at all', async () => {
  for (const cap of [undefined, null, 0, NaN]) {
    const world = Object.assign(account(), {quote: [QUOTE[0], {...QUOTE[1], max_cost_per_run_usd: cap}]}), one = tab(world);
    assert.equal(await one.open(), undefined);
    assert.match(seen(one.dialogs[0].body), /Apify did not start this check\. Open your Apify account to see why\.\s+Nothing was started\.\s+Open Apify/);
    assert.deepEqual(world.started, []);
  }
});

test('without room in the account nothing starts, nothing is recorded, and one plain sentence says so', async () => {
  const world = Object.assign(account(), {quote: QUOTE}), one = tab(world), go = await one.open();
  world.account = {limits: {maxMonthlyUsageUsd: 5}, current: {monthlyUsageUsd: 4}};   // it changed while the window was open
  await go.listeners.click();
  const dialog = one.dialogs[0];
  assert.match(seen(dialog.body), /Your Apify account has room for a smaller check only\.\s+Untick some AI tools to make it smaller\.\s+Nothing was started\./);
  assert.doesNotMatch(seen(dialog.body) + seen(dialog.foot), MONEY);
  const link = nodes(dialog.body).find(n => n.textContent === 'Open Apify').attrs;
  assert.deepEqual([link.href, link.target, link.rel], ['https://console.apify.com/billing', '_blank', 'noopener noreferrer']);
  assert.deepEqual(world.started, []);
  assert.equal(one.count('check_job_save'), 0);
  // With room again the same button works.
  world.account = {limits: {maxMonthlyUsageUsd: 50}, current: {monthlyUsageUsd: 4}};
  await go.listeners.click();
  assert.equal(world.started.length, 3);
});

test('a check that stops halfway says how many runs started', async () => {
  const world = account(), one = tab(world);
  world.fail.start = {after: 1, error: Object.assign(new Error('declined'), REFUSED_BY_APIFY)};
  await one.start();
  const words = seen(one.dialogs[0].body);
  assert.match(words, /Apify started 1 of 2 runs, then stopped\. Open your Apify account to see why\.\s+Nothing else will start\./);
  assert.match(words, /See the started runs in Activity/);
  assert.doesNotMatch(words, MONEY);
});

test('only the newest plan can start a check', async () => {
  const world = account(), one = tab(world), old = await one.open();
  const boxes = nodes(one.dialogs[0].body).find(n => n.tag === 'fieldset');
  boxes.listeners.change();                       // a tick changed: the old button is gone and does nothing
  assert.deepEqual(one.dialogs[0].foot.children.map(n => n.textContent), ['About this check', 'Cancel']);
  await old.listeners.click();
  assert.deepEqual(world.started, []);
  assert.equal(one.count('check_job_save'), 0);
});

const LARGE = /Your Apify account has room for a smaller check only\./;
test('a check that does not fit says so before the press, says how to make it fit, and the note goes once it fits', async () => {
  const world = Object.assign(account(), {quote: QUOTE}), one = tab(world);
  world.account = {limits: {maxMonthlyUsageUsd: 5}, current: {monthlyUsageUsd: 3.5}};   // 1.5 left, the three tools may need 2
  const go = await one.open(), body = one.dialogs[0].body;
  assert.match(seen(body), LARGE);
  assert.match(seen(body), /Untick some AI tools to make it smaller\./);
  assert.doesNotMatch(seen(body), /Nothing was started|Apify did not start/, 'nobody pressed anything yet');
  assert.doesNotMatch(seen(body), MONEY);
  await go.listeners.click();
  assert.equal(seen(body).match(new RegExp(LARGE, 'g')).length, 1, 'the note is not shown twice');
  assert.match(seen(body), /Nothing was started\./);
  assert.deepEqual(world.started, []);
  // Google AI Overviews is unticked: the smaller plan fits and starts.
  world.quote = [QUOTE[0]];
  const tools = nodes(body).find(n => n.tag === 'fieldset');
  nodes(tools).filter(n => n.tag === 'input').forEach(n => { n.checked = n.attrs.value !== 'google-aio'; });
  tools.listeners.change();
  assert.doesNotMatch(seen(body), LARGE, 'the note about the old plan goes at once');
  await new Promise(resolve => setTimeout(resolve, 500));
  for (let i = 0; i < 6; i++) await turn();
  assert.doesNotMatch(seen(body), LARGE);
  await one.buttons.get('Start the AI check').listeners.click();
  assert.equal(world.started.length, 1);
});

test('an account with nothing left says that, without advice that cannot help', async () => {
  for (const limits of [{limits: {maxMonthlyUsageUsd: 5}, current: {monthlyUsageUsd: 5}}, {limits: {maxMonthlyUsageUsd: 0}, current: {}}]) {
    const world = Object.assign(account(), {quote: QUOTE, account: limits}), one = tab(world), go = await one.open(), body = one.dialogs[0].body;
    for (const press of [false, true]) {
      if (press) await go.listeners.click();
      assert.match(seen(body), /Your Apify account has no room for another check this month\./);
      assert.doesNotMatch(seen(body), /Untick|larger than/);
      assert.doesNotMatch(seen(body), MONEY);
    }
    assert.deepEqual(world.started, []);
  }
});

test('one AI tool that does not fit is not told to untick more, and a limit that cannot be read says nothing', async () => {
  const world = Object.assign(account(), {quote: [{...QUOTE[0], input: {...QUOTE[0].input, platforms: ['chatgpt']}}]}), one = tab(world);
  world.account = {limits: {maxMonthlyUsageUsd: 5}, current: {monthlyUsageUsd: 4.9}};
  await one.open();
  assert.match(seen(one.dialogs[0].body), LARGE);
  assert.doesNotMatch(seen(one.dialogs[0].body), /Untick/);
  const other = Object.assign(account('other'), {quote: QUOTE, account: {}}), two = tab(other);
  await two.open();
  assert.doesNotMatch(seen(two.dialogs[0].body), LARGE);
});

test('each question can be asked three times: once stays the default, and the check, its limit and its runs follow the choice', async () => {
  // As the service plans it: the assistants run as often as asked, Google once.
  const quote = args => [{...QUOTE[0], times: args.repeats || 1}, {...QUOTE[1], times: 1}];
  const world = Object.assign(account(), {quote}), one = tab(world);
  world.account = {limits: {maxMonthlyUsageUsd: 5}, current: {monthlyUsageUsd: 2}};   // 3 left: once needs 1.5, three times 3.5
  await one.open();
  const body = one.dialogs[0].body, radios = nodes(body).filter(n => n.attrs && n.attrs.type === 'radio');
  assert.deepEqual(radios.map(n => [n.attrs.value, !!n.attrs.checked]), [['1', true], ['3', false]]);
  assert.deepEqual(world.asked, [{pack: 'ai_check_pilot', project: 'coffee'}], 'nothing about repeats is asked for a usual check');
  assert.match(seen(body), /Up to 5 answers from 3 AI tools/);
  assert.match(seen(body), /Asking 3 times gives a steadier number and makes the check up to 3 times as big\./);
  const pick = async n => {
    nodes(body).filter(x => x.tag === 'input' && x.attrs.type === 'checkbox').forEach(x => { x.checked = true; });
    const radio = radios[n]; radio.checked = true; radio.attrs.onchange.call(radio);
    assert.deepEqual(one.dialogs[0].foot.children.map(x => x.textContent), ['About this check', 'Cancel'], 'the old plan cannot be started');
    await new Promise(resolve => setTimeout(resolve, 500));
    for (let i = 0; i < 6; i++) await turn();
  };
  await pick(1);
  assert.equal(world.asked.at(-1).repeats, 3);
  assert.match(seen(body), /Up to 13 answers from 3 AI tools/);
  assert.match(seen(body), /Each question is asked 3 times\. Google is asked once, because it gives one answer per search\./);
  assert.match(seen(body), LARGE, 'the room check counts all runs');
  assert.match(seen(body), /Ask each question once to make it smaller\./);
  await one.buttons.get('Start the AI check').listeners.click();
  assert.deepEqual(world.started, []);
  world.account = {limits: {maxMonthlyUsageUsd: 50}, current: {monthlyUsageUsd: 2}};
  await pick(0);
  assert.equal('repeats' in world.asked.at(-1), false);
  await pick(1);
  await one.buttons.get('Start the AI check').listeners.click();
  assert.equal(world.started.length, 4);
  assert.equal(world.recordedAtStart.runs.length, 0, 'the receipt was saved before the first run');
});

test('a check of more runs than one receipt can hold starts nothing and says how to make it smaller', async () => {
  const world = Object.assign(account(), {quote: args => [{...QUOTE[0], times: 7 * (args.repeats || 1)}]}), one = tab(world);
  await one.open();
  const radio = nodes(one.dialogs[0].body).filter(n => n.attrs && n.attrs.type === 'radio')[1];
  nodes(one.dialogs[0].body).filter(x => x.tag === 'input' && x.attrs.type === 'checkbox').forEach(x => { x.checked = true; });
  radio.checked = true; radio.attrs.onchange.call(radio);
  await new Promise(resolve => setTimeout(resolve, 500));
  for (let i = 0; i < 6; i++) await turn();
  // Told at once, not after the press: there is no button to start it with.
  assert.ok(!nodes(one.dialogs[0].foot).some(n => n.textContent === 'Start the AI check'));
  assert.match(seen(one.dialogs[0].body), /This check is too large to start here\. Ask each question once to make it smaller\./);
  assert.deepEqual(world.started, []);
});

/* ---------- stopping ---------- */
const setRun = (world, n, status) => { world.runs.get(RUN(n)).status = status; };
test('stopping ends only the runs of this check that still go, and keeps and saves every answer that came back', async () => {
  const world = account(), one = tab(world);
  await one.start();
  world.runs.set('someOtherRun00001', {id: 'someOtherRun00001', status: 'RUNNING', defaultDatasetId: 'other'});
  setRun(world, 1, 'SUCCEEDED');
  const phone = tab(world), going = await phone.flows.watch('coffee');   // any device may stop it
  assert.equal(phone.CB.checkJob.canStop(going), true);
  await phone.CB.checkJob.stop(going.job);
  assert.deepEqual(world.aborted, [RUN(2)]);
  const waiting = await phone.flows.watch('coffee');
  assert.deepEqual([waiting.stopping, waiting.imported, phone.CB.checkJob.canStop(waiting)], [true, undefined, false]);
  await phone.CB.checkJob.stop(going.job);
  assert.deepEqual(world.aborted, [RUN(2)], 'a second press asks nothing more');
  setRun(world, 2, 'ABORTED');
  const done = await phone.flows.watch('coffee');
  assert.deepEqual([!!done.imported, done.stopped, done.error], [true, true, undefined]);
  assert.deepEqual(world.imports.map(i => i.dataset_ids), [['dataset' + RUN(1), 'dataset' + RUN(2)]]);
  assert.equal(world.jobs.record('coffee').job, null);
  assert.equal(world.started.length, 2);
  await one.CB.checkJob.stop(going.job);   // the first tab still shows the old notice
  assert.deepEqual(world.aborted, [RUN(2)]);
});

test('a check stopped before any answer saves nothing and says so, and the project is free for a new one', async () => {
  for (const words of ['Those datasets are empty. The runs may still be going.', 'None of the 3 items could be imported: 3 had no answer.']) {
    const world = account(), one = tab(world);
    await one.start();
    await one.CB.checkJob.stop((await one.flows.watch('coffee')).job);
    world.status('ABORTED');
    world.fail.import = () => { throw refusal(words); };
    const done = await one.flows.watch('coffee');
    assert.deepEqual([done.nothing, done.imported, done.error], [true, undefined, undefined]);
    assert.equal(world.jobs.record('coffee').job, null);
  }
  // A finished run without a usable answer is another matter: a person looks at it.
  const world = account(), one = tab(world);
  await one.start();
  setRun(world, 1, 'SUCCEEDED'); setRun(world, 2, 'ABORTED');
  world.fail.import = () => { throw refusal('None of the 3 items could be imported: 3 had no answer.'); };
  assert.match((await one.flows.watch('coffee')).error, /Review the saved AI check/);
});

test('a stop that Apify did not take says so and can be tried again; a run that ended by itself is no failure', async () => {
  const world = account(), one = tab(world);
  await one.start();
  const job = (await one.flows.watch('coffee')).job;
  world.fail.abort = () => lost;
  await assert.rejects(one.CB.checkJob.stop(job), /Apify did not stop this check, so it goes on\. Try again\./);
  world.fail.abort = id => id === RUN(2) ? lost : null;
  await assert.rejects(one.CB.checkJob.stop(job), /Apify stopped 1 of 2 parts\. The rest goes on\. Try again\./);
  world.aborted = [];
  world.fail.abort = id => () => { world.runs.get(id).status = 'SUCCEEDED'; throw new Error('Run is finished'); };
  await one.CB.checkJob.stop(job);
  assert.deepEqual(world.aborted, [RUN(2)]);
});

test('a check that is still starting, is being saved, or belongs to another sign-in is never stopped from here', async () => {
  const world = account(), one = tab(world);
  await one.start();
  const status = await one.flows.watch('coffee'), J = one.CB.checkJob;
  for (const step of [{startState: 'starting'}, {importState: 'submitted'}]) assert.equal(J.canStop({...status, job: {...status.job, ...step}}), false);
  assert.equal(J.canStop({...status, runs: []}), false);
  world.jobs.record('coffee').job.import_state = 'submitted';
  await tab(world).CB.checkJob.stop(status.job);
  assert.equal(world.aborted, undefined);
  const read = one.CB.apify;
  one.CB.apify = async (...a) => { const reply = await read(...a); one.switchAccount('someone else'); return reply; };
  await assert.rejects(J.stop(status.job), /signed out/);
  assert.equal(world.aborted, undefined);
});
