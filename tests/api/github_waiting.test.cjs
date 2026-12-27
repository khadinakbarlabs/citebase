'use strict';
// GitHub: a fix that already waits in an open pull request is not sent twice, a lost answer is looked up, and every
// repository is listed. GitHub, Apify and the store are fixtures.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const actor = require('../../site/api/actor');
const session = require('../../site/api/session');
const auth = require('../../site/api/_lib/github-auth');

const records = new Map(), KEY = crypto.randomBytes(32), P = 'key-value-stores/store1/records/';
actor.projectStorage = async () => ({id: 'store1', access: 'RESTRICTED'});
actor.apifyStorage = async (_, path, opt) => {
  if (path.endsWith('.meta')) return {brand: {site: 'https://example.com'}};
  if (opt) { records.set(path, JSON.parse(JSON.stringify(opt.body))); return null; }
  return records.has(path) ? JSON.parse(JSON.stringify(records.get(path))) : null;
};
session.trustedPost = () => true;
session.actorCredential = () => 'apify-fixture';
Object.assign(process.env, {CITEBASE_GITHUB_APP_ID: '123', CITEBASE_GITHUB_CLIENT_ID: 'Iv1.fixture', CITEBASE_GITHUB_CLIENT_SECRET: 'fixture-client-secret',
  CITEBASE_GITHUB_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----fixture', CITEBASE_GITHUB_REDIRECT_URI: 'https://citebase.test/api/github/', CITEBASE_GITHUB_TOKEN_KEY: KEY.toString('base64')});
const handler = require('../../site/api/github');
const REPO = 'acme/example-site', INDEX = P + 'p.site-one.github-prs';

async function post(action, extra) {
  const res = {setHeader() {}, end(v) { this.data = JSON.parse(v); }};
  await handler({method: 'POST', url: '/api/github/', headers: {}, body: {project: 'site-one', action, ...extra}}, res);
  return res;
}
const page = n => `<head><title>Old ${n}</title></head>`;
const fix = n => ({id: 'a' + n, revision: 1, status: 'approved', approval_revision: 1, title: 'Fix ' + n, page_url: `https://example.com/p${n}`, before_title: 'Old ' + n, after_title: 'New ' + n});
const entry = (number, more) => ({number, url: `https://github.com/${REPO}/pull/${number}`, repo: REPO, branch: 'citebase/seo-x' + number, opened_at: '2026-12-20T00:00:00.000Z', actions: ['a1'], status: 'open', ...more});

function world(t, items) {
  records.clear();
  records.set(P + 'oauth.github.site-one.repo', {ciphertext: auth.crypt(KEY, 'store1|site-one|github', {access: 'ghu', login: 'owner', repo: {id: 42, full_name: REPO, installation_id: 7}})});
  if (items) records.set(INDEX, {items});
  const w = {actions: [fix(1), fix(2)], pulls: new Map((items || []).filter(i => i.repo === REPO).map(i => [i.number, {number: i.number, html_url: i.url, state: 'open', merged: false, branch: i.branch}])), calls: [], repos: 2, mode: {}};
  const files = {'p1.html': page(1), 'p2.html': page(2)};
  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    url = String(url); const method = opts.method || 'GET', body = opts.body && JSON.parse(opts.body);
    w.calls.push([method, url]);
    if (url.includes('apify.actor/run')) {
      if (w.mode.citebase) return new Response('{}', {status: 401});
      const {operation, data} = body.arguments;
      if (operation === 'actions_list') return Response.json({ok: true, result: {result: {actions: w.actions}}});
      w.actions = w.actions.map(a => a.id === data.id ? {...a, outcome: data.outcome, revision: a.revision + 1, approval_revision: a.revision + 1} : a);
      return Response.json({ok: true, result: {result: {}}});
    }
    if (w.mode.down) return w.mode.down === 'drop' ? Promise.reject(new TypeError('fetch failed')) : new Response('{}', {status: w.mode.down, headers: w.mode.headers || {}});
    const path = url.slice('https://api.github.com'.length), repo = '/repos/' + REPO;
    if (path === '/user/installations?per_page=100') return Response.json({installations: [{id: 7, app_id: 123}]});
    const list = /^\/user\/installations\/7\/repositories\?per_page=100(?:&page=(\d+))?$/.exec(path);
    if (list) { const from = ((Number(list[1]) || 1) - 1) * 100;
      return Response.json({total_count: w.repos, repositories: Array.from({length: Math.max(0, Math.min(100, w.repos - from))}, (_, i) => ({id: from + i + 1, full_name: 'acme/r' + (from + i + 1), permissions: {push: true}}))}); }
    if (path === '/app') return new Response('{}', {status: 500});
    if (path === repo) return Response.json({id: 42, default_branch: 'main', permissions: {push: true}});
    if (path === repo + '/git/ref/heads/main') return Response.json({object: {sha: 'base'}});
    if (path === repo + '/git/commits/base') return Response.json({tree: {sha: 'tree'}});
    if (path.startsWith(repo + '/git/trees/tree')) return Response.json({tree: Object.keys(files).map(f => ({path: f, type: 'blob', mode: '100644', sha: f, size: 9}))});
    if (method === 'GET' && path.startsWith(repo + '/git/blobs/')) return Response.json({encoding: 'base64', content: Buffer.from(files[path.split('/').pop()]).toString('base64')});
    if (method === 'DELETE' && path.startsWith(repo + '/git/refs/heads/')) return new Response(null, {status: 204});
    if (path.startsWith(repo + '/pulls?')) {
      if (w.mode.pulls === 'gone' || w.mode.blind) throw new TypeError('fetch failed');
      const head = new URL(url).searchParams.get('head');
      return Response.json([...w.pulls.values()].filter(p => 'acme:' + p.branch === head));
    }
    if (method === 'POST' && path === repo + '/pulls') {
      if (w.mode.pulls === 'refuse') return new Response('{}', {status: 422});
      const pr = {number: 9, html_url: `https://github.com/${REPO}/pull/9`, state: 'open', merged: false, branch: body.head};
      if (w.mode.pulls !== 'before') w.pulls.set(9, pr);
      if (w.mode.pulls) throw new TypeError('fetch failed');
      return Response.json(pr);
    }
    const one = new RegExp('^' + repo + '/pulls/(\\d+)$').exec(path);
    if (one) return Response.json(w.pulls.get(Number(one[1])));
    if (method === 'POST') return Response.json({sha: 'new'});
    throw Error('Unexpected ' + method + ' ' + path);
  });
  return w;
}
const send = async () => { const plan = (await post('preview')).data; return post('publish', {plan: plan.plan, confirm: true}); };

test('a fix in an open pull request is left out and linked; merged and closed ones can go again', async t => {
  const w = world(t, [entry(4), entry(3, {actions: ['a2'], repo: 'acme/old-site'})]);
  let plan = (await post('preview')).data;
  assert.deepEqual(plan.applied.map(a => a.action_id), ['a2'], 'a pull request in another repository does not count');
  assert.deepEqual(plan.waiting, [{action_id: 'a1', title: 'Fix 1', number: 4, url: entry(4).url}]);
  for (const now of [{state: 'closed', merged: false}, {state: 'closed', merged: true}]) {
    records.set(INDEX, {items: [entry(4)]}); Object.assign(w.pulls.get(4), now);
    plan = (await post('preview')).data;
    assert.deepEqual([plan.waiting, plan.applied.length], [[], 2]);
    assert.equal(records.get(INDEX).items[0].status, now.merged ? 'merged' : 'closed');
  }
});

test('a second yes for the same fixes sends nothing', async t => {
  const w = world(t), plan = (await post('preview')).data;
  assert.equal((await post('publish', {plan: plan.plan, confirm: true})).data.number, 9);
  const again = await post('publish', {plan: plan.plan, confirm: true});
  assert.equal(again.statusCode, 409); assert.equal(again.data.review.waiting.length, 2);
  assert.equal(w.calls.filter(([m, u]) => m === 'POST' && u.endsWith('/pulls')).length, 1);
});

test('GitHub not telling which state a pull request has: the fix stays out', async t => {
  const w = world(t, [entry(4)]);
  w.pulls.clear(); // the answer is not a pull request
  const real = global.fetch;
  t.mock.method(global, 'fetch', (url, opts) => String(url).endsWith('/pulls/4') ? Promise.resolve(new Response('{}', {status: 502})) : real(url, opts));
  assert.equal((await post('preview')).data.waiting.length, 1);
});

test('the answer to "open" got lost: it is looked up at once, and later when that fails too', async t => {
  let w = world(t);
  w.mode.pulls = 'after';
  const found = await send();
  assert.deepEqual([found.statusCode, found.data.number], [200, 9]);
  assert.match(w.actions[0].outcome, /pull\/9/);

  t.mock.restoreAll(); w = world(t); w.mode.pulls = 'before';
  const none = await send();
  assert.deepEqual([none.statusCode, none.data.error, none.data.lost], [503, 'GitHub is not answering. Nothing was changed. Try again in a minute.', undefined]);
  assert.ok(!records.get(INDEX)?.sending);

  t.mock.restoreAll(); w = world(t); w.mode.pulls = 'gone';
  const lost = await send();
  assert.equal(lost.data.lost, true); assert.match(lost.data.error, /^We don’t know if it arrived\. GitHub/);
  assert.equal(w.calls.some(([m]) => m === 'DELETE'), false, 'the branch of a pull request that may be there stays');
  w.mode.pulls = null; w.mode.blind = true;
  assert.equal((await post('preview')).statusCode, 503, 'still unknown: nothing new is offered');
  w.mode.blind = false;
  const look = (await post('preview')).data;
  assert.deepEqual([look.waiting.length, look.waiting[0].number, look.files.length], [2, 9, 0]);
  assert.deepEqual(look.arrived, {number: 9, url: `https://github.com/${REPO}/pull/9`});
  assert.match(w.actions[1].outcome, /pull\/9/);
  assert.equal((await post('status')).data.pulls[0].number, 9);
});

test('a refusal, a busy GitHub, an ended sign-in and Citebase itself are four different things', async t => {
  const w = world(t);
  w.mode.pulls = 'refuse';
  assert.match((await send()).data.error, /^GitHub did not accept this\. Nothing was changed\.$/);
  w.mode.pulls = null;
  for (const [down, status, words, headers] of [[503, 503, /^GitHub is not answering\. Nothing was changed/], ['drop', 503, /^GitHub is not answering/], [429, 503, /^GitHub is not answering/],
    [403, 503, /^GitHub is not answering/, {'x-ratelimit-remaining': '0'}], [403, 409, /did not accept/], [401, 401, /GitHub sign-in ended\. .*Sign in again/]]) {
    w.mode.down = down; w.mode.headers = headers;
    const r = await post('preview');
    assert.equal(r.statusCode, status, String(down)); assert.match(r.data.error, words);
    if (status === 503) assert.doesNotMatch(r.data.error, /expired|reconnect|confirm/i);
  }
  w.mode.down = null; w.mode.citebase = true;
  const own = await post('preview');
  assert.match(own.data.error, /^Citebase is not answering/); assert.equal(own.data.reconnect, undefined);
});

test('every page of repositories is read, and the rest is counted', async t => {
  const w = world(t);
  w.repos = 230;
  let r = (await post('repos')).data;
  assert.deepEqual([r.repos.length, r.not_shown], [230, 0]);
  w.repos = 1234;
  r = (await post('repos')).data;
  assert.deepEqual([r.repos.length, r.not_shown], [1000, 234]);
});
