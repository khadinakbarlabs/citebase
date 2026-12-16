'use strict';
// Connect Shopify: sign-in (authorization code grant, expiring offline token), sending approved SEO
// fixes, hidden article drafts and approved publishing, plus Shopify's mandatory privacy webhooks.
const crypto = require('node:crypto');
const {trustedPost, actorCredential, googleCallbackCredential} = require('./session');
const {projectStorage, apifyStorage} = require('./actor');
const auth = require('./_lib/shopify-auth');
const admin = require('./_lib/shopify-admin');

const COOKIE = '__Host-cbshopify';
const ACTOR = 'https://khadinakbar--citebase.apify.actor/run';
const PROJECT = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const ACTION_ID = /^(?:act|legacy)-[0-9a-f]{32}$/;
const ARTICLE = /^shopify-article\/(\d{1,20})$/;
const MAX_BODY = 262144;
const FLOW_MS = 600000;

class Refusal extends Error { constructor(status, message) { super(message); this.status = status; } }
const reconnect = () => new Refusal(409, 'Shopify asked to sign in again. Choose Reconnect Shopify.');

function settings() {
  const clientId = process.env.CITEBASE_SHOPIFY_CLIENT_ID, secret = process.env.CITEBASE_SHOPIFY_CLIENT_SECRET;
  const redirectUri = process.env.CITEBASE_SHOPIFY_REDIRECT_URI;
  const key = Buffer.from(process.env.CITEBASE_SHOPIFY_TOKEN_KEY || '', 'base64');
  if (!clientId || !secret || !redirectUri || key.length !== 32) return null;
  let url;
  try { url = new URL(redirectUri); } catch { return null; }
  if (url.protocol !== 'https:' || !['/api/shopify', '/api/shopify/'].includes(url.pathname) || url.href !== url.origin + url.pathname) return null;
  return {clientId, secret, redirectUri, key, origin: url.origin};
}

async function request(url, options) {
  const res = await fetch(url, {...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000)});
  if (!res.ok) { await res.body?.cancel(); const e = new Error('Upstream unavailable'); e.status = res.status; e.shopify = new URL(url).hostname.endsWith('.myshopify.com'); throw e; }
  const chunks = []; let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > 4 * 1024 * 1024) throw Error('Reply too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** The exact request bytes; webhooks are signed over them, so nothing may parse the body first. */
async function rawBody(req) {
  if (typeof req[Symbol.asyncIterator] === 'function' && !req.readableEnded) {
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new Refusal(413, 'Request too large.');
      chunks.push(Buffer.from(chunk));
    }
    if (size) return Buffer.concat(chunks);
  }
  if (req.readableEnded && typeof req.read === 'function') { const replay = req.read(); if (replay) return Buffer.from(replay); }
  const body = req.body;
  const raw = body == null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  if (raw.length > MAX_BODY) throw new Refusal(413, 'Request too large.');
  return raw;
}

function cookieValue(req) {
  return (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) || '';
}
const flowCookie = (value, seconds) => COOKIE + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + seconds;

/** The project's restricted Apify store and its sealed Shopify record. */
async function projectContext(access, project, env) {
  if (typeof project !== 'string' || !PROJECT.test(project)) throw new Refusal(400, 'Choose a saved project.');
  const api = (path, opts) => apifyStorage(access, path, opts);
  const store = await projectStorage('dashboard_storage_review', {project}, api);
  if (store.access !== 'RESTRICTED') throw new Refusal(409, 'Set this project store to Restricted in Apify before connecting Shopify.');
  const base = 'key-value-stores/' + store.id + '/records/';
  const binding = store.id + '|' + project + '|shopify';
  const record = base + 'oauth.shopify.' + project + '.store';
  return {api, base, binding, project,
    save: value => api(record, {method: 'PUT', body: {ciphertext: auth.crypt(env.key, binding, value)}}),
    load: async () => { const s = await api(record); return s?.ciphertext ? auth.crypt(env.key, binding, s.ciphertext, true) : null; }};
}

const tokenUrl = shop => 'https://' + shop + '/admin/oauth/access_token';
const grant = (shop, params) => request(tokenUrl(shop), {method: 'POST',
  headers: {'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json'}, body: new URLSearchParams(params).toString()});

/** A usable access token. Expired ones are refreshed and the new pair is saved before use. */
async function liveToken(ctx, env, conn) {
  if (conn.access_until > Date.now() + 60000) return conn.access;
  if (!conn.refresh || (conn.refresh_until && conn.refresh_until < Date.now())) { await ctx.save({}); throw reconnect(); }
  let reply;
  try { reply = await grant(conn.shop, {client_id: env.clientId, client_secret: env.secret, grant_type: 'refresh_token', refresh_token: conn.refresh}); }
  catch (error) { if (error.status === 400 || error.status === 401) { await ctx.save({}); throw reconnect(); } throw error; }
  const fresh = auth.tokens(reply, Date.now());
  if (!fresh) throw reconnect();
  await ctx.save({shop: conn.shop, ...fresh});
  return fresh.access;
}

async function webhook(req, res, env, send) {
  const raw = await rawBody(req);
  if (!env || !auth.verifyWebhook(raw, req.headers['x-shopify-hmac-sha256'], env.secret)) return send(401, {error: 'Unauthorized'});
  // Citebase keeps no Shopify customer or order data, so data requests and redactions have nothing to
  // return or erase. A store's sealed sign-in lives in its Citebase user's own private Apify storage and
  // stops working when the app is uninstalled; the user removes it with Disconnect.
  const topic = String(req.headers['x-shopify-topic'] || '');
  return send(200, {received: true, topic: auth.COMPLIANCE_TOPICS.includes(topic) ? topic : 'ignored', customer_data_held: false});
}

async function callback(req, res, env, send) {
  const query = new URL(req.url, env.origin).searchParams;
  const sealed = cookieValue(req);
  res.setHeader('Set-Cookie', flowCookie('', 0));
  if (!auth.verifyQuery(query, env.secret)) return send(400, {error: 'This Shopify reply could not be checked. Start again from Connections.'});
  const shop = auth.normalShop(query.get('shop') || '');
  if (!shop || shop !== query.get('shop')) return send(400, {error: 'This is not a Shopify store address.'});
  let flow = null;
  try { flow = sealed ? auth.crypt(env.key, 'shopify-flow', sealed, true) : null; } catch { flow = null; }
  // Opening the app from Shopify admin (no code, no Citebase flow) leads to the dashboard.
  if (!flow && !query.get('code')) { res.statusCode = 303; res.setHeader('Location', env.origin + '/app/'); return res.end(); }
  const code = query.get('code');
  if (!flow || flow.expires < Date.now() || !auth.sameText(flow.state, query.get('state') || '') || flow.shop !== shop || !code || code.length > 512) {
    return send(400, {error: 'Shopify connection cancelled or expired. Start again from Connections.'});
  }
  const access = googleCallbackCredential(req);
  if (!access) return send(401, {error: 'Sign in to Citebase again, then reconnect Shopify.'});
  const ctx = await projectContext(access, flow.project, env);
  if (ctx.binding !== flow.binding) return send(403, {error: 'The signed-in project changed.'});
  const reply = await grant(shop, {client_id: env.clientId, client_secret: env.secret, code, expiring: '1'});
  const saved = auth.tokens(reply, Date.now());
  if (!saved || !auth.grantedAll(reply.scope)) throw new Refusal(400, 'Shopify did not grant the access Citebase asked for. Try connecting again.');
  await ctx.save({shop, ...saved});
  res.statusCode = 303; res.setHeader('Location', env.origin + '/app/#/p/' + flow.project + '/connections');
  return res.end();
}

/** Project work calls through the Citebase Actor, with the visitor's own Apify sign-in. */
function projectWork(access, project) {
  return async (operation, data) => {
    const credential = 'Bearer ' + access;
    const reply = await request(ACTOR, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Apify-Authorization': credential,
      'X-Citebase-Authorization': credential}, body: JSON.stringify({tool: 'project_work', arguments: {project, operation, data}})});
    if (reply.ok !== true || !reply.result?.result) throw new Refusal(409, 'Could not read this project’s actions. Reload and try again.');
    return reply.result.result;
  };
}

const approved = a => a.status === 'approved' && a.approval_revision != null;
function fixView(a) {
  const where = admin.target(a.page_url);
  return {id: a.id, revision: a.revision, title: a.title, page_url: a.page_url, kind: where && where.kind, handle: where && where.handle,
    after_title: a.after_title || '', after_description: a.after_description || ''};
}
function sorted(actions) {
  const fixes = actions.filter(a => approved(a) && a.page_url && (a.after_title || a.after_description)).map(fixView);
  const articles = actions.filter(a => ARTICLE.test(a.finding_id || '') && !['skipped', 'done'].includes(a.status)).map(a => ({id: a.id,
    revision: a.revision, title: a.title, status: a.status, approved: approved(a), article: 'gid://shopify/Article/' + ARTICLE.exec(a.finding_id)[1]}));
  return {fixes: fixes.filter(f => f.kind), other_fixes: fixes.filter(f => !f.kind).length, articles};
}

function findAction(actions, body) {
  if (!ACTION_ID.test(body.action_id || '') || !Number.isInteger(body.revision)) throw new Refusal(400, 'Choose an item from the list.');
  const action = (actions || []).find(a => a.id === body.action_id);
  if (!action || action.revision !== body.revision) throw new Refusal(409, 'This item changed since you opened the list. Review it again.');
  if (!approved(action)) throw new Refusal(409, 'Approve this item in Actions first. Citebase sends only what you approve.');
  return action;
}

const today = () => new Date().toISOString().slice(0, 10);
function field(value, max, required) {
  if (value == null || value === '') { if (required) throw new Refusal(400, 'Fill in the title and the article text.'); return ''; }
  if (typeof value !== 'string' || value.length > max) throw new Refusal(400, 'One of the fields is too long.');
  return value.trim();
}

async function sendFix(ctx, shop, gql, work, body) {
  const action = findAction((await work('actions_list', {})).actions, body);
  const where = admin.target(action.page_url);
  if (!where) throw new Refusal(400, 'Citebase can update product, collection and page addresses only.');
  const receiptKey = ctx.base + 'p.' + ctx.project + '.shopify.fix.' + action.id + '.' + action.revision;
  if (await ctx.api(receiptKey)) return {sent: true, already: true, kind: where.kind, handle: where.handle};
  const found = await admin.resolve(gql, where);
  if (!found) throw new Refusal(404, 'Your Shopify store has no ' + where.kind + ' called “' + where.handle + '”. Check the page address in this action.');
  const now = await admin.updateSeo(gql, found, {title: action.after_title, description: action.after_description});
  await ctx.api(receiptKey, {method: 'PUT', body: {provider: 'shopify', shop, action_id: action.id, revision: action.revision,
    kind: found.kind, handle: found.handle, resource: found.id, before: found.seo, after: now, sent_at: new Date().toISOString()}});
  const outcome = 'Sent to Shopify (' + shop + ') on ' + today() + ': new search title and description for ' + found.kind + ' “' + found.handle + '”.';
  let activitySaved = true;
  try { await work('action_save', {id: action.id, expected_revision: action.revision, status: 'done', outcome}); } catch { activitySaved = false; }
  return {sent: true, kind: found.kind, handle: found.handle, now, activity_saved: activitySaved};
}

async function draftArticle(ctx, shop, gql, work, body) {
  if (!/^gid:\/\/shopify\/Blog\/\d{1,20}$/.test(body.blog_id || '')) throw new Refusal(400, 'Choose one of your Shopify blogs.');
  const draft = {blogId: body.blog_id, title: field(body.title, 255, true), body: field(body.body, 100000, true),
    summary: field(body.summary, 2000), seoTitle: field(body.seo_title, 255), seoDescription: field(body.seo_description, 320), author: field(body.author, 120)};
  const article = await admin.createDraft(gql, draft);
  const number = /^gid:\/\/shopify\/Article\/(\d{1,20})$/.exec(article?.id || '');
  if (!number) throw new Refusal(502, 'Shopify did not confirm the draft. Check your Shopify blog before trying again.');
  await ctx.api(ctx.base + 'p.' + ctx.project + '.shopify.article.' + number[1], {method: 'PUT', body: {provider: 'shopify', shop,
    article: article.id, blog: article.blog && article.blog.handle, handle: article.handle, title: article.title, published: false, created_at: new Date().toISOString()}});
  let activitySaved = true;
  try {
    await work('action_save', {title: ('Publish blog article: ' + article.title).slice(0, 200), finding_id: 'shopify-article/' + number[1],
      evidence: 'Hidden draft created in Shopify (' + shop + ') on ' + today() + '. Read it in Shopify, then approve this action to publish it.', owner: 'you', status: 'open'});
  } catch { activitySaved = false; }
  return {created: true, article: article.id, handle: article.handle, blog: article.blog && article.blog.title, published: false, activity_saved: activitySaved};
}

async function publishArticle(ctx, shop, gql, work, body) {
  const action = findAction((await work('actions_list', {})).actions, body);
  const number = ARTICLE.exec(action.finding_id || '');
  if (!number) throw new Refusal(400, 'This action is not a Shopify article.');
  const receiptKey = ctx.base + 'p.' + ctx.project + '.shopify.article.' + number[1];
  const receipt = await ctx.api(receiptKey);
  if (!receipt || receipt.shop !== shop) throw new Refusal(409, 'This article was not created by Citebase in the connected store.');
  const article = await admin.publish(gql, 'gid://shopify/Article/' + number[1]);
  if (!article || article.isPublished !== true) throw new Refusal(502, 'Shopify did not confirm publishing. Check the article in Shopify.');
  await ctx.api(receiptKey, {method: 'PUT', body: {...receipt, published: true, published_at: new Date().toISOString()}});
  let activitySaved = true;
  try { await work('action_save', {id: action.id, expected_revision: action.revision, status: 'done', outcome: 'Published in Shopify (' + shop + ') on ' + today() + '.'}); }
  catch { activitySaved = false; }
  return {published: true, handle: article.handle, blog: article.blog && article.blog.handle, activity_saved: activitySaved};
}

async function readRequest(req) {
  try { return JSON.parse((await rawBody(req)).toString('utf8') || '{}'); }
  catch (error) { if (error instanceof Refusal) throw error; return null; }
}

async function dashboard(req, res, env, send) {
  if (!trustedPost(req)) return send(403, {error: 'Open your Citebase dashboard.'});
  const access = actorCredential(req);
  if (!access) return send(401, {error: 'Sign in again.'});
  const body = await readRequest(req);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return send(400, {error: 'Send a Shopify request from Connections.'});
  if (!env) return send(body.action === 'status' ? 200 : 503, {configured: false, error: 'Shopify connections are not switched on for this Citebase website yet.'});
  const ctx = await projectContext(access, body.project, env);
  if (body.action === 'connect') {
    const shop = auth.normalShop(body.shop);
    if (!shop) return send(400, {error: 'Enter your store’s Shopify address. It ends in .myshopify.com.'});
    const state = crypto.randomBytes(32).toString('base64url');
    const flow = {binding: ctx.binding, project: ctx.project, shop, state, expires: Date.now() + FLOW_MS};
    res.setHeader('Set-Cookie', flowCookie(auth.crypt(env.key, 'shopify-flow', flow), FLOW_MS / 1000));
    return send(200, {url: auth.authorizeUrl({shop, clientId: env.clientId, redirectUri: env.redirectUri, state})});
  }
  const conn = await ctx.load();
  if (body.action === 'status') return send(200, {configured: true, connected: !!conn?.refresh, shop: conn?.refresh ? conn.shop : null});
  if (body.action === 'disconnect') { await ctx.save({}); return send(200, {disconnected: true}); }
  if (!conn?.refresh) return send(409, {error: 'Connect your Shopify store first.'});
  const gql = admin.client(conn.shop, await liveToken(ctx, env, conn), request);
  const work = projectWork(access, ctx.project);
  if (body.action === 'items') {
    const [list, blogs] = await Promise.all([work('actions_list', {}), admin.blogs(gql)]);
    return send(200, {shop: conn.shop, ...sorted(list.actions || []), blogs});
  }
  const run = {send_fix: sendFix, article_draft: draftArticle, article_publish: publishArticle}[body.action];
  if (!run) return send(400, {error: 'Unknown action.'});
  if (body.confirm !== true) return send(400, {error: 'Confirm this change first.'});
  return send(200, await run(ctx, conn.shop, gql, work, body));
}

module.exports = async function shopifyHandler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const send = (status, data) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(data)); };
  const env = settings();
  try {
    if (req.method === 'POST' && req.headers['x-shopify-hmac-sha256'] !== undefined) return await webhook(req, res, env, send);
    if (req.method === 'GET') return env ? await callback(req, res, env, send) : send(503, {error: 'Shopify connections are not switched on.'});
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(405, {error: 'Method unavailable.'}); }
    return await dashboard(req, res, env, send);
  } catch (error) {
    if (error instanceof Refusal || error instanceof admin.ShopifyRefusal) return send(error.status || 409, {error: error.message});
    if (error?.shopify && (error.status === 401 || error.status === 403)) return send(409, {error: 'Shopify refused access. Choose Reconnect Shopify.'});
    return send(400, {error: 'Could not confirm this Shopify change. Check your store and the project’s Actions before trying again.'});
  }
};
