'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const checkJobs = require('./_check_jobs.cjs');

const source = name => fs.readFileSync(path.join(__dirname, '../../site/app', name), 'utf8');
const tokenUrl = 'https://signin.example.test/token';
const actorOrigin = 'https://khadinakbar--citebase.apify.actor';
const runUrl = actorOrigin + '/run';
const relayUrl = '/api/actor/';
const turn = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 12; i++) await turn(); };
const response = (body, status = 200) => ({status, ok: status >= 200 && status < 300, json: async () => body});
const toolReply = result => response({ok: true, result});
const newTokens = () => response({access_token: 'access-2', refresh_token: 'refresh-2'});
const offline = () => { throw new TypeError('Connection interrupted'); };
const plainCopy = value => JSON.parse(JSON.stringify(value));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

async function tab(reply, options = {}) {
  const values = new Map(Object.entries({'cb.t': 'access-1', 'cb.r': 'refresh-1', ...options.values}));
  const clock = {now: Date.now()};
  const requests = [];
  const origin = options.origin || (options.hosted ? 'https://dashboard.example' : 'http://127.0.0.1:19870');
  const location = {origin, hostname:new URL(origin).hostname, pathname: '/app/', hash: '', search: options.search || '',
    assign(url) { this.redirect = url; }};
  const brokerCalls = [];
  let version = 1;
  const window = {addEventListener() {}, __CB: {api: options.api || actorOrigin, projectWork: options.projectWork,
    oauth: {session:options.hosted === true, token: tokenUrl, clientId: 'public-client', authorize: 'https://signin.example.test/authorize'}}};
  if (options.hosted) window.CitebaseSession = {
    onChange() {},
    async request(action, fields) {
      brokerCalls.push({action, fields});
      if (action === 'refresh') version++;
      return {signedIn:true, sessionId:'fixture-session', version, accessToken:'access-' + version,
        canRefresh:true, sessionUntil:Math.floor(clock.now / 1000) + 3600};
    }
  };
  const waits = [];
  const context = vm.createContext({setTimeout: (run, ms) => { waits.push(ms); setImmediate(run); }, window, location, URL, URLSearchParams, TextEncoder, Uint8Array, btoa,
    crypto: webcrypto, history: {replaceState() {}}, document: {getElementById: () => ({}), addEventListener() {}},
    Date: class extends Date { static now() { return clock.now; } },
    sessionStorage: {setItem: (k,v) => values.set(k,String(v)), getItem: k => values.get(k) ?? null,
      removeItem: k => values.delete(k)},
    fetch: async (url, init) => {
      const actor = url === runUrl || url === relayUrl || url === origin + '/run';
      const request = {url, init:{...init, headers:{...init.headers}}, body:actor ? JSON.parse(init.body) : null,
        bearer:init.headers.Authorization};
      requests.push(request);
      return reply(request, requests);
    }});
  vm.runInContext(source('core.js'), context);
  vm.runInContext(source('days.js'), context);
  const cb = window.CB;
  const signedOut = [];
  cb.onSignedOut = message => { signedOut.push(message); cb.forget(); };
  const auth = options.start === false ? null : await cb.startAuth();
  return {cb, values, requests, clock, context, location, signedOut, auth, brokerCalls, waits};
}

test('a history-only release uses the published account API and keeps sample work offline', async () => {
  const env = await tab(() => toolReply({projects: []}), {projectWork: false});
  assert.equal(env.cb.hasProjectWork, false);
  await env.cb.history();
  assert.equal(env.requests[0].body.tool, 'get_history');
  assert.equal(env.requests[0].bearer, 'Bearer access-1');
  assert.equal(env.requests[0].init.headers['X-Apify-Authorization'], undefined);
  assert.equal(env.requests[0].init.headers['X-Citebase-Authorization'], undefined);
  await assert.rejects(env.cb.work('coffee', 'brief_get'), /sample/i);
  assert.equal(env.requests.length, 1);
  const sample = await tab(offline, {projectWork: false, search: '?demo=1'});
  sample.cb.demoWork = () => ({source: 'sample'});
  assert.equal(sample.cb.hasProjectWork, true);
  assert.equal((await sample.cb.work('coffee', 'brief_get')).source, 'sample');
  assert.equal(sample.requests.length, 0);
});

test('only enhanced requests to the Citebase Actor or its same-origin loopback fixture carry the forwarded caller credential', async () => {
  for (const api of [actorOrigin, 'http://127.0.0.1:19870']) {
    const env = await tab(() => toolReply({projects: []}), {api});
    await env.cb.history();
    const actor = env.requests[0];
    assert.equal(actor.url, api + '/run');
    for (const key of ['Authorization', 'X-Apify-Authorization', 'X-Citebase-Authorization']) {
      assert.equal(actor.init.headers[key], 'Bearer access-1');
    }
    assert.equal(actor.init.redirect, 'error');
    await env.cb.apify('GET', 'users/me');
    const provider = env.requests[1];
    assert.equal(provider.url, 'https://api.apify.com/v2/users/me');
    assert.equal(provider.init.headers.Authorization, 'Bearer access-1');
    assert.equal(provider.init.headers['X-Citebase-Authorization'], undefined);
    assert.equal(provider.init.headers['X-Apify-Authorization'], undefined);
  }
});

test('an unexpected Actor origin or path receives no account header or network request', async () => {
  for (const api of ['https://api.apify.com', 'https://elsewhere.example', 'https://other--citebase.apify.actor',
    'https://khadinakbar--citebase.apify.actor.example', actorOrigin + '/other', actorOrigin + '?app=',
    'http://khadinakbar--citebase.apify.actor', 'http://127.0.0.1:20222']) {
    const env = await tab(offline, {api});
    await assert.rejects(env.cb.history(), /Citebase service address/);
    assert.equal(env.requests.length, 0, api);
  }
});

test('hosted projects use the signed-in same-origin Actor relay and Apify account reads stay direct', async () => {
  const env = await tab(({url}) => url === relayUrl ? toolReply({projects:[]}) : response({data:{username:'owner'}}), {hosted:true});
  assert.equal(env.auth, 'in');
  assert.deepEqual((await env.cb.history()).projects, []);
  const [actor] = env.requests;
  assert.equal(actor.url, relayUrl);
  assert.deepEqual(actor.body, {tool:'get_history', arguments:{}});
  assert.equal(actor.init.credentials, 'same-origin');
  assert.equal(actor.init.mode, undefined, 'Safari sends no real Origin in the same-origin mode, and the relay asks for it');
  assert.equal(actor.init.redirect, 'error');
  assert.equal(actor.init.cache, 'no-store');
  assert.deepEqual(actor.init.headers, {
    'Content-Type':'application/json', Authorization:'Bearer access-1', 'X-Citebase-Session':'1'
  });
  assert.equal((await env.cb.apify('GET', 'users/me')).username, 'owner');
  assert.equal(env.requests[1].url, 'https://api.apify.com/v2/users/me');
  assert.deepEqual(env.requests[1].init.headers, {Authorization:'Bearer access-1'});
  const historyOnly = await tab(() => toolReply({projects:[]}), {hosted:true, projectWork:false});
  await historyOnly.cb.history();
  assert.equal(historyOnly.requests[0].url, runUrl);
  assert.deepEqual(historyOnly.requests[0].init.headers, {'Content-Type':'application/json', Authorization:'Bearer access-1'});
  for (const api of ['https://elsewhere.example', actorOrigin + '/other', 'https://dashboard.example/api/actor']) {
    const untrusted = await tab(offline, {hosted:true, api});
    await assert.rejects(untrusted.cb.history(), /service address/);
    assert.equal(untrusted.requests.length, 0);
  }
});

test('persistent loopback sign-in preserves a configured local Actor and relays the canonical Actor', async () => {
  const origin = 'http://127.0.0.1:19870';
  const local = await tab(() => toolReply({saved:true}), {hosted:true, origin, api:origin});
  assert.equal((await local.cb.tool('save_results', {project:'coffee'})).saved, true);
  const [request] = local.requests;
  assert.equal(request.url, origin + '/run');
  assert.equal(request.init.redirect, 'error');
  assert.deepEqual(request.init.headers, {
    'Content-Type':'application/json', Authorization:'Bearer access-1',
    'X-Apify-Authorization':'Bearer access-1', 'X-Citebase-Authorization':'Bearer access-1'
  });
  assert.equal(local.brokerCalls.filter(call => call.action === 'verify').length, 1);
  const canonical = await tab(() => toolReply({projects:[]}), {hosted:true, origin, api:actorOrigin});
  await canonical.cb.history();
  assert.equal(canonical.requests[0].url, relayUrl);
  assert.equal(canonical.requests[0].init.headers['X-Citebase-Session'], '1');
  const otherPort = await tab(offline, {hosted:true, origin, api:'http://127.0.0.1:19871'});
  await assert.rejects(otherPort.cb.history(), /service address/);
  assert.equal(otherPort.requests.length, 0);
});

test('hosted relay retries a write only when the server confirms it never dispatched the previous attempt', async () => {
  for (const refusal of ['local', 'upstream', 'interrupted']) {
    const env = await tab(({url, bearer}) => {
      assert.equal(url, relayUrl);
      if (bearer === 'Bearer access-2') return toolReply({result:{saved:true}});
      if (refusal === 'interrupted') return offline();
      const denied = response({error:'Account verification failed.'}, 401);
      denied.headers = {get:key => key === 'X-Citebase-Not-Dispatched' && refusal === 'local' ? '1' : null};
      return denied;
    }, {hosted:true});
    const submit = env.cb.work('coffee', 'brief_save', {goal:'More enquiries'});
    if (refusal === 'local') {
      assert.equal((await submit).saved, true);
      assert.deepEqual(env.requests.map(req => req.bearer), ['Bearer access-1','Bearer access-2']);
      const rotation = env.brokerCalls.find(call => call.action === 'refresh');
      assert.equal(rotation.fields.sessionId, 'fixture-session');
      assert.equal(rotation.fields.version, 1);
    } else {
      await assert.rejects(submit);
      assert.equal(env.requests.length, 1);
      assert.equal(env.brokerCalls.filter(call => call.action === 'refresh').length, 0);
    }
    assert.equal(env.brokerCalls.filter(call => call.action === 'verify').length, 1);
  }
});

test('a hosted read can recover from an upstream 401 while an old browser session cannot restore project data', async () => {
  const delayed = deferred();
  const env = await tab(({url, bearer, body}) => {
    assert.equal(url, relayUrl);
    if (body.arguments.project === 'stale') return delayed.promise;
    return bearer === 'Bearer access-1' ? response({}, 401) : toolReply({projects:[]});
  }, {hosted:true});
  assert.deepEqual((await env.cb.history()).projects, []);
  assert.deepEqual(env.requests.map(req => req.bearer), ['Bearer access-1','Bearer access-2']);
  const previous = env.cb.history('stale');
  env.cb.forget();
  await env.cb.startAuth();
  delayed.resolve(toolReply({project:'private stale result'}));
  await assert.rejects(previous, /signed out/);
  assert.deepEqual((await env.cb.history()).projects, []);
});

test('project and picker reads share overlapping calls, reuse recent results and expire', async () => {
  const gate = deferred();
  const env = await tab(async ({body}, requests) => {
    const n = requests.length;
    await gate.promise;
    return toolReply({slug: body.arguments.project || '', n});
  });
  const a = env.cb.history('coffee');
  const b = env.cb.history('coffee');
  const c = env.cb.history('coffee', true);
  const picker = env.cb.history();
  const other = env.cb.history('constructor');
  assert.equal(env.requests.length, 3);
  gate.resolve();
  const first = await a;
  assert.equal(await b, first);
  assert.equal(await c, first);
  assert.equal((await picker).slug, '');
  assert.equal((await other).slug, 'constructor');
  assert.equal(await env.cb.history('coffee'), first);
  const reloaded = await env.cb.history('coffee', true);
  assert.notEqual(reloaded.n, first.n);
  assert.equal((await env.cb.history('coffee')).n, reloaded.n);
  env.clock.now += 30_001;
  assert.notEqual((await env.cb.history('coffee')).n, reloaded.n);
  assert.equal(env.requests.length, 5);
});

test('an invalidated history request cannot overwrite a newer result or evict it on a late failure', async () => {
  for (const failLate of [false, true]) {
    const gate = deferred();
    const env = await tab((_, requests) => requests.length === 1 ? gate.promise : toolReply({n: requests.length}));
    const previous = env.cb.history('coffee');
    env.cb.refresh();
    const updated = await env.cb.history('coffee');
    if (failLate) gate.resolve(response({ok:false, error:'Earlier request failed'}, 503));
    else gate.resolve(toolReply({n:1}));
    await previous.catch(() => {});
    assert.equal(updated.n, 2);
    assert.equal(await env.cb.history('coffee'), updated);
    assert.equal(env.requests.length, 2);
  }
});

test('Overview reuses the exact focus queue across mounts; project, limit and priority stay distinct', async () => {
  const first = deferred();
  const env = await tab(({body}, requests) => {
    if ('unexpected' in body.arguments.data) return response({ok:false, error:'Unsupported field'},400);
    return requests.length === 1 ? first.promise : toolReply({result:{sequence:requests.length}});
  });
  const queue = (project, data, fresh) => env.cb.work(project, 'project_focus', data, fresh);
  const a = queue('clinic', {limit:20, priority:'open'}), b = queue('clinic', {priority:'open', limit:20});
  assert.equal(env.requests.length, 1);
  first.resolve(toolReply({result:{sequence:1}}));
  const result = await a;
  assert.deepEqual(await b, result);
  result.sequence = 'changed by one page';
  assert.equal((await queue('clinic', {limit:20, priority:'open'})).sequence, 1, 'what one page does with its answer stays its own');
  assert.equal((await queue('clinic', {limit:20})).sequence, 2);
  assert.equal((await queue('clinic', {priority:'open', limit:5})).sequence, 3);
  assert.equal((await queue('other', {priority:'open', limit:20})).sequence, 4);
  await assert.rejects(queue('clinic', {limit:20, unexpected:true}), /Unsupported field/);
  assert.equal((await queue('clinic', {limit:20}, true)).sequence, 6);
  env.clock.now += 30_001;
  assert.equal((await queue('clinic', {priority:'open',limit:20})).sequence, 7);
  await env.cb.work('clinic','changes_list',{});
  await env.cb.work('clinic','changes_list',{});
  assert.equal(env.requests.length, 9);
});

test('the same question on its way is asked once, whatever the order of its fields; a change is never shared', async () => {
  const gate = deferred();
  const env = await tab(async () => { await gate.promise; return toolReply({result:{rows:[1, 2]}}); });
  const ask = (operation, data, fresh) => env.cb.work('clinic', operation, data, fresh);
  const same = [ask('outreach_queue', {a:1, b:{c:2, d:3}}), ask('outreach_queue', {b:{d:3, c:2}, a:1}), ask('outreach_queue', {a:1, b:{c:2, d:3}}, true)];
  assert.equal(env.requests.length, 1);
  const more = [ask('outreach_queue', {}), ask('actions_list'), ask('actions_list', {}), env.cb.work('other', 'actions_list')];
  assert.equal(env.requests.length, 4);
  const saves = [ask('action_save', {title:'x'}), ask('action_save', {title:'x'})];
  assert.equal(env.requests.length, 6);
  gate.resolve();
  const [one, two] = await Promise.all(same); await Promise.all([...more, ...saves]);
  one.rows.push(3);
  assert.deepEqual(plainCopy(two.rows), [1, 2], 'each page gets its own copy');
  await ask('actions_list');
  assert.equal(env.requests.length, 7, 'an answer that is there is not kept: the next question is new');
});

test('a question nobody answers is not waited for by the next one, and a change makes the next question new', async () => {
  const answers = [];
  const env = await tab(({body}) => { const gate = deferred(); answers.push(gate); return body.arguments.operation === 'action_save' ? toolReply({result:{}}) : gate.promise; });
  const first = env.cb.work('clinic', 'actions_list'); await settle();
  env.clock.now += 20_000; env.cb.work('clinic', 'actions_list').catch(() => {});
  assert.equal(env.requests.length, 1);
  env.cb.work('clinic', 'actions_list', {}, true).catch(() => {});
  assert.equal(env.requests.length, 2, 'fresh does not join a question from before');
  env.clock.now += 26_000;
  const again = env.cb.work('clinic', 'actions_list');
  assert.equal(env.requests.length, 3, 'Try again asks again');
  answers[2].resolve(toolReply({result:{n:3}}));
  assert.equal((await again).n, 3);
  answers[0].resolve(toolReply({result:{n:1}}));
  assert.equal((await first).n, 1, 'the first one still answers whoever waits for it');
  env.cb.work('clinic', 'actions_list').catch(() => {});
  await env.cb.work('clinic', 'action_save', {});
  env.cb.work('clinic', 'actions_list').catch(() => {});
  assert.equal(env.requests.length, 6);
});

test('no answer in time, a page that is not Citebase and a bare status are said in plain words', async () => {
  const seen = [];
  const words = async (reply, ask) => {
    const env = await tab(reply); Object.assign(env.cb, require('./_plain_words.cjs'));
    const error = await ask(env.cb).then(() => assert.fail('it should fail'), e => e);
    seen.push(error.message);
    return {error, kind: env.cb.explainError(error).kind, text: env.cb.readTrouble(error, 'your to-dos').text};
  };
  const read = cb => cb.work('clinic', 'actions_list');
  const expected = [[() => response({}, 502), 'server', /Citebase is not answering right now/], [() => response({}, 429), 'busy', /busy right now/],
    [() => response({}, 403), 'refused', /Apify did not let Citebase read this account/], [offline, 'offline', /there is no connection to Citebase/],
    [() => ({ok:true, status:200, json: async () => { throw new SyntaxError('Unexpected token <'); }}), 'unread', /the answer could not be read/]];
  for (const [reply, kind, sentence] of expected) {
    const said = await words(reply, read);
    assert.equal(said.kind, kind);
    assert.match(said.text, /^Could not load your to-dos: [^.]+\.$/); assert.match(said.text, sentence);
  }
  for (const message of seen) assert.doesNotMatch(message, /\(\d+\)|status|fetch|token|JSON/i);
});

test('every question ends when no answer comes, also a list that tidies up; a change is never cut off', async () => {
  const env = await tab(({init}) => new Promise((yes, no) => { if (init.signal) init.signal.addEventListener('abort', () => no(new Error('aborted'))); }));
  Object.assign(env.context, {AbortController, clearTimeout() {}});
  for (const operation of ['actions_list', 'schedule_list', 'brief_get']) {
    const asked = env.requests.length;
    await assert.rejects(env.cb.work('clinic', operation), error => error.late === true);
    assert.equal(env.requests.length, asked + 1);
  }
  env.cb.work('clinic', 'action_save', {title: 'x'}).catch(() => {}); await settle();
  assert.equal(env.requests.at(-1).init.signal, undefined);
});

test('mutations invalidate every focus filter for the changed project even if the confirmation is lost', async () => {
  let revision = 0, focusReads = 0;
  const old = deferred();
  const env = await tab(({body}) => {
    if (body.arguments.operation === 'project_focus') {
      focusReads++;
      return focusReads === 1 ? old.promise : toolReply({result:{revision}});
    }
    revision++;
    return body.arguments.operation === 'action_recheck' ? offline() : toolReply({result:{}});
  });
  const queue = (project, priority) => env.cb.work(project,'project_focus', priority ? {priority} : {});
  const oldRead = queue('clinic');
  await queue('clinic','open');
  const other = await queue('other');
  const mutations = [() => env.cb.work('clinic','action_save',{}), () => env.cb.work('clinic','action_recheck',{}),
    () => env.cb.tool('save_results',{project:'clinic'}), () => env.cb.tool('import_ai_results',{project:'clinic',save:true})];
  for (const mutate of mutations) {
    await mutate().catch(error => assert.match(error.message, /review/i));
    assert.equal((await queue('clinic')).revision, revision);
    assert.equal((await queue('clinic','open')).revision, revision);
    assert.deepEqual(await queue('other'), other);
  }
  old.resolve(toolReply({result:{revision:0}}));
  await oldRead;
  assert.equal((await queue('clinic')).revision, 4);
  assert.equal(focusReads, 11);
});

test('focus retry is fresh after an error, explicit reload, and account replacement', async () => {
  const env = await tab(({bearer}, requests) => requests.length === 1 ? toolReply(null)
    : toolReply({result:{bearer, sequence:requests.length}}));
  const queue = () => env.cb.work('clinic','project_focus',{});
  await assert.rejects(queue());
  assert.equal((await queue()).sequence, 2);
  env.cb.refresh();
  assert.equal((await queue()).sequence, 3);
  env.cb.forget();
  env.values.set('cb.t','new-account');
  await env.cb.startAuth();
  const latest = await queue();
  assert.equal(latest.sequence, 4);
  assert.equal(latest.bearer, 'Bearer new-account');
});

test('failed history can be retried; writes invalidate only the affected project and picker', async () => {
  let fail = true, version = 0;
  const env = await tab(({body}) => {
    if (body.tool === 'get_history') {
      if (fail) {fail = false; return response({ok:false, error:'Temporary error'}, 503);}
      return toolReply({version});
    }
    if (!body.arguments.check_only) version++;
    return toolReply({result: {}});
  });
  await assert.rejects(env.cb.history('coffee'), /Temporary error/);
  const other = await env.cb.history('other');
  await env.cb.history();
  await env.cb.history('coffee');
  await env.cb.tool('save_results', {project:'coffee', check_only:true});
  const afterPreview = env.requests.length;
  await env.cb.history('coffee');
  assert.equal(env.requests.length, afterPreview);
  const saves = [() => env.cb.saveTodo('coffee', []), () => env.cb.tool('save_results', {project:'coffee'}),
    () => env.cb.tool('import_ai_results', {project:'coffee', save:true}), () => env.cb.work('coffee', 'action_save', {})];
  for (const save of saves) {
    await save();
    assert.equal((await env.cb.history('coffee')).version, version);
    assert.equal((await env.cb.history()).version, version);
    assert.equal(await env.cb.history('other'), other);
  }
});

test('overlapping and delayed 401s use just one rotating refresh credential', async () => {
  const refresh = deferred(), delayed = deferred();
  const env = await tab(({url, bearer, body}) => {
    if (url === tokenUrl) return refresh.promise;
    if (bearer === 'Bearer access-1') return body?.arguments.project === 'slow' ? delayed.promise : response({}, 401);
    assert.equal(bearer, 'Bearer access-2');
    return url === runUrl ? toolReply({project:body.arguments.project}) : response({data:{id:'fixture'}});
  });
  const reads = [env.cb.history('coffee'), env.cb.apify('GET', 'users/me'), env.cb.history('slow')];
  await turn();
  assert.equal(env.requests.filter(q => q.url === tokenUrl).length, 1);
  refresh.resolve(newTokens());
  await Promise.all(reads.slice(0,2));
  delayed.resolve(response({}, 401));
  await Promise.all(reads);
  assert.equal(env.requests.filter(q => q.url === tokenUrl).length, 1);
  assert.equal(env.values.get('cb.r'), 'refresh-2');
  assert.equal(env.signedOut.length, 0);
});

test('opaque read failures can recover while transient token errors preserve the session for retry', async () => {
  for (const tokenFailure of [offline, () => response({error:'temporarily_unavailable'}, 503)]) {
    let attempts = 0;
    const env = await tab(({url, bearer}) => {
      if (url === tokenUrl) return ++attempts === 1 ? tokenFailure() : newTokens();
      if (bearer === 'Bearer access-1') return offline();
      return toolReply({recovered:true});
    });
    env.values.set('cb.pending', 'existing-receipt');
    await assert.rejects(env.cb.history('coffee'));
    assert.equal(env.signedOut.length, 0);
    assert.equal(env.values.get('cb.r'), 'refresh-1');
    assert.equal(env.values.get('cb.pending'), 'existing-receipt');
    assert.equal((await env.cb.history('coffee')).recovered, true);
    assert.equal(attempts, 2);
  }
});

test('a mutation with an unknown outcome is issued once, including a paid Apify run', async () => {
  const cases = [cb => cb.work('coffee','schedule_apply',{confirmed:true}), cb => cb.work('coffee','action_save',{}),
    cb => cb.tool('save_results', {project:'coffee'}), cb => cb.tool('unknown_future_write', {project:'coffee'}),
    cb => cb.apify('POST','acts/owner~fixture/runs',{fixture:true})];
  for (const send of cases) {
    const env = await tab(({url}) => url === tokenUrl ? newTokens() : offline());
    await assert.rejects(send(env.cb), /check|review/i);
    assert.equal(env.requests.length, 1);
    assert.equal(env.signedOut.length, 0);
  }
});

test('losing the confirmation of an applied change invalidates pre-change history', async () => {
  let revision = 1;
  const old = deferred();
  const env = await tab(({body}, requests) => {
    if (body.tool === 'save_results') { revision++; return offline(); }
    return requests.length === 1 ? old.promise : toolReply({revision});
  });
  const oldRead = env.cb.history('coffee');
  await env.cb.history();
  await assert.rejects(env.cb.saveTodo('coffee', [{step:'Call on Tuesday'}]), /review/i);
  const current = await env.cb.history('coffee');
  assert.equal(current.revision, 2);
  assert.equal((await env.cb.history()).revision, 2);
  old.resolve(toolReply({revision:1}));
  await oldRead;
  assert.equal(await env.cb.history('coffee'), current);
  assert.equal(env.requests.filter(q => q.body.tool === 'save_results').length, 1);
});

test('a readable 401 can recover an unauthorized mutation; invalid_grant ends an expired session', async () => {
  let valid = true;
  const env = await tab(({url, bearer}) => {
    if (url === tokenUrl) return valid ? newTokens() : response({error:'invalid_grant'}, 400);
    return bearer === 'Bearer access-2' && valid ? toolReply({saved:true}) : response({}, 401);
  });
  assert.equal((await env.cb.saveTodo('coffee', [])).saved, true);
  valid = false;
  await assert.rejects(env.cb.history('coffee'), /signed out/i);
  assert.equal(env.signedOut.length, 1);
  assert.ok(!env.values.has('cb.t'));
});

test('responses from a signed-out account cannot refill history or revive its tokens', async () => {
  for (const stage of ['history','refresh']) {
    const late = deferred();
    const env = await tab(({url, bearer}) => {
      if (url === tokenUrl) return late.promise;
      if (bearer === 'Bearer access-1') return stage === 'history' ? late.promise : response({},401);
      return toolReply({account:'second'});
    });
    const first = env.cb.history('coffee');
    await turn();
    env.cb.forget();
    env.values.set('cb.t', 'another-account');
    env.values.set('cb.r', 'another-refresh');
    await env.cb.startAuth();
    const second = await env.cb.history('coffee');
    late.resolve(stage === 'history' ? toolReply({account:'first'}) : newTokens());
    await assert.rejects(first, /signed out|session/i);
    assert.equal(env.signedOut.length, 0);
    assert.equal(env.values.get('cb.t'), 'another-account');
    assert.equal(env.values.get('cb.r'), 'another-refresh');
    assert.equal(second.account, 'second');
    assert.equal(await env.cb.history('coffee'), second);
  }
});

test('PKCE still checks state and sends the verifier only in the code exchange', async () => {
  const env = await tab(() => { throw new Error('Unexpected network call'); });
  env.cb.signIn();
  while (!env.location.redirect) await turn();
  const auth = new URL(env.location.redirect).searchParams;
  assert.equal(auth.get('code_challenge_method'), 'S256');
  const verifier = env.values.get('cb.v'), state = env.values.get('cb.s');
  const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  assert.equal(auth.get('code_challenge'), Buffer.from(digest).toString('base64url'));
  assert.equal(auth.get('state'), state);
  assert.equal(auth.has('code_verifier'), false);
  for (const supplied of ['incorrect-state', state]) {
    const back = await tab(({url,init}) => {
      assert.equal(url, tokenUrl);
      assert.equal(new URLSearchParams(init.body).get('code_verifier'), verifier);
      return response({access_token:'first-login'});
    }, {values:{'cb.s':state,'cb.v':verifier}, search:'?code=fixture&state='+supplied});
    assert.equal(back.auth, supplied === state ? 'in' : 'failed');
    assert.equal(back.requests.length, supplied === state ? 1 : 0);
    if (supplied === state) assert.ok(!back.values.has('cb.r'));
  }
});

test('a confirmed check keeps all accepted run IDs across a valid session refresh', async () => {
  let started = 0;
  const jobs = checkJobs();
  const env = await tab(({url,body,bearer}) => {
    if (url === tokenUrl) return newTokens();
    const kept = jobs.answer(body);
    if (kept) return toolReply(kept);
    if (body) return toolReply({ready_runs:[{name:'Fixture',actor:'owner/fixture',times:2,max_cost_per_run_usd:1,input:{}}]});
    if (url.includes('/users/me')) return usageReply(url,2,30);
    if (bearer === 'Bearer access-1') return response({},401);
    return response({data:{id:'run-'+ ++started}});
  });
  const {buttons} = checkDialog(env);
  const session = env.cb.sessionId();
  env.cb.flows.aiCheck('coffee', {snapshots:[]});
  await turn();
  await buttons.get('Start the AI check').click();
  assert.equal(env.cb.sessionId(), session);
  const pending = JSON.parse(env.values.get('cb.pending'));
  assert.deepEqual(pending[0].runs, ['run-1','run-2']);
  assert.equal(pending[0].startState, undefined);
  env.cb.forget();
  assert.notEqual(env.cb.sessionId(), session);
});

const receipt = id => ({project:'coffee', round:'baseline', at:'fixture-'+id, runs:[id]});
function runFixtures(env) {
  vm.runInContext(source('compare.js'), env.context);
  vm.runInContext(source('loading.js'), env.context);
  vm.runInContext(source('check-job.js'), env.context);
  vm.runInContext(source('flows.js'), env.context);
  env.values.set('cb.pending', JSON.stringify([receipt('child-1')]));
  return env.cb.flows;
}
const finished = dataset => response({data:{status:'SUCCEEDED', defaultDatasetId:dataset}});

test('overlapping project views checking a finished run submit one import', async () => {
  const status = deferred(), imported = deferred();
  const jobs = checkJobs();
  const env = await tab(({url, body}) => {
    const kept = jobs.answer(body);
    return kept ? toolReply(kept) : url === runUrl ? imported.promise : status.promise;
  });
  const flows = runFixtures(env);
  const watches = [flows.watch('coffee'), flows.watch('coffee')];
  assert.equal(env.requests.length, 1);
  status.resolve(finished('dataset-1'));
  await settle();
  watches.push(flows.watch('coffee'));
  assert.equal(env.requests.filter(q => q.body?.tool === 'import_ai_results').length, 1);
  imported.resolve(toolReply({saved:true}));
  for (const result of await Promise.all(watches)) assert.equal(result.imported.saved, true);
  assert.equal(await flows.watch('coffee'), null);
  assert.deepEqual(JSON.parse(env.values.get('cb.pending')), []);
});

test('an unfinished import from another sign-in cannot poll, submit or clear the new account’s receipt', async () => {
  for (const stage of ['status', 'import']) {
    const late = deferred(), second = deferred();
    const kept = {'Bearer access-1': checkJobs(), 'Bearer other': checkJobs()};   // one set of receipts per account
    const env = await tab(({url, body, bearer}) => {
      const receipts = kept[bearer] && kept[bearer].answer(body);
      if (receipts) return toolReply(receipts);
      if (bearer === 'Bearer other') return url === runUrl ? toolReply({saved:true}) : second.promise;
      if (stage === 'status' || url === runUrl) return late.promise;
      return finished('dataset-1');
    });
    const flows = runFixtures(env);
    const first = flows.watch('coffee').catch(() => null);
    await settle();
    env.cb.forget();
    env.values.set('cb.t','other');
    env.values.set('cb.r','other-refresh');
    await env.cb.startAuth();
    env.values.set('cb.pending', JSON.stringify([receipt('child-2')]));
    const current = flows.watch('coffee');
    await turn();
    assert.equal(env.requests.filter(q => q.url.endsWith('/actor-runs/child-2')).length, 1);
    late.resolve(stage === 'status' ? finished('dataset-1') : toolReply({saved:true}));
    await first;
    assert.deepEqual(JSON.parse(env.values.get('cb.pending'))[0], receipt('child-2'));
    second.resolve(finished('dataset-2'));
    assert.equal((await current).imported.saved, true);
    const newImports = env.requests.filter(q => q.bearer === 'Bearer other' && q.body?.tool === 'import_ai_results');
    assert.equal(newImports.length, 1);
    assert.deepEqual(newImports[0].body.arguments.dataset_ids, ['dataset-2']);
  }
});

test('an interrupted import is finished after a reload by repeating exactly the same request', async () => {
  // The service leaves out answers it already holds (tests/test_import_again.py), so the repeat cannot count twice.
  const confirmation = deferred(), jobs = checkJobs();
  const env = await tab(({url, body}) => {
    const kept = jobs.answer(body);
    return kept ? toolReply(kept) : url === runUrl ? confirmation.promise : finished('dataset-1');
  });
  const flows = runFixtures(env);
  const first = flows.watch('coffee');
  await settle();
  const reopened = await tab(({url, body}) => {
    const kept = jobs.answer(body);
    return kept ? toolReply(kept) : url === runUrl ? toolReply({saved:true}) : finished('dataset-1');
  }, {values:Object.fromEntries(env.values)});
  vm.runInContext(source('compare.js'), reopened.context);
  vm.runInContext(source('loading.js'), reopened.context);
  vm.runInContext(source('check-job.js'), reopened.context);
  vm.runInContext(source('flows.js'), reopened.context);
  assert.equal((await reopened.cb.flows.watch('coffee')).imported.saved, true);
  const imports = tab => tab.requests.filter(q => q.body?.tool === 'import_ai_results').map(q => q.body);
  assert.equal(imports(env).length, 1);
  assert.deepEqual(imports(reopened), imports(env));
  confirmation.reject(new TypeError('Response lost'));
  assert.equal((await first).retry, true);
  // The first tab finds the check finished elsewhere and does not send it a second time.
  assert.equal(await flows.watch('coffee'), null);
  assert.equal(imports(env).length, 1);
});

test('without saved receipts an interrupted import still waits for manual review', async () => {
  const env = await tab(({url}) => url === runUrl ? offline() : finished('dataset-1'), {projectWork: false});
  const flows = runFixtures(env);
  assert.match((await flows.watch('coffee')).error, /review/i);
  assert.match((await flows.watch('coffee')).error, /review/i);
  assert.equal(JSON.parse(env.values.get('cb.pending'))[0].runs[0], 'child-1');
  assert.equal(env.requests.filter(q => q.body?.tool === 'import_ai_results').length, 1);
});

const plain = value => JSON.parse(JSON.stringify(value));
// The only account read a start needs. Any other path is a mistake.
function usageReply(url, spent, limit) {
  assert.equal(new URL(url).pathname, '/v2/users/me/limits');
  return response({data:{monthlyUsageCycle:{startAt:'2026-11-01T00:00:00.000Z',endAt:'2026-11-30T23:59:59.999Z'},
    limits:{maxMonthlyUsageUsd:limit,maxMonthlyActorComputeUnits:9999},current:{monthlyUsageUsd:spent}}});
}
function checkDialog(env) {
  const buttons = new Map(), inputs = [];
  env.cb.h = (tag, attrs = {}, ...children) => {
    const el = {tag, textContent:attrs.text || '', children:children.flat(Infinity).filter(Boolean), disabled:!!attrs.disabled, checked:false,
      append(...nodes) { this.children.push(...nodes); }, appendChild(node) { this.children.push(node); return node; },
      addEventListener(type, handler) { this[type] = handler; }, setAttribute() {}, focus() {}, type:attrs.type,
      get firstChild() { return this.children[0] || null; },
      insertBefore(node, next) { const at = this.children.indexOf(next); this.children.splice(at < 0 ? this.children.length : at, 0, node); return node; }};
    if (attrs.onclick) el.click = attrs.onclick;
    if (tag === 'button') buttons.set(attrs.text, el);
    if (tag === 'input') inputs.push(el);
    return el;
  };
  env.cb.clear = el => { el.children = []; el.textContent = ''; return el; };
  env.cb.toast = () => {};
  vm.runInContext(source('usage.js'), env.context);
  vm.runInContext(source('compare.js'), env.context);
  vm.runInContext(source('loading.js'), env.context);
  vm.runInContext(source('check-job.js'), env.context);
  vm.runInContext(source('flows.js'), env.context);
  env.cb.flows.dialog = () => ({foot:env.cb.h('div'),el:{open:true},close() {}});
  return {buttons, inputs};
}

test('the room check reads the limit and what is used, and keeps nothing else about the account', async () => {
  const env = await tab(({url}) => usageReply(url,12,30));
  vm.runInContext(source('usage.js'), env.context);
  const a = await env.cb.usage.read();
  assert.deepEqual(plain(a), {limit:30, room:18});
  assert.deepEqual(env.requests.map(r => new URL(r.url).pathname), ['/v2/users/me/limits'], 'one read, right before a start');
  const verdict = cap => env.cb.usage.decision(a, cap);
  assert.equal(verdict(0.55),'ready');
  assert.equal(verdict(18),'ready');
  assert.equal(verdict(18.01),'blocked');
  assert.equal(env.cb.usage.decision({...a,room:0},0.55),'blocked');
  // Without a valid cap nothing may start, however much room there is.
  for (const cap of [undefined, null, 0, -1, NaN, Infinity]) assert.equal(verdict(cap),'blocked', String(cap));
});

test('a limit that cannot be read leaves the run to its own cap', async () => {
  const env = await tab(({url}) => url.endsWith('/limits') ? response({error:{type:'insufficient-permissions'}},403) : usageReply(url,6,30));
  vm.runInContext(source('usage.js'), env.context);
  assert.deepEqual(plain(await env.cb.usage.read()), {limit:null, room:null});
  await env.cb.usage.verify(1);
  await assert.rejects(env.cb.usage.verify(undefined), /Apify did not start this check/);
  assert.equal(env.cb.usage.decision({limit:null, room:null}, 1),'ready');
  await assert.rejects(env.cb.apify('GET','users/me/limits'), error => error.status===403 && error.type==='insufficient-permissions' && !env.cb.usage.refusal(error));
});

test('a late answer about the previous account cannot decide for the next one', async () => {
  const first = deferred();
  const env=await tab(({url,bearer})=>bearer==='Bearer access-1' ? first.promise : usageReply(url,1,50));
  vm.runInContext(source('usage.js'),env.context);
  const old=env.cb.usage.verify(1);
  env.cb.forget(); env.values.set('cb.t','other'); await env.cb.startAuth();
  assert.equal((await env.cb.usage.read()).room,49);
  first.resolve(usageReply('https://api.apify.com/v2/users/me/limits',30,50));
  await assert.rejects(old,/signed out/);
});

test('a limit reached between the plan and the start prevents every launch', async () => {
  let spent=1, starts=0;
  const env=await tab(({url,body})=>{
    if (body) return toolReply({ready_runs:[{actor:'fixture/actor',name:'Fixture',times:1,max_cost_per_run_usd:1,input:{}}]});
    if (url.includes('/users/me')) return usageReply(url,spent,10);
    starts++; return response({data:{id:'unexpected'}});
  });
  const {buttons}=checkDialog(env);
  env.cb.flows.aiCheck('coffee',{}); await turn(); spent=10;
  await buttons.get('Start the AI check').click();
  assert.equal(starts,0); assert.equal(env.values.has('cb.pending'),false);
});

test('a check that fits in the account starts without another question, and a refusal leaves no phantom run', async () => {
  let starts=0;
  const jobs=checkJobs();
  const env=await tab(({url,body})=>{
    const kept=jobs.answer(body);
    if (kept) return toolReply(kept);
    if (body) return toolReply({ready_runs:[{actor:'fixture/actor',name:'Fixture',times:1,max_cost_per_run_usd:1,input:{}}]});
    if (url.includes('/users/me')) return usageReply(url,11,30);
    starts++; return response({error:{type:'not-enough-usage-to-run-paid-actor',message:'Usage refused'}},403);
  });
  const {buttons,inputs}=checkDialog(env);
  env.cb.flows.aiCheck('coffee',{}); await turn();
  // The only choices are the AI tools and how often each question is asked. No tick asks to accept anything.
  assert.deepEqual(inputs.map(input=>input.type).sort(), [...env.cb.ENGINES.map(()=>'checkbox'),'radio','radio']);
  await buttons.get('Start the AI check').click(); assert.equal(starts,1);
  assert.equal(JSON.parse(env.values.get('cb.pending') || '[]').length,0);
  assert.equal(jobs.record('coffee').job,null);
});

test('a refusal after one child preserves the confirmed run for review with no retry', async () => {
  let starts=0;
  const jobs=checkJobs();
  const env=await tab(({url,body})=>{
    const kept=jobs.answer(body);
    if(kept) return toolReply(kept);
    if(body) return toolReply({ready_runs:[{actor:'fixture/actor',name:'Fixture',times:3,max_cost_per_run_usd:1,input:{}}]});
    if(url.includes('/users/me')) return usageReply(url,1,40);
    return ++starts===1?response({data:{id:'child1'}}):response({error:{type:'not-enough-usage-to-run-paid-actor',message:'Shortfall'}},403);
  });
  const {buttons}=checkDialog(env);env.cb.flows.aiCheck('coffee',{});await turn();
  await buttons.get('Start the AI check').click();
  const saved=JSON.parse(env.values.get('cb.pending'));
  assert.equal(starts,2);assert.deepEqual(saved[0].runs,['child1']);assert.equal(saved[0].startState,'partial');
  assert.equal(jobs.record('coffee').job.start_state,'partial');
});

test('Apify’s own refusals reach every page as one plain sentence, and other limits keep their own meaning', async () => {
  const REFUSED='Apify did not start this check. Open your Apify account to see why.';
  const full = {error:{type:'platform-feature-disabled',message:'Monthly usage hard limit exceeded.'}};
  const env=await tab(({body,url})=>body||/acts\/full/.test(url)?response(full,403):
    response({error:{type:'concurrent-runs-limit-exceeded',message:'Concurrent job limit reached.'}},403));
  vm.runInContext(source('usage.js'),env.context);
  // Nobody pressed Start: the word "check" does not appear.
  const READING='Apify is not letting Citebase run right now. Your saved work is safe.';
  const SAVING='Apify is not letting Citebase run right now. Nothing was saved. Your text is still here.';
  await assert.rejects(env.cb.history(),e=>e.status===403 && e.message===READING && env.cb.usage.refusal(e)===READING && /hard limit/.test(e.raw));
  await assert.rejects(env.cb.work('coffee','action_save',{title:'x'}),e=>e.message===SAVING && env.cb.usage.refusal(e)===SAVING);
  await assert.rejects(env.cb.tool('audit_site',{url:'https://example.com'}),e=>e.message===REFUSED);
  await assert.rejects(env.cb.apify('POST','acts/full/runs?maxTotalChargeUsd=1',{}),e=>e.message===REFUSED);
  await assert.rejects(env.cb.apify('POST', 'acts/foo/runs',{}),e=>!env.cb.usage.refusal(e) && e.message!==REFUSED);
});

test('the notice for a refusal says that nothing was started, with one link to Apify and no amounts', async () => {
  const env = await tab(({url,body}) => body ? response({},402) : usageReply(url,5,5));
  checkDialog(env);
  const reading = await env.cb.history().then(() => assert.fail('Expected a refusal'), e=>e);
  assert.doesNotMatch(JSON.stringify(env.cb.usage.errorDetails(reading)),/this check|started/);
  const error = await env.cb.tool('audit_site',{url:'https://example.com'}).then(() => assert.fail('Expected a refusal'), e=>e);
  const contents = JSON.stringify(env.cb.usage.errorDetails(error));
  assert.match(contents,/Apify did not start this check\. Open your Apify account to see why\./);
  assert.match(contents,/Nothing was started\./);
  assert.match(contents,/Open Apify/);
  assert.doesNotMatch(contents,/charge|cost|price|paid|spend|billing|credit|usage|\$/i);
  assert.match(JSON.stringify(env.cb.usage.errorDetails(error,1,3)),/Apify started 1 of 3 runs, then stopped\./);
  assert.equal(env.cb.usage.errorDetails(new Error('Offline')),null);
});

test('a reached platform limit is recognized without mistaking compute or concurrency limits for it', async () => {
  const env = await tab(offline);
  vm.runInContext(source('usage.js'),env.context);
  assert.ok(env.cb.usage.refusal({status:403,type:'platform-feature-disabled',
    message:'Your account has reached the hard limit for platform usage for this billing cycle.'}));
  assert.equal(env.cb.usage.refusal({status:403,type:'platform-feature-disabled',
    message:'The maximum monthly Actor compute units limit was reached.'}), null);
});

test('a known zero limit or a cap above the entire limit blocks even when this month cannot be read', async () => {
  let limit=0;
  const env=await tab(() => response({data:{limits:{maxMonthlyUsageUsd:limit}}}));
  vm.runInContext(source('usage.js'),env.context);
  const zero=await env.cb.usage.read();
  assert.equal(zero.room,0); assert.equal(env.cb.usage.decision(zero,0.01),'blocked');
  limit=1;
  const small=await env.cb.usage.read();
  assert.equal(small.room,null); assert.equal(env.cb.usage.decision(small,2),'blocked');
  assert.equal(env.cb.usage.decision(small,0.5),'ready');
});

test('a refusal sent with an error status reaches the page in plain words, with the original kept for support', async () => {
  const raw = "Project 'acme' needs a saved question list and brand name first. Save them with save_results (panel and brand), then ask again.";
  const env = await tab(() => response({ok: false, error: raw}, 400));
  Object.assign(env.cb, require('./_plain_words.cjs'));
  const failure = await env.cb.history().then(() => null, error => error);
  assert.ok(failure, 'the call should fail');
  assert.equal(failure.message, 'This project isn’t set up yet. Add your brand name and the questions buyers ask. Then you can run an AI check.');
  assert.equal(failure.plain.kind, 'setup');
  assert.equal(failure.raw, raw);
  assert.equal(failure.status, 400);
  assert.doesNotMatch(failure.message, /save_results/);
});

test('renaming or deleting a project reloads that project and the project list, and is sent only once', async () => {
  for (const [operation, data] of [['project_rename', {name: 'New name'}], ['project_delete', {confirm: 'coffee'}]]) {
    for (const lost of [false, true]) {
      const env = await tab(({body}, requests) => {
        if (body.tool === 'project_work') return lost ? response({ok:false, error:'Lost'}, 502) : toolReply({result:{project:'coffee'}});
        return toolReply({n: requests.length});
      });
      const list = await env.cb.history(), project = await env.cb.history('coffee'), other = await env.cb.history('tea');
      assert.equal(await env.cb.history(), list);
      const change = env.cb.work('coffee', operation, data);
      if (lost) await assert.rejects(change); else assert.deepEqual(await change, {project:'coffee'});
      const sent = env.requests.filter(request => request.body.tool === 'project_work');
      assert.equal(sent.length, 1, operation + ' is a write: never replayed');
      assert.deepEqual(sent[0].body.arguments, {project:'coffee', operation, data});
      assert.notEqual((await env.cb.history()).n, list.n, 'the project list is read again');
      assert.notEqual((await env.cb.history('coffee')).n, project.n);
      assert.equal(await env.cb.history('tea'), other, 'another project keeps its cached read');
    }
  }
});

/* ---------- the first requests right after signing in ---------- */
const refused = () => response({error: {type: 'insufficient-permissions', message: 'The Actor cannot be run.'}}, 403);
const justSignedIn = {hosted: true, search: '?code=fixture-code&state=fixture-state'};
const audits = env => env.requests.filter(r => r.body && r.body.tool === 'audit_site');

test('a first site audit refused right after signing in waits and is asked again, and the page is told meanwhile', async () => {
  const env = await tab((r, all) => all.length < 3 ? refused() : toolReply({status: 'ok'}), justSignedIn), said = [];
  assert.equal(env.auth, 'in');
  const stop = env.cb.accountWait.onChange(on => said.push(on));
  assert.equal(env.cb.accountWait.active(), false);
  assert.equal((await env.cb.tool('audit_site', {url: 'https://maplelane.example/', max_pages: 15})).status, 'ok');
  assert.equal(audits(env).length, 3);
  assert.deepEqual(env.waits, [2000, 5000]);
  assert.deepEqual(said, [true, false], 'told once, and once more when it is over');
  assert.match(env.cb.accountWait.text, /still opening your account/i);
  stop();
});

test('two waiting requests are one wait for the page, and it ends when both are answered, also with an error', async () => {
  const env = await tab(() => refused(), justSignedIn), said = [];
  env.cb.accountWait.onChange(on => said.push(on));
  const both = await Promise.allSettled([env.cb.history(), env.cb.tool('audit_site', {url: 'https://maplelane.example/'})]);
  assert.deepEqual(both.map(x => x.reason && x.reason.status), [403, 403]);
  assert.deepEqual(said, [true, false]);
  assert.equal(audits(env).length, 5, 'four more tries, then the refusal is shown');
});

test('an audit nobody waits for any more is not asked again, and the page stops saying it waits', async () => {
  let wanted = true;
  const env = await tab(() => { wanted = false; return refused(); }, justSignedIn), said = [];
  env.cb.accountWait.onChange(on => said.push(on));
  await assert.rejects(env.cb.tool('audit_site', {url: 'https://maplelane.example/', max_pages: 15}, () => wanted));
  assert.equal(audits(env).length, 1, 'cancelled while it waited');
  assert(env.waits.reduce((sum, ms) => sum + ms, 0) <= 1000, 'and it does not wait to the end');
  assert.equal(env.cb.accountWait.active(), false);
  const never = await tab(() => toolReply({status: 'ok'}), justSignedIn);
  await assert.rejects(never.cb.tool('audit_site', {url: 'https://maplelane.example/'}, () => false));
  assert.equal(audits(never).length, 0, 'cancelled before it was sent');
  const still = await tab((r, all) => all.length < 3 ? refused() : toolReply({status: 'ok'}), justSignedIn);
  assert.equal((await still.cb.tool('audit_site', {url: 'https://maplelane.example/'}, () => true)).status, 'ok');
  assert.equal(audits(still).length, 3);
  assert.equal(still.waits.reduce((sum, ms) => sum + ms, 0), 7000, 'the same waits as before');
});

test('a site audit is never sent again after a lost connection, and one that saves to a project never at all', async () => {
  const lost = await tab(offline, justSignedIn);
  await assert.rejects(lost.cb.tool('audit_site', {url: 'https://maplelane.example/'}), /Could not reach Citebase/);
  assert.equal(audits(lost).length, 1);
  const saves = await tab(() => refused(), justSignedIn);
  await assert.rejects(saves.cb.tool('audit_site', {project: 'maplelane-example', url: 'https://maplelane.example/'}));
  assert.equal(audits(saves).length, 1);
  const later = await tab(() => refused(), {hosted: true});
  await assert.rejects(later.cb.tool('audit_site', {url: 'https://maplelane.example/'}));
  assert.equal(audits(later).length, 1, 'an older sign-in gets its refusal at once');
});

test('a paid AI reading is sent again only after a refusal at the door, never when it may have started', async () => {
  const paid = {url: 'https://maplelane.example/', max_pages: 15, ai_reading: true}, unsure = {error: 'Could not confirm the Citebase response.'};
  const cutOff = () => ({...response(null), json: async () => { throw new Error('cut off'); }});
  for (const answer of [offline, cutOff, ...[401, 429, 500, 502, 504].map(status => () => response(unsure, status))]) {
    const env = await tab(answer, justSignedIn);
    await assert.rejects(env.cb.tool('audit_site', paid));
    assert.equal(audits(env).length, 1);
  }
  const refusedOnce = await tab((r, all) => all.length < 2 ? refused() : toolReply({status: 'ok'}), justSignedIn);
  await refusedOnce.cb.tool('audit_site', paid);
  assert.deepEqual(audits(refusedOnce).map(r => r.body.arguments), [paid, paid], 'Apify turned the first one away before Citebase saw it');
});

test('signing out forgets which app this tab was connecting, so the next person never sees it', async () => {
  const env = await tab(() => response({data: {}})), notes = ['cb.connect.return', 'cb.connect.page', 'cb.connect.problem'];
  notes.forEach(k => env.values.set(k, '{"project":"coffee"}'));
  env.cb.onSignedOut = () => {};
  await env.cb.signOut();
  assert.deepEqual(notes.filter(k => env.values.has(k)), []);
});

/* ---------- a sign-in that is renewed only when due, and that ends without losing a word ---------- */
// A hosted page with the answers of the sign-in service in the test's hands. `answers` gets (action, fields, clock).
async function hostedTab(reply, answers, options = {}) {
  const env = await tab(reply, {hosted: true, start: false, values: options.values}), calls = [];
  Object.assign(env.context.window.CitebaseSession, {markOf: async name => 'mark-of-' + name.length, forgetTyped() { calls.push('forget words'); },
    forgetTypedOfOthers: async () => { calls.push('forget words of others'); },
    request: async (action, fields) => { calls.push(fields && fields.early ? 'early ' + action : action); return answers(action, fields, env.clock); }});
  env.location.hash = options.hash || '';
  env.auth = await env.cb.startAuth();
  return Object.assign(env, {calls});
}
// `off`: how far the service's clock is ahead of this computer's, in milliseconds.
function signedIn(clock, version = 1, off = 0, left = 3600) {
  const now = Math.floor((clock.start + off) / 1000);
  return {signedIn: true, sessionId: 'fixture-session', version, accessToken: 'access-' + version, canRefresh: true, clockAhead: off,
    expiresAt: now + left, sessionUntil: now + 90 * 86400};
}
const named = ({url}) => url.includes('/users/me') ? response({data: {username: 'owner'}}) : toolReply({projects: []});
const steady = (off = 0) => (action, fields, clock) => {
  if (!(clock.now - clock.start < 3600e3)) clock.start = clock.now; // like the service: a key that ran out is replaced
  return signedIn(clock, 1, off);
};

test('a dropped read is asked again without renewing, and a second drop is said', async () => {
  let drops = 1;
  const env = await hostedTab(() => drops-- > 0 ? offline() : toolReply({projects: []}), steady());
  assert.deepEqual((await env.cb.history()).projects, []);
  assert.deepEqual(env.calls, ['restore']);
  assert.equal(env.requests.length, 2);
  drops = 9;
  await assert.rejects(env.cb.history('coffee'), /Could not reach Citebase/);
  assert.equal(env.requests.length, 4);
  assert.deepEqual(env.calls, ['restore']); assert.equal(env.signedOut.length, 0);
});

test('a read that is dropped and then refused still gets its renewal', async () => {
  let sent = 0, version = 1;
  const env = await hostedTab(({bearer}) => ++sent === 1 ? offline() : bearer === 'Bearer access-1' ? response({}, 401) : toolReply({projects: []}),
    (action, fields, clock) => { clock.start ??= clock.now; if (action === 'refresh') version++; return signedIn(clock, version); });
  assert.deepEqual((await env.cb.history()).projects, []);
  assert.deepEqual(env.calls, ['restore', 'refresh']);
});

test('the hour is measured with the clock of the service, whatever this computer says', async () => {
  for (const off of [-3600e3, 48 * 3600e3, -48 * 3600e3]) {
    const env = await hostedTab(named, steady(off));
    await env.cb.history('', true); env.clock.now += 50 * 60e3; await env.cb.history('', true);
    assert.deepEqual(env.calls, ['restore'], String(off));
    env.clock.now += 11 * 60e3; await env.cb.history('', true);
    assert.deepEqual(env.calls, ['restore', 'verify'], 'when it is over the service is asked, and decides itself');
  }
});

test('five minutes before the end a read asks for the next key beside its work, once a minute, and never during a change', async () => {
  const slow = deferred(), change = deferred();
  const env = await hostedTab(({body}) => body && body.tool === 'save_results' ? change.promise : named({url: runUrl}),
    (action, fields, clock) => { clock.start ??= clock.now; return action === 'refresh' ? slow.promise : signedIn(clock); });
  env.clock.now += 56 * 60e3;
  const saving = env.cb.tool('save_results', {project: 'coffee'});
  await settle(); await env.cb.history('', true);
  assert.deepEqual(env.calls, ['restore', 'verify'], 'a change that is on its way keeps its key');
  change.resolve(toolReply({saved: true})); await saving;
  await env.cb.history('', true); await env.cb.history('', true);
  assert.deepEqual(env.calls, ['restore', 'verify', 'early refresh'], 'the reads did not wait for it');
  slow.reject(new Error('unavailable')); await settle();
  assert.equal(env.signedOut.length, 0);
  env.clock.now += 61e3; await env.cb.history('', true);
  assert.equal(env.calls.filter(call => call === 'early refresh').length, 2);
});

test('a sign-in that ended keeps the page and the words for its person, a sign-out on purpose keeps nothing', async () => {
  for (const [answer, onPurpose] of [[{signedIn: false, ended: true}, false], [{signedIn: false}, true]]) {
    const env = await hostedTab(named, (action, fields, clock) => action === 'verify' ? answer : steady()(action, fields, clock), {hash: '#/p/coffee/home/todo'});
    await env.cb.whoami();
    await assert.rejects(env.cb.work('coffee', 'action_save', {}), /signed out/);
    assert.deepEqual(env.signedOut, [onPurpose ? 'You are signed out.' : 'Your sign-in ended. Sign in again to continue.']);
    assert.equal(env.calls.includes('forget words'), onPurpose);
    assert.equal(env.values.has('cb.after'), !onPurpose);
    assert.doesNotMatch([...env.values].flat().join(), /owner|access-/, 'no name and no key is kept');
    if (onPurpose) continue;
    env.location.hash = ''; // as the page does
    const same = await hostedTab(named, steady(), {values: Object.fromEntries(env.values)});
    assert.equal(same.cb.hasPlace(), true); assert.equal(await same.cb.comeBack(), '#/p/coffee/home/todo');
    assert.equal(same.calls.includes('forget words of others'), false); assert.equal(same.values.has('cb.after'), false);
    const other = await hostedTab(({url}) => url.includes('/users/me') ? response({data: {username: 'somebody-else'}}) : toolReply({}), steady(), {values: Object.fromEntries(env.values)});
    assert.equal(await other.cb.comeBack(), null);
    assert.ok(other.calls.includes('forget words of others')); assert.equal(other.values.has('cb.after'), false);
    const unnamed = await hostedTab(() => response({}, 500), steady(), {values: Object.fromEntries(env.values)});
    assert.equal(await unnamed.cb.comeBack(), null);
    assert.ok(unnamed.values.has('cb.after'), 'nobody could say who this is: kept for the next time');
  }
});

test('the account is asked for once in a sign-in, and again after no answer or a new sign-in', async () => {
  let up = false;
  const env = await hostedTab(({url}) => !up ? response({}, 500) : named({url}), steady());
  assert.equal(await env.cb.whoami(), null);
  up = true; const before = env.requests.length;
  assert.deepEqual(await Promise.all([env.cb.whoami(), env.cb.whoami()]), ['owner', 'owner']);
  assert.equal(await env.cb.whoami(), 'owner');
  assert.equal(env.requests.length, before + 1);
  env.cb.forget(); await env.cb.whoami();
  assert.equal(env.requests.length, before + 2, 'the name of the sign-in before is never given to the next one');
});

test('a tab that was away finds out about a sign-out on purpose and forgets, and a failed sign-out forgets nothing', async () => {
  const away = await hostedTab(named, () => ({signedIn: false}), {hash: '#/p/coffee/home', values: {'cb.whose': 'mark-of-5', 'cb.t': '', 'cb.r': ''}});
  assert.equal(away.auth, 'out'); assert.deepEqual(away.calls, ['restore', 'forget words']); assert.equal(away.values.has('cb.whose'), false);
  const ended = await hostedTab(named, () => ({signedIn: false, ended: true}), {hash: '#/p/coffee/home', values: {'cb.whose': 'mark-of-5'}});
  assert.equal(ended.auth, 'ended'); assert.deepEqual(ended.calls, ['restore']);
  ended.cb.signIn();
  assert.deepEqual(JSON.parse(ended.values.get('cb.after')), {to: '#/p/coffee/home', whose: 'mark-of-5'});
  const stuck = await hostedTab(named, (action, fields, clock) => { if (action === 'logout') throw new Error('offline'); return steady()(action, fields, clock); });
  await assert.rejects(stuck.cb.signOut());
  assert.deepEqual(stuck.calls, ['restore', 'logout']); assert.equal(stuck.signedOut.length, 0);
});
