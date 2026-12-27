'use strict';
// Bing Webmaster Tools sign-in (OAuth 2.0 authorization code, read-only scope) and import.
// Mirrors site/api/google.js: one encrypted refresh token per project in the project's
// RESTRICTED Apify store, bound to that store, project and service. Switched off until the
// owner sets the four CITEBASE_BING_* variables.
const crypto = require('node:crypto');
const session = require('./session');
const storage = require('./actor');
const {API_BASE, SCOPE, scan, report} = require('./_lib/bing-webmaster');
const signIn = require('./_lib/connect-return');
const {notes, isRefusal, over} = require('./_lib/access');

const SERVICE = 'webmaster';
const SOURCE = 'Bing Webmaster Tools';
const AUTHORIZE_URL = 'https://www.bing.com/webmasters/oauth/authorize';
const TOKEN_URL = 'https://www.bing.com/webmasters/oauth/token';
const MAX_BODY = 262144;
const MAX_REPLY = 8 * 1024 * 1024;
const PROJECT = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const BACK = ['connections', 'search'];

function crypt(key, binding, value, open = false) {
  const buf = open ? Buffer.from(value, 'base64url') : null;
  const iv = open ? buf.subarray(0, 12) : crypto.randomBytes(12);
  const c = open ? crypto.createDecipheriv('aes-256-gcm', key, iv) : crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(binding));
  if (open) { c.setAuthTag(buf.subarray(12, 28)); return JSON.parse(Buffer.concat([c.update(buf.subarray(28)), c.final()])); }
  const encrypted = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), encrypted]).toString('base64url');
}
async function request(url, options) {
  const res = await fetch(url, {...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000)});
  if (!res.ok) {
    // Keep only Bing's short error code (never tokens or secrets) so failures can be diagnosed in the logs.
    let code = '';
    try { code = String((await res.json())?.error || '').replace(/[^a-z_]/gi, '').slice(0, 40); } catch { await res.body?.cancel().catch(() => {}); }
    const error = Error('Upstream ' + res.status + (code ? ' ' + code : ''));
    error.status = res.status;
    error.code = code;
    throw error;
  }
  const chunks = []; let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > MAX_REPLY) throw Error('Reply too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function settings() {
  const env = process.env;
  const config = {client_id: env.CITEBASE_BING_CLIENT_ID, client_secret: env.CITEBASE_BING_CLIENT_SECRET,
    redirect_uri: env.CITEBASE_BING_REDIRECT_URI, key: Buffer.from(env.CITEBASE_BING_TOKEN_KEY || '', 'base64')};
  return config.client_id && config.client_secret && config.redirect_uri && config.key.length === 32 ? config : null;
}
function readBody(req) {
  if (Number(req.headers['content-length']) > MAX_BODY) return null;
  const text = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (Buffer.byteLength(text) > MAX_BODY) return null;
  return typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
}
const changed = () => Object.assign(new Error('Bing connection changed. Review the current connection.'), {code: 'GRANT_CHANGED'});

module.exports = async function bingHandler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const json = (status, data) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
  // A GET is the browser coming back from Bing. It always gets a page: stop() sends it to Connections with one word.
  const callback = req.method === 'GET', config = settings();
  const visit = callback ? signIn.finish(req, res, {app: 'bing', key: config?.key}) : null;
  const stop = (reason, status, data) => callback ? visit.back(reason) : json(status, data);
  try {
    if (!callback && (req.method !== 'POST' || !session.trustedPost(req))) return json(403, {error: 'Open your Citebase dashboard.'});
    if (callback && !visit.flow) return visit.back(visit.reason);
    // The callback comes from bing.com, so it proves the owner with the sealed session cookie alone.
    const access = callback ? await session.googleCallbackCredential(req, res) : session.actorCredential(req);
    if (!access) return stop('signed-out', 401, {error: 'Sign in again.'});
    const body = callback ? {} : readBody(req);
    if (!body) return json(413, {error: 'Request too large.'});
    if (!config) return stop('failed', body.action === 'status' ? 200 : 503, {configured: false, error: 'Bing connections are unavailable on this deployment.'});
    const {client_id, client_secret, redirect_uri, key} = config;
    const redirect = new URL(redirect_uri);
    if (redirect.protocol !== 'https:' || !['/api/bing', '/api/bing/'].includes(redirect.pathname) || redirect.href !== redirect.origin + redirect.pathname) throw Error('Configuration');

    const flow = visit?.flow, code = visit?.query.get('code');
    if (callback && (!code || code.length > 4096)) return visit.back('failed');
    const project = (flow || body).project;
    if (typeof project !== 'string' || !PROJECT.test(project)) return stop('failed', 400, {error: 'Choose a saved project.'});
    const api = (path, opts) => storage.apifyStorage(access, path, opts);
    const store = await storage.projectStorage('dashboard_storage_review', {project}, api);
    if (store.access !== 'RESTRICTED') return stop('store', 409, storage.NOT_RESTRICTED);
    const base = 'key-value-stores/' + store.id + '/records/';
    const meta = await api(base + 'p.' + project + '.meta');
    const site = meta?.brand?.site || meta?.brand?.domain;
    if (!site) return stop('failed', 409, {error: 'Save the project website first.'});
    const binding = store.id + '|' + project + '|bing|' + SERVICE;
    const record = base + 'oauth.bing.' + project + '.' + SERVICE;
    const note = notes(api, record);
    const grant = params => request(TOKEN_URL, {method: 'POST', body: new URLSearchParams({client_id, client_secret, ...params})});
    const save = value => api(record, {method: 'PUT', body: {ciphertext: crypt(key, binding, value)}});

    if (callback) {
      if (binding !== flow.binding) return visit.back('account');
      const reply = await grant({grant_type: 'authorization_code', code, redirect_uri}).catch(signIn.fromProvider);
      if (!reply.refresh_token) return visit.back('failed');
      await save({refresh: reply.refresh_token});
      await note.began();
      res.statusCode = 303; res.setHeader('Location', redirect.origin + '/app/#/p/' + project + '/' + (flow.back || 'connections'));
      return res.end();
    }
    if (body.action === 'connect') {
      const back = BACK.includes(body.return_to) ? body.return_to : null;
      const state = signIn.start(req, res, {app: 'bing', key, flow: {binding, project, back}});
      // Bing documents no PKCE, so the flow relies on the client secret, this one-time state and the sealed browser cookie.
      return json(200, {url: AUTHORIZE_URL + '?' + new URLSearchParams({response_type: 'code', client_id, redirect_uri, scope: SCOPE, state})});
    }

    const [stored, noted] = await Promise.all([api(record), body.action === 'status' ? note.look() : null]);
    let conn = null;
    try { conn = stored?.ciphertext ? crypt(key, binding, stored.ciphertext, true) : null; } catch { conn = null; }
    // Each write has a fresh IV, so the ciphertext fingerprint names this exact grant.
    const generation = conn?.refresh ? crypto.createHash('sha256').update(stored.ciphertext).digest('hex') : null;
    const selectionRecord = record + '.site.' + generation;
    const lastImportKey = selectionRecord + '.last-import';
    const selectedSite = async () => generation ? (await api(selectionRecord))?.site || null : null;
    const requireActive = async () => { if (!generation || (await api(record))?.ciphertext !== stored.ciphertext) throw changed(); };

    if (body.action === 'status') {
      const chosen = await selectedSite();
      const last = chosen ? await api(lastImportKey) : null;
      return json(200, {configured: true, connected: !!conn?.refresh, ...note.view(noted, stored, !!conn?.refresh), site: chosen, last_import: last?.site === chosen ? last : null});
    }
    if (body.action === 'disconnect') { await save({}); return json(200, {disconnected: true, bingPermissionRevoked: false}); }
    if (body.action === 'report') {
      const chosen = await selectedSite(), last = chosen ? await api(lastImportKey) : null;
      if (!last || last.site !== chosen) return json(200, {report: null});
      const snapshot = await api(base + 'p.' + project + '.bing.' + last.end_date);
      return json(200, {report: snapshot?.site === chosen ? snapshot : null});
    }
    if (!conn?.refresh) return json(409, {error: 'Connect your Bing Webmaster Tools account.'});
    // Bing answers 400 or 401 when the saved sign-in was removed or ran out: say so and remember it, so the page can offer "Sign in again".
    const token = await grant({grant_type: 'refresh_token', refresh_token: conn.refresh})
      .catch(error => { if (isRefusal(error)) return null; throw error; });
    if (!token) { await note.ended(stored); return json(409, over('Bing')); }
    if (!token.access_token) throw Error('Grant expired');
    await note.good();
    const bing = (method, params) => request(API_BASE + method + (params ? '?' + new URLSearchParams(params) : ''),
      {method: 'GET', headers: {Authorization: 'Bearer ' + token.access_token, Accept: 'application/json'}});

    const found = await scan(bing, site);
    await requireActive();
    if (body.action === 'sites') return json(200, {choices: found.choices, website: found.website, checked: found.checked, unverified: found.unverified, others: found.others, rest: found.rest || []});
    const chosen = body.action === 'select' ? body.site : await selectedSite();
    if (!found.choices.some(s => s.id === chosen)) return json(409, {error: 'Choose a verified Bing site for this project.'});
    if (body.action === 'select') { await api(selectionRecord, {method: 'PUT', body: {site: chosen}}); await requireActive(); return json(200, {site: chosen}); }
    if (body.action !== 'sync') return json(400, {error: 'Unknown action.'});

    const {observations, extra, ...summary} = await report(bing, chosen, site);
    await requireActive();
    if (await selectedSite() !== chosen) return json(409, {error: 'Selected Bing site changed. Review the connection.'});
    const evidence = {service: 'bing', source: SOURCE, provenance: 'bing_sync', website: site, site: chosen, property: chosen,
      start_date: summary.startDate, end_date: summary.endDate, observed_at: new Date().toISOString().slice(0, 10), count: summary.count};
    // A dated, self-contained record, like the Search Console import. An empty report is saved too: it is a real answer.
    await api(base + 'p.' + project + '.bing.' + summary.endDate, {method: 'PUT', body: {...evidence, ...extra, rows: observations}});
    await api(lastImportKey, {method: 'PUT', body: evidence});
    return json(200, {...summary, site: chosen, saved: summary.count > 0});
  } catch (error) {
    if (error?.code === 'GRANT_CHANGED') return json(409, {error: error.message});
    console.error('bing:', String(error?.message || error).slice(0, 120));
    if (callback) return visit.fail(error);
    if (error?.store) return json(error.status, {error: error.message, store: error.store});
    return json(400, {error: 'Could not confirm this Bing operation. Check project history before retrying an import, or reconnect Bing.'});
  }
};
