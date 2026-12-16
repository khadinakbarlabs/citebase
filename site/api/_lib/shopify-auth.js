'use strict';
// Shopify app sign-in helpers: store address checks, request signatures, sealed tokens.
// Docs: shopify.dev authorization code grant, expiring offline tokens, webhook verification.
const crypto = require('node:crypto');

// Write access includes read access in Shopify. Products and collections use write_products;
// pages, blogs and articles use write_content.
const SCOPES = 'write_products,write_content';
const REQUIRED = SCOPES.split(',');
const SHOP = /^[a-z0-9][a-z0-9-]{0,59}\.myshopify\.com$/;
const COMPLIANCE_TOPICS = ['customers/data_request', 'customers/redact', 'shop/redact'];

/** Accepts "my-store", "my-store.myshopify.com" or "https://my-store.myshopify.com/admin". */
function normalShop(input) {
  if (typeof input !== 'string' || input.length > 255) return null;
  let shop = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
  if (/^[a-z0-9][a-z0-9-]{0,59}$/.test(shop)) shop += '.myshopify.com';
  return SHOP.test(shop) ? shop : null;
}

function sameText(left, right) {
  const a = Buffer.from(String(left)), b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Checks the hmac Shopify adds to its redirect. Each parameter must appear once. */
function verifyQuery(params, secret) {
  const hmac = params.get('hmac');
  if (!hmac || !/^[a-f0-9]{64}$/i.test(hmac) || !secret) return false;
  const keys = [...new Set(params.keys())].filter(k => k !== 'hmac' && k !== 'signature').sort();
  if (keys.some(k => params.getAll(k).length !== 1)) return false;
  const pairs = keys.map(k => [k, params.get(k)]);
  // Shopify's own library signs the URL-encoded form; older guides show the plain form. Values like
  // the base64 "host" differ between the two, so either signed form is accepted.
  const forms = [new URLSearchParams(pairs).toString(), pairs.map(([k, v]) => k + '=' + v).join('&')];
  return forms.some(message => sameText(crypto.createHmac('sha256', secret).update(message).digest('hex'), hmac.toLowerCase()));
}

/** Checks X-Shopify-Hmac-Sha256: base64 HMAC-SHA256 of the exact raw body. */
function verifyWebhook(raw, header, secret) {
  if (!secret || !Buffer.isBuffer(raw) || typeof header !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(header)) return false;
  const expected = crypto.createHmac('sha256', secret).update(raw).digest();
  const given = Buffer.from(header, 'base64');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function authorizeUrl({shop, clientId, redirectUri, state}) {
  return 'https://' + shop + '/admin/oauth/authorize?' +
    new URLSearchParams({client_id: clientId, scope: SCOPES, redirect_uri: redirectUri, state});
}

function grantedAll(scope) {
  const got = String(scope || '').split(',').map(s => s.trim());
  return REQUIRED.every(s => got.includes(s));
}

/** Expiring offline token reply → the record Citebase keeps. Null when the reply is incomplete. */
function tokens(reply, now) {
  const text = v => typeof v === 'string' && v.length > 0 && v.length <= 4096;
  const seconds = Number(reply && reply.expires_in);
  if (!reply || !text(reply.access_token) || !text(reply.refresh_token) || !Number.isFinite(seconds) || seconds <= 0) return null;
  const refreshSeconds = Number(reply.refresh_token_expires_in);
  return {access: reply.access_token, access_until: now + seconds * 1000, refresh: reply.refresh_token,
    refresh_until: Number.isFinite(refreshSeconds) && refreshSeconds > 0 ? now + refreshSeconds * 1000 : null,
    scope: String(reply.scope || '')};
}

/** AES-256-GCM with the binding as extra authenticated data, same layout as the Google tokens. */
function crypt(key, binding, value, open = false) {
  const buf = open ? Buffer.from(value, 'base64url') : null;
  const iv = open ? buf.subarray(0, 12) : crypto.randomBytes(12);
  const c = open ? crypto.createDecipheriv('aes-256-gcm', key, iv) : crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(binding));
  if (open) { c.setAuthTag(buf.subarray(12, 28)); return JSON.parse(Buffer.concat([c.update(buf.subarray(28)), c.final()])); }
  const encrypted = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), encrypted]).toString('base64url');
}

module.exports = {SCOPES, COMPLIANCE_TOPICS, normalShop, sameText, verifyQuery, verifyWebhook, authorizeUrl, grantedAll, tokens, crypt};
