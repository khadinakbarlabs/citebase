'use strict';
// All eight connected apps on this machine, for tests about what Citebase remembers of an app's access. Apify's storage
// and the providers are faked: `world.says` decides what a provider answers. Nothing here leaves the computer.
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const SITE = 'https://citebase.test';
const secret = () => crypto.randomBytes(32).toString('base64');
Object.assign(process.env, {CITEBASE_GOOGLE_GBP_ENABLED: '1', CITEBASE_WP_TOKEN_KEY: secret(), CITEBASE_GITHUB_APP_ID: '123',
  CITEBASE_GITHUB_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----'});
for (const [name, path] of [['GOOGLE', 'google'], ['BING', 'bing'], ['GITHUB', 'github'], ['MS', 'microsoft'], ['SLACK', 'slack'], ['SHOPIFY', 'shopify'], ['WEBFLOW', 'webflow']])
  Object.assign(process.env, {['CITEBASE_' + name + '_CLIENT_ID']: 'id', ['CITEBASE_' + name + '_CLIENT_SECRET']: 'secret',
    ['CITEBASE_' + name + '_TOKEN_KEY']: secret(), ['CITEBASE_' + name + '_REDIRECT_URI']: SITE + '/api/' + path + '/'});

// world.says: 'yes', 'ended' (the service refuses this sign-in), 'busy' (503), 'silent' (no answer), 'not us' (it refuses Citebase itself).
const world = {says: 'yes', records: new Map(), puts: [], calls: [], turn: 0, notesBroken: false};
const session = require('../../site/api/session');
session.trustedPost = req => req.headers.origin === SITE;
session.actorCredential = () => 'apify';
session.googleCallbackCredential = () => 'apify';
session.callbackCredential = async () => ({access: 'apify'});
const wpSite = require('../../site/api/_lib/wordpress-site');
const APPS = {google: {service: 'gsc'}, bing: {}, github: {}, microsoft: {service: 'outlook'}, slack: {}, shopify: {}, webflow: {}, wordpress: {}};
const handlers = Object.fromEntries(Object.keys(APPS).map(app => [app, require('../../site/api/' + app)]));

const reply = (data, status = 200) => new Response(typeof data === 'string' ? data : JSON.stringify(data), {status});
const GOOGLE_SCOPES = ['webmasters.readonly', 'analytics.readonly', 'gmail.send', 'drive.file', 'business.manage'].map(s => 'https://www.googleapis.com/auth/' + s).join(' ');
const G404 = {google: [400, {error: 'invalid_grant'}], bing: [400, {error: 'invalid_grant'}], github: [200, {error: 'bad_refresh_token'}],
  microsoft: [400, {error: 'invalid_grant'}], shopify: [400, {error: 'invalid_grant'}]};
const NOT_US = {google: [401, {error: 'invalid_client'}], bing: [401, {error: 'invalid_client'}], github: [200, {error: 'incorrect_client_credentials'}],
  microsoft: [401, {error: 'invalid_client'}], shopify: [400, {error: 'application_cannot_be_found'}]};
/** What a provider's sign-in service answers to a refresh or a code. */
function grant(app, good) {
  if (world.says === 'busy') return reply('<html>busy</html>', 503);
  if (world.says === 'silent') throw new TypeError('fetch failed');
  const no = world.says === 'ended' ? G404[app] : world.says === 'not us' ? NOT_US[app] : null;
  return no ? reply(no[1], no[0]) : reply(good);
}
/** What a provider's own service answers to a normal request. */
function serve(good) {
  if (world.says === 'busy') return reply('<html>busy</html>', 503);
  if (world.says === 'silent') throw new TypeError('fetch failed');
  return world.says === 'ended' ? reply({message: 'Bad credentials'}, 401) : reply(good);
}
wpSite.transport = async url => {
  const json = (data, status = 200) => ({status, headers: {}, body: Buffer.from(JSON.stringify(data))});
  world.calls.push(url);
  if (/wp-json\/$/.test(url)) return json({name: 'Shop', url: 'https://shop.example', namespaces: ['wp/v2'],
    authentication: {'application-passwords': {endpoints: {authorization: 'https://shop.example/wp-admin/authorize-application.php'}}}});
  if (world.says === 'busy') return json({}, 503);
  if (world.says === 'silent') throw Object.assign(Error('no answer'), {code: 'ETIMEDOUT'});
  if (world.says === 'ended') return json({code: 'incorrect_password'}, 401);
  if (world.says === 'forbidden') return json({code: 'rest_forbidden_context'}, 403);
  if (/users\/me\?/.test(url)) return json({name: 'Ed', capabilities: {edit_posts: true, edit_pages: true}});
  if (/(posts|pages)\?/.test(url)) return json([]);
  if (/posts\/9/.test(url)) return json({id: 9, status: 'draft', modified_gmt: '2026-12-01T10:00:00', link: 'https://shop.example/a', title: {raw: 'A'}});
  return json({uuid: '11111111-1111-1111-1111-111111111111', app_id: wpSite.APP_ID});
};
global.fetch = async (url, options = {}) => {
  url = String(url);
  if (url.startsWith('https://api.apify.com/v2/')) {
    const path = url.slice(25);
    if (path === 'users/me') return reply({data: {id: 'owner', username: 'owner'}});
    const named = /^key-value-stores\/[^/]+~(.+)$/.exec(path);
    if (named) return named[1] === 'citebase-projects' ? reply({data: {id: 'store1', name: named[1], userId: 'owner', generalAccess: 'RESTRICTED'}}) : reply({}, 404);
    if (/\/keys\?/.test(path)) return reply({data: {items: []}});
    if (world.notesBroken && path.endsWith('.access')) return reply({}, 403);
    if (options.method === 'PUT') { world.puts.push(path); world.records.set(path, JSON.parse(options.body)); return reply({}, 201); }
    if (options.method === 'DELETE') { world.records.delete(path); return new Response(null, {status: 204}); }
    if (path.endsWith('/p.my-shop.meta')) return reply({project: 'my-shop', brand: {site: 'https://shop.example'}});
    return world.records.has(path) ? reply(world.records.get(path)) : reply({}, 404);
  }
  world.calls.push((options.method || 'GET') + ' ' + url);
  const own = world.more && await world.more(url, options);
  if (own) return own;
  const n = ++world.turn;
  if (url.includes('oauth2.googleapis.com')) return grant('google', {refresh_token: 'g-refresh', access_token: 'g-access', scope: GOOGLE_SCOPES});
  if (url.includes('www.bing.com')) return grant('bing', {refresh_token: 'b-refresh', access_token: 'b-access'});
  if (url.includes('github.com/login')) return grant('github', {access_token: 'gh-access-' + n, refresh_token: 'gh-refresh-' + n, expires_in: world.life || 28800, refresh_token_expires_in: 15811200});
  if (url.includes('microsoftonline')) return grant('microsoft', {refresh_token: 'ms-refresh-' + n, access_token: 'ms-access', scope: 'Mail.Send Mail.ReadWrite User.Read'});
  if (/myshopify\.com\/admin\/oauth/.test(url)) return grant('shopify', {access_token: 's-access-' + n, refresh_token: 's-refresh-' + n, expires_in: world.life || 3600, refresh_token_expires_in: 7776000, scope: 'write_products,write_content'});
  if (url.includes('webflow.com/oauth')) return reply({access_token: 'w-access'});
  if (url.includes('slack.com/api')) return reply({ok: true, scope: 'incoming-webhook', incoming_webhook: {url: 'https://hooks.slack.com/services/T000/B000/abcdefgh12345678', channel: '#seo'}, team: {name: 'Shop'}});
  if (url.includes('hooks.slack.com')) { if (world.says === 'ended') return reply('no_service', 404); if (world.says === 'silent') throw new TypeError('fetch failed'); return reply(world.says === 'busy' ? 'x' : 'ok', world.says === 'busy' ? 503 : 200); }
  if (url.includes('citebase.apify.actor')) return reply({ok: true, result: {result: {actions: []}}});
  if (url.includes('webmasters/v3/sites')) return serve({siteEntry: [{siteUrl: 'sc-domain:shop.example', permissionLevel: 'siteOwner'}]});
  if (url.includes('ssl.bing.com')) return serve({d: [{Url: 'https://shop.example/', IsVerified: true}]});
  if (url.endsWith('api.github.com/user')) return serve({login: 'octo'});
  if (url.includes('api.github.com')) return serve({installations: []});
  if (url.includes('graph.microsoft')) return serve({mail: 'owner@shop.example', value: []});
  if (url.includes('api.webflow.com')) return serve({sites: [{id: '0'.repeat(23) + '1', displayName: 'Shop', customDomains: [{url: 'shop.example'}]}]});
  if (url.includes('myshopify.com')) return serve({data: {blogs: {nodes: []}}});
  throw Error('Unexpected call ' + url);
};

const sleepers = global.setTimeout;
async function ask(app, body, method = 'POST', url = '/api/' + app + '/', headers = {}) {
  const res = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(data) { this.body = data == null ? '' : String(data); }};
  await handlers[app]({method, url, body: method === 'POST' ? {project: 'my-shop', ...APPS[app], ...body} : undefined, headers: {origin: method === 'POST' ? SITE : undefined, ...headers}}, res);
  return {status: res.statusCode, headers: res.headers, data: res.body ? JSON.parse(res.body) : null};
}
/** Through the app's own sign-in, there and back. */
async function connect(app, more = {}) {
  const said = world.says; world.says = 'yes';
  const start = await ask(app, {action: 'connect', ...(app === 'shopify' ? {shop: 'my-store'} : {}), ...more});
  assert.equal(start.status, 200, app + ' ' + JSON.stringify(start.data));
  const asked = new URL(start.data.url).searchParams, cookie = [].concat(start.headers['Set-Cookie'])[0].split(';')[0];
  const state = app === 'wordpress' ? new URL(asked.get('success_url')).searchParams.get('state') : asked.get('state');
  let query = app === 'wordpress' ? {state, site_url: 'https://shop.example', user_login: 'editor', password: 'abcdEFGH1234ijklMNOP5678'} : {state, code: 'provider-code'};
  if (app === 'shopify') {
    query = {shop: 'my-store.myshopify.com', timestamp: '1', ...query};
    const message = new URLSearchParams(Object.keys(query).sort().map(k => [k, query[k]])).toString();
    query.hmac = crypto.createHmac('sha256', 'secret').update(message).digest('hex');
  }
  const back = await ask(app, null, 'GET', '/api/' + app + '/?' + new URLSearchParams(query), {cookie});
  assert.doesNotMatch(back.headers.Location, /problem/, app + ' ' + back.headers.Location);
  world.says = said;
}
/** One ordinary use of the app that has to reach the service. */
const USE = {google: {action: 'properties'}, bing: {action: 'sites'}, github: {action: 'repos'}, microsoft: {action: 'replies'}, slack: {action: 'test'},
  shopify: {action: 'items'}, webflow: {action: 'sites'}, wordpress: {action: 'draft_status', post_id: 9}};
const use = app => ask(app, USE[app]);
function fresh() {
  Object.assign(world, {says: 'yes', records: new Map(), puts: [], calls: [], turn: 0, notesBroken: false, life: 0, more: null});
  // The list of what Citebase sent to WordPress, so a draft can be looked at.
  world.records.set('key-value-stores/store1/records/p.my-shop.wordpress.log', {items: [{kind: 'draft', type: 'post', post_id: 9, title: 'A', at: '2026-12-01T10:00:00Z'}]});
}
module.exports = {SITE, reply, APPS, world, handlers, ask, connect, use, fresh, sleepers, names: Object.keys(APPS)};
