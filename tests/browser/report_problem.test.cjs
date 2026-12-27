'use strict';
// The page's side of counting errors (site/app/report-problem.js): four fixed words go out, and nothing the person did or typed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const APP = join(__dirname, '../../site/app');
const {KINDS, PAGES, BROWSERS} = require('../../site/api/_lib/problem-count');
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

function page({hash = '#/p/acme-payroll/google/traffic?record=7', agent = SAFARI, demo = false, session = true, down = false, CB = {}} = {}) {
  const sent = [], heard = {}, state = {down, now: 1000000};
  const context = {window: null, location: {hash, origin: 'https://citebase.example'}, navigator: {userAgent: agent}, Date: {now: () => state.now}, setTimeout,
    document: {currentScript: {src: 'https://citebase.example/app/bundle.0123456789ab.js'}},
    fetch: async (url, init) => { if (state.down) throw TypeError('Failed to fetch'); sent.push({url, init, body: JSON.parse(init.body)}); return {ok: true}; }};
  context.window = {CB: Object.assign(CB, {demo, cfg: {oauth: {session}}}), addEventListener: (type, fn) => { heard[type] = fn; }};
  runInNewContext(readFileSync(join(APP, 'nav-map.js'), 'utf8'), context);
  runInNewContext(readFileSync(join(APP, 'report-problem.js'), 'utf8'), context);
  return {CB: context.window.CB, sent, heard, state, context};
}

test('a report holds the kind, the page, the version and the browser family, and nothing from the address or the detail', async () => {
  const p = page();
  p.CB.report('server', 'acme-payroll could not be read by me@acme.example');
  await settle();
  assert.deepEqual(p.sent.map(s => s.body), [{kind: 'server', page: 'traffic', version: '0123456789ab', browser: 'safari'}]);
  assert.equal(p.sent[0].url, '/api/problem/');
  assert.equal(p.sent[0].init.keepalive, true);
  assert.equal(p.sent[0].init.credentials, 'omit', 'the sign-in cookie does not travel with it');
  assert.ok(!JSON.stringify(p.sent).includes('acme'));
});

test('every address gives one of the page names the server knows', async () => {
  for (const [hash, name] of [['', 'projects'], ['#/', 'projects'], ['#/new', 'new'], ['#/p/acme-payroll', 'home'], ['#/p/acme-payroll/google', 'search'], ['#/p/acme-payroll/overview', 'home'],
    ['#/p/acme-payroll/settings/connections?card=bing', 'connections'], ['#/inbox', 'inbox'], ['#/activity', 'activity'], ['#/acme-payroll', 'other'], ['#/constructor', 'other']]) {
    const p = page({hash});
    p.CB.report('server');
    await settle();
    assert.equal(p.sent[0].body.page, name, hash);
    assert.ok(PAGES.includes(name), name);
  }
});

test('the browser family is one of a few words', async () => {
  const chrome = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
  for (const [agent, name] of [[SAFARI, 'safari'], [chrome, 'chrome'], [chrome + ' Edg/143.0', 'edge'], ['Mozilla/5.0 Gecko/20100101 Firefox/146.0', 'firefox'], ['curl/8', 'other']]) {
    const p = page({agent});
    p.CB.report('server');
    await settle();
    assert.equal(p.sent[0].body.browser, name);
    assert.ok(BROWSERS.includes(name));
  }
});

test('an unknown kind counts as other; the same trouble twice in a row counts once; twenty a minute is the most', async () => {
  const p = page();
  p.CB.report('something new'); p.CB.report('server'); p.CB.report('server');
  await settle();
  assert.deepEqual(p.sent.map(s => s.body.kind), ['other', 'server']);
  for (let i = 0; i < 60; i++) { p.state.now += 400; p.context.location.hash = '#/p/x/' + (i % 2 ? 'home' : 'reports'); p.CB.report(i % 3 ? 'slow' : 'busy'); }
  await settle();
  assert.equal(p.sent.length, 20);
});

test('no sample and no page without our own server sends anything, and nothing here can break the page', async () => {
  for (const o of [{demo: true}, {session: false}]) { const p = page(o); p.CB.report('server'); await settle(); assert.equal(p.sent.length, 0); }
  const p = page();
  p.context.location = null;
  assert.doesNotThrow(() => p.CB.report('server'));
  p.CB.report();
});

test('with the line down it is told once the line is back, once', async () => {
  const p = page({down: true});
  p.CB.report('offline');
  await settle();
  p.state.down = false;
  p.heard.online(); p.heard.online();
  await settle();
  assert.deepEqual(p.sent.map(s => s.body.kind), ['offline']);
});

test('a fault in our own script is counted; one of an add-on or of a browser quirk is not', async () => {
  const p = page();
  p.heard.error({filename: 'chrome-extension://abc/x.js', message: 'x'});
  p.heard.error({filename: '', message: 'Script error.'});
  p.heard.error({filename: 'https://citebase.example/app/bundle.js', message: 'ResizeObserver loop limit exceeded'});
  p.heard.unhandledrejection({reason: {stack: 'at chrome-extension://abc/x.js'}});
  await settle();
  assert.equal(p.sent.length, 0);
  p.heard.error({filename: 'https://citebase.example/app/bundle.js', message: 'x is undefined'});
  p.state.now += 10000;
  p.heard.unhandledrejection({reason: {stack: 'TypeError: secret\n at https://citebase.example/app/bundle.js:1'}});
  await settle();
  assert.deepEqual(p.sent.map(s => s.body.kind), ['script', 'script']);
});

test('the page that shows an error counts it by its kind', async () => {
  const shown = [];
  const p = page({CB: {explainError: () => ({kind: 'slow'}), errorView: (e, retry) => { shown.push([e, retry]); return 'view'; }, readTrouble: () => ({kind: 'busy', text: 't'})}});
  assert.equal(p.CB.errorView('e', 'again'), 'view');
  assert.deepEqual({...p.CB.readTrouble('e', 'w')}, {kind: 'busy', text: 't'});
  assert.deepEqual(shown, [['e', 'again']]);
  await settle();
  assert.deepEqual(p.sent.map(s => s.body.kind), ['slow', 'busy']);
});

test('every kind that the pages use is on the list of the server', () => {
  const used = new Set();
  for (const file of require('node:fs').readdirSync(APP).filter(f => f.endsWith('.js'))) {
    const text = readFileSync(join(APP, file), 'utf8');
    for (const m of text.matchAll(/CB\.report\('([a-z-]+)'/g)) used.add(m[1]);
    if (file === 'feedback.js') for (const m of text.matchAll(/kind: '([a-z]+)', title/g)) used.add(m[1]);
  }
  assert.ok(used.size > 6);
  for (const kind of used) assert.ok(KINDS.includes(kind), kind);
});
