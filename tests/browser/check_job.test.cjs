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
  world.status = value => { for (const run of world.runs.values()) run.status = value; };
  return world;
}

// One browser tab with its own tab storage. `values` passes a duplicated or reloaded tab's storage on.
function tab(world, {values = new Map(), storageFails = false, demo = false, work = true} = {}) {
  const calls = [], buttons = new Map(), dialogs = [];
  let session = world.name + '-session';
  const node = (tag, attrs = {}, ...children) => {
    const el = {tag, attrs: attrs || {}, textContent: (attrs && attrs.text) || '', children: children.flat(Infinity).filter(Boolean), disabled: false,
      listeners: {}, classList: {add() {}, remove() {}}, append(...more) { this.children.push(...more); }, appendChild(child) { this.children.push(child); return child; },
      addEventListener(type, handler) { this.listeners[type] = handler; }, setAttribute() {}, focus() {}, isConnected: true};
    if (tag === 'button') buttons.set(el.textContent, el);
    return el;
  };
  const CB = {
    demo, hasProjectWork: work, ENGINES: [['chatgpt', 'ChatGPT']], sessionId: () => session, refreshed: 0, toasts: [],
    h: node, clear(el) { el.children = []; el.textContent = ''; return el; }, toast(text) { CB.toasts.push(text); }, refresh() { CB.refreshed++; },
    money: {line: () => 'This will cost up to the limit.'}, roundName: r => r.snapshot,
    usage: {guard: () => ({node: node('div'), bind() {}, verify: async () => {}}), usd: String, errorDetails: e => e.billing ? node('p') : null},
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
      if (name === 'quote_cost') return {ready_runs: world.quote || [{name: 'ChatGPT', actor: 'owner/check', times: 2, max_cost_per_run_usd: 1, input: {}}]};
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
    async apify(method, url) {
      calls.push(method + ' ' + url.split('?')[0]);
      await turn();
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
    async open() { flows.aiCheck('coffee', {snapshots: []}); for (let i = 0; i < 6; i++) await turn(); return buttons.get('Yes, start the paid check'); },
    async start() { const go = await this.open(); await go.listeners.click(); }};
}
const text = el => [el.textContent, ...(el.children || []).map(text)].join(' ');

test('the receipt is saved in the account before the first paid start and after every accepted run', async () => {
  const world = account(), first = tab(world);
  await first.start();
  assert.deepEqual(world.recordedAtStart, {at: '2026-12-22T09:00:00.000Z', round: 'baseline', append: false, runs: [], start_state: 'starting', import_state: null});
  assert.deepEqual(first.calls.slice(1), ['check_job_save', 'POST acts/owner~check/runs', 'check_job_save', 'POST acts/owner~check/runs', 'check_job_save']);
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
  for (const [error, wanted, state] of [[Object.assign(new Error('declined'), {billing: true}), /declined part of the check for billing/, 'partial'],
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
  world.fail.start = {after: 0, error: Object.assign(new Error('declined'), {billing: true})};
  await one.start();
  assert.equal(world.jobs.record('coffee').job, null);
  assert.deepEqual(one.local(), []);
});

test('a start that is still being recorded shows as progress elsewhere, and as a notice when it was abandoned', async () => {
  const world = account(), one = tab(world), go = await one.open();
  let release;
  const post = one.CB.apify;
  one.CB.apify = async (...args) => { await new Promise(resolve => { release = resolve; }); return post(...args); };
  go.listeners.click();
  for (let i = 0; i < 6; i++) await turn();
  const phone = tab(world);
  assert.equal((await phone.flows.watch('coffee')).error, undefined);
  world.clock.now += 121000;
  assert.match((await phone.flows.watch('coffee')).error, /previous start needs review/);
  release();
});

test('when a step cannot be recorded, no further paid run starts', async () => {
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
