'use strict';
// Connect Shopify: sign-in checks, sealed tokens, approval gate, SEO updates, article drafts, privacy webhooks.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const auth = require('../../site/api/_lib/shopify-auth');
const admin = require('../../site/api/_lib/shopify-admin');
const actor = require('../../site/api/actor');
const session = require('../../site/api/session');

const records = new Map();
let storeAccess = 'RESTRICTED';
actor.projectStorage = async () => ({id: 'store1', access: storeAccess});
actor.apifyStorage = async (_, path, opt) => {
  if (opt) { records.set(path, opt.body); return null; }
  return records.has(path) ? records.get(path) : null;
};
session.trustedPost = req => req.headers.origin === 'https://citebase.test';
session.actorCredential = () => 'apify-fixture';
session.googleCallbackCredential = () => 'apify-fixture';
const handler = require('../../site/api/shopify');

const SECRET = 'shopify-secret-fixture';
const env = {CITEBASE_SHOPIFY_CLIENT_ID: 'client-fixture', CITEBASE_SHOPIFY_CLIENT_SECRET: SECRET,
  CITEBASE_SHOPIFY_TOKEN_KEY: crypto.randomBytes(32).toString('base64'), CITEBASE_SHOPIFY_REDIRECT_URI: 'https://citebase.test/api/shopify/'};
const ENV_NAMES = Object.keys(env);
function switchOn() { Object.assign(process.env, env); }
function switchOff() { ENV_NAMES.forEach(k => delete process.env[k]); }

async function run(method, url, body, headers = {}) {
  const res = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.data = v ? JSON.parse(v) : null; }};
  await handler({method, url, body, headers: {origin: 'https://citebase.test', ...headers}}, res);
  return res;
}
const post = (action, extra = {}, headers) => run('POST', '/api/shopify/', {project: 'site-one', action, ...extra}, headers);
function signed(params) {
  const sorted = Object.keys(params).sort().map(k => [k, params[k]]);
  const hmac = crypto.createHmac('sha256', SECRET).update(new URLSearchParams(sorted).toString()).digest('hex');
  return new URLSearchParams({...params, hmac}).toString();
}
const hook = raw => crypto.createHmac('sha256', SECRET).update(raw).digest('base64');

/* ---------- helpers ---------- */
test('store address: accepts the myshopify address in common forms and nothing else', () => {
  assert.equal(auth.normalShop('My-Store'), 'my-store.myshopify.com');
  assert.equal(auth.normalShop('https://my-store.myshopify.com/admin'), 'my-store.myshopify.com');
  for (const bad of ['evil.com', 'my-store.myshopify.com.evil.com', '-x.myshopify.com', 'a b', 'shop@evil.com', '', null, 'x'.repeat(300)]) {
    assert.equal(auth.normalShop(bad), null, String(bad).slice(0, 40));
  }
});

test('redirect signature: valid in both signed forms, refused when tampered or repeated', () => {
  const params = {code: 'abc', shop: 'my-store.myshopify.com', state: 'xyz', timestamp: '1', host: 'YWRtaW4=='};
  assert.equal(auth.verifyQuery(new URLSearchParams(signed(params)), SECRET), true);
  const plain = Object.keys(params).sort().map(k => k + '=' + params[k]).join('&');
  const plainHmac = crypto.createHmac('sha256', SECRET).update(plain).digest('hex');
  assert.equal(auth.verifyQuery(new URLSearchParams({...params, hmac: plainHmac}), SECRET), true);
  const tampered = new URLSearchParams(signed(params)); tampered.set('shop', 'other.myshopify.com');
  assert.equal(auth.verifyQuery(tampered, SECRET), false);
  const repeated = new URLSearchParams(signed(params)); repeated.append('shop', 'my-store.myshopify.com');
  assert.equal(auth.verifyQuery(repeated, SECRET), false);
  assert.equal(auth.verifyQuery(new URLSearchParams(signed(params)), 'other-secret'), false);
});

test('expiring token reply: keeps both tokens with their expiry; incomplete replies are refused', () => {
  const t = auth.tokens({access_token: 'a', refresh_token: 'r', expires_in: 3600, refresh_token_expires_in: 7776000, scope: 'write_products,write_content'}, 1000);
  assert.deepEqual(t, {access: 'a', access_until: 3601000, refresh: 'r', refresh_until: 7776001000, scope: 'write_products,write_content'});
  assert.equal(auth.tokens({access_token: 'a', scope: 'write_products'}, 0), null, 'a non-expiring token is not accepted');
  assert.equal(auth.grantedAll('write_products,write_content'), true);
  assert.equal(auth.grantedAll('write_products'), false);
  const url = new URL(auth.authorizeUrl({shop: 's.myshopify.com', clientId: 'c', redirectUri: 'https://x/api/shopify/', state: 'n'}));
  assert.equal(url.searchParams.get('scope'), 'write_products,write_content');
  assert.equal(url.searchParams.has('grant_options[]'), false, 'offline token, not per-user');
});

test('store page address maps to the right Shopify item', () => {
  assert.deepEqual(admin.target('https://shop.com/products/blue-shirt'), {kind: 'product', handle: 'blue-shirt'});
  assert.deepEqual(admin.target('https://shop.com/fr/collections/summer'), {kind: 'collection', handle: 'summer'});
  assert.deepEqual(admin.target('https://shop.com/collections/summer/products/hat'), {kind: 'product', handle: 'hat'});
  assert.deepEqual(admin.target('https://shop.com/pages/about-us'), {kind: 'page', handle: 'about-us'});
  for (const other of ['https://shop.com/', 'https://shop.com/blogs/news/post', 'https://shop.com/products/a/b', 'not a url']) assert.equal(admin.target(other), null);
});

test('article text becomes safe HTML: typed HTML is shown, never run', () => {
  const html = admin.toHtml('# Title\n\nHello <script>alert(1)</script> **bold** [x](https://a.com)\n\n- one\n- two\n\n[bad](javascript:alert(1))');
  assert.match(html, /<h2>Title<\/h2>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<a href="https:\/\/a.com">x<\/a>/);
  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.doesNotMatch(html, /href="javascript/);
});

test('tables, pictures and slanted text in an article become real HTML, and only safe HTML', () => {
  const html = admin.toHtml('## Plans\n\n| Plan | Seats |\n| --- | --- |\n| **Small** | 5 <b>x</b> |\n\n![A "blue" chart](https://acme.io/chart.png)\n\nThis is *new*.\n\n- one\n  - deeper');
  assert.match(html, /<h3>Plans<\/h3>/);
  assert.match(html, /<table><thead><tr><th>Plan<\/th><th>Seats<\/th><\/tr><\/thead><tbody><tr><td><strong>Small<\/strong><\/td><td>5 &lt;b&gt;x&lt;\/b&gt;<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<img src="https:\/\/acme\.io\/chart\.png" alt="A &quot;blue&quot; chart">/);
  assert.match(html, /<em>new<\/em>/);
  assert.match(html, /<ul><li>one<ul><li>deeper<\/li><\/ul><\/li><\/ul>/);
});

test('an article picture that is not a safe https address is never loaded, and nothing typed becomes an attribute', () => {
  const bad = ['![a](http://acme.io/a.png)', '![a](javascript:alert(1))', '![a](data:image/svg+xml,<svg onload=alert(1)>)', '![x" onerror="alert(1)](https://acme.io/a.png)',
    '![a](https://acme.io/a.png"onerror="alert(1))', '| <img src=x onerror=alert(1)> |\n| --- |\n| <script>alert(1)</script> |', '[a](https://acme.io/"onclick="alert(1))'];
  for (const text of bad) {
    const tags = admin.toHtml(text).match(/<[^>]*>/g) || [];
    for (const tag of tags) assert.match(tag, /^<\/?(p|table|thead|tbody|tr|th|td)>$|^<\/a>$|^<a href="https?:\/\/[^"\s]*">$|^<img src="https:\/\/[^"\s]*" alt="[^"]*">$/, text);
  }
  assert.doesNotMatch(admin.toHtml(bad[0]), /<img/);
  assert.match(admin.toHtml(bad[0]), /href="http:\/\/acme\.io\/a\.png"/, 'it is a link instead of being dropped');
});

test('page SEO uses the global title_tag and description_tag metafields', async () => {
  let sent;
  const gql = async (query, variables) => { sent = {query, variables}; return {metafieldsSet: {metafields: [{key: 'title_tag', value: 'New'}], userErrors: []}}; };
  const now = await admin.updateSeo(gql, {kind: 'page', id: 'gid://shopify/Page/1', seo: {title: 'Old', description: 'Old d'}}, {title: ' New '});
  assert.match(sent.query, /metafieldsSet/);
  assert.deepEqual(sent.variables.fields, [{ownerId: 'gid://shopify/Page/1', namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: 'New'}]);
  assert.deepEqual(now, {title: 'New', description: 'Old d'});
  const refusing = async () => ({productUpdate: {product: null, userErrors: [{message: 'Title is too long'}]}});
  await assert.rejects(admin.updateSeo(refusing, {kind: 'product', id: 'p'}, {title: 'x'}), /did not accept the change: Title is too long/);
});

/* ---------- switched off ---------- */
test('without the four settings the card is Not available and nothing is called', async t => {
  switchOff();
  const calls = [];
  t.mock.method(global, 'fetch', async url => { calls.push(String(url)); return Response.json({}); });
  const status = await post('status');
  assert.equal(status.statusCode, 200);
  assert.equal(status.data.configured, false);
  assert.equal((await post('connect', {shop: 'a.myshopify.com'})).statusCode, 503);
  assert.equal((await run('GET', '/api/shopify/?shop=a.myshopify.com')).headers.Location, '/app/#/connections?card=shopify&problem=failed');
  assert.equal((await run('POST', '/api/shopify/', '{}', {'x-shopify-hmac-sha256': hook(Buffer.from('{}'))})).statusCode, 401);
  assert.deepEqual(calls, []);
});

/* ---------- privacy webhooks ---------- */
test('compliance webhooks: 200 with a valid signature over the raw body, 401 otherwise', async () => {
  switchOn();
  const raw = Buffer.from(JSON.stringify({shop_id: 1, shop_domain: 'a.myshopify.com', customer: {id: 2}}));
  for (const topic of auth.COMPLIANCE_TOPICS) {
    const ok = await run('POST', '/api/shopify/', raw, {origin: undefined, 'x-shopify-topic': topic, 'x-shopify-hmac-sha256': hook(raw)});
    assert.equal(ok.statusCode, 200, topic);
    assert.equal(ok.data.topic, topic);
    assert.equal(ok.data.customer_data_held, false);
  }
  const forged = await run('POST', '/api/shopify/', raw, {'x-shopify-topic': 'shop/redact', 'x-shopify-hmac-sha256': hook(Buffer.from('other'))});
  assert.equal(forged.statusCode, 401);
  assert.equal((await run('POST', '/api/shopify/', raw, {'x-shopify-hmac-sha256': 'not-base64'})).statusCode, 401);
});

/* ---------- full journey ---------- */
function shopifyFixture(state) {
  return async (url, opts) => {
    url = String(url);
    state.calls.push(url);
    if (url.endsWith('/admin/oauth/access_token')) {
      const form = new URLSearchParams(opts.body);
      state.grants.push(Object.fromEntries(form));
      if (state.refuseRefresh && form.get('grant_type') === 'refresh_token') return new Response('{"error":"invalid_request"}', {status: 401});
      const n = state.grants.length;
      return Response.json({access_token: 'shp-access-' + n, refresh_token: 'shp-refresh-' + n, expires_in: 3600, refresh_token_expires_in: 7776000, scope: 'write_products,write_content'});
    }
    if (url.includes('apify.actor/run')) {
      assert.equal(opts.headers['X-Citebase-Authorization'], 'Bearer apify-fixture');
      const {arguments: args} = JSON.parse(opts.body);
      assert.equal(args.project, 'site-one');
      assert.doesNotMatch(opts.body, /shp-access|shp-refresh/);
      state.work.push(args);
      if (args.operation === 'actions_list') return Response.json({ok: true, result: {result: {actions: state.actions}}});
      return Response.json({ok: true, result: {result: {action: {}}}});
    }
    if (url.endsWith('/admin/api/2026-10/graphql.json')) {
      assert.equal(opts.headers['X-Shopify-Access-Token'], state.expectToken);
      const {query, variables} = JSON.parse(opts.body);
      state.gql.push({query, variables});
      if (query.includes('blogs(')) return Response.json({data: {blogs: {nodes: [{id: 'gid://shopify/Blog/7', title: 'News', handle: 'news'}]}}});
      if (query.includes('productByIdentifier')) return Response.json({data: {item: {id: 'gid://shopify/Product/9', handle: variables.handle, title: 'Shirt', seo: {title: 'Old', description: 'Old d'}}}});
      if (query.includes('productUpdate')) return Response.json({data: {productUpdate: {product: {id: 'gid://shopify/Product/9', seo: variables.product.seo}, userErrors: []}}});
      if (query.includes('articleCreate')) return Response.json({data: {articleCreate: {article: {id: 'gid://shopify/Article/55', handle: 'post', title: variables.article.title, isPublished: false, blog: {id: 'gid://shopify/Blog/7', title: 'News', handle: 'news'}}, userErrors: []}}});
      if (query.includes('article(')) return Response.json({data: {article: {id: variables.id, handle: 'post', isPublished: false, blog: {handle: 'news'}}}});
      if (query.includes('articleUpdate')) return Response.json({data: {articleUpdate: {article: {id: variables.id, handle: 'post', isPublished: true, blog: {handle: 'news'}}, userErrors: []}}});
    }
    throw new Error('Unexpected call ' + url);
  };
}
const ID = 'act-' + 'a'.repeat(32), ARTICLE_ACTION = 'act-' + 'b'.repeat(32);
const fix = (extra = {}) => ({id: ID, revision: 3, title: 'Fix shirt title', page_url: 'https://shop.example/products/blue-shirt', status: 'approved',
  approval_revision: 3, after_title: 'Blue shirt | Shop', after_description: 'Soft cotton shirt.', finding_id: '', ...extra});

test('connect, callback, send an approved fix, draft and publish an approved article', async t => {
  switchOn(); records.clear(); storeAccess = 'RESTRICTED';
  const state = {calls: [], grants: [], work: [], gql: [], actions: [fix({status: 'open', approval_revision: null})], expectToken: 'shp-access-1'};
  t.mock.method(global, 'fetch', shopifyFixture(state));

  assert.equal((await post('connect', {shop: 'evil.com'})).statusCode, 400);
  assert.equal((await post('status', {}, {origin: 'https://foreign.test'})).statusCode, 403);
  const started = await post('connect', {shop: 'my-store'});
  const url = new URL(started.data.url);
  assert.equal(url.origin + url.pathname, 'https://my-store.myshopify.com/admin/oauth/authorize');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://citebase.test/api/shopify/');
  const cookie = started.headers['Set-Cookie'].split(';')[0];
  assert.match(started.headers['Set-Cookie'], /HttpOnly; Secure; SameSite=Lax/);
  const back = {code: 'code-1', shop: 'my-store.myshopify.com', state: url.searchParams.get('state'), timestamp: '1700000000'};

  // A refused return is a page visit: back to Connections with one word, nothing saved, nobody signed in.
  const before = JSON.stringify([...records]);
  const refused = async (query, location, why) => {
    const res = await run('GET', '/api/shopify/?' + query, null, {cookie});
    assert.deepEqual([res.statusCode, res.headers.Location, res.data], [303, location, null], why);
    assert.equal(JSON.stringify([...records]), before, 'nothing is saved');
    for (const line of [].concat(res.headers['Set-Cookie'] || [])) {
      assert.equal(line.split('=')[0], cookie.split('=')[0], 'only its own sign-in cookie may go');
      assert.match(line, /=; .*Max-Age=0$/);
    }
  };
  const {code, ...noCode} = back;
  await refused(signed({...back, state: 'wrong'}), '/app/#/connections?card=shopify&problem=expired');
  await refused(signed({...back, shop: 'other.myshopify.com'}), '/app/#/p/site-one/connections?card=shopify&problem=failed', 'another store');
  await refused(signed({...noCode, error: 'access_denied'}), '/app/#/p/site-one/connections?card=shopify&problem=cancelled');
  const unsigned = new URLSearchParams(signed(back)); unsigned.set('code', 'swapped');
  await refused(unsigned, '/app/#/p/site-one/connections?card=shopify&problem=failed', 'a changed reply does not match its signature');
  assert.equal(state.grants.length, 0, 'no code exchange before every check passes');

  const done = await run('GET', '/api/shopify/?' + signed(back), null, {cookie});
  assert.equal(done.statusCode, 303);
  assert.equal(done.headers.Location, 'https://citebase.test/app/#/p/site-one/connections');
  assert.equal(state.grants[0].expiring, '1', 'asks for an expiring offline token');
  assert.equal(state.grants[0].code, 'code-1');
  const sealed = JSON.stringify([...records]);
  assert.doesNotMatch(sealed, /shp-access|shp-refresh/, 'tokens are stored encrypted');
  assert.ok(records.has('key-value-stores/store1/records/oauth.shopify.site-one.store'));

  const status = await post('status');
  assert.ok(status.data.last_ok);
  assert.deepEqual({...status.data, last_ok: null}, {last_ok: null, configured: true, connected: true, access: 'ok', shop: 'my-store.myshopify.com'});

  // The fix is not approved yet: not listed, and sending it is refused.
  let items = await post('items');
  assert.equal(items.data.fixes.length, 0);
  assert.deepEqual(items.data.blogs, [{id: 'gid://shopify/Blog/7', title: 'News', handle: 'news'}]);
  assert.equal((await post('fix_look', {action_id: ID})).statusCode, 409);
  assert.equal(state.gql.some(c => c.query.includes('productUpdate')), false);

  state.actions = [fix(), fix({id: 'act-' + 'c'.repeat(32), page_url: 'https://shop.example/blogs/news/x'})];
  items = await post('items');
  assert.equal(items.data.fixes.length, 1);
  assert.equal(items.data.other_fixes, 1);
  assert.equal(items.data.fixes[0].kind, 'product');
  const {seen} = (await post('fix_look', {action_id: ID})).data;
  assert.equal((await post('send_fix', {action_id: ID, seen})).statusCode, 400, 'needs an explicit confirm');
  assert.equal((await post('send_fix', {action_id: ID, seen: 'old', confirm: true})).statusCode, 409, 'never without the last look');
  const sent = await post('send_fix', {action_id: ID, seen, confirm: true});
  assert.equal(sent.statusCode, 200);
  assert.equal(sent.data.handle, 'blue-shirt');
  const update = state.gql.find(c => c.query.includes('productUpdate'));
  assert.deepEqual(update.variables.product, {id: 'gid://shopify/Product/9', seo: {title: 'Blue shirt | Shop', description: 'Soft cotton shirt.'}});
  const receipt = records.get('key-value-stores/store1/records/p.site-one.shopify.fix.' + ID);
  assert.deepEqual(receipt.fields.map(f => f.before), ['Old', 'Old d']);
  const saved = state.work.find(w => w.operation === 'action_save');
  assert.equal(saved.data.status, 'done');
  assert.equal(saved.data.expected_revision, 3);
  assert.match(saved.data.outcome, /^Sent to Shopify on /);

  // Article: hidden draft first, then publishing only after approval in Actions.
  const draft = await post('article_draft', {blog_id: 'gid://shopify/Blog/7', title: 'How to wash cotton', body: 'Hello <b>x</b>', seo_title: 'Wash cotton', confirm: true});
  assert.equal(draft.statusCode, 200);
  assert.equal(draft.data.published, false);
  const create = state.gql.find(c => c.query.includes('articleCreate')).variables.article;
  assert.equal(create.isPublished, false);
  assert.match(create.body, /&lt;b&gt;/);
  assert.deepEqual(create.metafields, [{namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: 'Wash cotton'}]);
  const tracked = state.work.filter(w => w.operation === 'action_save').pop().data;
  assert.equal(tracked.finding_id, 'shopify-article/55');
  assert.equal(tracked.status, 'open');

  const article = {id: ARTICLE_ACTION, revision: 1, title: tracked.title, finding_id: 'shopify-article/55', status: 'open', approval_revision: null};
  state.actions = [article];
  assert.equal((await post('items')).data.articles[0].approved, false);
  assert.equal((await post('article_publish', {action_id: ARTICLE_ACTION, revision: 1, confirm: true})).statusCode, 409);
  assert.equal(state.gql.some(c => c.query.includes('articleUpdate')), false);
  state.actions = [{...article, revision: 2, status: 'approved', approval_revision: 2}];
  const published = await post('article_publish', {action_id: ARTICLE_ACTION, revision: 2, confirm: true});
  assert.equal(published.statusCode, 200);
  assert.equal(state.gql.find(c => c.query.includes('articleUpdate')).variables.article.isPublished, true);
  assert.equal(records.get('key-value-stores/store1/records/p.site-one.shopify.article.55').published, true);

  assert.equal((await post('disconnect')).data.disconnected, true);
  assert.equal((await post('status')).data.connected, false);
});

test('an expired access token is refreshed and the new pair saved; a refused refresh asks to sign in again', async t => {
  switchOn(); records.clear();
  const state = {calls: [], grants: [], work: [], gql: [], actions: [], expectToken: 'shp-access-2'};
  t.mock.method(global, 'fetch', shopifyFixture(state));
  const key = Buffer.from(env.CITEBASE_SHOPIFY_TOKEN_KEY, 'base64');
  const record = 'key-value-stores/store1/records/oauth.shopify.site-one.store';
  const binding = 'store1|site-one|shopify';
  records.set(record, {ciphertext: auth.crypt(key, binding, {shop: 'my-store.myshopify.com', access: 'old', access_until: Date.now() - 1000, refresh: 'shp-refresh-0', refresh_until: Date.now() + 86400000})});
  state.grants.push({});  // so the refresh reply is numbered 2
  const items = await post('items');
  assert.equal(items.statusCode, 200);
  const refresh = state.grants[1];
  assert.equal(refresh.grant_type, 'refresh_token');
  assert.equal(refresh.refresh_token, 'shp-refresh-0');
  assert.equal(auth.crypt(key, binding, records.get(record).ciphertext, true).refresh, 'shp-refresh-2', 'rotated refresh token saved');

  records.set(record, {ciphertext: auth.crypt(key, binding, {shop: 'my-store.myshopify.com', access: 'old', access_until: 0, refresh: 'dead', refresh_until: null})});
  state.refuseRefresh = true;
  const refused = await post('items');
  assert.equal(refused.statusCode, 409);
  assert.match(refused.data.error, /Shopify sign-in ended\. .*Sign in again/);
  assert.equal(refused.data.expired, true);
  const {connected, access, shop} = (await post('status')).data;
  assert.deepEqual([connected, access, shop], [true, 'ended', 'my-store.myshopify.com'], 'the store name stays for the way back');
});

test('connecting needs a restricted project store', async t => {
  switchOn(); storeAccess = 'FOLLOW_USER_SETTING';
  t.mock.method(global, 'fetch', async () => { throw new Error('no network expected'); });
  const r = await post('connect', {shop: 'my-store'});
  assert.equal(r.statusCode, 409);
  assert.match(r.data.error, /Restricted/);
  storeAccess = 'RESTRICTED';
});
