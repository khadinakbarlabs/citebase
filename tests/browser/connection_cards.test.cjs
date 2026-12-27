'use strict';
// The whole Connections page with the real cards. Its servers are stand-ins that stop answering at the wrong moment: a press
// that got no answer must be answered on its own card, and what did work must not be called a failure.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {El, all, byText, settle, h, clear, standInWindow} = require('./_dom.cjs');
const PLAIN_WORDS = require('./_plain_words.cjs');
const retry = require('./_retry.cjs');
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
    flows: {dialog: (title, body, buttons) => { const win = standInWindow(title, body, buttons); win.foot.appendChild(h('button', {})); windows.push(win); return win; }}};
  retry.real(CB);
  const context = {window: {CB}, location, URL, URLSearchParams, Date, performance: {now: () => -1e6}, setTimeout, document: {body: new El('body')},
    sessionStorage: {getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k)},
    fetch: async (url, request) => {
      const body = JSON.parse(request.body), card = body.service || url.split('/')[2];
      asked.push([card, body.action]);
      const answer = answers(card, body.action, body) || {configured: true, connected: false};
      const [status, reply] = Array.isArray(answer) ? answer : [200, answer];
      return {ok: status < 400, status, json: async () => reply};
    }};
  for (const file of ['connect-steps', 'live-page', 'google', 'google-docs', 'sheets', 'outlook', 'bing', 'github', 'slack', 'webflow', 'wordpress', 'replies', 'connections']) {
    runInNewContext(readFileSync(join(__dirname, '../../site/app', file + '.js'), 'utf8'), context, {filename: file + '.js'});
  }
  CB.connectSteps.confirmDisconnect = (app, run) => disconnects.push(run);
  if (before) before(CB);
  const body = new El('div'), draw = () => CB.connectionsUI.render(body, {}, 'shop', () => { clear(body); draw(); });
  draw();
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

test('"Try again" on a card is answered on that card again while Apify still does not answer', async () => {
  let down = false;
  const ui = page((card, action) => (down || action === 'connect') && BUSY);
  await settle();
  await ui.press('docs', 'Connect Google Docs');
  down = true;
  for (let press = 0; press < 3; press++) {
    await ui.press('docs', 'Try again');
    assert.ok(ui.words('docs').includes(STORE_PROBLEM), 'after press ' + (press + 1) + ': ' + ui.words('docs'));
  }
  assert.doesNotMatch(ui.words('gmail'), /could not open/, 'the other cards leave it to the line at the top');
  // The button at the top asks for all of them, so the answer is at the top alone.
  const top = () => byText(all(ui.body).find(n => n.classList.contains('read-failed')), 'Try again');
  await top().fire('click');
  await settle();
  assert.doesNotMatch(ui.words('docs'), /could not open/);
  down = false;
  await top().fire('click');
  await settle();
  assert.deepEqual(ui.buttons('docs'), ['Connect Google Docs']);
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
  const READY = {gmail: {}, docs: {}, sheets: {}, outlook: {}, github: {repo: 'shop/site'}, webflow: {site: 'Shop'}, wordpress: {site: {name: 'Shop', url: 'https://shop.example', matches: true}}};
  const ui = page((card, action) => action === 'connect' ? {url: 'https://sign-in.example/' + card} : READY[card] && {configured: true, connected: true, ...READY[card]});
  await settle();
  for (const [key, name] of [['gmail', 'Reconnect Gmail'], ['docs', 'Reconnect Google Docs'], ['sheets', 'Reconnect Google Sheets'], ['outlook', 'Reconnect Outlook'],
    ['github', 'Reconnect GitHub'], ['webflow', 'Reconnect Webflow']]) {
    await ui.press(key, name);
    assert.equal(ui.went.pop(), 'https://sign-in.example/' + key);
  }
  // WordPress starts from the address of the site, so its button opens that window.
  await ui.press('wordpress', 'Reconnect WordPress');
  assert.equal(ui.windows.length, 1);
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

test('what a press did stays said when only the check after it gets no answer', async () => {
  const START = {slack: {channel: '#seo'}, wordpress: {website: 'https://shop.example', site: {name: 'Shop', url: 'https://shop.example', matches: true}, recent: []},
    gsc: {property: 'p', last_import: {observed_at: ago(0), start_date: ago(30), end_date: ago(3), count: 41}}, bing: {site: 'p', last_import: {observed_at: ago(0), start_date: ago(30), end_date: ago(3), count: 41}}};
  const DONE = {test: {channel: '#seo'}, draft: {id: 1}, sync: {measure: 'Clicks', startDate: ago(30), endDate: ago(3), count: 7, saved: true},
    disconnect: {disconnected: true, note: 'To finish, open your WordPress admin and revoke "Citebase".'}};
  for (const [key, press, said] of [
    ['slack', ui => ui.press('slack', 'Send test message'), 'Test message sent to #seo.'],
    ['slack', async ui => { await ui.press('slack', 'Disconnect'); await ui.disconnects.pop()(); }, 'To remove the app from Slack too'],
    ['wordpress', async ui => { await ui.press('wordpress', 'New WordPress draft'); await ui.windows[0].buttons.at(-1).onclick(() => {}, new El('button')); }, 'Sent as a draft. Review it in WordPress, then publish.'],
    ['wordpress', async ui => { await ui.press('wordpress', 'Disconnect'); await ui.disconnects.pop()(); }, 'revoke "Citebase"'],
    ['gsc', ui => ui.press('gsc', 'Import 28 days'), '7 rows imported.'],
    ['bing', ui => ui.press('bing', 'Import 28 days'), 'Imported 7 searches from Bing']]) {
    for (const after of ['answered', 'not answered']) {
      let done = false;
      const ui = page((card, action) => { if (card !== key) return null; if (DONE[action]) { done = true; return DONE[action]; }
        return done && after === 'not answered' ? BUSY : {configured: true, connected: !(done && said.includes('revoke') || said.includes('remove') && done), ...START[key]}; });
      await settle();
      await press(ui);
      await settle();
      const told = ui.toasts.map(t => t[0]).concat(ui.words(key)).filter(words => words.includes(said));
      assert.equal(told.length, 1, key + ', the check ' + after + ': "' + said + '" is said ' + told.length + ' times. ' + ui.words(key));
    }
  }
});

test('the Bing part of the Google page gives the reason and a way to try again', async () => {
  let down = false;
  const ui = page((card, action) => card === 'bing' && (down || action === 'connect') && BUSY);
  await settle();
  const part = async () => { const box = ui.CB.bingUI.searchSection('shop'); await settle(); return box; };
  const pressed = await part();
  await byText(pressed, 'Connect Bing').fire('click');
  await settle();
  down = true;
  for (const box of [pressed, await part()]) {
    assert.ok(box.textContent.includes(STORE_PROBLEM), box.textContent);
    assert.ok(byText(box, 'Try again'));
  }
  down = false;
  await byText(pressed, 'Try again').fire('click');
  await settle();
  assert.ok(byText(pressed, 'Connect Bing'));
});

test('a Google sign-in started outside Connections comes back to the card that finishes it', async () => {
  const back = [];
  const ui = page((card, action, body) => { if (action === 'connect') { back.push(body.return_to); return {url: 'https://sign-in.example/' + card}; } });
  await settle();
  // The Traffic page and the setup draw the panel with both reports.
  const panel = ui.CB.googleUI.panel('shop');
  await settle();
  await byText(panel, 'Connect Search Console').fire('click');
  await byText(panel, 'Connect Google Analytics 4').fire('click');
  assert.deepEqual(back, ['connections', 'connections']);
  // The empty Google page keeps its panel open, so it can finish there.
  Object.assign(ui.CB, {lineChart: () => new El('svg'), work: async () => ({first_party: {}}), bingUI: null});
  for (const file of ['search-data.js', 'search.js']) runInNewContext(readFileSync(join(__dirname, '../../site/app', file), 'utf8'), ui.context);
  const body = new El('div');
  await ui.CB.searchUI.render(body, {}, 'shop');
  await settle();
  await byText(body, 'Connect Search Console').fire('click');
  assert.equal(back.pop(), 'search');
  // With a report on the page, the panel is folded away under it and would come back closed.
  ui.CB.work = async () => ({first_party: {gsc: {provenance: 'google_sync', clicks: 12, impressions: 340, rows: [], daily: []}}});
  const full = new El('div');
  await ui.CB.searchUI.render(full, {}, 'shop');
  await settle();
  const fold = all(full).find(n => n.tag === 'details' && n.textContent.includes('Search Console connection'));
  fold.open = true;
  await fold.fire('toggle');
  await settle();
  await byText(fold, 'Connect Search Console').fire('click');
  assert.equal(back.pop(), 'connections');
});

test('both ways to send an email pass on that the sign-in ended', async () => {
  const ui = page((card, action) => action === 'send' && [409, {error: 'The sign-in ended.', expired: true}]);
  for (const mail of [ui.CB.googleUI.gmail, ui.CB.outlookUI]) await assert.rejects(mail.send('shop', {}), e => e.expired === true);
});

test('"Use another account" that gets no answer says so in the chooser', async () => {
  const ui = page((card, action) => { if (card !== 'gsc') return null; if (action === 'connect') return BUSY;
    return action === 'properties' ? {website: 'shop.example', choices: [], rest: [{label: 'https://other.example/', why: 'other'}]} : {configured: true, connected: true}; });
  await settle();
  await ui.press('gsc', 'Choose property');
  const win = ui.windows[0];
  await byText(win.body, 'Use another account').fire('click');
  await settle();
  assert.ok(!win.closed, 'the window stays');
  assert.ok(win.body.textContent.includes(STORE_PROBLEM), win.body.textContent);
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

test('"Publish as pull request" says why when it cannot open, and never jumps to another page', async () => {
  let answer = BUSY;
  const ui = page((card, action) => card === 'github' && answer), slot = ui.CB.githubUI.publishButton('shop'), button = byText(slot, 'Publish as pull request');
  ui.context.location.hash = '#/p/shop/fixes';
  await button.fire('click');
  assert.deepEqual([ui.toasts, ui.context.location.hash], [[[STORE_PROBLEM, true]], '#/p/shop/fixes']);
  for (answer of [{configured: true, connected: false}, {configured: false, error: 'Not switched on.'}]) {
    await button.fire('click');
    assert.equal(ui.context.location.hash, '#/p/shop/fixes');
    assert.match(slot.textContent, answer.configured ? /Connect GitHub first/ : /not switched on/);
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
    const win = ui.windows.at(-1).body;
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
  const win = ui.windows.at(-1).body, publish = byText(win, 'Publish');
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

test('Try again on a card is answered on that card while Apify stays busy, and only until there is an answer', async () => {
  let busy = false;
  const ui = page((card, action) => busy && BUSY), bodies = [ui.body];
  await settle();
  const again = () => { bodies.push(new El('div')); ui.CB.connectionsUI.render(bodies.at(-1), {}, 'shop', again); };
  again();
  await settle();
  const card = key => all(bodies.at(-1)).find(n => n.attrs['data-connection'] === key), button = name => all(card('docs')).find(n => n.tag === 'button' && n.textContent === name);
  busy = true;
  await button('Connect Google Docs').fire('click');
  for (let press = 0; press < 2; press++) {
    await button('Try again').fire('click');
    await settle();
    assert.ok(card('docs').textContent.includes(STORE_PROBLEM), 'press ' + (press + 1) + ': ' + card('docs').textContent);
    assert.ok(!card('sheets').textContent.includes(STORE_PROBLEM), 'the other cards leave it to the line at the top');
  }
  busy = false;
  await button('Try again').fire('click');
  await settle();
  busy = true;
  again();
  await settle();
  assert.ok(!card('docs').textContent.includes(STORE_PROBLEM), 'a later visit says it once, at the top');
});

test('"Use another account" that cannot start says why in the chooser, which stays open', async () => {
  const ui = page((card, action) => card === 'gsc' && (action === 'connect' ? BUSY : action === 'properties'
    ? {choices: [{id: 'a', label: 'a'}, {id: 'b', label: 'b'}], website: 'shop.example'} : {configured: true, connected: true, property: null}));
  await settle();
  await ui.press('gsc', 'Choose property');
  await settle();
  const win = ui.windows.at(-1);
  await byText(win.body, 'Use another account').fire('click');
  await settle();
  assert.ok(win.body.textContent.includes(STORE_PROBLEM), win.body.textContent);
  assert.ok(!win.closed);
});
