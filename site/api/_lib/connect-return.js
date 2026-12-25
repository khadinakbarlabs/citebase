'use strict';
// The trip to a provider's sign-in page and back, shared by all eight connections.
//
// start()  opens one sign-in. Each start has its own sealed cookie, named after its one-time state, so two open tabs
//          never touch each other's.
// finish() reads the browser's return visit. It accepts, and uses up, only the cookie that belongs to the state in the
//          address. A visit that does not end in a connection goes back to the Connections page with one word from
//          REASONS; site/app/connect-steps.js turns the word into a sentence. Nothing a provider or visitor sent
//          (codes, tokens, names, error texts) is ever copied into that address, and it never leaves this website.
const crypto = require('node:crypto');

const PREFIX = '__Host-cbflow_';
const NAME = /^__Host-cbflow_[a-z]+_[\w-]{16}$/;
const SECONDS = 600;
// Sign-ins one browser can have open at once, over all apps. Their cookies travel together in one request header.
const MAX_OPEN = 5;
const PROJECT = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
// `google` stands for "one of the Google cards" when a visit does not say which.
const CARDS = ['google', 'gsc', 'ga4', 'gbp', 'gmail', 'docs', 'sheets', 'bing', 'github', 'shopify', 'slack', 'outlook', 'webflow', 'wordpress'];
const REASONS = ['cancelled', 'expired', 'signed-out', 'account', 'provider', 'apify', 'store', 'access', 'site', 'host', 'failed'];

/* ---------- sealed cookies ---------- */
// AES-256-GCM, bound to the app, so a cookie of one connection is worthless to another.
function seal(key, app, value) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from('connect-flow|' + app));
  const sealed = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), sealed]).toString('base64url');
}
function open(key, app, value) {
  if (!/^[\w-]{40,8000}$/.test(value || '')) return null;
  try {
    const bytes = Buffer.from(value, 'base64url'), c = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), {authTagLength: 16});
    c.setAAD(Buffer.from('connect-flow|' + app));
    c.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([c.update(bytes.subarray(28)), c.final()]).toString('utf8'));
  } catch { return null; }
}
function sameText(left, right) {
  const a = Buffer.from(String(left || '')), b = Buffer.from(String(right || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}
const nameOf = (app, state) => PREFIX + app + '_' + crypto.createHash('sha256').update(state).digest('base64url').slice(0, 16);
const line = (name, value, seconds) => name + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + seconds;
/** The open sign-ins in this request: [{name, value}]. */
function jar(req) {
  return (req.headers.cookie || '').split(';').map(part => part.trim()).map(part => {
    const at = part.indexOf('=');
    return {name: part.slice(0, Math.max(at, 0)), value: part.slice(at + 1)};
  }).filter(cookie => NAME.test(cookie.name));
}
// The end time in front of the seal only decides which cookie is oldest. The sealed copy decides whether one still counts.
const endOf = cookie => parseInt(cookie.value.split('.')[0], 36) || 0;

/** Opens a sign-in and returns the one-time state for the provider. `flow` needs at least {binding, project}. */
function start(req, res, {app, card, key, flow}) {
  const state = crypto.randomBytes(32).toString('base64url'), expires = Date.now() + SECONDS * 1000;
  const cookie = line(nameOf(app, state), expires.toString(36) + '.' + seal(key, app, {...flow, card: card || app, state, expires}), SECONDS);
  const oldest = jar(req).sort((a, b) => endOf(b) - endOf(a)).slice(MAX_OPEN - 1).map(c => line(c.name, '', 0));
  res.setHeader('Set-Cookie', oldest.length ? [cookie, ...oldest] : cookie);
  return state;
}

/* ---------- the way back ---------- */
function queryOf(req) {
  try { return new URL(req.url, 'https://return.invalid').searchParams; } catch { return new URLSearchParams(); }
}
/** What the provider said instead of a code, as one of our own words; null when it reported nothing. */
function refusal(query) {
  // WordPress has no `error`: a No on its approval screen comes back as success=false.
  if (query.get('success') === 'false') return 'cancelled';
  const said = query.get('error');
  if (!said) return null;
  if (/denied|cancel|declin/i.test(said)) return 'cancelled';
  return ['server_error', 'temporarily_unavailable'].includes(said) ? 'provider' : 'failed';
}
/** For .catch() on a call to the provider: a plain refusal means this sign-in failed, anything else that it did not answer. */
function fromProvider(error) {
  const refused = error?.status >= 400 && error.status < 500 && error.status !== 429;
  throw Object.assign(error, {reason: refused ? 'failed' : 'provider'});
}
function reasonFor(error) {
  if (error?.reason) return error.reason;
  // The project's own store (site/api/actor.js): too busy to answer, or not to be opened. Its other errors come from a save.
  if (error?.store) return error.store === 'busy' ? 'apify' : 'store';
  if (error?.constructor?.name === 'StorageReviewError') return 'apify';
  // Provider calls are marked by fromProvider(), so an unmarked lost connection is Apify's.
  return error?.name === 'TimeoutError' || error?.message === 'fetch failed' ? 'apify' : 'failed';
}

/**
 * Reads one return visit. Never throws and never needs a sign-in. Returns:
 *   flow    what start() sealed, only when the state matches an unused sign-in of this browser and the provider said yes
 *   reason  the word for a visit without a flow
 *   query   the address details
 *   back(reason)  ends the visit on the Connections page; back(null) only points at the card
 *   fail(error)   the same for an error thrown on the way
 */
function finish(req, res, {app, card, key}) {
  const query = queryOf(req), state = query.get('state') || '', name = nameOf(app, state);
  const own = state ? jar(req).filter(cookie => cookie.name === name) : [];
  // One use only, whatever happens next. Cookies of other sign-ins stay as they are.
  if (own.length) res.setHeader('Set-Cookie', line(name, '', 0));
  const sealed = own.length === 1 ? open(key, app, own[0].value.split('.')[1]) : null;
  const known = sealed && sameText(sealed.state, state) && sealed.expires > Date.now() ? sealed : null;
  const refused = refusal(query);
  function go(reason, project) {
    const on = known && CARDS.includes(known.card) ? known.card : card || app;
    const at = project && PROJECT.test(project) ? 'p/' + project + '/' : '';
    const word = reason === null ? '' : '&problem=' + (REASONS.includes(reason) ? reason : 'failed');
    res.statusCode = 303;
    res.setHeader('Location', '/app/#/' + at + 'connections?card=' + on + word);
    return res.end();
  }
  return {
    query, flow: refused ? null : known, reason: refused || 'expired',
    back: reason => go(reason, known?.project),
    fail(error) {
      const reason = reasonFor(error);
      // A project the signed-in account does not have cannot be opened, so that word goes to the projects page.
      return go(reason, reason === 'account' ? null : known?.project);
    }
  };
}

module.exports = {start, finish, fromProvider, REASONS, CARDS};
