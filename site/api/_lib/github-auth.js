'use strict';
// GitHub App user-to-server sign-in: configuration, sealed records, token exchange and refresh-token rotation.
const crypto = require('node:crypto');
const {isRefusal} = require('./access');

const OAUTH = 'https://github.com/login/oauth/';
const API = 'https://api.github.com';
const EARLY = 5 * 60 * 1000;          // Refresh an access token five minutes before it expires.
const REPLY_LIMIT = 8 * 1024 * 1024;  // A recursive tree of a mid-size website repo fits well under this.

class GitHubError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

/** Reads the six settings. Any missing or malformed value keeps GitHub switched off. */
function config(env = process.env) {
  const appId = (env.CITEBASE_GITHUB_APP_ID || '').trim();
  const clientId = (env.CITEBASE_GITHUB_CLIENT_ID || '').trim();
  const clientSecret = (env.CITEBASE_GITHUB_CLIENT_SECRET || '').trim();
  const privateKey = (env.CITEBASE_GITHUB_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  const redirectUri = (env.CITEBASE_GITHUB_REDIRECT_URI || '').trim();
  const key = Buffer.from((env.CITEBASE_GITHUB_TOKEN_KEY || '').trim(), 'base64');
  if (!/^\d{1,12}$/.test(appId) || !clientId || !clientSecret || !redirectUri || key.length !== 32 ||
      !/-----BEGIN (RSA )?PRIVATE KEY-----/.test(privateKey)) return null;
  let redirect;
  try { redirect = new URL(redirectUri); } catch { return null; }
  if (redirect.protocol !== 'https:' || !['/api/github', '/api/github/'].includes(redirect.pathname) ||
      redirect.href !== redirect.origin + redirect.pathname) return null;
  return {appId, clientId, clientSecret, privateKey, redirectUri, key, origin: redirect.origin};
}

/** AES-256-GCM seal bound to one store, project and purpose (the same layout as Google's records). */
function crypt(key, binding, value, open = false) {
  if (open) {
    if (typeof value !== 'string' || value.length > 20000 || !/^[\w-]+$/.test(value)) throw new GitHubError('Sealed value unreadable', 400);
    const buf = Buffer.from(value, 'base64url');
    const c = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
    c.setAAD(Buffer.from(binding));
    c.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([c.update(buf.subarray(28)), c.final()]).toString('utf8'));
  }
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(binding));
  const sealed = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), sealed]).toString('base64url');
}

/** Bounded JSON request. Never follows redirects; GitHub error bodies are not passed on to the visitor. */
async function request(url, options = {}) {
  const res = await fetch(url, {...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000)});
  const chunks = []; let size = 0;
  if (res.body) {
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      if (size > REPLY_LIMIT) throw new GitHubError('Reply too large', 413);
      chunks.push(chunk);
    }
  }
  const text = Buffer.concat(chunks).toString('utf8');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  // GitHub says "too many requests" with a 403 as well; its headers tell the difference.
  const tooMany = res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after'));
  if (!res.ok) throw new GitHubError('GitHub request failed', tooMany ? 429 : res.status);
  return data;
}

/** Short-lived app JWT (RS256), used only to read the app's public slug for the install link. */
function appJwt(cfg, now = Date.now()) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const iat = Math.floor(now / 1000) - 60;
  const body = part({alg: 'RS256', typ: 'JWT'}) + '.' + part({iat, exp: iat + 540, iss: cfg.appId});
  return body + '.' + crypto.createSign('RSA-SHA256').update(body).sign(cfg.privateKey, 'base64url');
}

/** Exchanges a code or a refresh token. GitHub reports grant errors with HTTP 200 and an `error` field. */
async function grant(cfg, params, now = Date.now()) {
  const reply = await request(OAUTH + 'access_token', {method: 'POST',
    headers: {Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params})});
  if (reply?.error) throw new GitHubError('GitHub sign-in expired', 401, reply.error);
  if (typeof reply?.access_token !== 'string' || !reply.access_token) throw new GitHubError('GitHub sign-in incomplete', 502);
  const seconds = Number(reply.expires_in);
  const refreshSeconds = Number(reply.refresh_token_expires_in);
  return {access: reply.access_token,
    // Without token expiry turned on, GitHub returns a non-expiring token and no refresh token.
    access_expires: seconds > 0 ? now + seconds * 1000 : null,
    refresh: typeof reply.refresh_token === 'string' ? reply.refresh_token : null,
    refresh_expires: refreshSeconds > 0 ? now + refreshSeconds * 1000 : null};
}

const usable = (conn, now) => Boolean(conn?.access && (!conn.access_expires || conn.access_expires - EARLY > now));

/**
 * Returns a live access token. A refresh token works once: the new pair is saved before use.
 * If another request already rotated it, the newer saved pair is read back instead of failing.
 */
async function liveToken(cfg, conn, {save, reload}, now = Date.now()) {
  if (usable(conn, now)) return {conn, token: conn.access};
  if (!conn?.refresh || (conn.refresh_expires && conn.refresh_expires <= now)) throw new GitHubError('Reconnect GitHub', 401, 'reauth');
  let fresh;
  try { fresh = await grant(cfg, {grant_type: 'refresh_token', refresh_token: conn.refresh}, now); }
  catch (error) {
    const latest = await reload();
    if (usable(latest, now) && latest.refresh !== conn.refresh) return {conn: latest, token: latest.access};
    // Only GitHub's own no to this sign-in ends it. GitHub being slow, busy or down, or refusing Citebase itself, does not.
    if (!(error instanceof GitHubError)) throw error;
    if (!isRefusal(error)) throw error.status === 401 ? new GitHubError('GitHub refuses Citebase', 503, error.code) : error;
    throw new GitHubError('Reconnect GitHub', 401, error.code || 'reauth');
  }
  const next = {...conn, ...fresh, refresh: fresh.refresh || conn.refresh};
  await save(next);
  return {conn: next, token: next.access};
}

/** Calls the REST API as the signed-in person (user-to-server token). */
function client(token) {
  return (path, body, method) => request(API + path, {method: method || (body ? 'POST' : 'GET'),
    headers: {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Citebase', ...(body ? {'Content-Type': 'application/json'} : {})},
    body: body ? JSON.stringify(body) : undefined});
}

/** Best effort: withdraw the token on GitHub when the visitor disconnects. */
async function revoke(cfg, token) {
  if (!token) return false;
  try {
    await request(API + '/applications/' + encodeURIComponent(cfg.clientId) + '/token', {method: 'DELETE',
      headers: {Authorization: 'Basic ' + Buffer.from(cfg.clientId + ':' + cfg.clientSecret).toString('base64'),
        Accept: 'application/vnd.github+json', 'User-Agent': 'Citebase', 'Content-Type': 'application/json'},
      body: JSON.stringify({access_token: token})});
    return true;
  } catch { return false; }
}

/** The app's public slug, for the "install on your repository" link. Signed with the app's private key. */
async function appSlug(cfg) {
  const app = await request(API + '/app', {headers: {Authorization: 'Bearer ' + appJwt(cfg),
    Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Citebase'}});
  if (String(app?.id) !== cfg.appId || !/^[a-z0-9-]{1,100}$/.test(app?.slug || '')) throw new GitHubError('App unavailable', 502);
  return app.slug;
}

module.exports = {GitHubError, config, crypt, request, appJwt, grant, liveToken, client, revoke, appSlug, OAUTH};
