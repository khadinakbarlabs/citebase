'use strict';
// WordPress publishing to the customer's own site, signed in with a WordPress Application Password that the customer
// approves on their site's own "Authorize Application" screen (WordPress 5.6+). No plugin and no app registration.
// Normally the customer never types or pastes a password or key: WordPress hands the new password to the callback below.
// Copy-code fallback (code_start / code_finish), for hosts whose firewall blocks the approval POST because it carries
// an off-site return address: Citebase opens the same approval screen without one, WordPress shows the new password,
// and the customer pastes it once into Citebase. It is sent only in a trusted POST body, checked exactly like the
// callback's (link() below) and stored the same way.
// Off until CITEBASE_WP_TOKEN_KEY (32 random bytes, base64) is set.
//
// Logging: the callback URL carries the new application password in its query string, and code_finish carries it
// in the POST body. Nothing in this file or in
// _lib/wordpress-site.js logs req.url, query values, headers, bodies or credentials. The only log line is the short
// error code in the catch at the end. The 303 back to Connections and Referrer-Policy: no-referrer keep the
// callback URL out of the next page's Referer.
const crypto = require('node:crypto');
const session = require('./session');
const storage = require('./actor');
const wp = require('./_lib/wordpress-publish');
const site = require('./_lib/wordpress-site');
const signIn = require('./_lib/connect-return');
const live = require('./_lib/live-page');

const CODE_COOKIE = '__Host-cbwp';
const MAX_BODY = 600000;
const LOG_SIZE = 30;
const PROJECT = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const ACTION_ID = /^(?:act|legacy)-[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// WordPress user logins: up to 60 characters. A colon would break Basic auth, so it is refused.
const USER = /^[^\u0000-\u001f\u007f:]{1,60}$/;
// Application passwords are 24 letters and digits; WordPress may show them in groups separated by spaces.
const PASSWORD = /^[A-Za-z0-9 ]{16,64}$/;
const POST_STATES = 'publish,future,draft,pending,private';
// The copy-code route: the customer has time to approve and copy; a few tries per project, then a pause.
const CODE_FLOW_SECONDS = 1800;
const CODE_TRIES = 5;
const CODE_PAUSE_MS = 15 * 60 * 1000;
// A draft that is on its way: a second press waits this long for the first answer. A site's clock may be this wrong.
const SENDING_MS = 60 * 1000;
const CLOCK_MS = 10 * 60 * 1000;
const WRONG_USER = ['invalid_username', 'invalid_email'];
const WRONG_CODE = ['incorrect_password'];
const OFF = 'WordPress publishing is not switched on for this Citebase website yet.';

function crypt(key, binding, value, open = false) {
  const buf = open ? Buffer.from(value, 'base64url') : null;
  const iv = open ? buf.subarray(0, 12) : crypto.randomBytes(12);
  const c = open ? crypto.createDecipheriv('aes-256-gcm', key, iv) : crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(binding));
  if (open) { c.setAuthTag(buf.subarray(12, 28)); return JSON.parse(Buffer.concat([c.update(buf.subarray(28)), c.final()])); }
  const encrypted = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), encrypted]).toString('base64url');
}
function readBody(req) {
  if (Number(req.headers['content-length']) > MAX_BODY) return null;
  const text = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (Buffer.byteLength(text) > MAX_BODY) return null;
  return typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
}
const failure = (status, message) => Object.assign(new Error(message), {reply: status});

// The uuid of the application password in `auth`. Asks WordPress directly (5.7+); otherwise looks among the
// passwords Citebase made: the newest when `newest` (just created), else only when exactly one is Citebase's.
async function ownPassword(root, auth, newest) {
  const get = path => site.json(site.route(root, path), {headers: {Authorization: auth}});
  try {
    const self = await get('wp/v2/users/me/application-passwords/introspect');
    if (UUID.test(self?.uuid || '') && self.app_id === site.APP_ID) return self.uuid;
  } catch { /* older WordPress: fall back to the list */ }
  try {
    const list = await get('wp/v2/users/me/application-passwords');
    const ours = (Array.isArray(list) ? list : []).filter(p => p?.app_id === site.APP_ID && UUID.test(p.uuid || ''))
      .sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
    return newest || ours.length === 1 ? ours[0]?.uuid || '' : '';
  } catch { return ''; }
}
// Signs in with a new application password and reads the account. When /wp-json/ answers "not logged in" (the host
// dropped the Authorization header), the ?rest_route= form of the same API is tried once.
// Returns {me, root} or {refused: 'user' | 'code' | 'header'}.
async function readAccount(root, auth) {
  for (const r of [root, site.plainRoot(root)].filter(Boolean)) {
    try {
      return {me: await site.json(site.route(r, 'wp/v2/users/me', {context: 'edit'}), {headers: {Authorization: auth}}), root: r};
    } catch (error) {
      if (!(error instanceof site.Upstream) || ![401, 403].includes(error.status)) throw error;
      // WordPress names the failed part: no such user, or a password that does not belong to that user.
      if (WRONG_USER.includes(error.code)) return {refused: 'user'};
      if (WRONG_CODE.includes(error.code)) return {refused: 'code'};
    }
  }
  return {refused: 'header'};
}
// The app_id WordPress stored with the password in `auth`, or null when the site cannot say (before WordPress 5.7).
async function passwordAppId(root, auth) {
  try {
    const self = await site.json(site.route(root, 'wp/v2/users/me/application-passwords/introspect'), {headers: {Authorization: auth}});
    return UUID.test(self?.uuid || '') ? String(self.app_id || '') : null;
  } catch { return null; }
}
// Best effort: removes Citebase's application password from the site. Never throws.
async function revoke(root, auth, uuid) {
  try {
    const id = UUID.test(uuid || '') ? uuid : await ownPassword(root, auth, false);
    if (!id) return false;
    await site.json(site.route(root, 'wp/v2/users/me/application-passwords/' + id), {method: 'DELETE', headers: {Authorization: auth}});
    return true;
  } catch { return false; }
}

module.exports = async function wordpressHandler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const json = (status, data) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
  const key = Buffer.from(process.env.CITEBASE_WP_TOKEN_KEY || '', 'base64');
  // A GET is the browser coming back from the WordPress site. It always gets a page: stop() sends it to Connections with one word.
  const callback = req.method === 'GET', visit = callback ? signIn.finish(req, res, {app: 'wordpress', key}) : null;
  const stop = (reason, status, data) => callback ? visit.back(reason) : json(status, data);
  try {
    if (!callback && (req.method !== 'POST' || !session.trustedPost(req))) return json(403, {error: 'Open your Citebase dashboard.'});
    if (callback && !visit.flow) return visit.back(visit.reason);
    // The callback comes from the customer's WordPress site, so it proves the owner with the sealed session cookie alone.
    const access = callback ? session.googleCallbackCredential(req) : session.actorCredential(req);
    if (!access) return stop('signed-out', 401, {error: 'Sign in again.'});
    const body = callback ? {} : readBody(req);
    if (!body) return json(413, {error: 'This draft is too large to send.'});
    if (key.length !== 32) return stop('failed', body.action === 'status' ? 200 : 503, {configured: false, error: OFF});
    // The copy-code route has no way back, so it keeps one plain cookie of its own.
    const setCodeFlow = (value, seconds) => res.setHeader('Set-Cookie', CODE_COOKIE + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + seconds);

    const readCodeFlow = () => {
      const raw = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(CODE_COOKIE + '='))?.slice(CODE_COOKIE.length + 1);
      try { const f = raw ? crypt(key, 'wp-app-flow', raw, true) : null; return f && f.expires >= Date.now() ? f : null; } catch { return null; }
    };
    let flow = visit?.flow;
    const project = (flow || body).project;
    if (typeof project !== 'string' || !PROJECT.test(project)) return stop('failed', 400, {error: 'Choose a saved project.'});
    const api = (path, opts) => storage.apifyStorage(access, path, opts);
    const store = await storage.projectStorage('dashboard_storage_review', {project}, api);
    if (store.access !== 'RESTRICTED') return stop('store', 409, storage.NOT_RESTRICTED);
    const base = 'key-value-stores/' + store.id + '/records/';
    const meta = await api(base + 'p.' + project + '.meta');
    const projectSite = meta?.brand?.site || meta?.brand?.domain;
    if (!projectSite) return stop('failed', 409, {error: 'Save the project website first.'});
    const binding = store.id + '|' + project + '|wordpress';
    const record = base + 'wordpress.' + project + '.site';
    const noticeKey = base + 'p.' + project + '.wordpress.notice';
    const logKey = base + 'p.' + project + '.wordpress.log';
    const save = value => api(record, {method: 'PUT', body: {ciphertext: crypt(key, binding, value)}});
    const notice = message => api(noticeKey, {method: 'PUT', body: message ? {message, at: new Date().toISOString()} : {}});
    const stored = await api(record);
    let conn = null;
    try { conn = stored?.ciphertext ? crypt(key, binding, stored.ciphertext, true) : null; } catch { conn = null; }
    if (!conn?.password) conn = null;
    const triesKey = base + 'p.' + project + '.wordpress.attempts';

    // Checks a new application password and saves the connection: shared by the approval callback and the copy-code
    // route. Returns null when connected, else {status, error, reason} with a plain sentence for the customer.
    const link = async (from, user, password, pasted) => {
      const host = wp.siteHost(from.base);
      if (!wp.sameSite(projectSite, from.base)) return {status: 409, reason: 'site', error: 'This project’s website changed. Connect WordPress again for ' + wp.siteHost(projectSite) + '.'};
      const auth = site.basic(user, password);
      const signed = await readAccount(from.root, auth).catch(signIn.fromProvider);
      if (pasted && signed.refused === 'user') return {status: 400, error: 'WordPress has no user “' + user + '” on ' + host + '. Enter the username you were signed in with when you approved Citebase.'};
      if (pasted && signed.refused === 'code') return {status: 400, error: 'That password does not match the WordPress user “' + user + '” on ' + host +
        '. Copy the whole new password WordPress showed, and use the username you were signed in with.'};
      if (signed.refused) return {status: 409, reason: 'host', error: host + ' did not accept the new application password. Some web hosts block the sign-in header WordPress needs. ' +
        'Ask your host to pass the Authorization header to WordPress, then connect again.'};
      const {me, root} = signed;
      // A pasted password must be the one WordPress made for Citebase, so Disconnect can find and revoke it later.
      const appId = pasted ? await passwordAppId(root, auth) : null;
      if (appId !== null && appId !== site.APP_ID) return {status: 400, error: 'That password was not made for Citebase. Open the approval page Citebase linked, approve, and paste the new password it shows.'};
      // Fixes change posts and pages, so the account must be able to edit both (Editor or Administrator).
      if (me?.capabilities?.edit_posts !== true || me?.capabilities?.edit_pages !== true) {
        await revoke(root, auth, '');
        return {status: 403, reason: 'access', error: 'Your WordPress account ' + user + ' cannot edit posts and pages on ' + host +
          '. Ask the site owner to make you an Editor or Administrator, then connect again.'};
      }
      const uuid = await ownPassword(root, auth, true);
      await save({base: from.base, root, admin: from.admin, name: from.name, user, password, uuid,
        display: typeof me.name === 'string' ? me.name.slice(0, 100) : user});
      // A reconnect makes a new password: retire the one it replaces (best effort, with its own credentials).
      if (conn && conn.uuid !== uuid) await revoke(conn.root, site.basic(conn.user, conn.password), conn.uuid);
      await notice(null);
      return null;
    };

    if (callback) {
      if (binding !== flow.binding) return visit.back('account');
      const {query} = visit;
      if (!query.has('password')) return visit.back('failed');
      // The saved notice explains the rest on the card. A card that is already connected does not show notices, so there
      // the short word is said instead.
      const explained = reason => visit.back(conn ? reason : null);
      const siteUrl = query.get('site_url') || '', user = query.get('user_login') || '', password = query.get('password') || '';
      if (!USER.test(user) || !PASSWORD.test(password) || siteUrl.length > 2000) {
        await notice('WordPress did not finish the approval. Choose Connect WordPress again.');
        return explained('failed');
      }
      if (!wp.sameSite(flow.base, siteUrl) || !wp.sameSite(projectSite, flow.base)) {
        await notice('You approved Citebase on ' + (wp.siteHost(siteUrl) || 'another site') + ', but this project is for ' + wp.siteHost(projectSite) +
          '. Nothing was connected. On that site, remove "Citebase" under Users → Profile → Application Passwords.');
        return explained('site');
      }
      const problem = await link(flow, user, password, false);
      if (problem) { await notice(problem.error); return explained(problem.reason); }
      res.statusCode = 303; res.setHeader('Location', flow.origin + '/app/#/p/' + project + '/connections');
      return res.end();
    }

    if (body.action === 'connect' || body.action === 'code_start') {
      const code = body.action === 'code_start';
      // trustedPost() above checked that Origin is this Citebase website, so it is safe to send WordPress back here.
      const origin = req.headers.origin;
      if (typeof origin !== 'string' || !origin.startsWith('https://')) throw Error('Configuration');
      const typed = typeof body.site === 'string' && body.site.trim() ? body.site : projectSite;
      const address = site.siteBase(typed);
      if (!address) return json(400, {error: 'Enter your WordPress site address, for example ' + (wp.siteHost(projectSite) || 'example.com') + '. It must open over https.'});
      if (!wp.sameSite(projectSite, address)) return json(400, {error: 'Enter an address on ' + wp.siteHost(projectSite) + ', the website of this project.'});
      const found = await site.discover(address);
      if (found.problem) return json(409, {error: found.problem});
      const sealed = {binding, project, origin, base: address, root: found.root, admin: found.admin, name: found.name};
      // Copy-code route: no state and no return address. WordPress shows the new password and the customer pastes it.
      if (code) {
        setCodeFlow(crypt(key, 'wp-app-flow', {...sealed, mode: 'code', expires: Date.now() + CODE_FLOW_SECONDS * 1000}), CODE_FLOW_SECONDS);
        return json(200, {url: site.authorizeUrl(found.authorize), site: wp.siteHost(address)});
      }
      const state = signIn.start(req, res, {app: 'wordpress', key, flow: sealed});
      return json(200, {url: site.authorizeUrl(found.authorize, origin + '/api/wordpress/?' + new URLSearchParams({state}))});
    }

    if (body.action === 'code_finish') {
      flow = readCodeFlow();
      if (!flow || flow.mode !== 'code') return json(400, {error: 'This step expired. Choose Connect with a code again.'});
      if (binding !== flow.binding) return json(403, {error: 'The signed-in project changed.'});
      const user = typeof body.user === 'string' ? body.user.trim() : '';
      // WordPress shows the password in groups of four; it ignores the spaces, so they are dropped here.
      const password = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';
      if (!USER.test(user)) return json(400, {error: 'Enter the username you sign in to WordPress with.'});
      if (!PASSWORD.test(password)) return json(400, {error: 'Paste the whole new password WordPress showed, for example abcd EFGH 1234 ijkl MNOP 5678.'});
      // A few tries per project, then a pause, so the form cannot be used to guess passwords on the site.
      const tries = await api(triesKey);
      const recent = tries && Date.now() - tries.since < CODE_PAUSE_MS ? tries : {count: 0, since: Date.now()};
      if (recent.count >= CODE_TRIES) return json(429, {error: 'Too many tries. Wait 15 minutes, then choose Connect with a code again.'});
      await api(triesKey, {method: 'PUT', body: {count: recent.count + 1, since: recent.since}});
      const problem = await link(flow, user, password, true);
      if (problem) return json(problem.status, {error: problem.error});
      setCodeFlow('', 0);
      await api(triesKey, {method: 'PUT', body: {}});
      return json(200, {connected: true});
    }

    const readLog = async () => { const log = await api(logKey); return Array.isArray(log?.items) ? log.items : []; };
    if (body.action === 'status') {
      const [note, items] = await Promise.all([api(noticeKey), readLog()]);
      return json(200, {configured: true, connected: Boolean(conn), website: wp.siteHost(projectSite), address: site.siteBase(projectSite) || null,
        site: conn ? {name: conn.name, url: conn.base, user: conn.display || conn.user, matches: wp.sameSite(projectSite, conn.base)} : null,
        notice: note?.message || null, recent: items.slice(0, 5), undo: live.undoable(items)});
    }
    if (body.action === 'disconnect') {
      const revoked = conn ? await revoke(conn.root, site.basic(conn.user, conn.password), conn.uuid) : false;
      await save({});
      return json(200, {disconnected: true, revoked, note: revoked
        ? 'Disconnected. Citebase also removed its application password from your WordPress site.'
        : 'Disconnected from this project. To finish, open your WordPress admin, go to Users → Profile → Application Passwords and revoke "Citebase".'});
    }
    if (!conn) return json(409, {error: 'Connect WordPress first.'});
    if (!wp.sameSite(projectSite, conn.base)) return json(409, {error: 'This project’s website changed. Connect WordPress again for ' + wp.siteHost(projectSite) + '.'});
    const auth = site.basic(conn.user, conn.password);
    const call = (method, path, params, payload) => site.json(site.route(conn.root, 'wp/v2/' + path, params), {method,
      headers: {Authorization: auth, ...(payload ? {'Content-Type': 'application/json'} : {})}, body: payload ? JSON.stringify(payload) : undefined});
    // A write happens only while the exact connection read above is still the saved one.
    const requireActive = async () => { if ((await api(record))?.ciphertext !== stored.ciphertext) throw failure(409, 'WordPress connection changed. Review the current connection.'); };
    const remember = async entry => {
      const items = [{...entry, at: new Date().toISOString()}, ...await readLog()].slice(0, LOG_SIZE);
      await api(logKey, {method: 'PUT', body: {items}});
    };
    const editUrl = id => conn.admin + '/wp-admin/post.php?post=' + id + '&action=edit';
    const title = value => typeof value === 'string' ? value : typeof value?.raw === 'string' ? value.raw : typeof value?.rendered === 'string' ? value.rendered : '';
    // Category and tag names to ids on this site, adding the ones that do not exist yet.
    const termIds = async (taxonomy, names) => {
      const ids = [];
      for (const name of names) {
        const list = await call('GET', taxonomy, {search: name, per_page: '100', _fields: 'id,name'});
        const hit = (Array.isArray(list) ? list : []).find(t => wp.sameTerm(t, name));
        const made = hit || await call('POST', taxonomy, null, {name});
        if (!Number.isInteger(made?.id)) throw Error('Missing term');
        ids.push(made.id);
      }
      return ids;
    };

    if (body.action === 'draft' || body.action === 'draft_find') {
      const send = body.action === 'draft';
      if (send && body.confirm !== true) return json(400, {error: 'Check the draft and confirm sending it to WordPress.'});
      const checked = wp.checkDraft(body.draft);
      if (checked.error) return json(400, {error: checked.error});
      const draft = checked.draft, kind = wp.restType(draft.type);
      const receiptKey = base + 'p.' + project + '.wordpress.draft.' + wp.fingerprint({site: conn.base, user: conn.user, draft});
      const receiptFor = post => ({kind: 'draft', post_id: post.id, type: draft.type, title: draft.title, status: post.status || 'draft',
        modified: typeof post.modified_gmt === 'string' ? post.modified_gmt : null, url: typeof post.link === 'string' ? post.link : null, edit_url: editUrl(post.id)});
      const keep = async receipt => { await live.after(() => api(receiptKey, {method: 'PUT', body: receipt})); await live.after(() => remember(receipt)); return receipt; };
      const prior = await api(receiptKey);
      if (Number.isInteger(prior?.post_id) && !(send && body.again === true)) {
        // The first one counts as long as it is still in WordPress.
        const first = await call('GET', kind + '/' + prior.post_id, {context: 'edit', _fields: 'id,status'}).catch(error => { if (error instanceof site.Upstream && [404, 410].includes(error.status)) return null; throw error; });
        if (first && first.status !== 'trash') return json(200, {...prior, status: first.status || prior.status, duplicate: true, found: true});
      } else if (prior?.attempt && !prior.post_id) {
        // An earlier send got no answer. The draft may be there: same title and text, made since then.
        const since = Date.parse(prior.attempt);
        if (send && !prior.lost && Date.now() - since < SENDING_MS) return json(409, {error: 'This draft is being sent right now. Look again in a minute.'});
        const list = await call('GET', kind, {context: 'edit', status: POST_STATES, orderby: 'modified', order: 'desc', per_page: '20'});
        const there = (Array.isArray(list) ? list : []).find(p => Number.isInteger(p?.id) && live.same(title(p.title), draft.title) &&
          live.words(title(p.content)) === live.words(draft.content) && !(Date.parse(p.modified_gmt + 'Z') < since - CLOCK_MS));
        if (there) return json(200, {...await keep(receiptFor(there)), duplicate: true, found: true});
      }
      if (!send) return json(200, {found: false});
      const terms = draft.type === 'post' ? {categories: await termIds('categories', draft.categories), tags: await termIds('tags', draft.tags)} : {};
      await requireActive();
      // The attempt is noted first, so a send without an answer is looked for before it is repeated.
      const attempt = {attempt: new Date().toISOString()};
      await api(receiptKey, {method: 'PUT', body: attempt});
      const post = await live.handOver('WordPress', async () => {
        const made = await call('POST', kind, null, wp.draftRequest(draft, terms));
        if (!Number.isInteger(made?.id)) throw Error('Missing post');
        return made;
      }).catch(async error => { await live.after(() => api(receiptKey, {method: 'PUT', body: error.more?.lost ? {...attempt, lost: true} : {}})); throw error; });
      return json(200, await keep(receiptFor(post)));
    }
    if (body.action === 'draft_status' || body.action === 'publish') {
      if (!Number.isInteger(body.post_id)) return json(400, {error: 'Choose a draft Citebase sent.'});
      const sent = (await readLog()).find(e => e.kind === 'draft' && e.post_id === body.post_id);
      if (!sent) return json(409, {error: 'Citebase publishes only drafts it sent. Publish this one in WordPress.'});
      const kind = wp.restType(sent.type);
      const current = await call('GET', kind + '/' + body.post_id, {context: 'edit', _fields: 'id,status,modified_gmt,link,title'});
      if (body.action === 'draft_status') return json(200, {post_id: body.post_id, status: current.status, modified: current.modified_gmt,
        title: title(current.title), url: current.link, edit_url: editUrl(body.post_id)});
      if (body.confirm !== true || typeof body.modified !== 'string') return json(400, {error: 'Review the draft in WordPress, then confirm publishing it.'});
      if (!['draft', 'pending'].includes(current.status)) return json(409, {error: 'This post is no longer a draft. Check it in WordPress.'});
      if (current.modified_gmt !== body.modified) return json(409, {error: 'This draft changed in WordPress since you reviewed it. Check it again, then publish.'});
      await requireActive();
      const done = await live.handOver('WordPress', () => call('POST', kind + '/' + body.post_id, null, {status: 'publish'}));
      const receipt = {kind: 'publish', post_id: body.post_id, title: title(current.title), status: done.status || 'publish', url: typeof done.link === 'string' ? done.link : null};
      await live.after(() => remember(receipt));
      return json(200, receipt);
    }
    if (['fix_look', 'fix', 'undo_look', 'undo'].includes(body.action)) {
      if (typeof body.action_id !== 'string' || !ACTION_ID.test(body.action_id)) return json(400, {error: 'Choose an approved fix.'});
      const credential = 'Bearer ' + access;
      const work = async (operation, data) => {
        const reply = await fetch('https://khadinakbar--citebase.apify.actor/run', {method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000),
          headers: {'Content-Type': 'application/json', 'X-Apify-Authorization': credential, 'X-Citebase-Authorization': credential},
          body: JSON.stringify({tool: 'project_work', arguments: {project, operation, data}})}).catch(() => null);
        const response = reply?.ok ? await reply.json().catch(() => null) : null;
        if (response?.ok !== true || !response.result?.result) throw live.busy('Citebase');
        return response.result.result;
      };
      const receiptKey = base + 'p.' + project + '.wordpress.fix.' + body.action_id;
      const receipt = await api(receiptKey);
      const keep = value => api(receiptKey, {method: 'PUT', body: value});
      const logged = (value, kind) => live.after(() => remember({kind, action_id: value.action_id, post_id: value.post_id, title: value.title, url: value.url, undo: kind === 'fix'}));
      const write = (kind, id, fields) => live.handOver('WordPress', () => call('POST', kind + '/' + id, null, wp.fixBody(fields)));
      // A page builder or plugin may keep its own words: WordPress then answers with something else than what was sent.
      const ignored = (saved, fields) => fields.filter(f => { const now = wp.fieldNow(saved, f); return now !== undefined && !live.same(now, f.next); }).map(f => f.label);

      if (body.action === 'undo_look' || body.action === 'undo') {
        if (!receipt?.fields?.length) return json(409, {error: 'Citebase did not keep the old words of this change. Change it in WordPress by hand.'});
        if (receipt.status === 'undone') return json(409, {error: 'The old words were already put back.'});
        const page = await call('GET', receipt.type + '/' + receipt.post_id, {context: 'edit'}).catch(error => { if (error instanceof site.Upstream && [404, 410].includes(error.status)) return null; throw error; });
        if (!page || page.status === 'trash') return json(409, {error: 'This page is no longer in WordPress. Nothing was changed.'});
        const view = live.undoView(receipt, Object.fromEntries(receipt.fields.map(f => [f.key, wp.fieldNow(page, f) ?? ''])), {live: page.status === 'publish'});
        if (body.action === 'undo_look') return json(200, view);
        live.agreed(view, body);
        await requireActive();
        const back = receipt.fields.map(f => ({...f, next: f.before}));
        const kept = view.already ? [] : ignored(await write(receipt.type, receipt.post_id, back), back);
        if (kept.length) return json(200, {undone: false, ignored: kept, action_recorded: false});
        await live.after(() => keep({...receipt, status: 'undone', undone_at: new Date().toISOString()}));
        await logged(receipt, 'undo');
        const action_recorded = await live.after(() => live.reopen(work, receipt, 'The old words were put back in WordPress on ' + live.today() + '.'));
        return json(200, {undone: true, ignored: [], url: receipt.url, action_recorded});
      }

      const item = ((await work('actions_list', {})).actions || []).find(a => a && a.id === body.action_id);
      const problem = wp.checkFix(item);
      if (problem) return json(409, {error: problem});
      if (!wp.sameSite(projectSite, item.page_url)) return json(409, {error: 'This fix is for a page on another website.'});
      const slug = wp.slugFromUrl(item.page_url);
      if (!slug) return json(409, {error: 'Citebase cannot change the home page title this way. Change it in WordPress under Settings, or in your SEO plugin.'});
      let found = null, kind = null;
      for (const type of ['posts', 'pages']) {
        const list = await call('GET', type, {context: 'edit', status: POST_STATES, slug, per_page: '20'});
        found = (Array.isArray(list) ? list : []).find(p => Number.isInteger(p?.id) && wp.samePage(p.link, item.page_url));
        if (found) { kind = type; break; }
      }
      if (!found) return json(409, {error: 'Citebase could not find ' + item.page_url + ' among this site’s WordPress posts and pages. It may be made by a theme or another plugin. Change it in WordPress by hand.'});
      const {fields, notes} = wp.fixFields(item, found);
      const now = Object.fromEntries([...(receipt?.fields || []), ...fields].map(f => [f.key, wp.fieldNow(found, f) ?? '']));
      // An earlier send without an answer did arrive when its words are on the page.
      const arrived = receipt?.status === 'sending' && receipt.fields.every(f => live.same(now[f.key], f.after));
      if (arrived) { await live.after(() => keep({...receipt, status: 'sent'})); await logged(receipt, 'fix'); }
      const view = live.fixView(item, fields, wp.shownNow(found), {live: !found.status || found.status === 'publish', notes, ...(arrived ? {arrived} : {})});
      if (body.action === 'fix_look') return json(200, view);
      live.agreed(view, body);
      const finish = outcome => live.after(() => work('action_save', {id: item.id, status: 'done', expected_revision: item.revision, outcome}));
      const chosen = fields.filter(f => !live.same(f.now, f.next) && (!f.optional || body[f.key] === true));
      if (!chosen.length) {
        if (view.already) return json(200, {already: true, ignored: [], left: [], action_recorded: await finish('The new words were already on the page on ' + live.today() + '.')});
        if (body.done !== true) return json(400, {error: 'Tick what to change first.'});
        return json(200, {by_hand: true, ignored: [], left: [], action_recorded: await finish('Changed by hand, marked done on ' + live.today() + '.')});
      }
      await requireActive();
      const next = live.receiptOf(item, chosen, receipt, now, {post_id: found.id, type: kind, title: item.after_title || item.title, url: typeof found.link === 'string' ? found.link : item.page_url});
      await keep(next);
      const saved = await write(kind, found.id, chosen).catch(async error => { if (!error.more?.lost) await live.after(() => keep(receipt || {})); throw error; });
      await live.after(() => keep({...next, status: 'sent'}));
      await logged(next, 'fix');
      const kept = ignored(saved, chosen);
      const left = ['title', 'description'].filter(k => item['after_' + k] && !fields.some(f => f.kind === k && (chosen.includes(f) || live.same(f.now, f.next))));
      const action_recorded = !kept.length && !left.length && await finish('Sent to WordPress on ' + live.today() + '.');
      return json(200, {kind: 'fix', action_id: item.id, post_id: found.id, title: next.title, url: next.url, ignored: kept, left, action_recorded});
    }
    return json(400, {error: 'Unknown action.'});
  } catch (error) {
    if (!callback && error?.reply) return json(error.reply, {error: error.message});
    if (!callback && error instanceof live.Halt && !error.more.lost) return json(error.status, {error: error.message, ...error.more});
    // A short code only (HTTP status, WordPress error code or Node error code). Never req.url, headers, bodies or messages.
    const cause = error instanceof live.Halt ? error.cause : error;
    const code = cause instanceof site.Upstream ? cause.status + ' ' + cause.code : cause?.code || cause?.name || 'error';
    console.error('wordpress:', String(code).replace(/[^\w .-]/g, '').slice(0, 60));
    if (callback) return visit.fail(error);
    if (error?.store) return json(error.status, {error: error.message, store: error.store});
    if (error instanceof live.Halt) return json(error.status, {error: error.message, ...error.more});
    if (error instanceof site.Upstream && [401, 403].includes(error.status))
      return json(409, {error: 'WordPress refused this request. Choose Reconnect WordPress. If it keeps happening, check that your account can still edit this site.'});
    if (error instanceof site.Upstream && live.refused(error) && error.status !== 429) return json(409, {error: 'WordPress did not accept this. Nothing was changed.'});
    const busy = live.busy('WordPress');
    return json(busy.status, {error: busy.message});
  }
};
