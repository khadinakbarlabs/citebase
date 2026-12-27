'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash, randomBytes} = require('node:crypto');
const {mkdtempSync, readFileSync, rmSync} = require('node:fs');
const vm = require('node:vm');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const origin = 'https://citebase.example';
const tokenUrl = 'https://console-backend.apify.com/oauth/apps/token';
// A browser that had a sign-in which can no longer be used. The page explains it instead of jumping to Apify.
const ended = {signedIn:false, ended:true};
const dir = mkdtempSync(path.join(os.tmpdir(), 'citebase-session-test-'));
const root = path.resolve(__dirname, '../..');
execFileSync(process.env.PYTHON || 'python3', ['scripts/build_site.py', '--site', origin, '--out', dir], {cwd: root});
const handle = require(path.join(dir, 'api/session.js'));
const relay = require(path.join(dir, 'api/actor.js'));
process.on('exit', () => rmSync(dir, {force: true, recursive: true}));
process.env.CITEBASE_SESSION_KEY = randomBytes(32).toString('base64');

function browser() {
  const cookies = new Map();
  return {cookies, async request(action, fields = {}, overrides = {}) {
    const headers = {host: new URL(origin).host, origin, cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; '),
      'content-type': 'application/json', 'x-citebase-session': '1', ...overrides.headers};
    const req = {method: action === 'start' ? 'GET' : 'POST', url: '/api/session/' + (action === 'start' ? '?start' : ''),
      body: {action, ...fields}, ...overrides, headers};
    const res = {headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(s) { this.text = s || ''; }};
    await (req.url === '/api/actor/' ? relay : handle)(req, res);
    let set = res.headers['set-cookie'] || [];
    if (!Array.isArray(set)) set = [set];
    for (const cookie of set) {
      const [,name,value] = /^([^=]+)=([^;]*)/.exec(cookie);
      if (cookie.includes('Max-Age=0')) cookies.delete(name); else cookies.set(name, value);
    }
    assert.match(res.headers['cache-control'], /no-store/);
    return {status: res.statusCode, headers:res.headers, cookies: set, location: res.headers.location, json: res.text ? JSON.parse(res.text) : {}};
  }};
}

test('the Google authorization callback can use only a valid current Citebase session', async () => {
  const tab=browser();
  const request = () => ({headers:{cookie:[...tab.cookies].map(([key,value]) => key+'='+value).join('; ')}});
  assert.equal(await handle.googleCallbackCredential(request(),reply()),null);
  await login(tab);
  assert.equal(await handle.googleCallbackCredential(request(),reply()),'access-one');
  const sessionId=(await tab.request('restore')).json.sessionId;
  await tab.request('logout',{sessionId});
  assert.equal(await handle.googleCallbackCredential(request(),reply()),null);
});
// A return visit's answer, on which the sign-in to the other service was already taken off.
function reply(first) {
  const headers = {'set-cookie': first};
  return {headers, getHeader: name => headers[name.toLowerCase()], setHeader(name, value) { headers[name.toLowerCase()] = value; }};
}

test('back from another service after the hour is over: the access is renewed first, and nothing says the sign-in ended', async () => {
  const tab = browser();
  await login(tab, {access_token:'access-one', refresh_token:'refresh-one', expires_in:3});
  const request = () => ({headers:{cookie:[...tab.cookies].map(([k, v]) => k + '=' + v).join('; ')}});
  const quiet = console.log; const lines = []; console.log = line => lines.push(line);
  try {
    let asked = 0;
    provider((url, init) => { asked++; assert.equal(new URLSearchParams(init.body).get('refresh_token'), 'refresh-one'); return [200, {access_token:'access-two', refresh_token:'refresh-two', expires_in:3600}]; });
    const res = reply('__Host-cbflow_bing_x=; Max-Age=0'), before = new Map(tab.cookies);
    assert.equal(await handle.googleCallbackCredential(request(), res), 'access-two');
    assert.equal(asked, 1);
    // The key works once, so the new one has to reach the browser, and the used flow cookie still goes.
    const set = res.headers['set-cookie'];
    assert.equal(set[0], '__Host-cbflow_bing_x=; Max-Age=0');
    assert.equal(set.length, 2);
    assert.match(set[1], /^__Host-cb_session_[\w-]{22}=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Secure; Max-Age=[1-9]/);
    assert.doesNotMatch(set.join(), /access-two|refresh-two/);
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(set[1]);
    tab.cookies.set(name, value);
    provider(() => { throw Error('the renewed access is good, nothing is asked again'); });
    assert.equal(await handle.googleCallbackCredential(request(), reply()), 'access-two');
    assert.equal((await tab.request('restore')).json.accessToken, 'access-two');

    // Apify does not answer: that is Apify's trouble, not an ended sign-in, and the old cookies stay.
    tab.cookies.clear(); before.forEach((v, k) => tab.cookies.set(k, v));
    provider(() => [503, {}]);
    const busy = reply('flow');
    await assert.rejects(handle.googleCallbackCredential(request(), busy), error => error.reason === 'apify');
    assert.equal(busy.headers['set-cookie'], 'flow');
    // Apify refuses the key: no access now, and the page finds out by itself whether the sign-in is over.
    provider(() => [400, {error:'invalid_grant'}]);
    const over = reply('flow');
    assert.equal(await handle.googleCallbackCredential(request(), over), null);
    assert.equal(over.headers['set-cookie'], 'flow');
    assert.doesNotMatch(lines.join(), /access-|refresh-one/);
  } finally { console.log = quiet; }
});

test('a return visit that comes too late for the key ends nothing: the tab that renewed first stays signed in', async () => {
  const tab = browser();
  await login(tab, {access_token:'access-one', refresh_token:'refresh-one', expires_in:3});
  const headers = {cookie:[...tab.cookies].map(([k, v]) => k + '=' + v).join('; ')};
  await at(3700, async () => {
    provider(() => [200, {access_token:'access-two', refresh_token:'refresh-two', expires_in:3600}]);
    assert.equal((await tab.request('restore')).json.accessToken, 'access-two');
    provider(() => [400, {error:'invalid_grant'}]);
    const res = reply('__Host-cbflow_bing_x=; Max-Age=0');
    assert.equal(await handle.googleCallbackCredential({headers}, res), null);
    assert.equal([].concat(res.headers['set-cookie']).length, 1, 'only the used flow cookie goes');
    assert.equal((await tab.request('restore')).json.accessToken, 'access-two');
  });
});

test('every way back waits for the renewal and hands it the answer to put the new key on', () => {
  for (const app of ['google', 'bing', 'microsoft', 'github', 'slack', 'shopify', 'webflow', 'wordpress']) {
    const source = readFileSync(path.join(root, 'site/api', app + '.js'), 'utf8');
    const uses = source.match(/[\w. ]*googleCallbackCredential\([^)]*\)/g).map(use => use.trim());
    assert.deepEqual(uses.map(use => /await (session\.)?googleCallbackCredential\(req, ?res\)$/.test(use)), [true], app + ': ' + uses);
  }
});

function provider(impl) {
  global.fetch = async (url, init) => {
    assert.ok([tokenUrl, 'https://api.apify.com/v2/users/me'].includes(url), 'fixed Apify endpoint');
    assert.equal(init.redirect, 'error');
    const [status, data] = await impl(url, init);
    return new Response(JSON.stringify(data), {status});
  };
}

async function login(client, answer = {access_token:'access-one', refresh_token:'refresh-one', expires_in:3600}) {
  const start = await client.request('start');
  assert.equal(start.status, 302);
  const auth = new URL(start.location);
  assert.equal(auth.origin + auth.pathname, 'https://console.apify.com/authorize/oauth');
  assert.equal(auth.searchParams.get('redirect_uri'), origin + '/app/');
  assert.equal(auth.searchParams.get('client_id'), origin + '/oauth-client.json');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  const state = auth.searchParams.get('state');
  assert.ok(state.length >= 22);
  let exchanges = 0;
  provider((url, init) => {
    assert.equal(url, tokenUrl);
    const body = new URLSearchParams(init.body);
    assert.equal(body.get('grant_type'), 'authorization_code');
    assert.equal(body.get('redirect_uri'), origin + '/app/');
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), auth.searchParams.get('code_challenge'));
    assert.equal(body.get('code'), 'one-time-code');
    exchanges++;
    return [200, answer];
  });
  assert.equal((await client.request('exchange', {code:'one-time-code', state:'wrong-state'})).status, 400);
  assert.equal(exchanges, 0);
  const back = await client.request('exchange', {code:'one-time-code', state});
  assert.equal(exchanges, 1);
  assert.equal(back.status, 200);
  assert.equal(back.json.signedIn, true);
  assert.equal(back.json.accessToken, answer.access_token);
  for (const cookie of [...start.cookies, ...back.cookies]) {
    assert.match(cookie, /^__Host-/);
    for (const flag of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(cookie.includes(flag), flag);
    assert.doesNotMatch(cookie, /Domain=|access-one|refresh-one/);
  }
  assert.ok(back.cookies.some(cookie => /Max-Age=[1-9]\d{5,}/.test(cookie)));
  assert.equal(JSON.stringify(back.json).includes('refresh-one'), false);
  assert.equal((await client.request('exchange', {code:'one-time-code', state})).status, 400);
  return back.json;
}

test('one click opens Apify, a browser restart restores the session and sign-out removes it', async () => {
  const tab = browser();
  assert.deepEqual((await tab.request('status')).json, {signedIn:false});
  const first = await login(tab);
  const restarted = browser();
  for (const [name, value] of tab.cookies) restarted.cookies.set(name, value);
  provider(() => { throw Error('Restoring a current session should not contact Apify'); });
  assert.deepEqual((await restarted.request('status')).json, {signedIn:true});
  assert.deepEqual((await restarted.request('restore')).json, first);
  assert.equal((await restarted.request('start')).location, '/app/');
  assert.equal((await restarted.request('logout', {sessionId:first.sessionId})).status, 200);
  assert.deepEqual((await restarted.request('restore')).json, {signedIn:false});
  assert.deepEqual((await restarted.request('restore', {legacyAccess:'old-tab', legacyRefresh:'old-refresh'})).json, {signedIn:false});
});

test('the authenticated Actor relay pins its upstream and preserves meaningful results without replaying a write', async () => {
  const tab = browser(), session = await login(tab);
  const body = {tool:'save_results', arguments:{project:'example', create_only:true}};
  let calls = 0;
  const send = (overrides = {}) => tab.request('relay', {}, {
    method:'POST', url:'/api/actor/', body, ...overrides, headers:{authorization:'Bearer ' + session.accessToken,
      'x-apify-authorization':'untrusted', 'x-citebase-authorization':'another-account', ...overrides.headers}});
  global.fetch = async (url, init) => {
    calls++;
    assert.equal(url, 'https://khadinakbar--citebase.apify.actor/run');
    assert.equal(init.method,'POST'); assert.equal(init.redirect,'error');
    assert.equal(init.headers['X-Apify-Authorization'],'Bearer access-one');
    assert.equal(init.headers['X-Citebase-Authorization'],'Bearer access-one');
    assert.ok(!('Cookie' in init.headers) && !('Origin' in init.headers));
    assert.deepEqual(JSON.parse(init.body),body);
    return Response.json({ok:true,result:{created:true}}, {status:201, headers:{'Set-Cookie':'foreign=1'}});
  };
  const initial = await send();
  assert.deepEqual(initial.json,{ok:true,result:{created:true}}); assert.equal(initial.status,201);
  assert.deepEqual(initial.cookies,[]);
  for (const [headers,status] of [[{origin:'https://foreign.test'},403],[{'x-citebase-session':''},403],
    [{'content-type':'text/plain'},403],[{cookie:''},401],[{authorization:'Bearer different-user'},401],[{authorization:''},401]]) {
    const rejected = await send({headers});
    assert.equal(rejected.status,status); if (status === 401) assert.equal(rejected.headers['x-citebase-not-dispatched'],'1');
  }
  assert.equal((await send({method:'GET'})).status,405);
  assert.equal((await send({body:{...body,url:'https://foreign.test/run',headers:{Authorization:'foreign'}}})).status,400);
  assert.equal((await send({body:'['})).status,400);
  assert.equal((await send({body:{tool:'next_steps',arguments:{pad:'é'.repeat(1024*1024)}}})).status,413);
  assert.equal((await send({headers:{'content-length':String(2*1024*1024 + 1)}})).status,413);
  assert.equal(calls,1);
  for (const status of [400,401,402,429,503]) {
    global.fetch = async () => { calls++; return Response.json({error:{type:'fixture',message:'Actor reply'}},
      {status,headers:{'X-Citebase-Not-Dispatched':'1', 'Set-Cookie':'foreign=1'}}); };
    const out = await send();
    assert.equal(out.status,status); assert.deepEqual(out.json,{error:{type:'fixture',message:'Actor reply'}});
    assert.equal(out.headers['x-citebase-not-dispatched'],undefined); assert.deepEqual(out.cookies,[]);
  }
  global.fetch = async () => { calls++; throw Error('private fixture upstream detail'); };
  const interrupted = await send();
  assert.equal(interrupted.status,502);
  assert.doesNotMatch(JSON.stringify(interrupted.json), /private fixture upstream detail|access-one/);
  assert.match(JSON.stringify(interrupted.json), /review/i);
  assert.equal(calls,7);
});

test('the Actor relay bounds chunked input and output even with a misleading length, and preserves empty successes', async () => {
  const tab = browser(), session = await login(tab);
  const send = extra => tab.request('relay',{}, {method:'POST',url:'/api/actor/',body:{tool:'get_history',arguments:{}},
    headers:{authorization:'Bearer ' + session.accessToken}, ...extra});
  let calls = 0;
  global.fetch = async () => { calls++; return new Response(null,{status:204}); };
  const chunked = await send({readable:true, readableEnded:false,
    async *[Symbol.asyncIterator]() { yield Buffer.from('{"tool":"get_history"}'); yield Buffer.alloc(2 * 1024 * 1024, ' '); }});
  assert.equal(chunked.status,413); assert.equal(calls,0);
  assert.equal((await send()).status,204); assert.equal(calls,1);
  for (const length of [undefined, '256', '90000000']) {
    let cancelled = false, emitted = 0;
    global.fetch = async () => {
      calls++;
      const body = new ReadableStream({pull(controller) { if (++emitted <= 15) controller.enqueue(new Uint8Array(1024 * 1024)); else controller.close(); },
        cancel() { cancelled = true; }});
      return new Response(body,{status:200, headers:length ? {'Content-Length':length} : {}});
    };
    const tooLarge = await send();
    assert.equal(tooLarge.status,502); assert.match(tooLarge.json.error,/Nothing was changed or lost.*Everything \(JSON\)/);
    assert.equal(cancelled,true); assert.ok(emitted < 15); assert.equal(tooLarge.headers['x-citebase-not-dispatched'],undefined);
  }
  assert.equal(calls,4);
  // Only a call that looks something up may say that nothing changed.
  const said = async body => (await send({body})).json.error;
  const work = operation => ({tool:'project_work',arguments:{project:'shop',operation,data:{note:'"operation":"research_get"'}}});
  assert.match(await said(work('research_get')), /Nothing was changed/);
  for (const body of [work('action_save'), work('project_delete'), {tool:'save_results',arguments:{}}])
    assert.match(await said(body), /may have been saved.*look before you send it again/);
});

test('a rotating refresh cannot be duplicated or mixed with another account', async () => {
  const tab = browser(), first = await login(tab);
  let count = 0;
  provider((url, init) => {
    const body = new URLSearchParams(init.body);
    assert.equal(url, tokenUrl); assert.equal(body.get('grant_type'), 'refresh_token');
    assert.equal(body.get('refresh_token'), 'refresh-one');
    count++;
    return [200, {access_token:'access-two', refresh_token:'refresh-two', expires_in:3600}];
  });
  assert.equal((await tab.request('refresh', {sessionId:'another-account', version:first.version})).status, 409);
  const fresh = (await tab.request('refresh', {sessionId:first.sessionId, version:first.version})).json;
  assert.equal(fresh.accessToken, 'access-two');
  assert.equal(fresh.sessionId, first.sessionId);
  assert.deepEqual((await tab.request('refresh', {sessionId:first.sessionId, version:first.version})).json, fresh);
  assert.equal(count, 1);
  assert.equal((await tab.request('logout', {sessionId:'stale-tab'})).status, 409);
  assert.equal((await tab.request('restore', {legacyAccess:'foreign', legacyRefresh:'foreign-refresh'})).json.accessToken, 'access-two');
});

test('interrupted renewal keeps the session and an expired grant clears it', async () => {
  const tab = browser(), first = await login(tab);
  const fields = {sessionId:first.sessionId, version:first.version};
  provider(() => [503, {error:'temporarily_unavailable'}]);
  const failure = await tab.request('refresh', fields);
  assert.equal(failure.status, 503); assert.deepEqual(failure.cookies, []);
  assert.equal((await tab.request('restore')).json.accessToken, 'access-one');
  provider(() => [400, {error:'invalid_grant'}]);
  assert.deepEqual((await tab.request('refresh', fields)).json, ended);
  assert.deepEqual((await tab.request('status')).json, ended);
});

test('only trusted same-origin requests can read tokens, migrate previous tabs or end sessions', async () => {
  const tab = browser(), first = await login(tab);
  for (const action of ['restore', 'refresh', 'logout', 'exchange']) {
    for (const headers of [{origin:'https://elsewhere.example'}, {'x-citebase-session':''}, {'content-type':'text/plain'}]) {
      const res = await tab.request(action, {sessionId:first.sessionId, version:first.version}, {headers});
      assert.equal(res.status, 403);
      assert.equal(res.json.accessToken, undefined);
      assert.deepEqual(res.cookies, []);
    }
  }
  const name = [...tab.cookies.keys()].find(key => key.includes('session'));
  const original = tab.cookies.get(name);
  tab.cookies.set(name, (original[0] === 'A' ? 'B' : 'A') + original.slice(1));
  assert.deepEqual((await tab.request('restore')).json, ended);
});

test('migration validates previous credentials with Apify and never combines unrelated tokens', async () => {
  const tab = browser();
  let calls = [];
  provider((url, init) => {
    calls.push(url);
    assert.equal(new URLSearchParams(init.body).get('refresh_token'), 'legacy-owner');
    return [200, {access_token:'issued-to-owner', expires_in:3600}];
  });
  const res = await tab.request('restore', {legacyAccess:'unrelated-access', legacyRefresh:'legacy-owner'});
  assert.equal(res.json.accessToken, 'issued-to-owner');
  assert.deepEqual(calls, [tokenUrl]);
  const noRefresh = browser();
  provider((url, init) => {
    assert.equal(url, 'https://api.apify.com/v2/users/me');
    assert.equal(init.headers.Authorization, 'Bearer old-access');
    return [200, {data:{id:'test-owner'}}];
  });
  const accessOnly = await noRefresh.request('restore', {legacyAccess:'old-access'});
  assert.equal(accessOnly.json.accessToken, 'old-access');
  const expiredRefresh = browser();
  provider(url => url === tokenUrl ? [400,{error:'invalid_grant'}] : [200,{data:{id:'legacy-user'}}]);
  assert.equal((await expiredRefresh.request('restore', {legacyAccess:'still-active', legacyRefresh:'expired'})).json.accessToken, 'still-active');
  const active = (await expiredRefresh.request('restore')).json;
  provider(() => { throw Error('An independently verified access token must not acquire an unrelated refresh grant'); });
  assert.deepEqual((await expiredRefresh.request('refresh', {sessionId:active.sessionId, version:active.version})).json, ended);
});

test('restore refreshes an expiring token, and the 90-day session lifetime is absolute', async () => {
  const current = Date.now, start = current();
  const tab = browser(), noRefresh = browser();
  try {
    await login(tab, {access_token:'access-one', refresh_token:'refresh-one', expires_in:60});
    await login(noRefresh, {access_token:'access-one', expires_in:60});
    Date.now = () => start + 65_000;
    provider(() => [200,{access_token:'access-two',refresh_token:'refresh-two',expires_in:3600}]);
    assert.deepEqual((await tab.request('status')).json, {signedIn:true});
    assert.equal((await tab.request('restore')).json.accessToken, 'access-two');
    assert.deepEqual((await noRefresh.request('status')).json, ended);
    Date.now = () => start + 91 * 86400_000;
    provider(() => { throw Error('An expired browser session cannot restore or rotate'); });
    assert.deepEqual((await tab.request('restore')).json, ended);
  } finally { Date.now = current; }
});

test('a delayed refresh arriving after sign-out or switching accounts cannot revive the old account', async () => {
  for (const switchAccount of [false,true]) {
    const tab = browser(), first = await login(tab);
    let resolve;
    provider(() => new Promise(yes => { resolve = yes; }));
    const pending = tab.request('refresh', {sessionId:first.sessionId, version:first.version});
    await tab.request('logout', {sessionId:first.sessionId});
    const second = switchAccount ? await login(tab, {access_token:'other', refresh_token:'other-refresh', expires_in:3600}) : null;
    resolve([200,{access_token:'late',refresh_token:'late-refresh',expires_in:3600}]);
    await pending;
    assert.deepEqual((await tab.request('restore')).json, second || {signedIn:false});
  }
});

test('a missing deployment key is retryable and rotating it makes old cookies unusable', async () => {
  const tab = browser(), saved = process.env.CITEBASE_SESSION_KEY;
  try {
    await login(tab);
    delete process.env.CITEBASE_SESSION_KEY;
    assert.equal((await tab.request('restore')).status, 503);
    process.env.CITEBASE_SESSION_KEY = randomBytes(32).toString('base64');
    assert.deepEqual((await tab.request('restore')).json, ended);
  } finally { process.env.CITEBASE_SESSION_KEY = saved; }
});

test('a write or foreground check confirms the current cookie owner without migrating a previous tab', async () => {
  const tab = browser(), old = await login(tab);
  provider(() => { throw Error('A current cookie verification must not call Apify'); });
  assert.deepEqual((await tab.request('verify', {sessionId:old.sessionId})).json, old);
  await tab.request('logout', {sessionId:old.sessionId});
  assert.deepEqual((await tab.request('verify', {sessionId:old.sessionId,legacyAccess:'old-account'})).json, {signedIn:false});
  const current = await login(tab, {access_token:'different-user', expires_in:3600});
  const denied = await tab.request('verify', {sessionId:old.sessionId});
  assert.equal(denied.status, 409); assert.equal(denied.json.accessToken, undefined);
  assert.deepEqual((await tab.request('verify', {sessionId:current.sessionId})).json, current);
});

test('without Web Locks, a late rejected rotation adopts the newer successful browser cookie', async () => {
  const tab = browser(), first = await login(tab);
  const fields = {sessionId:first.sessionId, version:first.version};
  const notifications = [];
  function client() {
    const window = {addEventListener() {}};
    vm.runInNewContext(readFileSync(path.join(root,'site/app/session.js'),'utf8'), {
      window, navigator:{}, sessionStorage:{getItem(){return ''},removeItem(){}},
      localStorage:{setItem(k,v){ notifications.push([k,v]); },removeItem(){}},
      fetch:async (url, init) => {
        const {action,...input} = JSON.parse(init.body);
        const r = await tab.request(action, input);
        return {ok:r.status === 200, status:r.status, json:async () => r.json,
          headers:{get:name => r.headers[name.toLowerCase()]}};
      }
    });
    return window.CitebaseSession;
  }
  let calls = 0, finishLate;
  provider(() => ++calls === 1 ? new Promise(resolve => { finishLate = resolve; })
    : [200,{access_token:'winner',refresh_token:'rotated',expires_in:3600}]);
  const late = client().request('refresh', fields);
  const good = await client().request('refresh', fields);
  assert.equal(good.accessToken, 'winner');
  const beforeLate = notifications.length;
  finishLate([400,{error:'invalid_grant'}]);
  assert.equal((await late).accessToken, 'winner');
  assert.equal((await tab.request('restore')).json.accessToken, 'winner');
  assert.equal(calls, 2);
  assert.equal(notifications.length, beforeLate, 'a rejected old generation must not broadcast sign-out');
  // A genuine rejection of the current generation asks for consent again without retrying the revoked credential.
  let rejected = 0;
  provider(() => { rejected++; return [400,{error:'invalid_grant'}]; });
  assert.equal((await client().request('refresh', {sessionId:good.sessionId, version:good.version})).signedIn, false);
  assert.deepEqual((await tab.request('restore')).json, ended);
  assert.match((await tab.request('start')).location, /^https:\/\/console\.apify\.com\/authorize\/oauth\?/);
  assert.equal(rejected, 1);
});

// Loads the real page broker (site/app/session.js) against one shared cookie jar, like two documents
// of the same browser. A new document after a reload does not share the old document's Web Lock.
function pageBroker(tab, seen = []) {
  const window = {addEventListener() {}};
  vm.runInNewContext(readFileSync(path.join(root,'site/app/session.js'),'utf8'), {
    window, navigator:{}, setTimeout, sessionStorage:{getItem(){return ''},removeItem(){}},
    localStorage:{setItem(){},removeItem(){}},
    fetch:async (url, init) => {
      seen.push(init);
      const {action,...input} = JSON.parse(init.body);
      const r = await tab.request(action, input);
      return {ok:r.status === 200, status:r.status, json:async () => r.json,
        headers:{get:name => r.headers[name.toLowerCase()]}};
    }
  });
  return window.CitebaseSession;
}

test('a lost sign-in says it ended, while a new browser or a deliberate sign-out does not', async () => {
  assert.deepEqual((await browser().request('restore')).json, {signedIn:false});
  const quitter = browser(), mine = await login(quitter);
  await quitter.request('logout', {sessionId:mine.sessionId});
  assert.deepEqual((await quitter.request('restore')).json, {signedIn:false});
  const current = Date.now, start = current();
  try {
    const tab = browser();
    await login(tab, {access_token:'access-one', refresh_token:'refresh-one', expires_in:60});
    Date.now = () => start + 65_000;
    provider(() => [400, {error:'invalid_grant'}]);
    assert.deepEqual((await tab.request('restore')).json, ended);
    // Starting again from the ended screen is a deliberate click, and it does reach Apify.
    assert.match((await tab.request('start')).location, /^https:\/\/console\.apify\.com\/authorize\/oauth\?/);
  } finally { Date.now = current; }
});

test('reloading while Apify renews the sign-in keeps the visitor signed in (2026-11-22 bounce)', async () => {
  // Apify retires a refresh grant as soon as it issues the next one. The page that asked for the
  // renewal was reloaded, so the new page tried the retired grant and was sent to Apify's account picker.
  const current = Date.now, start = current();
  try {
    const tab = browser(), seen = [];
    await login(tab, {access_token:'access-one', refresh_token:'refresh-one', expires_in:60});
    Date.now = () => start + 65_000;
    let calls = 0, finishFirst;
    provider((url, init) => {
      assert.equal(new URLSearchParams(init.body).get('refresh_token'), 'refresh-one');
      return ++calls === 1 ? new Promise(resolve => { finishFirst = resolve; }) : [400, {error:'invalid_grant'}];
    });
    const before = pageBroker(tab, seen).request('restore');      // the page that was reloaded
    const after = pageBroker(tab, seen).request('restore');       // the page after the reload
    // The first renewal reaches the browser shortly after the second page was refused.
    setTimeout(() => finishFirst([200, {access_token:'access-two', refresh_token:'refresh-two', expires_in:3600}]), 300);
    const result = await after;
    assert.equal(result.signedIn, true);
    assert.equal(result.accessToken, 'access-two');
    assert.equal((await before).accessToken, 'access-two');
    assert.equal(calls, 2);
    assert.ok(seen.length && seen.every(init => init.keepalive === true), 'sign-in requests survive a reload');
  } finally { Date.now = current; }
});

/* ---------- a sign-in meant for 90 days lasts 90 days (5-05), and a slow check is not its end (5-06) ---------- */
// What the service writes down, while `run` is busy.
async function written(run) {
  const lines = [], log = console.log;
  console.log = (...parts) => lines.push(parts.join(' '));
  try { await run(); } finally { console.log = log; }
  return lines;
}
async function at(seconds, run) {
  const real = Date.now;
  Date.now = () => real() + seconds * 1000;
  try { return await run(); } finally { Date.now = real; }
}
const early = first => ({sessionId:first.sessionId, version:first.version, early:true});

test('an early renewal that fails leaves the present key in use, and a refused renewal key is not used again', async () => {
  for (const answer of [() => [503, {}], () => { throw Object.assign(Error('private detail'), {name:'TimeoutError'}); }]) {
    const tab = browser(), first = await login(tab);
    const lines = await written(() => at(3400, async () => {
      provider(answer);
      const kept = await tab.request('refresh', early(first));
      assert.equal(kept.status, 200); assert.equal(kept.json.accessToken, 'access-one'); assert.equal(kept.json.canRefresh, true);
      assert.deepEqual(kept.cookies, []);
      provider(() => [200, {access_token:'access-two', refresh_token:'refresh-two', expires_in:3600}]);
      assert.equal((await tab.request('refresh', early(first))).json.accessToken, 'access-two', 'asked again later, it works');
    }));
    assert.equal(lines.length, 1); assert.match(lines[0], /^citebase sign-in: renewal failed, Apify (answered 503|took too long) \(0 h old, renewed 0 times\)$/);
  }
  const tab = browser(), first = await login(tab);
  let asked = 0;
  const lines = await written(async () => {
    provider(() => { asked++; return [400, {error:'invalid_grant'}]; });
    await at(3400, async () => {
      const kept = (await tab.request('refresh', early(first))).json;
      assert.deepEqual([kept.signedIn, kept.accessToken, kept.canRefresh], [true, 'access-one', false]);
      assert.equal((await tab.request('refresh', early(first))).json.accessToken, 'access-one');
      assert.equal((await tab.request('restore')).json.accessToken, 'access-one');
      assert.equal(asked, 1);
    });
    await at(3700, async () => assert.deepEqual((await tab.request('restore')).json, ended));
  });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /renewal refused by Apify \(no reason given\), the present key is used to its end/); assert.match(lines[1], /ended, .+ \(1 h old, renewed 0 times\)$/);
});

test('the service decides by its own clock whether an early renewal is due, and a key refused by Apify never counts as early', async () => {
  const tab = browser(), first = await login(tab);
  let asked = 0;
  provider(() => { asked++; return [503, {}]; });
  assert.equal((await tab.request('refresh', early(first))).json.accessToken, 'access-one');
  await at(3200, () => tab.request('refresh', early(first)));
  assert.equal(asked, 0);
  provider(() => [400, {error:'invalid_grant'}]);
  await at(3700, async () => assert.deepEqual((await tab.request('refresh', early(first))).json, ended, 'a key that ran out is not carried on with'));
  const other = browser(), second = await login(other);
  provider(() => [400, {error:'invalid_grant'}]);
  assert.deepEqual((await other.request('refresh', {sessionId:second.sessionId, version:second.version})).json, ended);
});

test('the reason Apify gives for a refusal is written down in fixed words, never in its own', async () => {
  for (const [said, noted] of [['Refresh token was revoked by a@b.example', 'the key was withdrawn'], ['Refresh token expired', 'the key ran out'],
    ['Token already used', 'the key was used before'], ['Invalid refresh token', 'the key is not known'], ['Tea time', 'another reason'], [undefined, 'no reason given']]) {
    const tab = browser();
    await login(tab);
    provider(() => [400, {error:'invalid_grant', error_description:said}]);
    const lines = await written(() => at(3700, () => tab.request('restore')));
    assert.deepEqual(lines, ['citebase sign-in: ended, Apify refused the renewal: ' + noted + ' (1 h old, renewed 0 times)']);
  }
});

test('each end of a sign-in is written down once with its reason, and without anything personal', async () => {
  const lines = await written(async () => {
    const quitter = browser(), mine = await login(quitter);
    await quitter.request('logout', {sessionId:mine.sessionId});
    await quitter.request('restore');
    const gone = browser();
    await login(gone);
    for (const name of [...gone.cookies.keys()].filter(key => key.includes('session'))) gone.cookies.delete(name);
    await gone.request('restore');
    const spoiled = browser();
    await login(spoiled);
    for (const name of [...spoiled.cookies.keys()].filter(key => key.includes('session'))) spoiled.cookies.set(name, 'AAAA');
    await spoiled.request('restore');
    const keyless = browser();
    await login(keyless, {access_token:'access-one', expires_in:60});
    await at(65, async () => { await keyless.request('restore'); await keyless.request('restore'); });
    await browser().request('restore');
  });
  assert.deepEqual(lines.map(line => line.replace('citebase sign-in: ', '')), [
    'ended, signed out on purpose (0 h old, renewed 0 times)',
    'ended, the saved sign-in is gone from the browser',
    'ended, the saved sign-in is over 90 days old or cannot be opened',
    'ended, the key ran out and nothing can renew it (0 h old, renewed 0 times)']);
  assert.doesNotMatch(lines.join(), /access-one|refresh-one|one-time-code|__Host/);
});

test('looking for a cookie never asks Apify, changes nothing and tells nothing', async () => {
  const tab = browser(), first = await login(tab);
  provider(() => { throw Error('Looking must not renew'); });
  assert.deepEqual((await tab.request('restore', {look:true})).json, first);
  await at(3700, async () => {
    for (const action of ['restore', 'status', 'verify']) {
      const seen = await tab.request(action, {sessionId:first.sessionId, look:true});
      assert.deepEqual([seen.status, seen.json, seen.cookies], [200, {signedIn:false, renewing:true}, []]);
    }
  });
  assert.equal((await tab.request('restore', {look:true}, {headers:{origin:'https://elsewhere.example'}})).status, 403);
});

test('every answer carries the time of the service', async () => {
  const seen = Number((await browser().request('restore')).headers['x-citebase-time']);
  assert.ok(Math.abs(seen - Date.now() / 1000) < 3);
});

// One browser with its storage, which outlives a page. A clock of its own: waiting takes no real time.
function household(tab) {
  const kept = new Map(), clock = {now:Date.now()}, asked = [];
  return {kept, clock, asked, open(lost = () => false) {
    const window = {addEventListener() {}};
    vm.runInNewContext(readFileSync(path.join(root,'site/app/session.js'),'utf8'), {
      window, navigator:{}, Date:{now:() => clock.now}, setTimeout:(run, ms) => { clock.now += ms; setImmediate(run); },
      sessionStorage:{getItem(){return ''},removeItem(){},setItem(){}},
      localStorage:{getItem:key => kept.get(key) ?? null, setItem:(key, value) => kept.set(key, value), removeItem:key => kept.delete(key)},
      fetch:async (url, init) => {
        const {action,...input} = JSON.parse(init.body);
        asked.push(input.look ? 'look' : action);
        if (lost(action, input)) return new Promise(() => {});  // the page is gone before the answer comes
        const r = await tab.request(action, input);
        return {ok:r.status === 200, status:r.status, json:async () => r.json, headers:{get:name => r.headers[name.toLowerCase()]}};
      }
    });
    return window.CitebaseSession;
  }};
}

test('a page opened during the renewal of a page that is gone looks for its cookie and never uses the old key again', async () => {
  const tab = browser(), first = await login(tab), home = household(tab);
  await at(3700, async () => {
    let asked = 0;
    provider(() => { asked++; return [200, {access_token:'access-two', refresh_token:'refresh-two', expires_in:3600}]; });
    home.open(() => true).request('restore');
    assert.match(home.kept.get('cb.renewing'), /^\d+$/, 'only a time is noted');
    const start = home.clock.now, next = home.open((action, input) => {
      if (home.clock.now - start >= 6000 && !asked) tab.request('restore');  // the first renewal arrives after six seconds
      return false;
    }).request('restore');
    assert.equal((await next).accessToken, 'access-two');
    assert.equal(asked, 1); assert.equal(home.asked.filter(what => what === 'restore').length, 1);
    assert.equal(home.kept.size, 0, 'the note goes when the answer is there');
    assert.equal((await tab.request('restore')).json.sessionId, first.sessionId);
  });
});

test('when the cookie never comes the page asks for itself after twelve seconds, and an old note delays nobody', async () => {
  const tab = browser(); await login(tab);
  const home = household(tab);
  await at(3700, async () => {
    provider(() => [200, {access_token:'access-two', refresh_token:'refresh-two', expires_in:3600}]);
    home.open(() => true).request('restore');
    const start = home.clock.now;
    assert.equal((await home.open().request('restore')).accessToken, 'access-two');
    const waited = home.clock.now - start;
    assert.ok(waited >= 12000 && waited < 14000, String(waited));
  });
  const other = browser(); await login(other);
  const later = household(other);
  later.kept.set('cb.renewing', String(later.clock.now - 31000));
  provider(() => [200, {access_token:'access-two', refresh_token:'refresh-two', expires_in:3600}]);
  await at(3700, () => later.open().request('restore'));
  assert.deepEqual(later.asked, ['restore']);
});

test('a page opened during an early renewal works on with the present key and does not use the old renewal key again', async () => {
  const tab = browser(), first = await login(tab), home = household(tab);
  await at(3400, async () => {
    let asked = 0;
    provider(() => { asked++; return [200, {access_token:'access-two', refresh_token:'refresh-two', expires_in:3600}]; });
    home.open(() => true).request('refresh', early(first));   // sent, and the page is gone before its answer
    const page = home.open(), start = home.clock.now;
    assert.equal((await page.request('restore')).accessToken, 'access-one');
    assert.equal((await page.request('refresh', early(first))).accessToken, 'access-one');
    assert.equal(home.clock.now, start, 'nobody waits for it');
    assert.equal(asked, 0);
    await tab.request('refresh', early(first));               // now the first one arrives
    assert.equal((await page.request('refresh', early(first))).accessToken, 'access-two');
    home.clock.now += 31000;
    await page.request('restore');
    assert.equal(asked, 1); assert.equal(home.kept.size, 0);
  });
  const gone = browser(), old = household(gone);
  old.kept.set('cb.renewing', String(old.clock.now));
  const {state} = Object.fromEntries(new URL((await gone.request('start')).location).searchParams);
  provider(() => [200, {access_token:'access-one', refresh_token:'refresh-one', expires_in:3600}]);
  assert.equal((await old.open().request('exchange', {code:'one-time-code', state})).signedIn, true);
  assert.equal(old.kept.size, 0, 'a new sign-in ends the wait for an older one');
});

// Tabs of one browser: one queue of Web Locks and one channel between them, as in a real one.
function tabs(tab) {
  const channels = new Set(), waiting = new Map();
  const locks = {request(name, run) {
    const job = (waiting.get(name) || Promise.resolve()).then(run);
    waiting.set(name, job.catch(() => {}));
    return job;
  }};
  class BroadcastChannel {
    constructor() { channels.add(this); }
    postMessage(data) { channels.forEach(other => { if (other !== this && other.onmessage) other.onmessage({data}); }); }
  }
  return {open() {
    const window = {addEventListener() {}};
    vm.runInNewContext(readFileSync(path.join(root,'site/app/session.js'),'utf8'), {
      window, navigator:{locks}, BroadcastChannel, setTimeout, sessionStorage:{getItem(){return ''},removeItem(){},setItem(){}},
      localStorage:{getItem(){return null},setItem(){},removeItem(){}},
      fetch:async (url, init) => {
        const {action,...input} = JSON.parse(init.body), r = await tab.request(action, input);
        return {ok:r.status === 200, status:r.status, json:async () => r.json, headers:{get:name => r.headers[name.toLowerCase()]}};
      }
    });
    return window.CitebaseSession;
  }};
}
const sealed = tab => [...tab.cookies.keys()].filter(name => /_(session|spent|rejected)_/.test(name));

test('signing out does not wait for a renewal, and the late renewal leaves no sign-in behind', async () => {
  const tab = browser(), first = await login(tab), both = tabs(tab), one = both.open(), two = both.open();
  let finish;
  provider(() => new Promise(done => { finish = () => done([200, {access_token:'late', refresh_token:'late-refresh', expires_in:3600}]); }));
  await at(3400, async () => {
    const late = one.request('refresh', early(first));
    await new Promise(setImmediate);
    let out = null;
    one.request('logout', {sessionId:first.sessionId}).then(result => { out = result; });
    for (let turn = 0; turn < 20 && !out; turn++) await new Promise(setImmediate);
    assert.deepEqual(out && out.signedIn, false, 'signing out waited for the renewal');
    finish();
    assert.equal((await late).signedIn, false, 'the page is not handed a key any more');
    assert.deepEqual(sealed(tab), [], 'and the browser keeps none');
    assert.equal((await two.request('restore')).signedIn, false);
  });
});

test('a tab that was just being opened while another one signed out is signed out too', async () => {
  const tab = browser(), first = await login(tab), both = tabs(tab), one = both.open(), two = both.open();
  let finish;
  provider(() => new Promise(done => { finish = () => done([200, {access_token:'late', refresh_token:'late-refresh', expires_in:3600}]); }));
  await at(3700, async () => {
    const opening = two.request('restore');
    await new Promise(setImmediate);
    await one.request('logout', {sessionId:first.sessionId});
    finish();
    const result = await opening;
    assert.equal(result.signedIn, false); assert.equal(result.accessToken, undefined);
    assert.deepEqual(sealed(tab), []);
  });
});

test('what a late renewal left in the browser is taken out by the next page that is opened, for whoever that is', async () => {
  for (const next of [null, {access_token:'other', refresh_token:'other-refresh', expires_in:3600}]) {
    const tab = browser(), first = await login(tab);
    let finish;
    provider(() => new Promise(done => { finish = done; }));
    const late = tab.request('refresh', {sessionId:first.sessionId, version:first.version});
    await tab.request('logout', {sessionId:first.sessionId});
    const now = next && await login(tab, next);
    finish([200, {access_token:'late', refresh_token:'late-refresh', expires_in:3600}]);
    await late;
    assert.equal(sealed(tab).length, next ? 2 : 1, 'the tab was closed: nobody could clean up yet');
    assert.equal((await tab.request('restore')).json.signedIn, Boolean(next));
    assert.deepEqual(sealed(tab).map(name => name.split('_session_')[1]), next ? [now.sessionId] : []);
    assert.equal((await tab.request('restore')).json.accessToken, next ? 'other' : undefined);
  }
});
