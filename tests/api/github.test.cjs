'use strict';
// GitHub publishing: sign-in, token rotation, path safety and the pull-request-only publish flow.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const actor = require('../../site/api/actor');
const session = require('../../site/api/session');
const auth = require('../../site/api/_lib/github-auth');
const changes = require('../../site/api/_lib/github-changes');

const records = new Map();
actor.projectStorage = async () => ({id: 'store1', access: 'RESTRICTED'});
actor.apifyStorage = async (_, path, opt) => {
  if (path.endsWith('.meta')) return {brand: {site: 'https://example.com'}};
  if (opt) { records.set(path, opt.body); return null; }
  return records.get(path) ?? null;
};
session.trustedPost = req => req.headers.origin === 'https://citebase.test';
session.actorCredential = () => 'apify-fixture';
session.googleCallbackCredential = () => 'apify-fixture';
const handler = require('../../site/api/github');

const keys = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
const ENV = {CITEBASE_GITHUB_APP_ID: '123', CITEBASE_GITHUB_CLIENT_ID: 'Iv1.fixture', CITEBASE_GITHUB_CLIENT_SECRET: 'fixture-client-secret',
  CITEBASE_GITHUB_PRIVATE_KEY: keys.privateKey.export({type: 'pkcs1', format: 'pem'}).replace(/\n/g, '\\n'),
  CITEBASE_GITHUB_REDIRECT_URI: 'https://citebase.test/api/github/', CITEBASE_GITHUB_TOKEN_KEY: crypto.randomBytes(32).toString('base64')};
const switchOn = () => Object.assign(process.env, ENV);
const switchOff = () => { for (const k of Object.keys(ENV)) delete process.env[k]; };

async function run(method, url, body, headers = {}) {
  const res = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.data = v ? JSON.parse(v) : null; }};
  await handler({method, url, body, headers: {origin: 'https://citebase.test', ...headers}}, res);
  return res;
}
const post = (action, extra) => run('POST', '/api/github/', {project: 'site-one', action, ...extra});

/* ---------- pure rules ---------- */
test('path rules keep writes to page and site files inside the repository', () => {
  for (const bad of ['.github/workflows/deploy.yml', '../outside.html', '/abs.html', 'a//b.html', 'node_modules/x/index.html',
    'package.json', 'next.config.js', '.env', 'src/app.exe', 'scripts/run.sh', 'docs/.hidden/x.md', 'about.js', 'netlify.toml']) {
    assert.ok(changes.pathProblem(bad), bad + ' must be refused');
  }
  for (const good of ['index.html', 'about/index.html', 'content/blog/new-post.md', 'public/robots.txt', '.well-known/x.txt', 'src/pages/plumbing.astro']) {
    assert.equal(changes.pathProblem(good), null, good + ' should be allowed');
  }
  assert.equal(changes.pathProblem('src/app/about/page.tsx', {forNew: false}), null, 'existing page code may take a literal title fix');
  assert.ok(changes.pathProblem('src/app/about/page.tsx'), 'but new code files are never created');
});

test('files are capped, secrets refused and root files land in the served folder', () => {
  assert.equal(changes.webRoot(['next.config.js', 'app/page.tsx']), 'public/');
  assert.equal(changes.webRoot(['static/robots.txt', 'svelte.config.js']), 'static/');
  assert.equal(changes.webRoot(['index.html', 'about.html']), '');
  const ok = changes.normalizeFiles([{kind: 'site_file', public_path: '/llms.txt', content: '# Example'}, {kind: 'indexnow_key', key: 'a1b2c3d4e5f6a7b8'}], 'public/', {});
  assert.deepEqual(ok.files.map(f => [f.path, f.content]), [['public/llms.txt', '# Example'], ['public/a1b2c3d4e5f6a7b8.txt', 'a1b2c3d4e5f6a7b8']]);
  assert.deepEqual(ok.errors, []);
  const bad = changes.normalizeFiles([
    {kind: 'page', path: 'about.html', content: '<p>key ghp_' + 'a'.repeat(36) + '</p>'},
    {kind: 'page', path: 'x.html', content: 'x'.repeat(256 * 1024 + 1)},
    {kind: 'site_file', public_path: '/.github/workflows/x.yml', content: 'on: push'},
    {kind: 'page', path: 'leak.html', content: 'my-deployment-secret-value'},
    {kind: 'indexnow_key', key: '../../etc'},
    {kind: 'page', path: 'one.html', content: 'a'}, {kind: 'page', path: 'ONE.html', content: 'b'}], '', {CITEBASE_GITHUB_CLIENT_SECRET: 'my-deployment-secret-value'});
  assert.deepEqual(bad.files.map(f => f.path), ['one.html']);
  assert.equal(bad.errors.length, 6);
  assert.match(bad.errors[0], /password or key/);
  assert.equal(changes.normalizeFiles(Array(26).fill({kind: 'page', path: 'a.html', content: 'a'}), '', {}).files.length, 0);
});

test('title fixes replace only the matching head text, and refuse unclear spots', () => {
  const page = '<title>About us</title>\n<meta property="og:title" content="About us">\n<h1>About us</h1>';
  const one = changes.replaceField(new Map([['about.html', page]]), 'title', 'About us', 'About Acme & Co');
  assert.equal(one.content, '<title>About Acme & Co</title>\n<meta property="og:title" content="About Acme & Co">\n<h1>About us</h1>');
  const escaped = changes.replaceField(new Map([['a.html', '<title>Tom &amp; Jo</title>']]), 'title', 'Tom & Jo', 'Tom & Jo "Plumbing"');
  assert.equal(escaped.content, '<title>Tom &amp; Jo &quot;Plumbing&quot;</title>');
  assert.match(changes.replaceField(new Map([['a.html', '<title>About us</title>'], ['b.html', '<title>About us</title>']]), 'title', 'About us', 'New').reason, /more than one file/);
  assert.match(changes.replaceField(new Map([['a.html', '<h1>About us</h1>']]), 'title', 'About us', 'New').reason, /could not find/);
  assert.match(changes.replaceField(new Map([['a.tsx', "export const metadata = {title: 'About us'}"]]), 'title', 'About us', "It's new").reason, /special characters/);
  assert.match(changes.replaceField(new Map(), 'title', '', 'New').reason, /was not saved/);
  const md = changes.replaceField(new Map([['content/about.md', '---\ntitle: About us\n---\n# About us']]), 'title', 'About us', 'About Acme');
  assert.equal(md.content, '---\ntitle: About Acme\n---\n# About us');
  const flipped = changes.replaceField(new Map([['a.html', '<meta content="We fix pipes." name="description"><p>We fix pipes.</p>']]), 'description', 'We fix pipes.', 'Leeds plumbers.');
  assert.equal(flipped.content, '<meta content="Leeds plumbers." name="description"><p>We fix pipes.</p>');
  const jsx = changes.replaceField(new Map([['app/about/page.tsx', "export const metadata = {title: 'About us', description: 'x'}"]]), 'title', 'About us', 'About Acme');
  assert.equal(jsx.content, "export const metadata = {title: 'About Acme', description: 'x'}");
});

test('only approved actions on this website are used', () => {
  const base = {after_title: 'New', page_url: 'https://example.com/a', approval_revision: 2};
  const picked = changes.approvedEdits([{id: 1, status: 'approved', ...base}, {id: 2, status: 'open', ...base},
    {id: 3, status: 'approved', ...base, approval_revision: null}, {id: 4, status: 'approved', ...base, page_url: 'https://evil.test/a'},
    {id: 5, status: 'approved', ...base, page_url: 'https://www.example.com/b'}], 'example.com');
  assert.deepEqual(picked.map(a => a.id), [1, 5]);
});

/* ---------- tokens ---------- */
test('refresh tokens rotate once and a parallel rotation is picked up', async t => {
  const cfg = auth.config({...ENV});
  assert.ok(cfg);
  assert.equal(auth.config({...ENV, CITEBASE_GITHUB_REDIRECT_URI: 'http://citebase.test/api/github/'}), null);
  assert.equal(auth.config({...ENV, CITEBASE_GITHUB_TOKEN_KEY: 'short'}), null);
  const now = 1_000_000_000_000;
  let saved = null, reply = {access_token: 'ghu_new', expires_in: 28800, refresh_token: 'ghr_new', refresh_token_expires_in: 15897600};
  t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://github.com/login/oauth/access_token');
    assert.equal(new URLSearchParams(opts.body).get('refresh_token'), 'ghr_old');
    return Response.json(reply);
  });
  const fresh = {access: 'ghu_live', access_expires: now + 3600_000, refresh: 'ghr_old'};
  assert.equal((await auth.liveToken(cfg, fresh, {save: async v => { saved = v; }, reload: async () => null}, now)).token, 'ghu_live');
  assert.equal(saved, null, 'a live token is not refreshed');
  const stale = {access: 'ghu_old', access_expires: now - 1, refresh: 'ghr_old', login: 'owner', repo: {id: 42}};
  const out = await auth.liveToken(cfg, stale, {save: async v => { saved = v; }, reload: async () => null}, now);
  assert.equal(out.token, 'ghu_new');
  assert.deepEqual([saved.refresh, saved.login, saved.repo.id], ['ghr_new', 'owner', 42]);
  reply = {error: 'bad_refresh_token'};
  const rotated = {access: 'ghu_other', access_expires: now + 3600_000, refresh: 'ghr_other'};
  assert.equal((await auth.liveToken(cfg, stale, {save: async () => assert.fail('no save'), reload: async () => rotated}, now)).token, 'ghu_other');
  await assert.rejects(auth.liveToken(cfg, stale, {save: async () => {}, reload: async () => stale}, now), e => e.status === 401);
  // GitHub that is only down or busy says nothing about the sign-in, so nobody is sent to sign in again for that.
  for (const answer of [async () => new Response('', {status: 503}), async () => new Response('', {status: 429}), async () => { throw new TypeError('fetch failed'); },
    async () => { throw new DOMException('too slow', 'TimeoutError'); }]) {
    t.mock.method(global, 'fetch', answer);
    await assert.rejects(auth.liveToken(cfg, stale, {save: async () => {}, reload: async () => stale}, now), e => e.status !== 401 && e.code !== 'reauth');
  }
});

/* ---------- full flow ---------- */
test('switched off without settings: status says Not available, every other step refuses', async () => {
  switchOff();
  const status = await post('status');
  assert.deepEqual([status.statusCode, status.data.configured], [200, false]);
  assert.equal((await post('connect')).statusCode, 503);
  assert.equal((await post('publish', {confirm: true})).statusCode, 503);
});

test('connects, picks the repo, and publishes approved fixes only as a pull request on a new branch', async t => {
  switchOn(); records.clear();
  const page = '<html><head><title>About us</title><meta name="description" content="We fix pipes."></head><body>About us</body></html>';
  const files = {'index.html': '<title>Home</title>', 'about.html': page, 'robots.txt': 'User-agent: *\n'};
  const tree = [...Object.keys(files).map((path, i) => ({path, type: 'blob', mode: '100644', sha: 'sha' + i, size: files[path].length})),
    {path: '.github/workflows/deploy.yml', type: 'blob', mode: '100644', sha: 'shaW', size: 10},
    {path: 'link.html', type: 'blob', mode: '120000', sha: 'shaL', size: 10}];
  const actions = [
    {id: 'a1', revision: 3, status: 'approved', approval_revision: 3, title: 'Clearer about title', page_url: 'https://example.com/about',
      before_title: 'About us', after_title: 'About Example Plumbing', before_description: 'We fix pipes.', after_description: 'Leeds plumbers since 1990.', outcome: ''},
    {id: 'a2', revision: 1, status: 'open', title: 'Not approved', page_url: 'https://example.com/', before_title: 'Home', after_title: 'Nope'}];
  const calls = [];
  let tokenCalls = 0;
  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    url = String(url);
    const method = opts.method || 'GET', body = typeof opts.body === 'string' && opts.body.startsWith('{') ? JSON.parse(opts.body) : null;
    calls.push({method, url, body});
    if (url === 'https://github.com/login/oauth/access_token') {
      tokenCalls++;
      const form = new URLSearchParams(opts.body);
      assert.equal(form.get('client_secret'), 'fixture-client-secret');
      assert.ok(form.get('code_verifier'), 'PKCE verifier is sent');
      return Response.json({access_token: 'ghu_fixture_access', expires_in: 28800, refresh_token: 'ghr_fixture_refresh', refresh_token_expires_in: 15897600});
    }
    if (url.includes('apify.actor/run')) {
      assert.equal(opts.headers['X-Citebase-Authorization'], 'Bearer apify-fixture');
      const {operation, data} = body.arguments;
      if (operation === 'actions_list') return Response.json({ok: true, result: {result: {actions}}});
      if (operation === 'action_save') return Response.json({ok: true, result: {result: {action: data}}});
    }
    assert.ok(url.startsWith('https://api.github.com/'), url);
    const path = url.slice('https://api.github.com'.length);
    if (path === '/app') {
      const [h, p, s] = opts.headers.Authorization.slice(7).split('.');
      assert.ok(crypto.createVerify('RSA-SHA256').update(h + '.' + p).verify(keys.publicKey, s, 'base64url'), 'app JWT is signed with the app key');
      return Response.json({id: 123, slug: 'citebase-test'});
    }
    assert.equal(opts.headers.Authorization, 'Bearer ghu_fixture_access');
    const routes = {
      'GET /user': {login: 'site-owner'},
      'GET /user/installations?per_page=100': {installations: [{id: 7, app_id: 123}, {id: 8, app_id: 999}]},
      'GET /user/installations/7/repositories?per_page=100': {repositories: [
        {id: 42, full_name: 'acme/example-site', default_branch: 'main', homepage: 'https://example.com', permissions: {push: true}},
        {id: 43, full_name: 'acme/notes', default_branch: 'main', homepage: '', permissions: {push: false}}]},
      'GET /repos/acme/example-site': {id: 42, default_branch: 'main', permissions: {push: true}},
      'GET /repos/acme/example-site/git/ref/heads/main': {object: {sha: 'base1'}},
      'GET /repos/acme/example-site/git/commits/base1': {tree: {sha: 'tree1'}},
      'GET /repos/acme/example-site/git/trees/tree1?recursive=1': {tree, truncated: false},
      'POST /repos/acme/example-site/git/trees': {sha: 'tree2'},
      'POST /repos/acme/example-site/git/commits': {sha: 'commit2'},
      'POST /repos/acme/example-site/git/refs': {ref: 'x'},
      'POST /repos/acme/example-site/pulls': {number: 9, html_url: 'https://github.com/acme/example-site/pull/9'},
      'GET /repos/acme/example-site/pulls/9': {state: 'closed', merged: true}};
    const blob = /^\/repos\/acme\/example-site\/git\/blobs\/sha(\d)$/.exec(path);
    if (blob) return Response.json({encoding: 'base64', content: Buffer.from(Object.values(files)[blob[1]]).toString('base64')});
    if (method === 'POST' && path === '/repos/acme/example-site/git/blobs') return Response.json({sha: 'blob' + calls.length});
    assert.notEqual(path, '/user/installations/8/repositories?per_page=100', 'other apps are ignored');
    assert.ok(Object.hasOwn(routes, method + ' ' + path), 'unexpected ' + method + ' ' + path);
    return Response.json(routes[method + ' ' + path]);
  });

  assert.equal((await run('POST', '/api/github/', {project: 'site-one', action: 'connect'}, {origin: 'https://foreign.test'})).statusCode, 403);
  const flow = await post('connect', {return_to: 'todo'});
  const authorize = new URL(flow.data.url);
  assert.equal(authorize.origin + authorize.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  const cookie = flow.headers['Set-Cookie'].split(';')[0];
  const state = authorize.searchParams.get('state');
  const wrong = await run('GET', '/api/github/?code=c&state=wrong', null, {cookie});
  assert.deepEqual([wrong.statusCode, wrong.headers.Location], [303, '/app/#/connections?card=github&problem=expired']);
  assert.equal(tokenCalls, 0);
  const back = await run('GET', '/api/github/?code=c&state=' + state, null, {cookie});
  assert.equal(back.statusCode, 303);
  assert.equal(back.headers.Location, 'https://citebase.test/app/#/p/site-one/todo');
  const sealed = JSON.stringify([...records]);
  assert.match(sealed, /oauth\.github\.site-one\.repo/);
  assert.doesNotMatch(sealed, /ghu_fixture|ghr_fixture/, 'tokens are stored only encrypted');

  let status = await post('status');
  assert.deepEqual([status.data.connected, status.data.login, status.data.repo], [true, 'site-owner', null]);
  assert.equal((await post('preview')).statusCode, 409, 'a repository must be chosen first');
  const repos = (await post('repos')).data;
  assert.equal(repos.suggested, 42);
  assert.equal(repos.install_url, 'https://github.com/apps/citebase-test/installations/new');
  assert.equal((await post('select', {repo_id: 43})).statusCode, 403, 'read-only repositories are refused');
  assert.equal((await post('select', {repo_id: 99})).statusCode, 409);
  assert.equal((await post('select', {repo_id: 42})).data.repo, 'acme/example-site');

  const blocked = (await post('preview', {files: [{kind: 'page', path: '.github/workflows/deploy.yml', content: 'on: push'},
    {kind: 'page', path: 'link.html', content: '<p>x</p>'}]})).data;
  assert.equal(blocked.errors.length, 2);
  const extra = [{kind: 'site_file', public_path: '/robots.txt', content: 'User-agent: *\nSitemap: https://example.com/sitemap.xml\n'},
    {kind: 'indexnow_key', key: 'a1b2c3d4e5f6a7b8'}];
  const review = (await post('preview', {files: extra})).data;
  assert.deepEqual(review.errors, []);
  assert.deepEqual(review.files.map(f => [f.path, f.change]).sort(), [['a1b2c3d4e5f6a7b8.txt', 'add'], ['about.html', 'update'], ['robots.txt', 'update']]);
  assert.deepEqual(review.applied.map(a => a.field), ['title', 'description']);
  assert.match(review.body, /Nothing goes live until this pull request is merged/);
  assert.ok(!calls.some(c => c.method !== 'GET' && c.url.startsWith('https://api.github.com/repos/')), 'previews never write');

  assert.equal((await post('publish', {files: extra, plan: review.plan})).statusCode, 409, 'publishing needs an explicit yes');
  assert.equal((await post('publish', {files: extra, plan: 'f'.repeat(32), confirm: true})).statusCode, 409, 'and the exact reviewed plan');
  const done = await post('publish', {files: extra, plan: review.plan, confirm: true});
  assert.equal(done.statusCode, 200, JSON.stringify(done.data));
  assert.deepEqual([done.data.status, done.data.number, done.data.saved], ['opened', 9, true]);
  const writes = calls.filter(c => c.method !== 'GET' && c.url.startsWith('https://api.github.com/repos/'));
  const ref = writes.find(c => c.url.endsWith('/git/refs'));
  assert.match(ref.body.ref, /^refs\/heads\/citebase\/seo-\d{8}-[0-9a-f]{6}$/);
  assert.ok(!writes.some(c => /refs\/heads\/main/.test(c.url) || c.body?.ref === 'refs/heads/main'), 'the default branch is never written');
  const pr = writes.find(c => c.url.endsWith('/pulls')).body;
  assert.deepEqual([pr.base, pr.head], ['main', done.data.branch]);
  const blobs = writes.filter(c => c.url.endsWith('/git/blobs')).map(c => c.body.content);
  assert.ok(blobs.some(b => b.includes('<title>About Example Plumbing</title>') && b.includes('content="Leeds plumbers since 1990."') && b.includes('<body>About us</body>')));
  assert.deepEqual(writes.find(c => c.url.endsWith('/git/commits')).body.parents, ['base1']);
  const saved = calls.find(c => c.url.includes('apify.actor/run') && c.body.arguments.operation === 'action_save').body.arguments.data;
  assert.deepEqual([saved.id, saved.expected_revision], ['a1', 3]);
  assert.match(saved.outcome, /pull\/9/);
  assert.equal(saved.status, undefined, 'the approval stays as it was');

  status = await post('status');
  assert.equal(status.data.pulls[0].url, 'https://github.com/acme/example-site/pull/9');
  const pulls = (await post('pulls')).data.pulls;
  assert.equal(pulls[0].status, 'merged');
  assert.equal(records.get('key-value-stores/store1/records/p.site-one.github-prs').items[0].status, 'merged');
  assert.equal((await post('disconnect')).data.disconnected, true);
  assert.equal((await post('status')).data.connected, false);
  switchOff();
});
