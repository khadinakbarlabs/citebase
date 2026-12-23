'use strict';
/* https://citebase.dev/mcp: the one address people add to their AI assistant.

   It passes each request to Citebase's connection at Apify and returns the answer as it arrives. Apify itself signs
   people in: the metadata file next to this address names Apify's sign-in service, so the assistant gets its own
   Apify token and sends it here with each request. The token is passed on to Apify, never saved and never logged. */
const {pipeline} = require('node:stream/promises');
const {Readable} = require('node:stream');

const SITE = 'https://citebase.dev'; // CITEBASE_SITE: the build writes the site's own address here.
const UPSTREAM = 'https://mcp.apify.com/?actors=khadinakbar/citebase&tools=fetch-actor-details,call-actor,get-actor-run,'
  + 'get-dataset-items,get-key-value-store-record,abort-actor-run';
const MAX_BODY = 4 * 1024 * 1024;  // Below Vercel's 4.5 MB request limit.
const UPSTREAM_TIMEOUT = 290_000;  // Leave time to answer within the 300-second function.
const PASS_IN = ['authorization', 'accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'mcp-method',
  'mcp-name', 'last-event-id'];
const PASS_OUT = ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'retry-after'];
const CHALLENGE = `Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp", scope="full_api_access"`;

function fail(res, status, error, description) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({error, error_description:description}));
}

function askToSignIn(res, expired) {
  res.setHeader('WWW-Authenticate', CHALLENGE + (expired ? ', error="invalid_token"' : ''));
  return fail(res, 401, expired ? 'invalid_token' : 'unauthorized', 'Sign in to Citebase with your Apify account.');
}

/** The request as sent, or null when it is too large. */
async function readBody(req) {
  if (Number(req.headers['content-length']) > MAX_BODY) return null;
  if (req.readableEnded) return Buffer.from(req.read?.() || ''); // Vercel's Node helpers replay a buffered body here.
  const chunks = [];
  let size = 0;
  for await (const part of req.iterator({destroyOnReturn:false})) {
    size += part.length;
    if (size > MAX_BODY) return null;
    chunks.push(part);
  }
  return Buffer.concat(chunks, size);
}

function allowBrowsers(res) {
  // Requests carry their own token and no cookie is read, so any page may ask; it gains nothing without a token.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate');
}

function preflight(res) {
  res.statusCode = 204;
  res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE');
  res.setHeader('Access-Control-Allow-Headers', PASS_IN.join(', '));
  return res.end();
}

async function relay(req, res, body) {
  if (res.destroyed) return undefined; // Nobody is waiting: do not start anything.
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  const headers = Object.fromEntries(PASS_IN.filter(name => req.headers[name]).map(name => [name, req.headers[name]]));
  try {
    const upstream = await fetch(UPSTREAM, {method:req.method, headers, body, redirect:'error', cache:'no-store',
      signal:AbortSignal.any([stop.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT)])});
    if (upstream.status === 401) { await upstream.body?.cancel(); return askToSignIn(res, true); }
    res.statusCode = upstream.status;
    for (const name of PASS_OUT) if (upstream.headers.get(name)) res.setHeader(name, upstream.headers.get(name));
    if (!upstream.body) return res.end();
    res.flushHeaders?.();
    return await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (error) {
    if (res.headersSent || res.destroyed) return res.destroy();
    return fail(res, error?.name === 'TimeoutError' ? 504 : 502, 'temporarily_unavailable',
      'Citebase could not reach Apify. If you started a run, check it before starting it again.');
  }
}

module.exports = async function mcpHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  allowBrowsers(res);
  if (req.method === 'OPTIONS') return preflight(res);
  if (!/^Bearer \S+$/i.test(req.headers.authorization || '')) {
    if (req.method === 'GET' && /text\/html/.test(req.headers.accept || '')) {
      res.statusCode = 302;
      res.setHeader('Location', SITE + '/#connect');
      return res.end();
    }
    return askToSignIn(res, false);
  }
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow', 'POST, DELETE');
    return fail(res, 405, 'method_not_allowed', 'Send MCP requests with POST.');
  }
  let body;
  if (req.method === 'POST') {
    try { body = await readBody(req); } catch { return res.destroy(); } // The assistant left while sending.
    if (!body) { req.resume(); return fail(res, 413, 'request_too_large', 'Request is too large (limit 4 MB). Send less data.'); }
  }
  return relay(req, res, body);
};
module.exports.UPSTREAM = UPSTREAM;
module.exports.MAX_BODY = MAX_BODY;
