'use strict';
// Connect Shopify: sign-in (authorization code grant, expiring offline token), sending approved SEO
// fixes, hidden article drafts and approved publishing, plus Shopify's mandatory privacy webhooks.
const {trustedPost, actorCredential, googleCallbackCredential} = require('./session');
const {projectStorage, apifyStorage, NOT_RESTRICTED} = require('./actor');
const auth = require('./_lib/shopify-auth');
const admin = require('./_lib/shopify-admin');
const signIn = require('./_lib/connect-return');
const live = require('./_lib/live-page');
const {notes, isRefusal, codeOf, over} = require('./_lib/access');
const {createHash} = require('node:crypto');

const ACTOR = 'https://khadinakbar--citebase.apify.actor/run';
const PROJECT = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const ACTION_ID = /^(?:act|legacy)-[0-9a-f]{32}$/;
const ARTICLE = /^shopify-article\/(\d{1,20})$/;
const ARTICLE_ID = /^gid:\/\/shopify\/Article\/(\d{1,20})$/;
const MAX_BODY = 262144;

class Refusal extends Error { constructor(status, message) { super(message); this.status = status; } }
const ended = () => Object.assign(new Refusal(409, over('Shopify').error), {ended: true});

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
  if (!res.ok) { const e = new Error('Upstream unavailable'); e.code = await codeOf(res); e.status = res.status; e.shopify = new URL(url).hostname.endsWith('.myshopify.com'); throw e; }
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

/** The project's restricted Apify store and its sealed Shopify record. */
async function projectContext(access, project, env) {
  if (typeof project !== 'string' || !PROJECT.test(project)) throw new Refusal(400, 'Choose a saved project.');
  const api = (path, opts) => apifyStorage(access, path, opts);
  const store = await projectStorage('dashboard_storage_review', {project}, api);
  if (store.access !== 'RESTRICTED') throw Object.assign(new Refusal(409, NOT_RESTRICTED.error), {store: NOT_RESTRICTED.store});
  const base = 'key-value-stores/' + store.id + '/records/';
  const binding = store.id + '|' + project + '|shopify';
  const record = base + 'oauth.shopify.' + project + '.store';
  const ctx = {api, base, binding, project, note: notes(api, record), stored: null, sends: live.records(api, base, project, 'shopify'),
    save: async value => { const body = {ciphertext: auth.crypt(env.key, binding, value)}; await api(record, {method: 'PUT', body}); ctx.stored = body; },
    load: async () => { const s = ctx.stored = await api(record); try { return s?.ciphertext ? auth.crypt(env.key, binding, s.ciphertext, true) : null; } catch { return null; } }};
  return ctx;
}

const tokenUrl = shop => 'https://' + shop + '/admin/oauth/access_token';
const grant = (shop, params) => request(tokenUrl(shop), {method: 'POST',
  headers: {'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json'}, body: new URLSearchParams(params).toString()});

/** A usable access token. Expired ones are refreshed and the new pair is saved before use. A refused one stays saved, so the
 *  card still knows the store and can offer to sign in again. */
const usable = conn => conn?.access && conn.access_until > Date.now() + 60000;
async function liveToken(ctx, env, conn) {
  if (usable(conn)) return conn.access;
  if (!conn.refresh || (conn.refresh_until && conn.refresh_until < Date.now())) throw ended();
  let reply;
  try { reply = await grant(conn.shop, {client_id: env.clientId, client_secret: env.secret, grant_type: 'refresh_token', refresh_token: conn.refresh}); }
  catch (error) {
    // A renewal key works once. Another request may have used it and saved the next pair already.
    const latest = await ctx.load();
    if (usable(latest) && latest.refresh !== conn.refresh) return latest.access;
    if (isRefusal(error)) throw ended();
    throw [400, 401, 403].includes(error.status) ? live.busy('Shopify') : error;
  }
  const fresh = auth.tokens(reply, Date.now());
  if (!fresh) throw live.busy('Shopify');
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

/** The browser coming back from Shopify. It always gets a page: the dashboard, or Connections with one word. */
async function callback(req, res, env, visit) {
  const {query, flow} = visit, code = query.get('code');
  // Opening the app from Shopify admin (no code, no state, no Citebase flow) leads to the dashboard.
  if (!code && !query.get('state') && !query.get('error')) { res.statusCode = 303; res.setHeader('Location', '/app/'); return res.end(); }
  if (!flow) return visit.back(visit.reason);
  // Shopify signs its reply. Nothing in it is used before the signature, the store and the code are checked.
  const shop = auth.verifyQuery(query, env.secret) ? auth.normalShop(query.get('shop') || '') : null;
  if (!shop || shop !== query.get('shop') || flow.shop !== shop || !code || code.length > 512) return visit.back('failed');
  const access = await googleCallbackCredential(req, res);
  if (!access) return visit.back('signed-out');
  const ctx = await projectContext(access, flow.project, env);
  if (ctx.binding !== flow.binding) return visit.back('account');
  const reply = await grant(shop, {client_id: env.clientId, client_secret: env.secret, code, expiring: '1'}).catch(signIn.fromProvider);
  const saved = auth.tokens(reply, Date.now());
  if (!saved) return visit.back('failed');
  if (!auth.grantedAll(reply.scope)) return visit.back('access');
  await ctx.save({shop, ...saved});
  await ctx.note.began();
  res.statusCode = 303; res.setHeader('Location', env.origin + '/app/#/p/' + flow.project + '/connections');
  return res.end();
}

/** Project work calls through the Citebase Actor, with the visitor's own Apify sign-in. */
function projectWork(access, project) {
  return async (operation, data) => {
    const credential = 'Bearer ' + access;
    const reply = await request(ACTOR, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Apify-Authorization': credential,
      'X-Citebase-Authorization': credential}, body: JSON.stringify({tool: 'project_work', arguments: {project, operation, data}})})
      .catch(() => { throw live.busy('Citebase'); });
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

function allowed(action) {
  if (!action || !approved(action)) throw new Refusal(409, 'Approve this item in To-do first. Citebase sends only what you approve.');
  return action;
}
function findAction(actions, body) {
  if (!ACTION_ID.test(body.action_id || '') || !Number.isInteger(body.revision)) throw new Refusal(400, 'Choose an item from the list.');
  const action = (actions || []).find(a => a.id === body.action_id);
  if (!action || action.revision !== body.revision) throw new Refusal(409, 'This item changed since you opened the list. Review it again.');
  return allowed(action);
}

const today = live.today;
function field(value, max, required) {
  if (value == null || value === '') { if (required) throw new Refusal(400, 'Fill in the title and the article text.'); return ''; }
  if (typeof value !== 'string' || value.length > max) throw new Refusal(400, 'One of the fields is too long.');
  return value.trim();
}

const LABEL = {search_title: 'Search title', search_description: 'Search description'};
const nameOf = key => key === 'search_title' ? 'title' : 'description';
const seoNow = found => ({search_title: found.seo.title, search_description: found.seo.description});
function shared(ctx, gql, work) {
  // Writes only the fields that change and answers with what the store holds then.
  const write = found => async fields => seoNow({seo: await admin.updateSeo(gql, found, Object.fromEntries(fields.map(f => [nameOf(f.key), f.next])))});
  return {base: {app: 'Shopify', records: ctx.sends, work}, write};
}
async function fixStep(ctx, shop, gql, work, body, send) {
  if (!ACTION_ID.test(body.action_id || '')) throw new Refusal(400, 'Choose an item from the list.');
  const item = allowed(((await work('actions_list', {})).actions || []).find(a => a.id === body.action_id));
  const where = admin.target(item.page_url);
  if (!where || !(item.after_title || item.after_description)) throw new Refusal(400, 'Citebase can update product, collection and page addresses only.');
  const [found, receipt] = await Promise.all([admin.resolve(gql, where), ctx.sends.receipt(item.id)]);
  if (!found) throw new Refusal(404, 'Your Shopify store has no ' + where.kind + ' called “' + where.handle + '”. Check the page address in this to-do.');
  const now = seoNow(found), {base, write} = shared(ctx, gql, work);
  const fields = Object.keys(LABEL).filter(key => item['after_' + nameOf(key)]).map(key => ({key, kind: nameOf(key), label: LABEL[key], now: now[key], next: admin.seoWords(nameOf(key), item['after_' + nameOf(key)])}));
  // A product without a search title of its own shows its name there.
  return live.fix({...base, item, receipt, fields, old: now, live: true, shown: {title: found.seo.title || found.title, description: found.seo.description || undefined}, write: write(found),
    extra: {provider: 'shopify', shop, title: item.title, target: where, shown: {item: found.kind, handle: found.handle}}}, body, send);
}
async function undoStep(ctx, shop, gql, work, body, send) {
  if (!ACTION_ID.test(body.action_id || '')) throw new Refusal(400, 'Choose an item from the list.');
  const receipt = await ctx.sends.receipt(body.action_id);
  live.canUndo('Shopify', receipt);
  if (receipt.shop !== shop) throw new Refusal(409, 'This change was made in ' + receipt.shop + '. Connect that store to undo it.');
  const found = await admin.resolve(gql, receipt.target), {base, write} = shared(ctx, gql, work);
  return live.undo({...base, receipt, page: found && {live: true, now: seoNow(found)}, write: found && write(found)}, body, send);
}
/** Sent fixes whose old words Citebase can put back, for the list in Send to Shopify. */
async function undoable(ctx) {
  const log = await ctx.sends.log(), open = live.undoable(log);
  return log.filter(e => e.kind === 'fix' && open[e.action_id]?.at === e.at).map(({action_id, title, item, handle, at}) => ({action_id, title, kind: item, handle, at}));
}

async function articleStep(ctx, shop, gql, work, body, send) {
  if (!/^gid:\/\/shopify\/Blog\/\d{1,20}$/.test(body.blog_id || '')) throw new Refusal(400, 'Choose one of your Shopify blogs.');
  const draft = {blogId: body.blog_id, title: field(body.title, 255, true), body: field(body.body, 100000, true),
    summary: field(body.summary, 2000), seoTitle: field(body.seo_title, 255), seoDescription: field(body.seo_description, 320), author: field(body.author, 120)};
  const noteKey = ctx.base + 'p.' + ctx.project + '.shopify.article-draft.' + createHash('sha256').update(JSON.stringify([shop, draft])).digest('hex').slice(0, 32);
  const note = value => ctx.api(noteKey, {method: 'PUT', body: value}), prior = await ctx.api(noteKey);
  const view = article => ({article: article.id, handle: article.handle, title: article.title, blog: article.blog && article.blog.title, published: article.isPublished === true,
    url: 'https://' + shop + '/admin/articles/' + ARTICLE_ID.exec(article.id)[1]});
  // The receipt, and the to-do that lets the person approve publishing.
  const keep = async article => {
    const number = ARTICLE_ID.exec(article.id)[1];
    await live.after(() => note({article: article.id}));
    await live.after(() => ctx.api(ctx.base + 'p.' + ctx.project + '.shopify.article.' + number, {method: 'PUT', body: {provider: 'shopify', shop,
      article: article.id, blog: article.blog && article.blog.handle, handle: article.handle, title: article.title, published: false, created_at: new Date().toISOString()}}));
    const activity_saved = await live.after(() => work('action_save', {title: ('Publish blog article: ' + article.title).slice(0, 200), finding_id: 'shopify-article/' + number,
      evidence: 'Hidden draft created in Shopify (' + shop + ') on ' + today() + '. Read it in Shopify, then approve this action to publish it.', owner: 'you', status: 'open'}));
    return {...view(article), activity_saved};
  };
  const text = live.words(admin.toHtml(draft.body));
  const {first, found, made} = await live.once({app: 'Shopify', prior, done: Boolean(prior?.article), send, again: body.again === true, note,
    exists: () => admin.article(gql, prior.article),
    search: async since => (await admin.newestArticles(gql)).find(a => ARTICLE_ID.test(a?.id || '') && a.blog?.id === draft.blogId && live.same(a.title, draft.title) &&
      live.words(a.body) === text && !(Date.parse(a.createdAt) < since)),
    make: async () => {
      const article = await admin.createDraft(gql, draft);
      if (!ARTICLE_ID.test(article?.id || '')) throw Error('Missing article');
      return article;
    }});
  if (first) return {...view(first), duplicate: true, found: true};
  if (found) return {...await keep(found), duplicate: true, found: true};
  return made ? {created: true, ...await keep(made)} : {found: false};
}

function articleOf(action) {
  const number = ARTICLE.exec(action?.finding_id || '');
  if (!number) throw new Refusal(400, 'This to-do is not a Shopify article.');
  return number[1];
}
/** Whether an article is live now: the look after a publish without an answer. */
async function articleStatus(ctx, shop, gql, work, body) {
  const action = ((await work('actions_list', {})).actions || []).find(a => a.id === body.action_id);
  const article = await admin.article(gql, 'gid://shopify/Article/' + articleOf(action));
  return {published: article?.isPublished === true, gone: !article};
}
async function publishArticle(ctx, shop, gql, work, body) {
  const action = findAction((await work('actions_list', {})).actions, body), number = articleOf(action);
  const receiptKey = ctx.base + 'p.' + ctx.project + '.shopify.article.' + number;
  const receipt = await ctx.api(receiptKey);
  if (!receipt || receipt.shop !== shop) throw new Refusal(409, 'This article was not created by Citebase in the connected store.');
  const id = 'gid://shopify/Article/' + number, now = await admin.article(gql, id);
  if (!now) throw new Refusal(409, 'This article is no longer in Shopify. Nothing was published.');
  // One that is live already, for example after an answer got lost, only needs its to-do finished.
  const article = now.isPublished === true ? now : await live.handOver('Shopify', async () => {
    const done = await admin.publish(gql, id);
    if (done?.isPublished !== true) throw Error('Not published');
    return done;
  });
  await live.after(() => ctx.api(receiptKey, {method: 'PUT', body: {...receipt, published: true, published_at: new Date().toISOString()}}));
  const activity_saved = await live.after(() => work('action_save', {id: action.id, expected_revision: action.revision, status: 'done', outcome: 'Published in Shopify (' + shop + ') on ' + today() + '.'}));
  return {published: true, handle: article.handle, blog: article.blog && article.blog.handle, activity_saved};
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
    const state = signIn.start(req, res, {app: 'shopify', key: env.key, flow: {binding: ctx.binding, project: ctx.project, shop}});
    return send(200, {url: auth.authorizeUrl({shop, clientId: env.clientId, redirectUri: env.redirectUri, state})});
  }
  const [conn, noted] = await Promise.all([ctx.load(), body.action === 'status' ? ctx.note.look() : null]);
  if (body.action === 'status') return send(200, {configured: true, connected: !!conn?.refresh, ...ctx.note.view(noted, ctx.stored, !!conn?.refresh), shop: conn?.refresh ? conn.shop : null});
  if (body.action === 'disconnect') { await ctx.save({}); return send(200, {disconnected: true}); }
  if (!conn?.refresh) return send(409, {error: 'Connect your Shopify store first.'});
  // Shopify's own no is remembered: to a renewal, or to a key it gave out itself.
  const refusedBy = async error => {
    if (error?.shopify && error.status === 401) error = ended();
    if (error?.ended) await ctx.note.ended(ctx.stored);
    throw error;
  };
  const ask = admin.client(conn.shop, await liveToken(ctx, env, conn).catch(refusedBy), request);
  let told = null;
  const gql = async (...args) => { const answer = await ask(...args).catch(refusedBy); await (told ||= ctx.note.good()); return answer; };
  const work = projectWork(access, ctx.project);
  if (body.action === 'items') {
    const [list, blogs, sent] = await Promise.all([work('actions_list', {}), admin.blogs(gql), undoable(ctx)]);
    return send(200, {shop: conn.shop, ...sorted(list.actions || []), blogs, sent});
  }
  // [step, does it change something]. The looks need no yes; a fix and its Undo ask for theirs next to what they show.
  const step = {fix_look: [fixStep, false], send_fix: [fixStep, true], undo_look: [undoStep, false], undo: [undoStep, true],
    article_find: [articleStep, false], article_draft: [articleStep, true], article_status: [articleStatus, false], article_publish: [publishArticle, true]}[body.action];
  if (!step) return send(400, {error: 'Unknown action.'});
  if (['article_draft', 'article_publish'].includes(body.action) && body.confirm !== true) return send(400, {error: 'Confirm this change first.'});
  return send(200, await step[0](ctx, conn.shop, gql, work, body, step[1]));
}

module.exports = async function shopifyHandler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const send = (status, data) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(data)); };
  const env = settings();
  const visit = req.method === 'GET' ? signIn.finish(req, res, {app: 'shopify', key: env?.key}) : null;
  try {
    if (req.method === 'POST' && req.headers['x-shopify-hmac-sha256'] !== undefined) return await webhook(req, res, env, send);
    if (visit) return env ? await callback(req, res, env, visit) : visit.back('failed');
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(405, {error: 'Method unavailable.'}); }
    return await dashboard(req, res, env, send);
  } catch (error) {
    if (visit) return visit.fail(error);
    if (error?.store) return send(error.status, {error: error.message, store: error.store});
    if (error instanceof live.Halt) return send(error.status, {error: error.message, ...error.more});
    if (error?.ended) return send(409, over('Shopify'));
    if (error instanceof Refusal || error instanceof admin.ShopifyRefusal) return send(error.status || 409, {error: error.message});
    if (error?.shopify && error.status === 403) return send(409, {error: 'Shopify did not allow this. Nothing was changed. Connect the store again and allow what it asks for.'});
    if (error?.shopify && live.refused(error) && error.status !== 429) return send(409, {error: 'Shopify did not accept this. Nothing was changed.'});
    const busy = live.busy('Shopify');
    return send(busy.status, {error: busy.message});
  }
};
