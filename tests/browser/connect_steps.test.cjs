'use strict';
// The shared connection steps (site/app/connect-steps.js): list order, the one-match pick, search, the trip to the
// provider and back, and what the Disconnect question says for each app. Run: node --test tests/browser/connect_steps.test.cjs
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync, readdirSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

const APP = join(__dirname, '../../site/app');
// Values made inside the page's own context compare by content here.
const plain = value => JSON.parse(JSON.stringify(value));
function load(extra) {
  const kept = new Map();
  const sessionStorage = {getItem: k => kept.has(k) ? kept.get(k) : null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); }};
  const CB = {plainMessage: m => m};
  const context = {window: {CB}, sessionStorage, ...extra};
  runInNewContext(readFileSync(join(APP, 'connect-steps.js'), 'utf8'), context);
  return {S: CB.connectSteps, CB, kept, context};
}

test('matching rows come first and only they can be picked', () => {
  const {S} = load();
  const rows = S.rows({choices: [{id: 'sc-domain:shop.example', label: 'sc-domain:shop.example'}, {id: 'https://shop.example/', label: 'https://shop.example/'}],
    rest: [{label: 'https://shop.example/blog/', why: 'unverified'}, {label: 'https://other.example/', why: 'other'}, {label: '', why: 'other'}, null]});
  assert.deepEqual(rows.map(r => [r.label, r.match, r.id]), [['sc-domain:shop.example', true, 'sc-domain:shop.example'], ['https://shop.example/', true, 'https://shop.example/'],
    ['https://shop.example/blog/', false, null], ['https://other.example/', false, null]]);
  assert.deepEqual(rows.slice(2).map(r => r.why), ['Not verified yet', 'Different website']);
  assert.equal(S.MATCH, 'Matches your site');
});

test('an older reply without the full list still shows what it has', () => {
  const {S} = load();
  const rows = S.rows({choices: [], unverified: ['https://a.example/'], others: ['Site B']});
  assert.deepEqual(rows.map(r => [r.label, r.why]), [['https://a.example/', 'Not verified yet'], ['Site B', 'Different website']]);
  assert.deepEqual(plain(S.rows(null)), []);
  assert.equal(S.rows({rest: [{label: 'X', why: 'made-up'}]})[0].why, 'Different website');
});

test('exactly one match is picked without asking; none or several never are', () => {
  const {S} = load();
  assert.deepEqual(S.single({choices: [{id: 'a', label: 'A'}], rest: [{label: 'B', why: 'other'}]}), {id: 'a', label: 'A'});
  assert.equal(S.single({choices: []}), null);
  assert.equal(S.single({choices: [{id: 'a'}, {id: 'b'}]}), null);
  assert.equal(S.single(null), null);
});

test('search narrows the list by name and ignores case and spaces', () => {
  const {S} = load();
  const rows = S.rows({choices: [{id: '1', label: 'Shop EU'}, {id: '2', label: 'Shop US'}], rest: [{label: 'Blog', why: 'other'}]});
  assert.deepEqual(S.search(rows, '  shop ').map(r => r.label), ['Shop EU', 'Shop US']);
  assert.deepEqual(S.search(rows, 'us').map(r => r.label), ['Shop US']);
  assert.equal(S.search(rows, '').length, 3);
  assert.equal(S.search(rows, 'nothing').length, 0);
});

test('the empty line names the account and the website in plain words', () => {
  const {S} = load();
  assert.equal(S.emptyLine('Google account', 'property', 'shop.example'), 'This Google account has no property for shop.example.');
  assert.equal(S.emptyLine('Microsoft account', 'site'), 'This Microsoft account has no site for this website.');
});

test('the trip to the provider is remembered once, for that app and project only, and not for long', () => {
  let now = 1000000;
  const {S, kept} = load({Date: {now: () => now}});
  S.leave('gsc', 'shop');
  assert.equal(S.arrived('ga4', 'shop'), false, 'another service');
  assert.equal(S.arrived('gsc', 'other'), false, 'another project');
  assert.equal(S.arrived('gsc', 'shop'), true);
  assert.equal(S.arrived('gsc', 'shop'), false, 'used once');
  S.leave('bing', 'shop'); now += 16 * 60 * 1000;
  assert.equal(S.arrived('bing', 'shop'), false, 'too long ago');
  assert.equal(kept.size, 0);
  S.leave('bing', 'shop');
  assert.doesNotMatch([...kept.values()].join(''), /token|secret|code=/i, 'the marker holds no secret');
  assert.deepEqual(Object.keys(JSON.parse([...kept.values()][0])).sort(), ['app', 'at', 'project']);
});

test('with storage switched off nothing breaks: the card just keeps its button', () => {
  const {S} = load({sessionStorage: {getItem() { throw Error('off'); }, setItem() { throw Error('off'); }, removeItem() { throw Error('off'); }}});
  S.leave('gsc', 'shop');
  assert.equal(S.arrived('gsc', 'shop'), false);
});

test('every app has a short Disconnect question that says what stops and what stays', () => {
  const {S} = load();
  const apps = ['gsc', 'ga4', 'gbp', 'gmail', 'docs', 'sheets', 'outlook', 'bing', 'webflow', 'shopify', 'slack', 'github', 'wordpress'];
  for (const app of apps) {
    const copy = S.disconnectCopy(app);
    assert.match(copy.title, /^Disconnect .+\?$/);
    for (const line of [copy.stops, copy.provider, copy.scope]) {
      assert.ok(line && line.split(/\s+/).length <= 12, app + ': ' + line);
      assert.doesNotMatch(line, /\b[a-z]+_[a-z]+\b/);
    }
  }
  assert.equal(S.disconnectCopy('unknown'), null);
});

test('the Disconnect question matches what each server route really does', () => {
  const {S} = load();
  const api = name => readFileSync(join(__dirname, '../../site/api', name), 'utf8');
  // These routes only delete Citebase's copy: the app stays allowed on the provider's side.
  for (const [file, flag, apps] of [['google.js', 'googlePermissionRevoked:false', ['gsc', 'ga4', 'gbp', 'gmail', 'docs', 'sheets']],
    ['bing.js', 'bingPermissionRevoked: false', ['bing']], ['microsoft.js', 'microsoftPermissionRevoked:false', ['outlook']],
    ['webflow.js', 'webflowPermissionRevoked:false', ['webflow']], ['slack.js', 'slackRemoved:false', ['slack']]]) {
    assert.ok(api(file).includes(flag), file + ' no longer says ' + flag + ': update the Disconnect wording');
    for (const app of apps) assert.match(S.disconnectCopy(app).provider, /stays? (allowed|in Slack)/, app);
  }
  assert.doesNotMatch(api('shopify.js').split("body.action === 'disconnect'")[1].split('\n')[0], /fetch|uninstall|revoke/i);
  assert.match(S.disconnectCopy('shopify').provider, /stays installed/);
  // These two also remove the grant where they can.
  assert.match(api('github.js'), /auth\.revoke\(cfg, conn\.access\)/);
  assert.match(S.disconnectCopy('github').provider, /removes its sign-in/);
  assert.match(api('wordpress.js'), /const revoked = conn \? await revoke\(/);
  assert.match(S.disconnectCopy('wordpress').provider, /tries to remove its password/);
});

test('an ended sign-in gets its own card line; other trouble does not', () => {
  const {S, CB} = load();
  assert.deepEqual(plain(S.trouble({error: 'x', expired: true}, 'Google')), {tone: 'action', label: 'Needs action', detail: 'Your Google sign-in ended. Sign in again.'});
  CB.day = d => 'day:' + d.slice(0, 10);
  assert.equal(S.trouble({connected: true, access: 'ended', last_ok: '2026-12-20T08:00:00Z'}, 'Bing').detail, 'Your Bing sign-in ended. Sign in again. It last worked on day:2026-12-20.');
  for (const access of ['ok', 'unknown', undefined]) assert.equal(S.trouble({connected: true, access}, 'Bing'), null);
  assert.equal(S.trouble({error: 'x'}, 'Google'), null);
  assert.equal(S.trouble(null, 'Bing'), null);
});

test('the step indicator marks done, current and next, and reads well aloud', () => {
  const el = (tag, attrs, ...kids) => ({tag, attrs: attrs || {}, kids: kids.flat()});
  const {S, CB} = load();
  CB.h = el;
  const steps = S.indicator(2);
  assert.equal(steps.tag, 'ol');
  assert.deepEqual(steps.kids.map(li => li.attrs['aria-label']), ['Sign in, done', 'Choose', 'Connected']);
  assert.deepEqual(steps.kids.map(li => li.attrs['aria-current']), [null, 'step', null]);
  assert.deepEqual(steps.kids.map(li => li.kids[0].attrs.text), ['✓', '2', '3']);
  assert.deepEqual(S.indicator(1, ['Site address', 'Approve', 'Connected']).kids.map(li => li.kids[1].attrs.text), ['Site address', 'Approve', 'Connected']);
});

test('every app on the Connections page asks before disconnecting', () => {
  const files = ['google.js', 'bing.js', 'wordpress.js', 'webflow.js', 'github.js', 'slack.js', 'shopify.js', 'outlook.js', 'sheets.js', 'google-docs.js', 'connections.js'];
  for (const file of files) {
    const text = readFileSync(join(APP, file), 'utf8');
    // Each place that sends the disconnect sits inside the question's "yes" step.
    const sends = [...text.matchAll(/call\((?:\w+, )?'disconnect'\)|(?:mail|api)\.disconnect\(/g)];
    assert.ok(sends.length > 0, file + ' has a disconnect to check');
    // A plain "disconnect: project => call(…)" entry is a definition, not a button.
    for (const send of sends.filter(m => !/(function \(project\) \{ return |project => )$/.test(text.slice(0, m.index)))) assert.match(text.slice(Math.max(0, send.index - 160), send.index), /confirmDisconnect\('[a-z0-9]+'|confirmDisconnect\(service/, file + ' disconnects without asking');
  }
  assert.ok(readdirSync(APP).includes('connect-steps.js'));
  assert.match(readFileSync(join(APP, 'index.html'), 'utf8'), /<script src="connect-steps\.js"><\/script>\s*<script src="google\.js">/);
});
