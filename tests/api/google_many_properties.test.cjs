'use strict';
// An agency's Google account can open hundreds of Analytics properties. Citebase looks at the likely ones first, several at
// once, stops when it has found the website's own, and never gives up because the list is long.
const {test, beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {scan, find} = require('../../site/api/_lib/google-analytics');
const {world, reply, ask, connect, fresh} = require('./_apps.cjs');
beforeEach(fresh);

const SITE = 'https://www.acme-payroll.example/';
const streams = (id, uri) => ({dataStreams: [{name: `properties/${id}/dataStreams/7`, type: 'WEB_DATA_STREAM', webStreamData: {defaultUri: uri}}]});
/** list: [{id, name, uri, account}] */
function google(list, {lag = 0, trouble = () => null} = {}) {
  const seen = {looked: [], open: 0, most: 0, pages: 0};
  const api = async url => {
    const at = new URL(url);
    if (at.pathname.endsWith('/accountSummaries')) {
      seen.pages++;
      const start = Number(at.searchParams.get('pageToken') || 0), part = list.slice(start, start + 200);
      return {accountSummaries: part.map(p => ({displayName: p.account || 'Agency', propertySummaries: [{property: 'properties/' + p.id, displayName: p.name}]})),
        ...(start + 200 < list.length ? {nextPageToken: String(start + 200)} : {})};
    }
    const id = Number(/properties\/(\d+)/.exec(at.pathname)[1]), one = list.find(p => p.id === id);
    if (!/dataStreams$/.test(at.pathname)) return {name: 'properties/' + id, displayName: one.name};
    seen.looked.push(id); seen.open++; seen.most = Math.max(seen.most, seen.open);
    try {
      if (lag) await new Promise(resolve => setTimeout(resolve, lag));
      const bad = trouble(id, seen);
      if (bad) throw Object.assign(Error('Google refused'), {status: bad});
      return one ? streams(id, one.uri) : {};
    } finally { seen.open--; }
  };
  return {api, seen};
}
const clients = (n, own, at = n - 1) => Array.from({length: n}, (_, i) => i === at ? own : {id: 1000 + i, name: 'Client ' + i, uri: `https://client-${i}.example`});

test('250 properties, the right one last and named after something else: found, several at once, in time', async () => {
  const g = google(clients(250, {id: 9, name: 'Main', uri: 'https://acme-payroll.example'}), {lag: 60});
  const began = Date.now(), found = await scan(g.api, SITE);
  assert.deepEqual(found.choices.map(c => c.id), ['properties/9']);
  assert.ok(Date.now() - began < 5000, 'took ' + (Date.now() - began));
  assert.ok(g.seen.most > 3 && g.seen.most <= 12, 'a few at once, not all: ' + g.seen.most);
  assert.equal(g.seen.pages, 2, 'the list itself has two pages');
  assert.equal(found.total, 250);
});

test('the property that carries the name of the website is looked at first, and then it stops', async () => {
  for (const name of ['acme-payroll.example', 'Acme Payroll (GA4)', 'ACMEPAYROLL web']) {
    const g = google(clients(250, {id: 9, name, uri: 'https://www.acme-payroll.example'}));
    const found = await scan(g.api, SITE);
    assert.deepEqual(found.choices.map(c => c.id), ['properties/9'], name);
    assert.ok(g.seen.looked.length <= 12, name + ' looked at ' + g.seen.looked.length);
    assert.equal(g.seen.looked[0], 9, name);
    assert.equal(found.checked, g.seen.looked.length, 'it says how many it looked at');
    assert.equal(found.total, 250);
  }
  const byAccount = google(clients(250, {id: 9, name: 'Website', account: 'Acme Payroll Ltd', uri: 'https://acme-payroll.example'}));
  await scan(byAccount.api, SITE);
  assert.equal(byAccount.seen.looked[0], 9, 'the name of the account counts too');
});

test('two properties with the name of the website are both offered', async () => {
  const list = clients(250, {id: 9, name: 'Acme Payroll', uri: 'https://acme-payroll.example'});
  list[3] = {id: 8, name: 'Acme Payroll old', uri: 'https://www.acme-payroll.example'};
  assert.deepEqual((await scan(google(list).api, SITE)).choices.map(c => c.id).sort(), ['properties/8', 'properties/9']);
});

test('a short list is read to the end, so a second property for the website is seen whatever its name', async () => {
  const list = clients(40, {id: 9, name: 'Whatever', uri: 'https://acme-payroll.example'});
  list[0] = {id: 8, name: 'Acme Payroll', uri: 'https://acme-payroll.example'};
  const found = await scan(google(list).api, SITE);
  assert.deepEqual(found.choices.map(c => c.id), ['properties/8', 'properties/9']);
  assert.equal(found.unseen, 0);
});

test('none of them is for this website: every one was looked at, and it says so', async () => {
  const g = google(clients(230, {id: 9, name: 'Main', uri: 'https://other.example'}));
  const found = await scan(g.api, SITE);
  assert.deepEqual(found.choices, []);
  assert.equal(found.checked, 230);
  assert.equal(found.total, 230);
  assert.equal(found.unseen, 0);
  assert.equal(found.others.length, 5);
  assert.equal(found.rest.length, 100);
});

test('a search looks only at the properties with those words, by name, account or number', async () => {
  const g = google(clients(250, {id: 90210, name: 'Main', account: 'North Star', uri: 'https://acme-payroll.example'}));
  for (const words of ['north star', 'NORTHSTAR', '90210', 'properties/90210']) {
    g.seen.looked.length = 0;
    const found = await scan(g.api, SITE, {search: words});
    assert.deepEqual(found.choices.map(c => c.id), ['properties/90210'], words);
    assert.deepEqual(g.seen.looked, [90210], words);
  }
  g.seen.looked.length = 0;
  const other = await scan(g.api, SITE, {search: 'client 17'});
  assert.deepEqual(other.choices, []);
  assert.ok(other.rest.some(r => r.label === 'Client 17'), 'found, but for another website');
  assert.deepEqual((await scan(g.api, SITE, {search: 'zzz'})).rest, []);
});

test('one property Google will not show does not spoil the rest, and a busy moment is asked once more', async () => {
  const list = clients(30, {id: 9, name: 'Main', uri: 'https://acme-payroll.example'});
  const closed = google(list, {trouble: id => id === 1004 ? 403 : null});
  assert.equal((await scan(closed.api, SITE)).choices.length, 1);
  let first = true;
  const busy = google(list, {trouble: id => { if (id === 9 && first) { first = false; return 503; } return null; }});
  assert.equal((await scan(busy.api, SITE)).choices.length, 1);
});

test('properties that Google keeps closed count as not seen, so nobody is told that there is none for this website', async () => {
  const g = google(clients(30, {id: 9, name: 'Main', uri: 'https://acme-payroll.example'}), {trouble: () => 403});
  const found = await scan(g.api, SITE);
  assert.deepEqual([found.checked, found.unseen, found.total, found.choices.length], [0, 30, 30, 0]);
});

test('Google stays busy: nothing is called "no match", the trouble is passed on', async () => {
  const down = google(clients(30, {id: 9, name: 'Main', uri: 'https://acme-payroll.example'}), {trouble: id => id === 9 ? 503 : null});
  await assert.rejects(scan(down.api, SITE), error => error.status === 503);
});

test('Google says "too many questions" on the way: it tells how far it came instead of giving up', async () => {
  const g = google(clients(100, {id: 9, name: 'Main', uri: 'https://acme-payroll.example'}), {trouble: id => id > 1060 ? 429 : null});
  const found = await scan(g.api, SITE);
  assert.deepEqual(found.choices, []);
  assert.ok(found.checked >= 48 && found.checked < found.total, String(found.checked));
  assert.ok(found.unseen > 0);
});

test('the chosen property is looked up by itself, whatever the size of the list', async () => {
  const g = google(clients(250, {id: 9, name: 'Main', uri: 'https://acme-payroll.example'}));
  const one = await find(g.api, SITE, 'properties/9');
  assert.deepEqual(one, {id: 'properties/9', label: 'Main (properties/9)', streams: ['7']});
  assert.deepEqual(g.seen.looked, [9]);
  assert.equal(g.seen.pages, 0);
  assert.equal(await find(g.api, SITE, 'properties/1003'), null, 'a property of another website is no choice');
  for (const bad of ['properties/9/../1', '9', null, undefined, 'properties/9?x=1']) assert.equal(await find(g.api, SITE, bad), null);
  const gone = google([], {trouble: () => 403});
  assert.equal(await find(gone.api, SITE, 'properties/9'), null, 'no longer open to this account');
  await assert.rejects(find(google([], {trouble: () => 503}).api, SITE, 'properties/9'));
});

test('from the button to the import: choose, save and import with 250 properties', async t => {
  t.mock.method(console, 'error', () => {});
  const g = google(clients(250, {id: 9, name: 'Main', uri: 'https://shop.example'}));
  world.more = async (url, options) => {
    if (url.includes('analyticsadmin.googleapis.com')) return reply(await g.api(url));
    if (url.includes('analyticsdata.googleapis.com')) return reply({rowCount: 1, rows: [{dimensionValues: [{value: 'google'}], metricValues: [{value: '12'}]}]});
    return null;
  };
  await connect('google', {service: 'ga4'});
  const call = body => ask('google', {service: 'ga4', ...body});
  const found = await call({action: 'properties'});
  assert.equal(found.status, 200, JSON.stringify(found.data));
  assert.deepEqual(found.data.choices.map(c => c.id), ['properties/9']);
  assert.equal(found.data.total, 250);
  g.seen.looked.length = 0;
  assert.equal((await call({action: 'select', property: 'properties/1001'})).status, 409, 'another website’s property is refused');
  assert.equal((await call({action: 'select', property: 'properties/9'})).status, 200);
  const done = await call({action: 'sync'});
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.count, 1);
  assert.deepEqual(g.seen.looked, [1001, 9, 9], 'nothing else is read again');
  assert.equal((await call({action: 'status'})).data.property_label, 'Main (properties/9)');
  assert.equal((await call({action: 'properties', search: 'client 12'})).data.choices.length, 0);
  assert.equal((await call({action: 'properties', search: {evil: 1}})).status, 400);
});

test('a busy Google while choosing is called busy, never a sign-in to renew', async t => {
  t.mock.method(console, 'error', () => {});
  world.more = async url => url.includes('analyticsadmin.googleapis.com') ? reply({}, 503) : null;
  await connect('google', {service: 'ga4'});
  const answer = await ask('google', {service: 'ga4', action: 'properties'});
  assert.equal(answer.status, 503);
  assert.match(answer.data.error, /^Google is not answering\. Nothing was changed/);
  assert.ok(!answer.data.expired);
});
