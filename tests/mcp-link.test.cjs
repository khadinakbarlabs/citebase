'use strict';
const {test, afterEach} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const handler = require('../site/api/mcp.js');

const realFetch = globalThis.fetch;
const servers = [];
afterEach(() => { globalThis.fetch = realFetch; for (const s of servers.splice(0)) { s.closeAllConnections(); s.close(); } });

/** Serve the relay locally. Upstream calls are recorded and answered by `answer`. */
async function start(answer) {
  const calls = [];
  const server = http.createServer((req, res) => { handler(req, res); });
  servers.push(server);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  globalThis.fetch = async (url, options) => { calls.push({url:String(url), ...options}); return answer(options); };
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  return {calls, ask:(options = {}) => realFetch(url + (options.query || ''), {redirect:'manual', ...options})};
}
const RPC = JSON.stringify({jsonrpc:'2.0', id:1, method:'tools/list'});
const signedIn = {Authorization:'Bearer test-token', 'Content-Type':'application/json', Accept:'application/json, text/event-stream'};

test('a request without a sign-in is told where to sign in and never reaches Apify', async () => {
  const {calls, ask} = await start(() => new Response('{}'));
  for (const headers of [{}, {Authorization:'Basic abc'}, {Authorization:'Bearer '}]) {
    for (const method of ['GET', 'POST']) {
      const reply = await ask({method, headers, body:method === 'POST' ? RPC : undefined});
      assert.equal(reply.status, 401);
      assert.equal(reply.headers.get('www-authenticate'),
        'Bearer resource_metadata="https://citebase.dev/.well-known/oauth-protected-resource/mcp", scope="full_api_access"');
    }
  }
  assert.equal(calls.length, 0);
});

test('a signed-in request goes only to the Citebase setup address, with a short list of headers', async () => {
  const {calls, ask} = await start(() => new Response('{"ok":1}', {headers:{'content-type':'application/json',
    'mcp-session-id':'s1', 'set-cookie':'a=b', 'x-powered-by':'Express'}}));
  const reply = await ask({method:'POST', body:RPC, query:'?actors=someone/else', headers:{...signedIn,
    'Mcp-Session-Id':'s1', 'Mcp-Protocol-Version':'2025-06-18', Cookie:'__Host-cb_session=secret', 'X-Forwarded-For':'1.2.3.4'}});
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), {ok:1});
  assert.equal(reply.headers.get('mcp-session-id'), 's1');
  assert.equal(reply.headers.get('cache-control'), 'no-store');
  assert.equal(reply.headers.get('set-cookie'), null);
  const [call] = calls;
  assert.equal(call.url, handler.UPSTREAM);
  assert.equal(call.redirect, 'error');
  assert.equal(String(call.body), RPC);
  assert.deepEqual(Object.keys(call.headers).sort(),
    ['accept', 'authorization', 'content-type', 'mcp-protocol-version', 'mcp-session-id']);
});

test('a long answer is passed on piece by piece', async () => {
  let finish;
  const {ask} = await start(() => new Response(new ReadableStream({start(c) {
    c.enqueue(new TextEncoder().encode('data: one\n\n'));
    finish = () => { c.enqueue(new TextEncoder().encode('data: two\n\n')); c.close(); };
  }}), {headers:{'content-type':'text/event-stream'}}));
  const reply = await ask({method:'POST', headers:signedIn, body:RPC});
  const reader = reply.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /one/);
  finish();
  assert.match(new TextDecoder().decode((await reader.read()).value), /two/);
});

test('an expired sign-in asks for a new one at the Citebase address', async () => {
  const {ask} = await start(() => new Response('{"error":"invalid_token"}', {status:401,
    headers:{'www-authenticate':'Bearer realm="OAuth"', 'content-type':'application/json'}}));
  const reply = await ask({method:'POST', headers:signedIn, body:RPC});
  assert.equal(reply.status, 401);
  assert.match(reply.headers.get('www-authenticate'), /citebase\.dev.*error="invalid_token"/);
});

test('other methods, large requests and an unreachable Apify get plain answers', async () => {
  const {calls, ask} = await start(() => { throw new Error('down test-token'); });
  const listen = await ask({headers:signedIn});
  assert.equal(listen.status, 405);
  assert.equal(listen.headers.get('allow'), 'POST, DELETE');
  assert.equal((await ask({method:'POST', headers:signedIn, body:'x'.repeat(handler.MAX_BODY + 1)})).status, 413);
  assert.equal(calls.length, 0);
  const down = await ask({method:'POST', headers:signedIn, body:RPC});
  assert.equal(down.status, 502);
  assert.doesNotMatch(await down.text(), /test-token/);
});

test('ending a session is passed on, and a person who opens the link sees how to connect', async () => {
  const {calls, ask} = await start(() => new Response(null, {status:204}));
  assert.equal((await ask({method:'DELETE', headers:{...signedIn, 'Mcp-Session-Id':'s1'}})).status, 204);
  assert.equal(calls[0].method, 'DELETE');
  const person = await ask({headers:{Accept:'text/html,application/xhtml+xml'}});
  assert.equal(person.status, 302);
  assert.equal(person.headers.get('location'), 'https://citebase.dev/#connect');
});

test('an assistant that leaves while sending starts nothing', async () => {
  const {calls} = await start(() => new Response('{}'));
  const {port} = servers.at(-1).address();
  await new Promise(done => {
    const socket = require('node:net').connect(port, '127.0.0.1', () => {
      socket.write('POST /mcp HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer test-token\r\nContent-Length: 500\r\n\r\n{"half":');
      setTimeout(() => { socket.destroy(); setTimeout(done, 100); }, 50);
    });
  });
  assert.equal(calls.length, 0);
});
