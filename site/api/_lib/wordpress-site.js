'use strict';
// Network access to a customer's own WordPress site (site/api/wordpress.js).
// The address comes from the customer, so every request is guarded against reaching anything else:
// - https only, default port 443 only, a domain name only (no IP literals, no user:pass@),
// - every address the name resolves to must be public, checked inside the socket's own DNS lookup,
//   so the address that was checked is the address that is used (no DNS-rebinding gap),
// - redirects are followed only for unauthenticated GETs and only within the same site (example.com <-> www.example.com),
// - a timeout and a reply size cap on every request.
// Nothing here logs. URLs, headers and bodies can carry an application password and must never reach a log.
const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');
const {siteHost, sameSite} = require('./wordpress-publish');

// Citebase's fixed identity in WordPress' "Authorize Application" screen. WordPress stores it with each
// application password, which lets Disconnect find and revoke the one Citebase made.
const APP_ID = '109f75d2-cead-4aef-a4c7-47fb7efa7f74';
const APP_NAME = 'Citebase';
const TIMEOUT = 15000;
const MAX_REPLY = 4 * 1024 * 1024;
const MAX_REDIRECTS = 3;

const blocked4 = new net.BlockList(), blocked6 = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked4.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64],
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]) blocked6.addSubnet(a, p, 'ipv6');

// True only for public unicast addresses (IPv6 must also be global unicast, 2000::/3).
function isPublicAddress(ip) {
  const family = net.isIP(String(ip || ''));
  if (family === 4) return !blocked4.check(ip, 'ipv4');
  if (family === 6) return /^[23]/i.test(ip) && !blocked6.check(ip, 'ipv6');
  return false;
}
// DNS lookup used by the socket itself. Refuses the whole name if any address is private.
function guardedLookup(hostname, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  dns.lookup(hostname, {all: true, verbatim: true}, (error, list) => {
    if (error) return callback(error);
    if (!Array.isArray(list) || !list.length || list.some(a => !isPublicAddress(a.address)))
      return callback(Object.assign(new Error('Blocked address'), {code: 'EBLOCKED'}));
    if (options && options.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}
// Returns a URL object when `value` is a safe https address on a public-looking domain, else null.
function checkUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port !== '' || url.href.length > 4000) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) || !host.includes('.') || !/^[a-z0-9.-]+$/i.test(host) || /\.(localhost|local|internal|lan|home|arpa)\.?$/i.test(host)) return null;
  return url;
}
// The site's https base address from what the customer typed ("example.com", "http://example.com/blog/").
// Plain http is upgraded: application passwords need https anyway. Returns '' when unusable.
function siteBase(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 500) return '';
  let raw = input.trim();
  if (/^http:\/\//i.test(raw)) raw = 'https://' + raw.slice(7);
  else if (!/^https:\/\//i.test(raw)) { if (raw.includes('://')) return ''; raw = 'https://' + raw; }
  const url = checkUrl(raw);
  if (!url) return '';
  return url.origin + url.pathname.replace(/\/+$/, '');
}

class Upstream extends Error {
  // `code` is WordPress' short error code (letters and underscores only), never a message, URL or credential.
  constructor(status, code) { super('Upstream ' + status + (code ? ' ' + code : '')); this.status = status; this.code = code || ''; }
}

// One HTTPS exchange. Replaceable in tests (they mock fetch through it); production uses node:https with guardedLookup.
function transport(url, {method = 'GET', headers = {}, body} = {}) {
  return new Promise((resolve, reject) => {
    const target = checkUrl(url);
    if (!target) return reject(Object.assign(new Error('Blocked address'), {code: 'EBLOCKED'}));
    let settled = false, deadline = null;
    const finish = (fn, value) => { if (!settled) { settled = true; clearTimeout(deadline); fn(value); } };
    const fail = (code, message) => finish(reject, Object.assign(new Error(message), {code}));
    const req = https.request(target, {method, agent: false, lookup: guardedLookup, timeout: TIMEOUT,
      headers: {'User-Agent': 'Citebase', Accept: 'application/json', ...headers, ...(body ? {'Content-Length': Buffer.byteLength(body)} : {})}}, res => {
      if (Number(res.headers['content-length']) > MAX_REPLY) { req.destroy(); return fail('ETOOBIG', 'Reply too large'); }
      const chunks = []; let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_REPLY) { req.destroy(); return fail('ETOOBIG', 'Reply too large'); }
        chunks.push(chunk);
      });
      res.on('end', () => finish(resolve, {status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      res.on('error', error => finish(reject, error));
      res.on('close', () => fail('ECLOSED', 'Connection closed'));
    });
    deadline = setTimeout(() => { req.destroy(); fail('ETIMEOUT', 'Timed out'); }, TIMEOUT);
    req.on('timeout', () => { req.destroy(); fail('ETIMEOUT', 'Timed out'); });
    req.on('error', error => finish(reject, error));
    if (body) req.write(body);
    req.end();
  });
}

// A request with the same-site redirect rule. Returns {status, headers, body, url}.
async function request(url, options = {}) {
  let current = url;
  const followable = (options.method || 'GET') === 'GET' && !Object.keys(options.headers || {}).some(h => h.toLowerCase() === 'authorization');
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!checkUrl(current)) throw Object.assign(new Error('Blocked address'), {code: 'EBLOCKED'});
    const res = await module.exports.transport(current, options);
    if (![301, 302, 303, 307, 308].includes(res.status)) return {...res, url: current};
    const next = res.headers?.location;
    if (!followable || typeof next !== 'string') throw new Upstream(res.status, 'redirect');
    let resolved;
    try { resolved = new URL(next, current).href; } catch { throw new Upstream(res.status, 'redirect'); }
    if (!sameSite(url, resolved)) throw new Upstream(res.status, 'redirect_offsite');
    current = resolved;
  }
  throw new Upstream(310, 'redirect_loop');
}
function parse(body) {
  const text = Buffer.isBuffer(body) ? body.toString('utf8') : String(body || '');
  // Some sites print a stray notice or byte-order mark before the JSON.
  const start = text.search(/[[{]/);
  if (start < 0) throw Object.assign(new Error('Not JSON'), {code: 'ENOTJSON'});
  return JSON.parse(text.slice(start));
}
async function json(url, options) {
  const res = await request(url, options);
  if (res.status < 200 || res.status > 299) {
    let code = '';
    try { code = String(parse(res.body)?.code || '').replace(/[^a-z_]/gi, '').slice(0, 40); } catch { /* no WordPress error code */ }
    throw new Upstream(res.status, code);
  }
  return parse(res.body);
}

// Builds a REST address from the discovered API root. Root is ".../wp-json/" or ".../?rest_route=" (plain permalinks).
function route(root, path, params) {
  const query = params ? new URLSearchParams(params).toString() : '';
  if (root.endsWith('?rest_route=')) return root + '/' + path + (query ? '&' + query : '');
  return root + path + (query ? '?' + query : '');
}
const basic = (user, password) => 'Basic ' + Buffer.from(user + ':' + password).toString('base64');

// Finds the REST API of the site at `base` and its "Authorize Application" page.
// Returns {root, admin, authorize, name} or {problem} with a plain sentence for the customer.
async function discover(base) {
  const host = siteHost(base);
  const notFound = {problem: 'Citebase could not find a WordPress site at ' + host + '. Check the address, and that the site opens over https.'};
  let index = null, root = '';
  for (const attempt of [base + '/wp-json/', base + '/?rest_route=/']) {
    let res;
    try { res = await request(attempt); } catch { return notFound; }
    if (res.status === 404) continue;
    if (res.status < 200 || res.status > 299) return notFound;
    try { index = parse(res.body); } catch { index = null; }
    if (index && typeof index === 'object' && (index.namespaces || index.routes || index.authentication)) {
      const final = new URL(res.url);
      root = attempt.endsWith('?rest_route=/') ? final.origin + final.pathname.replace(/\/+$/, '') + '/?rest_route='
        : final.origin + final.pathname.replace(/\/*$/, '/');
      break;
    }
    index = null;
  }
  if (!index || !checkUrl(root) || !sameSite(base, root)) return notFound;
  const authorize = index.authentication?.['application-passwords']?.endpoints?.authorization;
  if (typeof authorize !== 'string' || !checkUrl(authorize) || !sameSite(base, authorize)) return {problem:
    host + ' does not offer WordPress Application Passwords. Your web host or a security plugin may have switched them off, ' +
    'or WordPress is older than version 5.6. Ask your host or site admin to turn Application Passwords on, then try again.'};
  const admin = typeof index.url === 'string' && checkUrl(index.url) && sameSite(base, index.url) ? index.url.replace(/\/+$/, '') : base;
  return {root, admin, authorize, name: typeof index.name === 'string' ? index.name.slice(0, 200) : ''};
}
// The address of WordPress' approval screen for Citebase. After the customer approves, WordPress sends the browser
// to success_url with site_url, user_login and password added; after a rejection, to reject_url with success=false.
// Without returnUrl (the copy-code route) there is no success_url or reject_url, so the approval POST carries no
// off-site address (some host firewalls block that) and WordPress shows the new password on screen instead.
function authorizeUrl(authorize, returnUrl) {
  const url = new URL(authorize);
  const params = returnUrl ? {app_name: APP_NAME, app_id: APP_ID, success_url: returnUrl, reject_url: returnUrl} : {app_name: APP_NAME, app_id: APP_ID};
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.href;
}
// The ?rest_route= form of a /wp-json/ root. Some hosts drop the Authorization header on the /wp-json/ rewrite
// but keep it when index.php is called directly. Returns '' when the root is already the ?rest_route= form.
function plainRoot(root) {
  return root.endsWith('/wp-json/') ? root.slice(0, -'wp-json/'.length) + '?rest_route=' : '';
}

module.exports = {APP_ID, APP_NAME, MAX_REPLY, Upstream, isPublicAddress, guardedLookup, checkUrl, siteBase, transport, request, json,
  route, basic, discover, authorizeUrl, plainRoot};
