'use strict';
// The whole Connections page with the real cards. Its servers are stand-ins that stop answering at the wrong moment: a press
// that got no answer must be answered on its own card, and what did work must not be called a failure.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {El, all, byText, settle, h, clear} = require('./_dom.cjs');
const PLAIN_WORDS = require('./_plain_words.cjs');
const {STORE_PROBLEM} = require('../../site/api/actor.js');

Object.defineProperty(El.prototype, 'isConnected', {value: true});
El.prototype.showModal = El.prototype.close = function () {};
Object.defineProperty(El.prototype, 'firstElementChild', {get() { return this.children[0] || null; }});

const CARDS = {gsc: 'Connect Search Console', ga4: 'Connect Google Analytics 4', gbp: 'Connect Google Business Profile', gmail: 'Connect Gmail', docs: 'Connect Google Docs',
  sheets: 'Connect Google Sheets', outlook: 'Connect Outlook', bing: 'Connect Bing', github: 'Connect GitHub', slack: 'Add to Slack', webflow: 'Connect Webflow'};
const BUSY = [503, {error: STORE_PROBLEM, store: 'busy'}];
const ago = days => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);

// answers(card, action, body) gives [status, reply] or a reply. Every card is ready and not connected unless it says otherwise.
function page(answers, before) {
  const asked = [], toasts = [], went = [], disconnects = [], windows = [];
  const kept = new Map(), location = {hash: '#/p/shop/connections', assign: url => went.push(url)};
  const CB = {...PLAIN_WORDS, h, clear, sessionId: () => 1, token: 't', demo: false, hasProjectWork: true, cfg: {}, day: d => String(d), num: String, host: u => u,
    safeUrl: u => u, icon: () => new El('svg'), logo: null, journey: {icon: () => new El('svg')}, nav: {href: (slug, tab) => '#/p/' + slug + '/' + tab},
    toast: (words, how) => toasts.push([words, how]), refresh() {}, work: async () => ({prospects: []}),
    flows: {dialog: (title, body, buttons) => { const win = {title, body, buttons, el: new El('dialog'), foot: h('div', {}, h('button', {})), close() { this.closed = true; }}; windows.push(win); return win; }}};
  const context = {window: {CB}, location, URL, URLSearchParams, Date, performance: {now: () => -1e6}, setTimeout, document: {body: new El('body')},
    sessionStorage: {getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k)},
    fetch: async (url, request) => {
      const body = JSON.parse(request.body), card = body.service || url.split('/')[2];
      asked.push([card, body.action]);
      const answer = answers(card, body.action, body) || {configured: true, connected: false};
      const [status, reply] = Array.isArray(answer) ? answer : [200, answer];
      return {ok: status < 400, status, json: async () => reply};
    }};
  for (const file of ['connect-steps', 'google', 'google-docs', 'sheets', 'outlook', 'bing', 'github', 'slack', 'webflow', 'wordpress', 'replies', 'connections']) {
    runInNewContext(readFileSync(join(__dirname, '../../site/app', file + '.js'), 'utf8'), context, {filename: file + '.js'});
  }
  CB.connectSteps.confirmDisconnect = (app, run) => disconnects.push(run);
  if (before) before(CB);
  const body = new El('div');
  CB.connectionsUI.render(body, {}, 'shop', () => {});
  const card = key => all(body).find(n => n.attrs['data-connection'] === key);
  // What a person can read there, and the buttons that can be pressed.
  const seen = node => node.hidden ? [] : [node, ...node.children.flatMap(seen)];
  const words = key => seen(card(key)).filter(n => n._text).map(n => n._text).join(' ');
  const buttons = key => seen(card(key)).filter(n => n.tag === 'button').map(n => n.textContent);
  const press = async (key, name) => {
    if (!buttons(key).includes(name) && buttons(key).includes('Manage')) await byText(card(key), 'Manage').fire('click');
    const button = seen(card(key)).find(n => n.tag === 'button' && n.textContent === name);
    assert.ok(button, key + ' has no button "' + name + '": ' + buttons(key));
    await button.fire('click');
    await settle();
  };
  return {CB, body, card, words, buttons, press, asked, toasts, went, disconnects, windows, context};
}

test('a press on Connect that Apify does not answer is answered on that card, with a way to try again', async () => {
  const ui = page((card, action) => action === 'connect' && BUSY);
  await settle();
  for (const [key, name] of Object.entries(CARDS)) {
    await ui.press(key, name);
    assert.ok(ui.words(key).includes(STORE_PROBLEM), key + ': ' + ui.words(key));
    assert.ok(ui.buttons(key).some(b => b === 'Try again' || b === name), key + ': ' + ui.buttons(key));
  }
  assert.deepEqual(ui.went, []);
});

test('back from a sign-in that Apify did not save: the card says so, also while Apify still does not answer', async () => {
  const ui = page(() => BUSY, CB => { CB.connectSteps.problem = slug => ({project: slug, card: 'gsc', word: 'store', at: Date.now()}); });
  await settle();
  assert.match(ui.words('gsc'), /could not open this project in your Apify account\. Nothing was connected\./);
  assert.ok(ui.buttons('gsc').includes('Try again'));
  assert.doesNotMatch(ui.words('ga4'), /could not open/, 'the other cards leave it to the line at the top');
});

test('a sign-in that ended is noticed by the import that starts by itself, and the way back is one press', async () => {
  for (const [key, name, more] of [['gsc', 'Google', {property: 'p'}], ['ga4', 'Google', {property: 'p'}], ['gbp', 'Google', {property: 'p'}], ['bing', 'Bing', {site: 'p'}]]) {
    const ui = page((card, action) => card === key && (action === 'sync' ? [409, {error: 'Your ' + name + ' sign-in ended. Sign in again.', expired: true}]
      : {configured: true, connected: true, ...more, last_import: {observed_at: ago(9), start_date: ago(38), end_date: ago(10), count: 4}}));
    await settle();
    assert.equal(ui.card(key).dataset.tone, 'action', key);
    assert.match(ui.words(key), /sign-in ended/, key);
    assert.deepEqual(ui.buttons(key), ['Sign in again', 'Disconnect'], key + ' offers what still works, the way back first');
  }
  // Any other trouble with an import nobody asked for stays quiet: the button to import is there.
  const quiet = page((card, action) => card === 'gsc' && (action === 'sync' ? [503, {error: 'Google did not answer.'}] : {configured: true, connected: true, property: 'p', last_import: {observed_at: ago(9), count: 4}}));
  await settle();
  assert.equal(quiet.card('gsc').dataset.tone, 'good');
});

test('a connected app can be signed in to again without disconnecting it first', async () => {
  const ui = page((card, action) => action === 'connect' ? {url: 'https://sign-in.example/' + card} : ['gmail', 'docs', 'sheets', 'outlook'].includes(card) && {configured: true, connected: true});
  await settle();
  for (const [key, name] of [['gmail', 'Reconnect Gmail'], ['docs', 'Reconnect Google Docs'], ['sheets', 'Reconnect Google Sheets'], ['outlook', 'Reconnect Outlook']]) {
    await ui.press(key, name);
    assert.equal(ui.went.pop(), 'https://sign-in.example/' + key);
  }
});

test('an export that finds the sign-in ended says so once, with the button for it, also outside Connections', async () => {
  const ENDED = 'Your Google sign-in ended. Sign in again.';
  const ui = page((card, action) => card === 'sheets' && (action === 'export' ? [409, {error: ENDED, expired: true}] : action === 'connect' ? {url: 'https://sign-in.example/sheets'} : {configured: true, connected: true}));
  await settle();
  await ui.press('sheets', 'Export to Google Sheets');
  assert.equal(ui.words('sheets').split(ENDED).length, 2, ui.words('sheets'));
  assert.ok(ui.buttons('sheets').includes('Reconnect Google Sheets'), ui.buttons('sheets'));
  const tile = ui.CB.sheetsUI.overview('shop');
  await settle();
  for (let press = 0; press < 2; press++) { await byText(tile, 'Export to Google Sheets').fire('click'); await settle(); }
  assert.ok(tile.textContent.includes(ENDED));
  assert.equal(all(tile).filter(n => n.tag === 'button' && n.textContent === 'Reconnect Google Sheets').length, 1);
  await byText(tile, 'Reconnect Google Sheets').fire('click');
  assert.deepEqual(ui.went, ['https://sign-in.example/sheets']);
});

test('after a Disconnect that worked nothing says that nothing changed, also when the next check gets no answer', async () => {
  let gone = false;
  const ui = page((card, action) => { if (action === 'disconnect') { gone = true; return {disconnected: true}; }
    return gone ? BUSY : card === 'slack' ? {configured: true, connected: true, channel: '#seo'} : {configured: true, connected: true, property: 'p', site: 'p', repo: 'a/b', last_import: {observed_at: ago(0), count: 1}}; });
  await settle();
  for (const key of Object.keys(CARDS)) {
    gone = false;
    await ui.press(key, 'Disconnect');
    await ui.disconnects.pop()().catch(e => { throw Object.assign(e, {message: key + ' shows in the window: ' + e.message}); });
    await settle();
    assert.doesNotMatch(ui.words(key), /Nothing was changed/i, key);
  }
});

test('the first import that starts by itself is on the card when it is in', async () => {
  let imported = false;
  const ui = page((card, action) => { if (card !== 'gsc') return null; if (action === 'sync') { imported = true; return {startDate: ago(30), endDate: ago(3), count: 41}; }
    return {configured: true, connected: true, property: 'p', ...(imported ? {last_import: {observed_at: ago(0), start_date: ago(30), end_date: ago(3), count: 41}} : {})}; });
  await settle();
  await byText(ui.card('gsc'), 'Manage').fire('click');
  assert.match(ui.words('gsc'), /41 rows/);
  assert.doesNotMatch(ui.words('gsc'), /No import yet/);
});

test('the Google page of a connected website without searches yet does not ask to connect it', async () => {
  for (const [report, title] of [[null, /^Connect Search Console to fill this page$/], [{provenance: 'google_sync', rows: []}, /^The last import found no Google searches yet$/]]) {
    const ui = page(card => card === 'gsc' && {configured: true, connected: !!report, property: report && 'p', last_import: report && {observed_at: ago(0), count: 0}});
    await settle();
    Object.assign(ui.CB, {lineChart: () => new El('svg'), work: async () => ({first_party: {gsc: report}}), bingUI: null});
    runInNewContext(readFileSync(join(__dirname, '../../site/app/search.js'), 'utf8'), ui.context);
    const body = new El('div');
    await ui.CB.searchUI.render(body, {}, 'shop');
    await settle();
    assert.match(all(body).find(n => n.tag === 'h3').textContent, title);
    assert.equal(!!byText(body, 'Import 28 days'), !!report, 'the panel under it knows the same');
  }
});

test('"Publish as pull request" says why when it cannot open, and goes to Connections only to connect', async () => {
  let answer = BUSY;
  const ui = page((card, action) => card === 'github' && answer), button = ui.CB.githubUI.publishButton('shop');
  ui.context.location.hash = '#/p/shop/fixes';
  await button.fire('click');
  assert.deepEqual([ui.toasts, ui.context.location.hash], [[[STORE_PROBLEM, true]], '#/p/shop/fixes']);
  for (answer of [{configured: true, connected: false}, {configured: false, error: 'Not switched on.'}]) {
    ui.context.location.hash = '#/p/shop/fixes';
    await button.fire('click');
    assert.equal(ui.context.location.hash, '#/p/shop/connections');
  }
});

test('Webflow: saved and published stay said when the list cannot be read again', async () => {
  const article = {id: 'a', version: 'v', title: 'Oats', slug: 'oats', approved: true, sent: {status: 'draft_in_webflow'}};
  for (const [done, start] of [['article_publish', async win => { all(win).find(n => n.attrs.type === 'checkbox').checked = true; await byText(win, 'Publish').fire('click'); }],
    ['article_save', async win => { await byText(win, 'New article').fire('click'); await byText(win, 'Save article').fire('click'); }]]) {
    let changed = false;
    const ui = page((card, action) => { if (action === done) changed = true; return changed && action === 'articles' ? BUSY : {articles: [article], fixes: [], configured: true}; });
    ui.CB.webflowUI.sendDialog('shop');
    await settle();
    const win = ui.context.document.body.lastElementChild;
    await start(win);
    await settle();
    assert.match(all(win).find(n => n.attrs.class === 'wf-msg').textContent, /^(Published\. It is now live|Saved\. Read it once more)/);
    assert.ok(win.textContent.includes(STORE_PROBLEM), 'why the list is gone stands where the list was');
  }
});

test('Webflow: Publish stays locked until the list is read again, so a second press never meets the old list', async () => {
  const article = {id: 'a', version: 'v', title: 'Oats', slug: 'oats', approved: true, sent: {status: 'draft_in_webflow'}};
  let published = false, answerList;
  const ui = page((card, action) => { if (action === 'article_publish') published = true; return {articles: [article], fixes: [], configured: true}; });
  const answer = ui.context.fetch;
  ui.context.fetch = (url, request) => published && JSON.parse(request.body).action === 'articles' ? new Promise(done => { answerList = () => done(answer(url, request)); }) : answer(url, request);
  ui.CB.webflowUI.sendDialog('shop');
  await settle();
  const win = ui.context.document.body.lastElementChild, publish = byText(win, 'Publish');
  all(win).find(n => n.attrs.type === 'checkbox').checked = true;
  const pressed = publish.fire('click');
  await settle();
  assert.match(all(win).find(n => n.attrs.class === 'wf-msg').textContent, /^Published\./);
  assert.equal(publish.disabled, true);
  answerList();
  await pressed;
});

test('WordPress: a published draft is said in a message that outlives the card', async () => {
  let published = false;
  const ui = page((card, action) => { if (card !== 'wordpress') return null; if (action === 'publish') { published = true; return {url: 'https://shop.example/oats'}; }
    if (action === 'draft_status') return {status: 'draft', title: 'Oats', modified: 'm', edit_url: 'https://shop.example/edit'};
    return published ? BUSY : {configured: true, connected: true, site: {name: 'Shop', url: 'https://shop.example', matches: true}, recent: [{kind: 'draft', title: 'Oats', post_id: 1, at: ago(0), edit_url: 'https://shop.example/edit'}]}; });
  await settle();
  await ui.press('wordpress', 'Publish');
  await ui.windows[0].buttons.at(-1).onclick(() => {}, new El('button'));
  await settle();
  assert.deepEqual(ui.toasts.map(t => t[0]), ['Published. It is live at https://shop.example/oats.']);
});
