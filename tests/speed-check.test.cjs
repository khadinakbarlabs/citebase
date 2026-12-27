'use strict';
// "Check page speed" is a normal button (site/app/speed-check.js): the window shows the pages, one yes starts one run,
// the card follows it and saves the result. Nothing to copy, no number to paste.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const dom = require('./browser/_dom.cjs');
const {settle} = dom;
const byText = (root, label) => dom.all(root).find(n => ['button', 'a'].includes(n.tag) && n.textContent === label);

const file = name => fs.readFileSync(path.join(__dirname, '../site/app', name), 'utf8');
const PAGES = ['https://acme.example/', 'https://acme.example/pricing'];
const JOB = {actor: 'khadinakbar/google-pagespeed-insights', maxTotalChargeUsd: 0.02,
  input: {urls: PAGES, strategies: ['mobile'], categories: ['performance', 'seo'], maxAudits: 2, compareWithPreviousRun: true, runsPerUrl: 1}};
const RUN = 'speedRun000000001';

// Like the browser's own: the kept names are its keys.
const storage = values => new Proxy({getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k)},
  {ownKeys: () => [...values.keys()], getOwnPropertyDescriptor: () => ({enumerable: true, configurable: true})});
// One Apify account and one browser (its storage survives a reload). world.* changes what happens next.
function world(extra = {}) {
  return {values: new Map(), runs: [], posts: [], reads: [], imports: [], plan: {jobs: [JOB], pages: PAGES}, room: {limits: {maxMonthlyUsageUsd: 100}, current: {monthlyUsageUsd: 1}}, ...extra};
}
function open(w) {
  const timers = [], windows = [], toasts = [];
  let session = 1, reloads = 0;
  const CB = {h: dom.h, clear: dom.clear, demo: w.demo, sessionId: () => session, toast: text => toasts.push(text), refresh() {},
    plainText: String, plainMessage: String,
    async work(project, operation, data) {
      if (operation === 'speed_plan') { w.reads.push('plan'); return w.plan; }
      assert.equal(operation, 'speed_import');
      if (w.importFails) { const e = w.importFails; w.importFails = null; throw e; }
      w.imports.push(data.run_id);
      return {imported: 2};
    },
    async apify(method, url, body) {
      w.reads.push(method + ' ' + url.split('?')[0]);
      if (url === 'users/me') return {id: 'account'};
      if (url === 'users/me/limits') return w.room;
      if (method === 'POST') {
        w.posts.push({url, body});
        const run = {id: RUN, status: 'RUNNING', startedAt: new Date().toISOString(), defaultKeyValueStoreId: 'store', input: body};
        if (w.refuse) throw Object.assign(new Error('no'), w.refuse);
        if (!w.neverArrived) w.runs.unshift(run);
        if (w.lost) throw new Error('Connection lost');
        return run;
      }
      if (url.startsWith('acts/')) return {items: w.runs};
      if (url.startsWith('key-value-stores/')) return w.runs.find(r => url.includes(r.defaultKeyValueStoreId)).input;
      return w.runs.find(r => url.endsWith(r.id));
    }};
  CB.flows = {aboutLink: () => dom.h('a', {text: 'About this check'}), dialog: (...a) => { const d = dom.standInWindow(...a); windows.push(d); return d; },
    sampleOnly: () => { if (w.demo) CB.toast('Sign in with Apify to save your own project or run a check.'); return !!w.demo; }};
  const locks = new Map();
  const navigator = {locks: {request: (key, run) => { const next = (locks.get(key) || Promise.resolve()).catch(() => {}).then(run); locks.set(key, next); return next; }}};
  const context = {window: {CB, addEventListener() {}}, TextEncoder, URL, crypto: {subtle: {digest: async (_, data) => createHash('sha256').update(data).digest()}},
    localStorage: storage(w.values), navigator,
    setTimeout: run => timers.push(run), clearTimeout() {},
    Date: class extends Date { static now() { return Date.now() + (w.later || 0); } }};
  context.window.localStorage = context.localStorage;
  for (const name of ['session.js', 'usage.js', 'parts.js', 'speed-check.js']) vm.runInNewContext(file(name), context);
  const card = dom.h('div', {});
  const node = CB.speedCheck('acme', () => { reloads++; });
  card.appendChild(node); node.isConnected = true;
  return {CB, card, windows, toasts, get reloads() { return reloads; }, signOut() { session++; },
    async press(label = 'Check page speed') { await byText(card, label).fire('click'); await settle(); return windows.at(-1); },
    async start() { const go = byText(windows.at(-1).foot, 'Start the speed check'); await Promise.all([go.fire('click'), go.fire('click')]); await settle(); },
    async tick() { timers.splice(0).forEach(run => run()); await settle(); await settle(); }};
}

test('looking at the card asks nobody anything', async () => {
  const w = world(), page = open(w);
  await settle();
  assert.deepEqual(w.reads, []);
  assert.ok(byText(page.card, 'Check page speed'));
});

test('the window shows the pages; one yes starts one run with the planned limit, follows it and saves the result', async () => {
  const w = world(), page = open(w);
  const win = await page.press();
  const words = win.body.textContent + win.foot.textContent + page.card.textContent;
  for (const want of ['2 pages', 'acme.example/pricing', 'phone']) assert.ok(words.includes(want), want);
  assert.doesNotMatch(words, /charge|cost|paid|spend|bill|usage|\$|assistant|copy|run ID/i);
  assert.equal(w.posts.length, 0);
  await page.start();
  assert.equal(w.posts.length, 1);
  assert.equal(w.posts[0].url, 'acts/khadinakbar~google-pagespeed-insights/runs?maxTotalChargeUsd=0.02');
  assert.deepEqual(w.posts[0].body, JOB.input);
  assert.equal(win.closed, true);
  assert.match(page.card.textContent, /You can leave this page/);
  await page.tick();
  assert.deepEqual(w.imports, []);
  w.runs[0].status = 'SUCCEEDED';
  await page.tick();
  assert.deepEqual(w.imports, [RUN]);
  assert.equal(page.reloads, 1);
  assert.deepEqual(page.toasts, ['Saved the speed of 2 pages.']);
});

test('a new visit while the check runs goes on with it, and a finished one can be repeated', async () => {
  const w = world(), first = open(w);
  await first.press(); await first.start();
  const again = open(w);
  await settle(); await settle();
  assert.match(again.card.textContent, /Google is testing/);
  assert.equal(byText(again.card, 'Check page speed'), undefined);
  w.runs[0].status = 'SUCCEEDED';
  await again.tick();
  assert.deepEqual(w.imports, [RUN]);
  const later = open(w);
  await settle(); await settle();
  assert.ok(byText(later.card, 'Check page speed'));
});

test('a lost answer never starts a second run: the running one is found and followed', async () => {
  const w = world({lost: true}), page = open(w);
  await page.press(); await page.start();
  await settle(); await settle();
  assert.equal(w.posts.length, 1);
  assert.match(page.card.textContent, /Google is testing/);
  w.runs[0].status = 'SUCCEEDED';
  await page.tick();
  assert.deepEqual(w.imports, [RUN]);
});

test('a lost start that never arrived is said, and can be tried again', async () => {
  const w = world({lost: true, neverArrived: true}), page = open(w);
  await page.press(); await page.start();
  await settle(); await settle();
  assert.match(page.card.textContent, /Looking whether/);   // Apify may still be busy with it
  assert.equal(byText(page.card, 'Check page speed'), undefined);
  w.later = 61000;
  await page.tick();
  assert.match(page.card.textContent, /did not start/);
  assert.ok(byText(page.card, 'Check page speed'));
});

test('a check of the same pages that already runs is followed, not started again', async () => {
  const w = world(), other = open(w);
  await other.press(); await other.start();
  w.values.clear();                       // another device
  const phone = open(w);
  await phone.press(); await phone.start();
  assert.equal(w.posts.length, 1);
  assert.match(phone.card.textContent, /Google is testing/);
});

test('a refusal and an account without room start nothing and say so in the window', async () => {
  for (const change of [{refuse: {status: 402, raw: 'x'}}, {room: {limits: {maxMonthlyUsageUsd: 1}, current: {monthlyUsageUsd: 1}}}]) {
    const w = world(change), page = open(w);
    const win = await page.press();
    await page.start();
    assert.match(win.body.textContent, /Nothing was started/);
    assert.ok(byText(page.card, 'Check page speed'));
    assert.deepEqual(w.runs, []);
  }
});

test('a failed run, a save that fails and a project without pages each say what to do', async () => {
  const w = world(), page = open(w);
  await page.press(); await page.start();
  w.runs[0].status = 'FAILED';
  await page.tick();
  assert.match(page.card.textContent, /did not finish/);
  assert.ok(byText(page.card, 'Check page speed'));

  const slow = world({importFails: new Error('Could not reach Citebase.')}), two = open(slow);
  await two.press(); await two.start();
  slow.runs[0].status = 'SUCCEEDED';
  await two.tick();
  assert.match(two.card.textContent, /Could not reach Citebase/);
  await two.press('Try again');
  assert.deepEqual(slow.imports, [RUN]);

  const none = open(world({plan: {jobs: [], pages: []}}));
  assert.match((await none.press()).body.textContent, /Check your website first/);
});

test('a job that is not the planned speed check is never started, and the sample starts nothing', async () => {
  for (const job of [{...JOB, actor: 'someone/else'}, {...JOB, maxTotalChargeUsd: 0}, {...JOB, input: {...JOB.input, urls: []}}]) {
    const w = world({plan: {jobs: [job], pages: PAGES}}), win = await open(w).press();
    assert.equal(byText(win.foot, 'Start the speed check'), undefined);
    assert.match(win.body.textContent, /cannot start right now/);
  }
  const w = world({demo: true}), page = open(w);
  await page.press();
  assert.equal(page.windows.length, 0);
  assert.equal(page.toasts.length, 1);
});
