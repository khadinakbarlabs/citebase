'use strict';
// Counts what went wrong: which kind, on which page, on which day. Nothing about the person, and no free text: a word that
// is not on these lists is never taken, so nobody can write something of his own into the count.
// Every error is one line in the site log. When the owner has switched on a private Vercel Blob store
// (BLOB_READ_WRITE_TOKEN), it is also one object there, which holds nothing but its own name:
// errors/<day>/<kind>/<page>/<random>. scripts/error_counts.py adds them up.
const {randomBytes} = require('node:crypto');

const PAGE_KINDS = ['offline', 'slow', 'refused', 'auth', 'busy', 'server', 'apify', 'other', 'script', 'unread', 'ended'];
const KINDS = [...PAGE_KINDS, 'signin-refused']; // the last one comes from the sign-in itself, never from a page
const PAGES = ['projects', 'new', 'inbox', 'activity', 'schedules', 'assistants', 'account', 'home', 'todo', 'answers', 'questions', 'competitors',
  'evidence', 'search', 'traffic', 'keywords', 'site', 'outreach', 'reports', 'all', 'setup', 'connections', 'signin', 'other'];
const BROWSERS = ['chrome', 'edge', 'firefox', 'safari', 'other'];
const STORE = 'https://vercel.com/api/blob', STORE_VERSION = '13';
const KEEP_DAYS = 90, A_MINUTE = 20, WAIT_MS = 2000, DAY_MS = 24 * 60 * 60 * 1000;
const NAME = /^errors\/(\d{4}-\d\d-\d\d)\/[a-z-]+\/[a-z-]+\/[0-9a-f]{16}$/;
const day = at => new Date(at).toISOString().slice(0, 10);

let cleaned = false;
// 'yes', 'last' for the first one over the limit, or 'no'. The limit is for each running copy of the function. Strangers who
// knock on the sign-in have a limit of their own, so they never use up the room of the errors that people really see.
function limit() {
  let started = 0, taken = 0;
  return () => {
    if (Date.now() - started >= 60000) { started = Date.now(); taken = 0; }
    taken++;
    return taken <= A_MINUTE ? 'yes' : taken === A_MINUTE + 1 ? 'last' : 'no';
  };
}
const room = limit(), knocks = limit();

function ask(address, method, body, extra) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  return fetch(STORE + address, {method, body, redirect: 'error', signal: AbortSignal.timeout(WAIT_MS),
    headers: {authorization: 'Bearer ' + token, 'x-api-version': STORE_VERSION, 'x-vercel-blob-store-id': token.split('_')[3] || '', ...extra}});
}

// Days older than 90 go when the function starts afresh. The list comes in order of its names, so the oldest are first.
async function clean() {
  if (cleaned) return;
  cleaned = true;
  const answer = await ask('?' + new URLSearchParams({prefix: 'errors/', limit: '1000'}), 'GET');
  if (!answer.ok) return;
  const oldest = day(Date.now() - KEEP_DAYS * DAY_MS), list = await answer.json();
  const urls = (list.blobs || []).filter(blob => (NAME.exec(blob.pathname) || [])[1] < oldest).map(blob => blob.url);
  if (urls.length) await ask('/delete', 'POST', JSON.stringify({urls}), {'content-type': 'application/json'});
}

async function keep(kind, page) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return;
  try {
    const pathname = `errors/${day(Date.now())}/${kind}/${page}/${randomBytes(8).toString('hex')}`;
    // The store takes no empty object, so it holds one sign.
    const answer = await ask('/?' + new URLSearchParams({pathname}), 'PUT', '1',
      {'x-vercel-blob-access': 'private', 'x-add-random-suffix': '0', 'x-content-type': 'text/plain'});
    if (!answer.ok) throw Error('refused');
    await clean();
  } catch { console.log('citebase problem: the count could not be kept'); }
}

// An error that a page told us about. Callers have checked that both words are on the lists.
async function count(kind, page, version, browser) {
  const may = room();
  if (may === 'last') console.log(`citebase problem: more than ${A_MINUTE} in a minute, the rest of this minute is not counted`);
  if (may !== 'yes') return;
  console.log(`citebase problem: ${kind} on ${page} (version ${/^[0-9a-f]{12}$/.test(version) ? version : 'unknown'}, ${BROWSERS.includes(browser) ? browser : 'other'})`);
  await keep(kind, page);
}

// A sign-in request that did not come from our page. Of the asking website only its host is written down.
async function signInRefused(req, ownOrigin) {
  const may = knocks();
  if (may === 'last') console.log(`citebase sign-in: refused more than ${A_MINUTE} times in a minute, the rest of this minute is not written down`);
  if (may !== 'yes') return;
  const origin = req.headers.origin;
  let host = '';
  if (typeof origin === 'string' && origin.length < 200) try { host = new URL(origin).hostname; } catch { /* not an address */ }
  console.log('citebase sign-in: refused, ' + (!/^[a-z0-9.:[\]-]+$/i.test(host) ? 'no website named'
    : 'asked by ' + host + (origin === ownOrigin ? ', without the mark of our page' : '')));
  await keep('signin-refused', 'signin');
}

module.exports = {KINDS, PAGE_KINDS, PAGES, BROWSERS, count, signInRefused};
