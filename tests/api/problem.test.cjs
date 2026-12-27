'use strict';
// Counting errors: which kind, on which page, on which day. Nothing about the person, and nothing a visitor can write himself.
const {test, beforeEach, after} = require('node:test');
const assert = require('node:assert/strict');
const {mkdtempSync, readFileSync, rmSync} = require('node:fs');
const {execFileSync} = require('node:child_process');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const os = require('node:os');

const root = join(__dirname, '../..'), dir = mkdtempSync(join(os.tmpdir(), 'citebase-problem-'));
const origin = 'https://citebase.example', TOKEN = 'vercel_blob_rw_Store123_made-up';
execFileSync(process.env.PYTHON || 'python3', ['scripts/build_site.py', '--site', origin, '--out', dir], {cwd: root});
after(() => rmSync(dir, {recursive: true, force: true}));
process.env.CITEBASE_SESSION_KEY = Buffer.alloc(32, 7).toString('base64');
let handle, session, counting, lines, calls, answer, clock;
const realLog = console.log, realNow = Date.now;
beforeEach(() => {
  for (const name of Object.keys(require.cache)) if (name.includes('citebase-problem-')) delete require.cache[name]; // a new instance
  handle = require(join(dir, 'api/problem.js')); session = require(join(dir, 'api/session.js')); counting = require(join(dir, 'api/_lib/problem-count.js'));
  lines = []; calls = []; clock = Date.parse('2026-12-27T10:00:00Z');
  answer = () => Response.json({blobs: [], hasMore: false});
  console.log = line => lines.push(String(line)); Date.now = () => clock;
  global.fetch = async (url, init = {}) => { calls.push({url: String(url), ...init}); return answer(String(url), init); };
  delete process.env.BLOB_READ_WRITE_TOKEN;
});
after(() => { console.log = realLog; Date.now = realNow; });

async function send(body, {headers, ...over} = {}, to = handle) {
  const res = {headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, end(s) { this.text = s || ''; }};
  await to({method: 'POST', url: '/api/problem/', headers: {origin, 'content-type': 'application/json', 'x-citebase-session': '1', 'x-forwarded-for': '203.0.113.9', ...headers}, body, ...over}, res);
  return res;
}
const GOOD = {kind: 'server', page: 'traffic', version: 'abc123def456', browser: 'safari'};
const puts = () => calls.filter(c => c.method === 'PUT');

test('one error is one line in the site log: kind, page, version and browser family, nothing else', async () => {
  assert.equal((await send(GOOD)).statusCode, 204);
  assert.deepEqual(lines, ['citebase problem: server on traffic (version abc123def456, safari)']);
  assert.deepEqual(calls, [], 'without a store the log is all there is');
});

test('with a store, one nameless object under day, kind and page', async () => {
  process.env.BLOB_READ_WRITE_TOKEN = TOKEN;
  assert.equal((await send(GOOD)).statusCode, 204);
  assert.equal(puts().length, 1);
  const {url, headers, body, redirect} = puts()[0], at = new URL(url);
  assert.equal(at.origin + at.pathname, 'https://vercel.com/api/blob/');
  assert.match(at.searchParams.get('pathname'), /^errors\/2026-12-27\/server\/traffic\/[0-9a-f]{16}$/);
  assert.equal(headers.authorization, 'Bearer ' + TOKEN);
  assert.equal(headers['x-vercel-blob-access'], 'private');
  assert.equal(redirect, 'error');
  assert.ok(String(body).length <= 1);
  assert.doesNotMatch(lines.join() + url + body, /203\.0\.113\.9|made-up/);
});

test('only words from the fixed lists are taken; anything else is refused and never written down', async () => {
  process.env.BLOB_READ_WRITE_TOKEN = TOKEN;
  for (const bad of [{...GOOD, kind: 'acme-payroll'}, {...GOOD, page: '../../x'}, {...GOOD, page: 'constructor'}, {...GOOD, kind: ['server']}, {...GOOD, kind: 'signin-refused'},
    {}, null, [], 'text', {...GOOD, note: 'x'.repeat(600)}]) assert.equal((await send(bad)).statusCode, 400, JSON.stringify(bad)?.slice(0, 80));
  assert.equal((await send(GOOD, {headers: {'content-length': '5000'}})).statusCode, 413);
  assert.deepEqual([lines, calls], [[], []]);
  await send({...GOOD, version: 'me@acme.example', browser: 'my name', extra: 'secret'});
  assert.deepEqual(lines, ['citebase problem: server on traffic (version unknown, other)']);
});

test('only our own page can count', async () => {
  for (const headers of [{origin: 'https://foreign.example'}, {origin: undefined}, {'x-citebase-session': ''}, {'content-type': 'text/plain'}]) assert.equal((await send(GOOD, {headers})).statusCode, 403);
  assert.equal((await send(GOOD, {method: 'GET'})).statusCode, 405);
  assert.deepEqual(lines, []);
});

test('at most twenty a minute, then it goes quiet with one line that says so', async () => {
  process.env.BLOB_READ_WRITE_TOKEN = TOKEN;
  for (let i = 0; i < 60; i++) assert.equal((await send(GOOD)).statusCode, 204);
  assert.equal(puts().length, 20);
  assert.equal(lines.length, 21);
  assert.equal(lines.at(-1), 'citebase problem: more than 20 in a minute, the rest of this minute is not counted');
  clock += 61000;
  await send(GOOD);
  assert.equal(puts().length, 21);
});

test('a store that fails never breaks the answer and never logs its text', async () => {
  process.env.BLOB_READ_WRITE_TOKEN = TOKEN;
  for (answer of [() => { throw Error('secret detail'); }, () => new Response('secret detail', {status: 403})]) assert.equal((await send(GOOD)).statusCode, 204);
  assert.ok(lines.includes('citebase problem: the count could not be kept'));
  assert.doesNotMatch(lines.join(), /secret/);
});

test('counts older than 90 days are taken out, and nothing else', async () => {
  process.env.BLOB_READ_WRITE_TOKEN = TOKEN;
  const at = path => ({pathname: path, url: 'https://store123.private.blob.vercel-storage.com/' + path});
  const old = at('errors/2026-09-27/server/home/aaaaaaaaaaaaaaaa'), kept = at('errors/2026-09-28/server/home/bbbbbbbbbbbbbbbb'), foreign = at('errors/2020-01-01.txt');
  answer = url => Response.json(url.includes('prefix=') ? {blobs: [foreign, old, kept], hasMore: true, cursor: 'c'} : {});
  await send(GOOD);
  await send(GOOD);
  const gone = calls.filter(c => c.url.endsWith('/delete'));
  assert.equal(gone.length, 1, 'once for each start of the function');
  assert.deepEqual(JSON.parse(gone[0].body), {urls: [old.url]});
});

test('a refused sign-in leaves one line with the reason and the host of the asking website only', async () => {
  const refuse = headers => send({action: 'status'}, {url: '/api/session/', headers}, session);
  assert.equal((await refuse({origin: 'https://user:pw@foreign.example:8443/path?name=me'})).statusCode, 403);
  await refuse({origin: undefined});
  await refuse({'x-citebase-session': undefined});
  await refuse({origin: 'null'});
  await refuse({origin: 'https://' + 'a'.repeat(300) + '.example\n'});
  assert.deepEqual(lines, ['asked by foreign.example', 'no website named', 'asked by citebase.example, without the mark of our page', 'no website named', 'no website named']
    .map(why => 'citebase sign-in: refused, ' + why));
  assert.doesNotMatch(lines.join(), /pw|path|203\.0/);
  process.env.BLOB_READ_WRITE_TOKEN = TOKEN;
  await refuse({origin: 'https://foreign.example'});
  assert.match(new URL(puts()[0].url).searchParams.get('pathname'), /^errors\/2026-12-27\/signin-refused\/signin\//);
});

test('strangers who knock a thousand times leave a few lines and never use up the room of real errors', async () => {
  process.env.BLOB_READ_WRITE_TOKEN = TOKEN;
  clock += 61000;
  const knock = () => send({action: 'status'}, {url: '/api/session/', headers: {origin: 'https://foreign.example'}}, session);
  for (let i = 0; i < 100; i++) assert.equal((await knock()).statusCode, 403);
  assert.equal(lines.length, 21);
  assert.match(lines.at(-1), /refused more than 20 times in a minute/);
  const before = puts().length;
  await send(GOOD);
  assert.equal(puts().length, before + 1);
});

test('the lists know every page of the menu, and the page and the server know the same words', () => {
  const CB = {};
  runInNewContext(readFileSync(join(root, 'site/app/nav-map.js'), 'utf8'), {window: {CB}});
  const text = readFileSync(join(root, 'site/app/nav-map.js'), 'utf8');
  const sections = [...text.matchAll(/\['([a-z]+)', '[A-Z][^']*'\]/g)].map(m => m[1]);
  assert.ok(sections.length > 14);
  for (const page of sections) assert.ok(counting.PAGES.includes(page), page);
  for (const word of [...counting.KINDS, ...counting.PAGES, ...counting.BROWSERS]) assert.match(word, /^[a-z-]{2,20}$/);
});
