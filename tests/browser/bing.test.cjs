'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Bing Webmaster Tools: the data library, the sign-in function and the dashboard status. Offline fixtures only.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const actor = require('../../site/api/actor');
const session = require('../../site/api/session');
const lib = require('../../site/api/_lib/bing-webmaster');

const DAY = 86400000;
const ago = n => '/Date(' + (Date.now() - n * DAY) + '+0000)/';
const records = new Map();
let store = 'store1';
let website = 'https://www.example.com';
actor.projectStorage = async () => ({id: store, access: 'RESTRICTED'});
actor.apifyStorage = async (_, path, opt) => {
  if (path.endsWith('.meta')) return {brand: {site: website}};
  if (opt) { records.set(path, opt.body); return null; }
  return records.get(path);
};
session.trustedPost = req => req.headers.origin === 'https://citebase.test';
session.actorCredential = () => 'apify-fixture';
session.googleCallbackCredential = () => 'apify-fixture';
const handler = require('../../site/api/bing');

async function run(method, url, body, headers = {}) {
  const res = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.data = v ? JSON.parse(v) : null; }};
  await handler({method, url, body, headers: {origin: 'https://citebase.test', ...headers}}, res);
  return res;
}
const ENV = ['CITEBASE_BING_CLIENT_ID', 'CITEBASE_BING_CLIENT_SECRET', 'CITEBASE_BING_REDIRECT_URI', 'CITEBASE_BING_TOKEN_KEY'];
function configure() {
  Object.assign(process.env, {CITEBASE_BING_CLIENT_ID: 'bing-client', CITEBASE_BING_CLIENT_SECRET: 'bing-secret',
    CITEBASE_BING_REDIRECT_URI: 'https://citebase.test/api/bing/', CITEBASE_BING_TOKEN_KEY: crypto.randomBytes(32).toString('base64')});
}
const SITES = {d: [{Url: 'https://www.example.com/', IsVerified: true}, {Url: 'http://example.com/blog/', IsVerified: false},
  {Url: 'https://unrelated.test/', IsVerified: true}]};
const QUERIES = {d: [
  {Query: 'acme crm', Clicks: 10, Impressions: 100, AvgImpressionPosition: 2, AvgClickPosition: 2, Date: ago(5)},
  {Query: 'acme crm', Clicks: 6, Impressions: 100, AvgImpressionPosition: 4, AvgClickPosition: 3, Date: ago(12)},
  {Query: 'best crm', Clicks: 1, Impressions: 300, AvgImpressionPosition: 9, AvgClickPosition: 9, Date: ago(20)},
  {Query: 'acme crm', Clicks: 4, Impressions: 80, AvgImpressionPosition: 5, AvgClickPosition: 5, Date: ago(40)},
  {Query: 'too old', Clicks: 50, Impressions: 500, AvgImpressionPosition: 1, AvgClickPosition: 1, Date: ago(120)}]};
const PAGES = {d: [
  {Query: 'https://www.example.com/pricing', Clicks: 7, Impressions: 70, AvgImpressionPosition: 3, Date: ago(6)},
  {Query: 'https://other.test/page', Clicks: 99, Impressions: 99, AvgImpressionPosition: 1, Date: ago(6)}]};
const TRAFFIC = {d: [{Date: ago(3), Clicks: 9, Impressions: 200}, {Date: ago(4), Clicks: 8, Impressions: 300}, {Date: ago(35), Clicks: 2, Impressions: 90}]};
const CRAWL = {d: [{Date: ago(3), CrawledPages: 40, CrawlErrors: 2, InIndex: 120, Code4xx: 1, Code5xx: 1}, {Date: ago(10), CrawledPages: 10, CrawlErrors: 0, InIndex: 118}]};
const ISSUES = {d: [{Url: 'https://example.com/old', HttpCode: 404, Issues: 4, InLinks: 3}, {Url: 'https://other.test/x', HttpCode: 500, Issues: 8}]};
function bingFetch(calls, {crawlFails = false} = {}) {
  return async (url, opts) => {
    url = String(url); calls.push(url);
    if (url === 'https://www.bing.com/webmasters/oauth/token') {
      const form = new URLSearchParams(String(opts.body));
      assert.equal(form.get('client_secret'), 'bing-secret');
      if (form.get('grant_type') === 'authorization_code') {
        assert.equal(form.get('redirect_uri'), 'https://citebase.test/api/bing/');
        return Response.json({access_token: 'first', refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3599});
      }
      assert.equal(form.get('refresh_token'), 'fixture-refresh');
      return Response.json({access_token: 'fixture-access', token_type: 'Bearer', expires_in: 3599});
    }
    assert.ok(url.startsWith('https://ssl.bing.com/webmaster/api.svc/json/'), url);
    assert.equal(opts.headers.Authorization, 'Bearer fixture-access');
    assert.equal(opts.redirect, 'error');
    const method = new URL(url).pathname.split('/').pop();
    if (method !== 'GetUserSites') assert.equal(new URL(url).searchParams.get('siteUrl'), 'https://www.example.com/');
    if (crawlFails && method === 'GetCrawlStats') return new Response('nope', {status: 500});
    const replies = {GetUserSites: SITES, GetQueryStats: QUERIES, GetPageStats: PAGES, GetRankAndTrafficStats: TRAFFIC, GetCrawlStats: CRAWL, GetCrawlIssues: ISSUES};
    return Response.json(replies[method]);
  };
}

test('Bing dates in /Date(ms±zone)/ and ISO form become plain days', () => {
  assert.equal(lib.dateOf('/Date(1316156400000-0700)/'), '2011-09-16');
  assert.equal(lib.dateOf('/Date(1316156400000)/'), '2011-09-16');
  assert.equal(lib.dateOf('2026-11-03T00:00:00-08:00'), '2026-11-03');
  assert.equal(lib.dateOf('soon'), null);
});

test('A Bing site covers the website by host and path, ignoring www and http/https', () => {
  assert.equal(lib.covers('https://www.example.com/', 'example.com'), true);
  assert.equal(lib.covers('http://example.com/', 'https://www.example.com/shop'), true);
  assert.equal(lib.covers('https://example.com/blog/', 'https://example.com/'), false);
  assert.equal(lib.covers('https://example.com.evil.test/', 'example.com'), false);
  assert.equal(lib.covers('not a url', 'example.com'), false);
});

test('Crawl issue flags read as plain words', () => {
  assert.deepEqual(lib.issueNames(4 | 16), ['Page not found or refused (4xx)', 'Blocked by robots.txt']);
  assert.deepEqual(lib.issueNames(0), []);
  assert.deepEqual(lib.issueNames(4096), ['Other crawl issue']);
});

test('The report sums weekly rows into the last 28 days and the 28 before, keeping only this site', async () => {
  const api = async (method) => ({GetQueryStats: QUERIES, GetPageStats: PAGES, GetRankAndTrafficStats: TRAFFIC, GetCrawlStats: CRAWL, GetCrawlIssues: ISSUES})[method];
  const r = await lib.report(api, 'https://www.example.com/', 'https://www.example.com');
  assert.equal(r.count, 2);
  assert.deepEqual(r.observations[0], {term: 'acme crm', clicks: 16, impressions: 200, position: 3});
  assert.equal(r.observations.some(o => o.term === 'too old'), false);
  assert.deepEqual(r.extra.previous.rows, [{term: 'acme crm', clicks: 4, impressions: 80, position: 5}]);
  assert.deepEqual(r.extra.pages.map(p => p.page), ['https://www.example.com/pricing']);
  assert.deepEqual(r.extra.totals, {clicks: 17, impressions: 500, ctr: 0.034, position: 6.6});
  assert.equal(r.extra.previous.totals.clicks, 2);
  assert.equal(r.extra.crawl.in_index, 120);
  assert.equal(r.extra.crawl.crawled, 50);
  assert.deepEqual(r.extra.crawl.issues, [{url: 'https://example.com/old', http_code: 404, issues: ['Page not found or refused (4xx)'], in_links: 3}]);
});

test('Switched off until all four settings exist: status says not available, actions refuse', async () => {
  for (const name of ENV) delete process.env[name];
  const status = await run('POST', '/api/bing/', {action: 'status', project: 'site-one'});
  assert.equal(status.statusCode, 200);
  assert.equal(status.data.configured, false);
  assert.equal((await run('POST', '/api/bing/', {action: 'connect', project: 'site-one'})).statusCode, 503);
  configure();
  process.env.CITEBASE_BING_TOKEN_KEY = Buffer.alloc(16).toString('base64');
  assert.equal((await run('POST', '/api/bing/', {action: 'status', project: 'site-one'})).data.configured, false);
});

test('One Bing sign-in per project: state, binding, encrypted token, site choice, dated import', async t => {
  configure(); records.clear(); store = 'store1'; website = 'https://www.example.com';
  const calls = [];
  t.mock.method(global, 'fetch', bingFetch(calls));
  const post = (action, extra, headers) => run('POST', '/api/bing/', {project: 'site-one', action, ...extra}, headers);
  assert.equal((await post('connect', {}, {origin: 'https://foreign.test'})).statusCode, 403);
  assert.equal((await post('status')).data.connected, false);
  const flow = await post('connect', {return_to: 'search'});
  const url = new URL(flow.data.url);
  assert.equal(url.origin + url.pathname, 'https://www.bing.com/webmasters/oauth/authorize');
  assert.equal(url.searchParams.get('scope'), 'webmaster.read');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://citebase.test/api/bing/');
  assert.doesNotMatch(flow.data.url, /bing-secret/);
  const state = url.searchParams.get('state'), cookie = flow.headers['Set-Cookie'].split(';')[0];
  assert.match(flow.headers['Set-Cookie'], /HttpOnly; Secure; SameSite=Lax/);
  const callback = (s, c = cookie) => run('GET', '/api/bing/?code=fixture-code&state=' + s, null, {cookie: c});
  // A refused return is a page visit: back to Connections with one word, nothing saved, nobody signed in.
  const before = JSON.stringify([...records]);
  const refused = (res, location) => {
    assert.deepEqual([res.statusCode, res.headers.Location, res.data], [303, location, null]);
    assert.equal(JSON.stringify([...records]), before, 'Nothing is saved');
    for (const line of [].concat(res.headers['Set-Cookie'] || [])) {
      assert.equal(line.split('=')[0], cookie.split('=')[0], 'Only its own sign-in cookie may go');
      assert.match(line, /=; .*Max-Age=0$/);
    }
  };
  refused(await callback('wrong'), '/app/#/connections?card=bing&problem=expired');
  refused(await callback(state, ''), '/app/#/connections?card=bing&problem=expired');
  refused(await run('GET', '/api/bing/?error=access_denied&state=' + state, null, {cookie}), '/app/#/p/site-one/connections?card=bing&problem=cancelled');
  store = 'other-store'; refused(await callback(state), '/app/#/p/site-one/connections?card=bing&problem=account');
  assert.equal(calls.length, 0, 'No code exchange before state and binding pass');
  assert.equal((await post('status')).data.connected, false);
  store = 'store1';
  const done = await callback(state);
  assert.equal(done.statusCode, 303);
  assert.equal(done.headers.Location, 'https://citebase.test/app/#/p/site-one/search');
  const saved = records.get('key-value-stores/store1/records/oauth.bing.site-one.webmaster');
  assert.ok(saved.ciphertext);
  assert.doesNotMatch(JSON.stringify([...records]), /fixture-refresh/);

  const status = (await post('status')).data;
  assert.ok(status.last_ok);
  assert.deepEqual({...status, last_ok: null}, {configured: true, connected: true, access: 'ok', last_ok: null, site: null, last_import: null});
  const sites = (await post('sites')).data;
  assert.deepEqual(sites.choices, [{id: 'https://www.example.com/', label: 'https://www.example.com/'}]);
  assert.deepEqual(sites.others, ['http://example.com/blog/', 'https://unrelated.test/'], 'A sub-folder does not cover the whole site');
  assert.equal(sites.checked, 3);
  // The chooser's full list: names and a reason only, never an id that could be sent back as a choice.
  assert.deepEqual(sites.rest, [{label: 'http://example.com/blog/', why: 'other'}, {label: 'https://unrelated.test/', why: 'other'}]);
  assert.equal((await post('sync')).statusCode, 409, 'No import before a site is chosen');
  assert.equal((await post('select', {site: 'https://unrelated.test/'})).statusCode, 409);
  assert.equal((await post('select', {site: 'https://www.example.com/'})).statusCode, 200);
  assert.equal((await post('report')).data.report, null);

  const synced = (await post('sync')).data;
  assert.equal(synced.saved, true);
  assert.equal(synced.count, 2);
  const snapshot = records.get('key-value-stores/store1/records/p.site-one.bing.' + synced.endDate);
  assert.equal(snapshot.source, 'Bing Webmaster Tools');
  assert.equal(snapshot.service, 'bing');
  assert.equal(snapshot.site, 'https://www.example.com/');
  assert.equal(snapshot.start_date, synced.startDate);
  assert.equal(snapshot.rows[0].term, 'acme crm');
  assert.equal(snapshot.previous.rows.length, 1);
  assert.equal(snapshot.crawl.issue_count, 1);
  assert.doesNotMatch(JSON.stringify(snapshot), /fixture-access|fixture-refresh/);
  const after = (await post('status')).data;
  assert.equal(after.site, 'https://www.example.com/');
  assert.equal(after.last_import.end_date, synced.endDate);
  assert.equal((await post('report')).data.report.end_date, synced.endDate);

  assert.equal((await post('disconnect')).data.disconnected, true);
  assert.deepEqual((await post('status')).data, {configured: true, connected: false, access: 'unknown', last_ok: null, site: null, last_import: null});
  assert.equal((await post('sync')).statusCode, 409);
});

test('A missing optional Bing report does not block the import', async t => {
  configure(); records.clear(); store = 'store1';
  t.mock.method(global, 'fetch', bingFetch([], {crawlFails: true}));
  const post = (action, extra) => run('POST', '/api/bing/', {project: 'site-one', action, ...extra});
  const flow = await post('connect');
  const state = new URL(flow.data.url).searchParams.get('state');
  await run('GET', '/api/bing/?code=c&state=' + state, null, {cookie: flow.headers['Set-Cookie'].split(';')[0]});
  await post('select', {site: 'https://www.example.com/'});
  const synced = await post('sync');
  assert.equal(synced.statusCode, 200);
  const snapshot = records.get('key-value-stores/store1/records/p.site-one.bing.' + synced.data.endDate);
  assert.equal(snapshot.crawl.in_index, null);
  assert.equal(snapshot.crawl.issue_count, 1);
});

test('A Bing sign-in that ended says so instead of a general error', async t => {
  configure(); records.clear(); store = 'store1'; website = 'https://www.example.com';
  let ended = false;
  t.mock.method(global, 'fetch', async url => {
    url = String(url);
    if (url === 'https://www.bing.com/webmasters/oauth/token') return ended ? Response.json({error: 'invalid_grant'}, {status: 400})
      : Response.json({access_token: 'first', refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3599});
    return Response.json(SITES);
  });
  const post = (action, extra) => run('POST', '/api/bing/', {project: 'site-one', action, ...extra});
  const flow = await post('connect'), state = new URL(flow.data.url).searchParams.get('state');
  assert.equal((await run('GET', '/api/bing/?code=fixture-code&state=' + state, null, {cookie: flow.headers['Set-Cookie'].split(';')[0]})).statusCode, 303);
  assert.equal((await post('sites')).statusCode, 200);
  ended = true;
  for (const action of ['sites', 'select', 'sync']) {
    const gone = await post(action, {site: 'https://www.example.com/'});
    assert.equal(gone.statusCode, 409);
    assert.deepEqual(gone.data, {error: 'Your Bing sign-in ended. Open Connections and choose Sign in again.', expired: true});
  }
  assert.equal((await post('status')).data.connected, true, 'the status check does not call Bing');
});

test('Bad requests are refused before any storage or Bing call', async () => {
  configure();
  assert.equal((await run('POST', '/api/bing/', {action: 'status', project: 'Bad Name'})).statusCode, 400);
  assert.equal((await run('PUT', '/api/bing/', {})).statusCode, 403);
  process.env.CITEBASE_BING_REDIRECT_URI = 'http://citebase.test/api/bing/';
  assert.equal((await run('POST', '/api/bing/', {action: 'status', project: 'site-one'})).statusCode, 400);
});

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function loadUI() {
  const CB = {...PLAIN_WORDS, day: d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? MONTHS[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1] : d; }};
  runInNewContext(readFileSync(join(__dirname, '../../site/app/bing.js'), 'utf8'), {window: {CB}, Date, Object, Number, isFinite});
  runInNewContext(readFileSync(join(__dirname, '../../site/app/connections.js'), 'utf8'), {window: {CB}});
  return CB;
}

test('Dashboard: Bing card status in plain words', () => {
  const {bingUI} = loadUI();
  assert.equal(bingUI.status(null).tone, 'checking');
  assert.equal(bingUI.status({configured: false}).label, 'Not available');
  assert.equal(bingUI.status({configured: true, connected: false}).label, 'Not set up');
  const pick = bingUI.status({configured: true, connected: true, site: null});
  assert.equal(pick.tone, 'action');
  assert.match(pick.detail, /Choose site/);
  const good = bingUI.status({configured: true, connected: true, site: 'https://www.example.com/',
    last_import: {start_date: '2026-11-17', end_date: '2026-12-14', observed_at: '2026-12-15', count: 1}});
  assert.equal(good.tone, 'good');
  assert.equal(good.account, 'https://www.example.com/');
  assert.equal(good.sync, 'Last import Dec 15, 2026 · covers Nov 17, 2026 to Dec 14, 2026 · 1 search');
  assert.match(bingUI.status({configured: true, error: 'Nope.'}).detail, /Reconnect/);
});

test('Dashboard: help explains an unverified or missing Bing site', () => {
  const {bingUI} = loadUI();
  const lines = bingUI.emptyHelp({website: 'example.com', checked: 2, unverified: ['http://example.com/'], others: ['https://unrelated.test/']});
  assert.match(lines[0], /checked 2 Bing sites/);
  assert.match(lines[1], /not verified yet/);
  assert.match(bingUI.emptyHelp({website: 'example.com', checked: 0})[1], /Import from Google Search Console/);
});

test('Connections no longer lists Bing as coming soon', () => {
  const source = readFileSync(join(__dirname, '../../site/app/connections.js'), 'utf8');
  const soon = /var SOON = \[([\s\S]*?)\];/.exec(source)[1];
  assert.doesNotMatch(soon, /bing/i);
  assert.match(source, /CB\.bingUI\.panel\(slug/);
});
