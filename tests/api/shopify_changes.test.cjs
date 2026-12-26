'use strict';
// Shopify: the look before a change to a live store, Undo, and what happens when Shopify stops answering halfway.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const auth = require('../../site/api/_lib/shopify-auth');
const admin = require('../../site/api/_lib/shopify-admin');
const actor = require('../../site/api/actor');
const session = require('../../site/api/session');

const records = new Map();
actor.projectStorage = async () => ({id: 'store1', access: 'RESTRICTED'});
actor.apifyStorage = async (_, path, opt) => { if (opt) { records.set(path, opt.body); return null; } return records.get(path) ?? null; };
session.trustedPost = () => true;
session.actorCredential = () => 'apify-fixture';
const handler = require('../../site/api/shopify');

const KEY = crypto.randomBytes(32), SHOP = 'acme-payroll.myshopify.com', BASE = 'key-value-stores/store1/records/';
Object.assign(process.env, {CITEBASE_SHOPIFY_CLIENT_ID: 'c', CITEBASE_SHOPIFY_CLIENT_SECRET: 's', CITEBASE_SHOPIFY_TOKEN_KEY: KEY.toString('base64'), CITEBASE_SHOPIFY_REDIRECT_URI: 'https://citebase.test/api/shopify/'});
const ID = 'act-' + 'a'.repeat(32), ARTICLE_ID = 'act-' + 'b'.repeat(32);
async function post(action, extra = {}) {
  const res = {setHeader() {}, end(v) { this.data = JSON.parse(v); }};
  await handler({method: 'POST', url: '/api/shopify/', body: {project: 'site-one', action, ...extra}, headers: {}}, res);
  return res;
}
const dropped = () => { throw Object.assign(new TypeError('fetch failed'), {cause: {code: 'ECONNRESET'}}); };

// One store with a product, a page and a blog. state.lose: 'before' or 'after' drops the answer of a change.
function store(t, opts = {}) {
  records.clear();
  records.set(BASE + 'oauth.shopify.site-one.store', {ciphertext: auth.crypt(KEY, 'store1|site-one|shopify', {shop: SHOP, access: 'token', access_until: Date.now() + 3600000, refresh: 'r', refresh_until: null})});
  const state = {lose: null, down: false, seo: {title: 'Words typed by the owner', description: 'Old description'}, articles: [], writes: [], gone: false,
    actions: [{id: ID, revision: 3, approval_revision: 3, status: 'approved', title: 'Fix kit title', page_url: 'https://shop.example/products/payroll-kit', before_title: 'Old kit', after_title: 'Payroll kit for shops', finding_id: '', ...opts.action}], ...opts.state};
  const change = answer => { if (state.lose === 'before') dropped(); if (state.lose === 'throttled') return Response.json({errors: [{message: 'Throttled', extensions: {code: 'THROTTLED'}}]});
    if (state.lose === 'refused') return Response.json({data: answer(false)}); const data = answer(true); if (state.lose === 'after') dropped(); return Response.json({data}); };
  const no = {userErrors: [{message: 'Not allowed'}]};
  t.mock.method(global, 'fetch', async (url, o) => {
    url = String(url);
    const body = JSON.parse(o.body);
    if (url.includes('apify.actor/run')) {
      const {operation, data} = body.arguments;
      if (operation === 'actions_list') return Response.json({ok: true, result: {result: {actions: state.actions.map(a => ({...a}))}}});
      if (!data.id) { state.actions.push({...data, id: ARTICLE_ID, revision: 1}); return Response.json({ok: true, result: {result: {action: {}}}}); }
      const item = state.actions.find(a => a.id === data.id);
      if (item.revision !== data.expected_revision) return Response.json({ok: false});
      const {expected_revision, ...rest} = data;
      Object.assign(item, rest, {revision: item.revision + 1});
      return Response.json({ok: true, result: {result: {action: item}}});
    }
    if (state.down) return new Response('', {status: 503});
    const {query, variables: v} = body;
    if (query.includes('ByIdentifier')) return Response.json({data: {item: state.gone ? null : {id: 'gid://shopify/Product/9', handle: v.handle, title: 'Payroll kit', seo: {...state.seo}}}});
    if (query.includes('pages(')) return Response.json({data: {pages: {nodes: [{id: 'gid://shopify/Page/4', handle: 'about', title: 'About', titleTag: state.seo.title ? {value: state.seo.title} : null, descriptionTag: null}]}}});
    if (query.includes('productUpdate')) return change(yes => { if (!yes) return {productUpdate: no}; state.writes.push(v.product.seo); if (!opts.ignores) Object.assign(state.seo, v.product.seo); return {productUpdate: {product: {id: v.product.id, seo: {...state.seo}}, userErrors: []}}; });
    if (query.includes('metafieldsSet')) return change(() => { state.writes.push(v.fields); state.seo.title = v.fields[0].value; return {metafieldsSet: {metafields: v.fields.map(f => ({key: f.key, value: f.value})), userErrors: []}}; });
    if (query.includes('metafieldsDelete')) return change(() => { state.writes.push({deleted: v.fields}); state.seo.title = ''; return {metafieldsDelete: {deletedMetafields: v.fields, userErrors: []}}; });
    if (query.includes('articleCreate')) return change(yes => { if (!yes) return {articleCreate: no}; const n = 100 + state.articles.length, a = {id: 'gid://shopify/Article/' + n, handle: 'a-' + n, title: v.article.title, body: v.article.body, isPublished: false,
      createdAt: new Date().toISOString(), blog: {id: v.article.blogId, title: 'News', handle: 'news'}}; state.articles.push(a); return {articleCreate: {article: a, userErrors: []}}; });
    if (query.includes('articleUpdate')) return change(() => { const a = state.articles.find(x => x.id === v.id); a.isPublished = true; return {articleUpdate: {article: a, userErrors: []}}; });
    if (query.includes('articles(')) return Response.json({data: {articles: {nodes: state.articles}}});
    if (query.includes('article(')) return Response.json({data: {article: state.articles.find(a => a.id === v.id) || null}});
    if (query.includes('blogs(')) return Response.json({data: {blogs: {nodes: []}}});
    throw Error('Unexpected ' + query);
  });
  return state;
}
const looked = async (action = 'fix_look') => { const r = await post(action, {action_id: ID}); assert.equal(r.statusCode, 200, JSON.stringify(r.data)); return r.data; };
const send = async (more = {}) => post('send_fix', {action_id: ID, seen: (await looked()).seen, confirm: true, ...more});

test('the question names only the fields that really change, with now and new', async t => {
  const state = store(t);
  const look = await looked();
  assert.deepEqual(look.fields, [{key: 'search_title', label: 'Search title', now: 'Words typed by the owner', new: 'Payroll kit for shops', same: false}]);
  assert.equal(look.changed, 'The title changed since you approved this fix.');
  assert.equal(state.writes.length, 0);
  const r = await send();
  assert.equal(r.statusCode, 200, JSON.stringify(r.data));
  assert.deepEqual(state.writes, [{title: 'Payroll kit for shops'}], 'the description is left alone');
  assert.equal(r.data.action_recorded, true);
  assert.equal(state.actions[0].status, 'done');
});

test('a store that changed after the look stops the send, and nothing is written', async t => {
  const state = store(t), {seen} = await looked();
  state.seo.title = 'Typed a minute ago';
  const r = await post('send_fix', {action_id: ID, seen, confirm: true});
  assert.equal(r.statusCode, 409);
  assert.equal(r.data.look.fields[0].now, 'Typed a minute ago');
  assert.equal((await post('send_fix', {action_id: ID, revision: 3, confirm: true})).statusCode, 409, 'a page from before this release');
  assert.equal((await post('send_fix', {action_id: ID, seen: r.data.look.seen})).statusCode, 400, 'needs a yes');
  assert.equal(state.writes.length, 0);
});

test('Undo puts exactly the old words back and the to-do on the list, once', async t => {
  const state = store(t, {action: {after_description: 'New description'}});
  state.seo.description = '';
  await send();
  const sent = (await post('items')).data.sent;
  assert.deepEqual(sent.map(s => [s.action_id, s.kind, s.handle]), [[ID, 'product', 'payroll-kit']]);
  state.seo.title = 'Changed by hand';
  const look = await looked('undo_look');
  assert.match(look.changed, /changed after Citebase/);
  const r = await post('undo', {action_id: ID, seen: look.seen, confirm: true});
  assert.equal(r.statusCode, 200, JSON.stringify(r.data));
  assert.deepEqual(state.writes.at(-1), {title: 'Words typed by the owner', description: ''});
  assert.equal(state.actions[0].status, 'open');
  assert.match(state.actions[0].outcome, /old words were put back in Shopify/);
  assert.equal((await post('undo', {action_id: ID, seen: look.seen, confirm: true})).statusCode, 409);
  assert.deepEqual((await post('items')).data.sent, []);
});

test('Undo on a page that had no search title removes the one we added', async t => {
  const state = store(t, {action: {page_url: 'https://shop.example/pages/about'}, state: {seo: {title: '', description: ''}}});
  await send();
  const look = await looked('undo_look');
  await post('undo', {action_id: ID, seen: look.seen, confirm: true});
  assert.deepEqual(state.writes.at(-1), {deleted: [{ownerId: 'gid://shopify/Page/4', namespace: 'global', key: 'title_tag'}]});
});

test('a product that is gone, and a receipt from before this release', async t => {
  const state = store(t);
  records.set(BASE + 'p.site-one.shopify.fix.' + ID + '.3', {provider: 'shopify', action_id: ID, sent_at: 'x'});
  assert.deepEqual((await post('items')).data.sent, []);
  assert.match((await post('undo_look', {action_id: ID})).data.error, /did not keep the old words/);
  await send();
  state.gone = true;
  assert.match((await post('undo_look', {action_id: ID})).data.error, /no longer in Shopify/);
  assert.match((await post('fix_look', {action_id: ID})).data.error, /Approve this item/);
});

test('words the store has already, and words it does not take', async t => {
  let state = store(t, {state: {seo: {title: 'Payroll kit for shops', description: ''}}});
  assert.equal((await looked()).already, true);
  assert.equal((await send()).data.already, true);
  assert.equal(state.writes.length, 0); assert.equal(state.actions[0].status, 'done');
  state = store(t, {ignores: true});
  const r = await send();
  assert.deepEqual(r.data.ignored, ['Search title']); assert.equal(state.actions[0].status, 'approved');
});

test('no answer, a clear no and a busy store are three different things', async t => {
  const state = store(t);
  state.lose = 'after';
  let r = await send();
  assert.equal(r.data.lost, true); assert.match(r.data.error, /^We don’t know if it arrived\. Shopify/);
  state.lose = null;
  assert.equal((await looked()).arrived, true);
  assert.equal((await post('items')).data.sent.length, 1, 'it can be undone');
  Object.assign(state.seo, {title: 'Again other words'}); state.lose = 'refused';
  r = await send();
  assert.match(r.data.error, /did not accept the change: Not allowed/); assert.equal(r.data.lost, undefined);
  state.lose = 'throttled';
  r = await send();
  assert.equal(r.data.error, 'Shopify is not answering. Nothing was changed. Try again in a minute.'); assert.equal(r.data.lost, undefined);
  state.down = true;
  r = await post('fix_look', {action_id: ID});
  assert.equal(r.statusCode, 503); assert.equal(r.data.error, 'Shopify is not answering. Nothing was changed. Try again in a minute.');
});

const ARTICLE = {blog_id: 'gid://shopify/Blog/7', title: 'Payroll for cafés & bars', body: 'Intro\n\n- one', confirm: true};
test('an article whose answer got lost is looked for before another one is made', async t => {
  const state = store(t);
  state.lose = 'after';
  assert.equal((await post('article_draft', ARTICLE)).data.lost, true);
  state.lose = null;
  let r = await post('article_find', ARTICLE);
  assert.equal(r.data.found, true); assert.match(r.data.url, /^https:\/\/acme-payroll\.myshopify\.com\/admin\/articles\/100$/);
  assert.equal(state.actions.at(-1).finding_id, 'shopify-article/100', 'it is in To-do, so it can be published');
  r = await post('article_draft', ARTICLE);
  assert.equal(r.data.duplicate, true); assert.equal(state.articles.length, 1);
  r = await post('article_draft', {...ARTICLE, again: true});
  assert.equal(r.data.duplicate, undefined); assert.equal(state.articles.length, 2);
  state.lose = 'before';
  const other = {...ARTICLE, title: 'Another'};
  await post('article_draft', other); state.lose = null;
  assert.deepEqual((await post('article_find', other)).data, {found: false});
});

test('publishing whose answer got lost: the store tells, and finishing does not publish twice', async t => {
  const state = store(t);
  await post('article_draft', ARTICLE);
  const item = state.actions.at(-1);
  Object.assign(item, {status: 'approved', approval_revision: 1});
  assert.equal((await post('article_status', {action_id: ARTICLE_ID})).data.published, false);
  state.lose = 'after';
  assert.equal((await post('article_publish', {action_id: ARTICLE_ID, revision: 1, confirm: true})).data.lost, true);
  state.lose = 'before';
  assert.equal((await post('article_status', {action_id: ARTICLE_ID})).data.published, true);
  const r = await post('article_publish', {action_id: ARTICLE_ID, revision: 1, confirm: true});
  assert.equal(r.statusCode, 200, 'nothing is left to write'); assert.equal(item.status, 'done');
  item.status = 'approved'; state.articles.length = 0;
  assert.match((await post('article_publish', {action_id: ARTICLE_ID, revision: item.revision, confirm: true})).data.error, /no longer in Shopify/);
});
