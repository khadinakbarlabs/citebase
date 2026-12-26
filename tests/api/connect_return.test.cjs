'use strict';
// Coming back from a provider's sign-in page without a connection: all eight functions send the person to the
// Connections page with one fixed word, never JSON (site/api/_lib/connect-return.js), and the page turns that word into
// one sentence (site/app/connect-steps.js). Apify and the providers are faked here; nothing leaves this machine.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const SITE = 'https://citebase.test';
const APPS = ['google', 'bing', 'github', 'microsoft', 'slack', 'shopify', 'webflow', 'wordpress'];
const CARD = {google: 'gsc', microsoft: 'outlook'};
const secret = () => crypto.randomBytes(32).toString('base64');
Object.assign(process.env, {CITEBASE_GOOGLE_GBP_ENABLED: '1', CITEBASE_WP_TOKEN_KEY: secret(), CITEBASE_GITHUB_APP_ID: '123',
  CITEBASE_GITHUB_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----'});
for (const [name, path] of [['GOOGLE', 'google'], ['BING', 'bing'], ['GITHUB', 'github'], ['MS', 'microsoft'], ['SLACK', 'slack'], ['SHOPIFY', 'shopify'], ['WEBFLOW', 'webflow']])
  Object.assign(process.env, {['CITEBASE_' + name + '_CLIENT_ID']: 'id', ['CITEBASE_' + name + '_CLIENT_SECRET']: 'secret',
    ['CITEBASE_' + name + '_TOKEN_KEY']: secret(), ['CITEBASE_' + name + '_REDIRECT_URI']: SITE + '/api/' + path + '/'});

/* ---------- the fakes ---------- */
let account, signedIn, mode, granted, records, tokenCalls;
const session = require('../../site/api/session');
session.trustedPost = req => req.headers.origin === SITE;
session.actorCredential = () => signedIn ? 'apify-' + account : null;
session.googleCallbackCredential = () => signedIn ? 'apify-' + account : null;
const handlers = Object.fromEntries(APPS.map(app => [app, require('../../site/api/' + app)]));
const wpSite = require('../../site/api/_lib/wordpress-site');
const GOOGLE_SCOPES = ['webmasters.readonly', 'analytics.readonly', 'gmail.send', 'drive.file', 'business.manage']
  .map(s => 'https://www.googleapis.com/auth/' + s).join(' ');
const reply = (data, status = 200) => new Response(typeof data === 'string' ? data : JSON.stringify(data), {status});

wpSite.transport = async url => {
  const json = (data, status = 200) => ({status, headers: {}, body: Buffer.from(JSON.stringify(data))});
  if (mode === 'provider down') throw Object.assign(Error('no answer'), {code: 'ETIMEDOUT'});
  if (/wp-json\/$/.test(url)) return json({name: 'Shop', url: 'https://shop.example', namespaces: ['wp/v2'],
    authentication: {'application-passwords': {endpoints: {authorization: 'https://shop.example/wp-admin/authorize-application.php'}}}});
  if (/users\/me\?/.test(url)) return json({name: 'Ed', capabilities: {edit_posts: granted, edit_pages: granted}});
  return json({uuid: '11111111-1111-1111-1111-111111111111', app_id: wpSite.APP_ID});
};
global.fetch = async (url, options = {}) => {
  url = String(url);
  if (url.startsWith('https://api.apify.com/v2/')) {
    const path = url.slice(25), second = 'citebase-projects-v2-me1rsyfkhb634kvyr';
    if (mode === 'apify down') return reply({}, 500);
    if (path === 'users/me') return reply({data: {id: account, username: account}});
    const named = /^key-value-stores\/[^/]+~(.+)$/.exec(path);
    if (path.startsWith('key-value-stores') && mode === 'store refused') return reply({}, 403);
    if (named) return named[1] === 'citebase-projects' || (named[1] === second && mode === 'two stores') ? reply({data: {id: (named[1] === second ? 'second' : 'store') + account,
      name: named[1], userId: account, generalAccess: mode === 'not restricted' ? 'FOLLOW_USER_SETTING' : 'RESTRICTED'}}) : reply({}, 404);
    if (options.method === 'PUT') { if (mode === 'apify will not save') return reply({}, 500); records.set(path, JSON.parse(options.body)); return reply({}, 201); }
    // "Other account": the same address name does not exist in the third account.
    if (path.endsWith('/p.my-shop.meta')) return account === 'ownerthree' ? reply({}, 404) : reply({project: 'my-shop', brand: {site: 'https://shop.example'}});
    return records.has(path) ? reply(records.get(path)) : reply({}, 404);
  }
  if (/token|access|graph\.microsoft|api\.github/.test(url)) tokenCalls++;
  if (mode === 'provider down') return reply('<html>down</html>', 503);
  if (mode === 'provider timeout') throw Object.assign(Error('The operation was aborted due to timeout'), {name: 'TimeoutError'});
  if (url.includes('oauth2.googleapis.com')) return reply({refresh_token: 'fixture-secret', access_token: 'a', scope: granted ? GOOGLE_SCOPES : 'openid'});
  if (url.includes('bing.com')) return reply(granted ? {refresh_token: 'fixture-secret', access_token: 'a'} : {access_token: 'a'});
  if (url.includes('github.com/login')) return reply(granted ? {access_token: 'fixture-secret', refresh_token: 'r', expires_in: 28800} : {error: 'bad_verification_code'});
  if (url.endsWith('github.com/user')) return reply({login: 'octo'});
  if (url.includes('microsoftonline')) return reply({refresh_token: 'fixture-secret', access_token: 'a', scope: granted ? 'Mail.Send Mail.ReadWrite User.Read' : 'User.Read'});
  if (url.includes('graph.microsoft')) return reply({mail: 'owner@shop.example'});
  if (url.includes('slack.com/api')) return reply({ok: true, scope: granted ? 'incoming-webhook' : 'chat:write',
    incoming_webhook: {url: 'https://hooks.slack.com/services/T000/B000/abcdefgh12345678', channel: '#seo'}, team: {name: 'Shop'}});
  if (url.includes('myshopify.com')) return reply({access_token: 'fixture-secret', refresh_token: 'r', expires_in: 3600, scope: granted ? 'write_products,write_content' : 'write_content'});
  if (url.includes('api.webflow.com')) return granted ? reply({access_token: 'fixture-secret'}) : reply({}, 400);
  throw Error('Unexpected call ' + url);
};
function fresh() { account = 'ownerone'; signedIn = true; mode = 'ok'; granted = true; records = new Map(); tokenCalls = 0; }

/** One browser: keeps cookies the way a browser does, oldest first, and drops them when their time is up. */
function browser() {
  const cookies = new Map();
  const take = header => [].concat(header || []).forEach(line => {
    const at = line.indexOf('='), name = line.slice(0, at), age = Number(/Max-Age=(\d+)/.exec(line)[1]);
    if (age) cookies.set(name, {value: line.slice(at + 1).split(';')[0], until: Date.now() + age * 1000}); else cookies.delete(name);
  });
  const header = () => [...cookies].filter(([, c]) => c.until > Date.now()).map(([name, c]) => name + '=' + c.value).join('; ');
  async function ask(app, method, url, body) {
    const res = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(data) { this.body = data == null ? '' : String(data); }};
    await handlers[app]({method, url, body, headers: {cookie: header(), origin: method === 'POST' ? SITE : undefined}}, res);
    take(res.headers['Set-Cookie']);
    return res;
  }
  async function start(app, extra) {
    const res = await ask(app, 'POST', '/api/' + app + '/', {project: 'my-shop', action: 'connect', return_to: 'connections',
      ...(app === 'google' ? {service: 'gsc'} : app === 'microsoft' ? {service: 'outlook'} : app === 'shopify' ? {shop: 'my-store'} : {}), ...extra});
    assert.equal(res.statusCode, 200, app + ': ' + res.body);
    const url = new URL(JSON.parse(res.body).url).searchParams;
    return {res, state: app === 'wordpress' ? new URL(url.get('success_url')).searchParams.get('state') : url.get('state')};
  }
  return {cookies, header, ask, start, back: (app, query) => ask(app, 'GET', address(app, query))};
}
/** The address the provider sends the browser to. Shopify signs its own. */
function address(app, query) {
  if (app !== 'shopify') return '/api/' + app + '/?' + new URLSearchParams(query);
  const all = {shop: 'my-store.myshopify.com', timestamp: '1', ...query};
  const message = new URLSearchParams(Object.keys(all).sort().map(k => [k, all[k]])).toString();
  return '/api/shopify/?' + new URLSearchParams({...all, hmac: crypto.createHmac('sha256', 'secret').update(message).digest('hex')});
}
const yes = (app, state) => app === 'wordpress' ? {state, site_url: 'https://shop.example', user_login: 'editor', password: 'abcdEFGH1234ijklMNOP5678'} : {state, code: 'provider-code'};
const no = (app, state) => app === 'wordpress' ? {state, success: 'false'}
  : {state, error: 'access_denied', error_description: 'owner@shop.example said no'};
const connections = (app, word) => '/app/#/p/my-shop/connections?card=' + (CARD[app] || app) + '&problem=' + word;
const nowhere = (app, word) => '/app/#/connections?card=' + (app === 'google' ? 'google' : CARD[app] || app) + '&problem=' + word;
function landed(res, location, what) {
  assert.equal(res.statusCode, 303, what + ' ' + res.body);
  assert.equal(res.body, '', what + ' shows no raw text');
  assert.equal(res.headers['Content-Type'], undefined, what);
  assert.equal(res.headers.Location, location, what);
  assert.equal(res.headers['Referrer-Policy'], 'no-referrer', what);
  assert.match(res.headers['Cache-Control'], /no-store/, what);
  // It signs nobody in: the only cookie it may touch is the finished sign-in's own, to remove it.
  for (const line of [].concat(res.headers['Set-Cookie'] || [])) assert.match(line, /^__Host-cbflow_[a-z]+_[\w-]{16}=; .*Max-Age=0$/, what);
}
const connected = () => [...records.keys()].some(key => /records\/(?:oauth\.|wordpress\.)/.test(key));

/* ---------- every way back that does not connect ---------- */
const CASES = {
  cancel: {word: 'cancelled', query: no},
  'link older than 10 minutes': {word: 'expired', lost: true, before: (b, t) => t.mock.timers.tick(660000)},
  'wrong state': {word: 'expired', lost: true, query: app => yes(app, 'x'.repeat(43))},
  'missing state': {word: 'expired', lost: true, query: app => { const {state, ...rest} = yes(app, ''); return rest; }},
  'missing cookie': {word: 'expired', lost: true, before: b => b.cookies.clear()},
  'provider down': {word: 'provider', before: () => { mode = 'provider down'; }},
  'provider timeout': {word: 'provider', skip: ['wordpress'], before: () => { mode = 'provider timeout'; }},
  'access not given': {word: 'access', words: {bing: 'failed', github: 'failed', webflow: 'failed'}, before: () => { granted = false; }},
  'signed out': {word: 'signed-out', before: () => { signedIn = false; }},
  'another account that has the same project name': {word: 'account', before: () => { account = 'ownertwo'; }},
  'another account without this project': {word: 'account', away: true, before: () => { account = 'ownerthree'; }},
  'Apify refuses the project’s store': {word: 'store', before: () => { mode = 'store refused'; }},
  'the project’s store is no longer private': {word: 'store', before: () => { mode = 'not restricted'; }},
  'Apify busy': {word: 'apify', before: () => { mode = 'apify down'; }},
  'Apify will not save': {word: 'apify', before: () => { mode = 'apify will not save'; }},
  'no code in the address': {word: 'failed', skip: ['wordpress'], query: (app, state) => ({state})}
};
for (const [name, one] of Object.entries(CASES)) test('way back, ' + name + ': all eight apps land on Connections with a plain word', async t => {
  t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-12-24T09:00:00Z')});
  t.mock.method(console, 'error', () => {});
  for (const app of APPS.filter(a => !(one.skip || []).includes(a))) {
    fresh();
    const b = browser(), {state} = await b.start(app);
    if (one.before) one.before(b, t);
    const word = (one.words || {})[app] || one.word;
    const res = await b.back(app, (one.query || yes)(app, state));
    // A WordPress account that may not edit gets its own longer explanation, saved for the card.
    const told = app === 'wordpress' && name === 'access not given';
    landed(res, told ? '/app/#/p/my-shop/connections?card=wordpress' : one.away ? '/app/#/connections?card=' + (CARD[app] || app) + '&problem=' + word
      : (one.lost ? nowhere : connections)(app, word), app + ', ' + name);
    assert.equal(connected(), false, app + ', ' + name + ': nothing was saved');
    assert.doesNotMatch(res.headers.Location, /owner|provider-code|fixture-secret|said|editor|abcdEFGH/, app);
    if (state.length) assert.ok(!res.headers.Location.includes(state), app + ': the state stays out of the address');
  }
});

test('a sign-in that works still lands where it did, and only then is anything saved', async () => {
  for (const app of APPS) {
    fresh();
    const b = browser(), {state} = await b.start(app), res = await b.back(app, yes(app, state));
    assert.equal(res.statusCode, 303, app + ' ' + res.body);
    assert.equal(res.headers.Location, SITE + '/app/#/p/my-shop/connections', app);
    assert.equal(connected(), true, app);
    assert.doesNotMatch(JSON.stringify([...records]), /fixture-secret|abcdEFGH/, app + ' stays sealed');
    assert.equal(b.cookies.size, 0, app + ': its cookie is gone');
  }
});

/* ---------- one cookie per start ---------- */
test('two tabs: finishing or cancelling the older sign-in leaves the newer one working', async () => {
  for (const app of APPS) for (const first of [yes, no]) {
    fresh();
    const b = browser(), older = await b.start(app), newer = await b.start(app);
    assert.equal(b.cookies.size, 2, app + ' keeps both');
    assert.notEqual(older.state, newer.state);
    const res = await b.back(app, first(app, older.state));
    assert.equal(res.headers.Location, first === yes ? SITE + '/app/#/p/my-shop/connections' : connections(app, 'cancelled'), app);
    assert.equal(b.cookies.size, 1, app + ': only its own cookie went');
    assert.equal((await b.back(app, yes(app, newer.state))).headers.Location, SITE + '/app/#/p/my-shop/connections', app + ': the newer tab still finishes');
    assert.equal(b.cookies.size, 0);
  }
});

test('a visit with a wrong or missing state changes no cookie at all', async () => {
  for (const app of APPS) {
    fresh();
    const b = browser(), {state} = await b.start(app), kept = b.header();
    for (const query of [yes(app, 'nope'), no(app, 'nope'), yes(app, ''), {}]) {
      const res = await b.back(app, query);
      assert.equal(res.headers['Set-Cookie'], undefined, app);
      assert.equal(res.statusCode, 303, app);
    }
    assert.equal(b.header(), kept, app);
    assert.equal(tokenCalls, 0, app + ': no code is ever exchanged');
    assert.equal((await b.back(app, yes(app, state))).headers.Location, SITE + '/app/#/p/my-shop/connections', app);
  }
});

test('one use only: the same way back a second time exchanges and saves nothing', async () => {
  for (const app of APPS) {
    fresh();
    const b = browser(), {state} = await b.start(app);
    await b.back(app, yes(app, state));
    const saved = JSON.stringify([...records]), calls = tokenCalls;
    landed(await b.back(app, yes(app, state)), nowhere(app, 'expired'), app + ' again');
    assert.equal(JSON.stringify([...records]), saved, app);
    assert.equal(tokenCalls, calls, app);
  }
});

test('open sign-ins cannot pile up: the newest five stay, across every app', async t => {
  t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-12-24T09:00:00Z')});
  fresh();
  const b = browser(), states = [];
  for (const app of ['google', 'bing', 'slack', 'google', 'github', 'webflow', 'google', 'wordpress']) {
    states.push([app, (await b.start(app)).state]);
    t.mock.timers.tick(1000);
  }
  assert.equal(b.cookies.size, 5);
  assert.ok(b.header().length < 6000, 'they stay well inside one request header: ' + b.header().length);
  for (const [app, state] of states.slice(-5)) assert.equal((await b.back(app, yes(app, state))).headers.Location, SITE + '/app/#/p/my-shop/connections', app);
  for (const [app, state] of states.slice(0, 3)) landed(await b.back(app, yes(app, state)), nowhere(app, 'expired'), app);
});

test('each start sets one short-lived cookie that gives nothing away', async () => {
  for (const app of APPS) {
    fresh();
    const {res, state} = await browser().start(app), line = res.headers['Set-Cookie'];
    assert.equal(typeof line, 'string', app);
    assert.match(line, /^__Host-cbflow_[a-z]+_[\w-]{16}=[a-z0-9]+\.[\w-]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/, app);
    assert.ok(!line.includes(state), app + ': the one-time state is not readable in it');
    assert.match(state, /^[\w-]{43}$/, app);
    assert.doesNotMatch(line, /my-shop|storeowner|my-store|shop\.example/, app);
  }
});

test('a cookie from another app, a changed one or a doubled one starts nothing', async () => {
  for (const app of APPS) {
    fresh();
    const b = browser(), {state} = await b.start(app), [name, cookie] = [...b.cookies][0];
    const other = APPS[(APPS.indexOf(app) + 1) % APPS.length], own = cookie.value;
    // The same sealed value under the next app's name for the same state.
    b.cookies.clear();
    b.cookies.set(name.replace(/_[a-z]+_/, '_' + other + '_'), cookie);
    assert.match((await b.back(other, yes(other, state))).headers.Location, /problem=expired$/, other + ' refuses a cookie of ' + app);
    b.cookies.clear();
    b.cookies.set(name, {...cookie, value: own.slice(0, -4) + (own.endsWith('AAAA') ? 'BBBB' : 'AAAA')});
    assert.match((await b.back(app, yes(app, state))).headers.Location, /problem=expired$/, app + ' refuses a changed cookie');
    const twice = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end() {}};
    await handlers[app]({method: 'GET', url: address(app, yes(app, state)), headers: {cookie: name + '=' + own + '; ' + name + '=' + own}}, twice);
    assert.match(twice.headers.Location, /problem=expired$/, app + ' refuses a doubled cookie');
    assert.equal(connected(), false);
    assert.equal(tokenCalls, 0);
  }
});

test('the sealed cookie itself decides: right state, right app and in time, whatever the browser sends', t => {
  t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-12-24T09:00:00Z')});
  const signIn = require('../../site/api/_lib/connect-return'), key = crypto.randomBytes(32);
  const reply = () => ({headers: {}, setHeader(k, v) { this.headers[k] = v; }, end() {}});
  const open = app => {
    const res = reply(), state = signIn.start({headers: {}}, res, {app, key, flow: {binding: 'b', project: 'my-shop'}});
    const [name, value] = res.headers['Set-Cookie'].split(';')[0].split('=');
    return {state, name, value};
  };
  const visit = (app, state, cookie) => signIn.finish({url: '/?code=c&state=' + state, headers: {cookie}}, reply(), {app, key}).flow;
  const one = open('bing'), two = open('bing');
  assert.equal(visit('bing', one.state, one.name + '=' + one.value).project, 'my-shop');
  assert.equal(visit('bing', two.state, two.name + '=' + one.value), null, 'sealed for another state');
  assert.equal(visit('slack', one.state, one.name.replace('bing', 'slack') + '=' + one.value), null, 'sealed for another app with the same key');
  assert.equal(signIn.finish({url: '/?code=c&state=' + one.state, headers: {cookie: one.name + '=' + one.value}}, reply(), {app: 'bing', key: crypto.randomBytes(32)}).flow, null, 'another key');
  t.mock.timers.tick(599000);
  assert.equal(visit('bing', one.state, one.name + '=' + one.value).project, 'my-shop');
  t.mock.timers.tick(1000);
  assert.equal(visit('bing', one.state, one.name + '=' + one.value), null, 'ten minutes old');
  assert.equal(visit('bing', one.state, one.name + '=zzzzzzzzz.' + one.value.split('.')[1]), null, 'the open end time cannot make it younger');
});

/* ---------- where it goes ---------- */
test('nothing in the address or headers can choose where a visit lands or what it says', async () => {
  for (const app of APPS) {
    fresh();
    const b = browser(), {state} = await b.start(app);
    const evil = {problem: 'evil', card: '//evil.example', project: 'evil', back: 'https://evil.example', return_to: '//evil.example', redirect_uri: 'https://evil.example', origin: 'https://evil.example'};
    landed(await b.back(app, {...evil, ...yes(app, 'nope')}), nowhere(app, 'expired'), app);
    landed(await b.back(app, {...evil, ...no(app, state)}), connections(app, 'cancelled'), app);
    const res = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(d) { this.body = d; }};
    await handlers[app]({method: 'GET', url: '//evil.example/api/?state=x&code=y', headers: {host: 'evil.example', cookie: ''}}, res);
    landed({...res, body: res.body || ''}, nowhere(app, 'expired'), app + ' with another host');
  }
});

test('a provider that reports trouble of its own is not called a cancel, and its text is never repeated', async () => {
  for (const app of APPS.filter(a => a !== 'wordpress')) {
    fresh();
    const b = browser();
    for (const [error, word] of [['server_error', 'provider'], ['temporarily_unavailable', 'provider'], ['<script>alert(1)</script>', 'failed'], ['user_cancelled', 'cancelled']]) {
      const {state} = await b.start(app);
      landed(await b.back(app, {state, error, error_description: error}), connections(app, word), app + ' ' + error);
    }
  }
});

test('Google names the exact service that was being connected', async () => {
  for (const service of ['gsc', 'ga4', 'gbp', 'gmail', 'docs', 'sheets']) {
    fresh();
    const b = browser(), {state} = await b.start('google', {service, return_to: 'search'});
    landed(await b.back('google', no('google', state)), '/app/#/p/my-shop/connections?card=' + service + '&problem=cancelled', service);
  }
});

test('switched off or badly set up while someone is away: still a page, not JSON', async t => {
  t.mock.method(console, 'error', () => {});
  const NAMES = {google: 'GOOGLE', bing: 'BING', github: 'GITHUB', microsoft: 'MS', slack: 'SLACK', shopify: 'SHOPIFY', webflow: 'WEBFLOW', wordpress: 'WP'};
  for (const app of APPS) {
    fresh();
    const b = browser(), {state} = await b.start(app), name = 'CITEBASE_' + NAMES[app] + '_TOKEN_KEY', kept = process.env[name];
    try {
      process.env[name] = '';
      assert.match((await b.back(app, yes(app, state))).headers.Location, /^\/app\/#\/connections\?card=\w+&problem=\w+$/, app);
    } finally { process.env[name] = kept; }
    if (app === 'wordpress') continue;
    const address = 'CITEBASE_' + NAMES[app] + '_REDIRECT_URI', good = process.env[address];
    try {
      process.env[address] = 'http://not-this.example/';
      const res = await b.back(app, yes(app, state));
      assert.equal(res.statusCode, 303, app + ' ' + res.body);
      assert.match(res.headers.Location, /^\/app\/#\//, app);
    } finally { process.env[address] = good; }
  }
});

test('an account with both project stores: all eight apps connect, and keep the sign-in where the engine reads', async () => {
  for (const app of APPS) {
    fresh(); mode = 'two stores';
    const b = browser(), {state} = await b.start(app), res = await b.back(app, yes(app, state));
    assert.equal(res.headers.Location, SITE + '/app/#/p/my-shop/connections', app);
    const kept = [...records.keys()].filter(key => /records\/(?:oauth\.|wordpress\.)/.test(key));
    assert.ok(kept.length && kept.every(key => key.startsWith('key-value-stores/secondownerone/')), app + ' ' + kept);
  }
});

test('a project store that cannot be opened: one sentence and one reason from all eight apps, and nothing is saved', async () => {
  const seen = {};
  for (const [name, reason, status] of [['store refused', 'refused', 403], ['not restricted', 'sharing', 409], ['other account', 'missing', 409], ['apify down', 'busy', 503]]) {
    for (const app of APPS) for (const body of [{action: 'status'}, {action: 'connect', shop: 'my-store'}]) {
      if (reason === 'busy' && body.action === 'connect') continue;   // three tries take most of a second for each app
      fresh();
      if (name === 'other account') account = 'ownerthree'; else mode = name;
      const res = await browser().ask(app, 'POST', '/api/' + app + '/', {project: 'my-shop', service: app === 'microsoft' ? 'outlook' : 'gsc', ...body});
      const {error, store, ...rest} = JSON.parse(res.body);
      assert.deepEqual([res.statusCode, store, rest], [status, reason, {}], app + ', ' + name + ', ' + body.action);
      (seen[reason === 'sharing' ? 'sharing' : 'closed'] = seen[reason === 'sharing' ? 'sharing' : 'closed'] || new Set()).add(error);
      assert.equal(records.size, 0, app);
    }
  }
  for (const sentences of Object.values(seen)) {
    assert.equal(sentences.size, 1, [...sentences].join(' | '));
    assert.doesNotMatch([...sentences][0], /reconnect|google|!|\b(charge|cost|price|fee|credit)/i);
  }
});

test('a failure after the store was opened keeps the careful sentence of its own app', async () => {
  for (const app of APPS) {
    fresh(); mode = 'apify will not save';
    const res = await browser().ask(app, 'POST', '/api/' + app + '/', {project: 'my-shop', service: app === 'microsoft' ? 'outlook' : 'gsc', action: 'disconnect'});
    const body = JSON.parse(res.body);
    assert.equal(body.store, undefined, app + ' ' + res.body);
  }
});

test('a saved sign-in that cannot be read (copied from the other store, or an older key) counts as none', async () => {
  for (const app of APPS) {
    fresh();
    const b = browser(), {state} = await b.start(app);
    await b.back(app, yes(app, state));
    // The same bytes under the second store: a sign-in is sealed to the store it was saved in.
    for (const [key, value] of [...records]) records.set(key.replace('storeownerone', 'secondownerone'), value);
    mode = 'two stores';
    const ask = action => b.ask(app, 'POST', '/api/' + app + '/', {project: 'my-shop', service: app === 'microsoft' ? 'outlook' : 'gsc', action});
    const res = await ask('status');
    assert.deepEqual([res.statusCode, JSON.parse(res.body).connected], [200, false], app + ' ' + res.body);
    assert.equal((await ask('disconnect')).statusCode, 200, app);
  }
});

test('the dashboard’s own requests keep getting JSON', async () => {
  for (const app of APPS) {
    fresh();
    const b = browser(), ask = body => b.ask(app, 'POST', '/api/' + app + '/', {project: 'my-shop', service: app === 'microsoft' ? 'outlook' : 'gsc', ...body});
    const status = await ask({action: 'status'});
    assert.deepEqual([status.statusCode, JSON.parse(status.body).configured, status.headers.Location], [200, true, undefined], app);
    signedIn = false;
    const out = await ask({action: 'status'});
    assert.deepEqual([out.statusCode, JSON.parse(out.body).error, out.headers.Location], [401, 'Sign in again.', undefined], app);
    signedIn = true; mode = 'apify down';
    const busy = await ask({action: 'connect', shop: 'my-store'});
    assert.ok(busy.statusCode >= 400 && JSON.parse(busy.body).error, app);
    assert.equal(busy.headers.Location, undefined, app);
  }
});

test('opening the app from Shopify’s own admin still leads to the dashboard and leaves an open sign-in alone', async () => {
  fresh();
  const b = browser();
  assert.equal((await b.back('shopify', {})).headers.Location, '/app/');
  const {state} = await b.start('shopify');
  assert.equal((await b.back('shopify', {})).headers.Location, '/app/');
  assert.equal((await b.back('shopify', yes('shopify', state))).headers.Location, SITE + '/app/#/p/my-shop/connections');
});

test('WordPress: a connected card gets the reason too, because it does not show the saved notice', async () => {
  fresh();
  const b = browser();
  await b.back('wordpress', yes('wordpress', (await b.start('wordpress')).state));
  assert.equal(connected(), true);
  const again = async query => (await b.back('wordpress', {...yes('wordpress', (await b.start('wordpress')).state), ...query})).headers.Location;
  assert.equal(await again({site_url: 'https://other.example'}), connections('wordpress', 'site'));
  assert.equal(await again({password: 'x'}), connections('wordpress', 'failed'));
  granted = false;
  assert.equal(await again({}), connections('wordpress', 'access'));
});

/* ---------- what the page says ---------- */
const APP = join(__dirname, '../../site/app');
function page(hash, kept = new Map(), extra = {}) {
  const at = {pathname: '/app/', search: '', hash, assign(url) { at.gone = url; }};
  const sessionStorage = {getItem: k => kept.has(k) ? kept.get(k) : null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); }};
  const history = {state: null, replaceState(state, title, url) { at.hash = url.slice(url.indexOf('#')); }};
  const waits = [], CB = {plainMessage: m => m, toasts: [], toast(text, opt) { CB.toasts.push([text, opt]); }, ...extra};
  const context = {window: {CB}, sessionStorage, location: at, history, URLSearchParams, setTimeout: run => { waits.push(run); }, fetch: extra.fetch, ...extra.context};
  runInNewContext(readFileSync(join(APP, 'connect-steps.js'), 'utf8'), context);
  return {S: CB.connectSteps, CB, at, kept, tick: () => waits.splice(0).forEach(run => run())};
}
const plain = value => JSON.parse(JSON.stringify(value));

test('the page reads the word once, cleans the address and keeps the card', () => {
  const {S, at, kept} = page('#/p/my-shop/connections?card=bing&problem=cancelled');
  assert.equal(at.hash, '#/p/my-shop/connections?card=bing');
  assert.equal(S.problem('other-shop'), null, 'another project');
  const one = S.problem('my-shop');
  assert.deepEqual([one.card, one.word], ['bing', 'cancelled']);
  assert.equal(S.sentence(one), 'You cancelled. Nothing was connected.');
  assert.equal(S.problem('my-shop'), null, 'read once');
  assert.equal(page(at.hash, kept).S.problem('my-shop'), null, 'a reload does not repeat it');
  const clean = page('#/p/my-shop/connections?card=bing');
  assert.equal(clean.at.hash, '#/p/my-shop/connections?card=bing');
  assert.equal(clean.S.problem('my-shop'), null);
});

test('signed out on return: the word waits in the tab and is said after signing in', () => {
  const {at, kept} = page('#/p/my-shop/connections?card=slack&problem=signed-out');
  // Citebase's own sign-in reloads the page and comes back to the cleaned address.
  const {S} = page(at.hash, kept);
  assert.equal(S.sentence(S.problem('my-shop')), 'Your Citebase sign-in ended before this finished. Nothing was connected.');
});

test('a link the server could not place goes back to the page and app this tab started from', () => {
  const kept = new Map();
  page('#/p/my-shop/connections', kept).S.leave('gmail', 'my-shop');
  const {S, at} = page('#/connections?card=google&problem=expired', kept);
  assert.equal(at.hash, '#/p/my-shop/connections?card=gmail');
  assert.equal(S.sentence(S.problem('my-shop')), 'That sign-in link ran out or was already used.');
  assert.equal(S.arrived('gmail', 'my-shop'), false, 'a failed trip does not open the next step');
  // After a finished sign-in the marker is used up; the Connections page itself still remembers the project and app.
  const later = new Map(), first = page('#/p/my-shop/connections', later);
  first.S.leave('ga4', 'my-shop'); first.S.here('my-shop'); assert.equal(first.S.arrived('ga4', 'my-shop'), true);
  first.S.here('my-shop');
  assert.equal(page('#/connections?card=google&problem=expired', later).at.hash, '#/p/my-shop/connections?card=ga4');
  assert.equal(page('#/connections?card=bing&problem=expired', later).at.hash, '#/p/my-shop/connections?card=bing', 'the server knows the app');
});

test('with no project to go back to, the projects page says it once the person is signed in', () => {
  for (const [word, text] of [['account', 'The Citebase account changed before this finished. Nothing was connected.'],
    ['expired', 'That sign-in link ran out or was already used. Open your project’s Connections page to try again.']]) {
    const kept = new Map();
    if (word === 'account') page('#/', kept).S.leave('bing', 'my-shop');
    const {CB, at, tick} = page('#/connections?card=bing&problem=' + word, kept);
    assert.equal(at.hash, '#/', word + ' never opens a project of the other account');
    tick(); assert.deepEqual(CB.toasts, [], 'not while signed out');
    CB.token = 'x'; tick(); tick();
    assert.deepEqual(CB.toasts.map(row => row[0]), [text]);
  }
});

test('odd words, cards and projects in the address never reach the page', () => {
  const {S, at} = page('#/p/my-shop/connections?card=%3Cimg%3E&problem=%3Cscript%3E');
  assert.equal(at.hash, '#/p/my-shop/connections');
  const one = S.problem('my-shop');
  assert.deepEqual([one.card, one.word], [null, 'failed']);
  assert.equal(S.sentence(one), 'The sign-in did not finish.');
  assert.equal(page('#/p/my-shop/connections?card=bing&problem=toString').S.problem('my-shop').word, 'failed');
  assert.equal(page('#/p/..%2Fx/connections?problem=expired').at.hash, '#/p/..%2Fx/connections?problem=expired', 'not a project address');
  const late = new Map(); let now = 1000000; const clock = {context: {Date: {now: () => now}}};
  page('#/p/my-shop/connections?card=bing&problem=expired', late, clock);
  now += 60 * 60 * 1000;
  assert.equal(page('#/p/my-shop/connections', late, clock).S.problem('my-shop'), null, 'not an hour later');
});

test('every word the server can send has a short, plain sentence for every app', () => {
  const {REASONS, CARDS} = require('../../site/api/_lib/connect-return'), {S} = page('');
  for (const card of CARDS) for (const word of REASONS) {
    const text = S.sentence({card, word});
    assert.doesNotMatch(text, /undefined|null|!|\b(charge|cost|price|fee|credit)/i, card + ' ' + word);
    assert.ok(text.split(/\s+/).length <= 16, text);
    if (word !== 'failed') assert.notEqual(text, S.sentence({card, word: 'failed'}), word + ' has its own sentence');
  }
});

test('Try again starts the same app’s sign-in again', async () => {
  for (const [app, path, service] of [['gsc', 'google', 'gsc'], ['sheets', 'google', 'sheets'], ['outlook', 'microsoft', 'outlook'], ['bing', 'bing'], ['github', 'github'], ['slack', 'slack'], ['webflow', 'webflow']]) {
    const sent = [];
    const {S, at} = page('#/p/my-shop/connections', new Map(), {token: 'short', sessionId: () => 1,
      fetch: async (url, options) => { sent.push([url, options]); return {ok: true, json: async () => ({url: 'https://provider.example/' + app})}; }});
    await S.start(app, 'my-shop');
    assert.equal(sent[0][0], '/api/' + path + '/');
    assert.equal(sent[0][1].headers['X-Citebase-Session'], '1');
    assert.deepEqual(plain(JSON.parse(sent[0][1].body)), {action: 'connect', project: 'my-shop', return_to: 'connections', ...(service ? {service} : {})});
    assert.equal(at.gone, 'https://provider.example/' + app);
    assert.equal(S.arrived(app, 'my-shop'), true);
  }
  const {S, at} = page('', new Map(), {fetch: async () => ({ok: false, json: async () => ({error: 'Sign in again.'})})});
  await assert.rejects(S.start('bing', 'my-shop'), /Sign in again/);
  await assert.rejects(page('', new Map(), {fetch: async () => ({ok: true, json: async () => ({url: 'javascript:alert(1)'})})}).S.start('bing', 'my-shop'));
  assert.equal(at.gone, undefined);
});
