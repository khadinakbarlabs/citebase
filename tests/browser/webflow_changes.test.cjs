'use strict';
// "Send to Webflow": the look before a page change, Undo, and an article whose answer got lost.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {El, all, byText, settle, h, standInWindow} = require('./_dom.cjs');
const PLAIN_WORDS = require('./_plain_words.cjs');

const ID = 'act-' + 'a'.repeat(32), PAGE = 'https://www.example.com/pricing/';
const LOOK = {action_id: ID, page_url: PAGE, live: true, fields: [{key: 'search_title', label: 'Search title', now: 'Old', new: 'New', same: false},
  {key: 'shared_title', label: 'Title when the page is shared', now: 'Shared', new: 'New', same: false, optional: true}], notes: [], already: false, changed: '', seen: 'one'};
const FIX = {id: ID, title: 'Better title', page_url: PAGE, after_title: 'New', page_found: true, approval_revision: 1, status: 'approved'};
const ARTICLE = {id: 'a', version: 'v', title: 'Oats', slug: 'oats', approved: true, sent: null};
const NEXT = 'Saved in Webflow. Publish your site in Webflow to make it live.';
const LOST = {refusal: 409, body: {error: 'We don’t know if it arrived.', lost: true}};

function site(replies) {
  const asked = [], windows = [], toasts = [];
  const CB = {...PLAIN_WORDS, h, token: 't', hasProjectWork: true, safeUrl: u => u, day: d => d, toast: words => toasts.push(words),
    flows: {dialog: (title, body, buttons) => {
      const win = standInWindow(title, body, buttons);
      Object.defineProperty(win.foot, 'firstElementChild', {get() { return this.children[0]; }});
      (buttons || []).forEach(b => win.foot.append(h('button', {text: b.label, onclick: e => b.onclick ? b.onclick(() => win.close(), e.currentTarget) : win.close()})));
      windows.push(win); return win;
    }}};
  const context = {window: {CB}, performance: {now: () => 0}, document: {},
    fetch: async (url, request) => {
      const body = JSON.parse(request.body), list = replies[body.action];
      asked.push(body);
      const reply = (Array.isArray(list) ? list.length > 1 ? list.shift() : list[0] : list) || (body.action === 'status' ? {configured: true, connected: true, site: 'Example', undo: {}} : {fixes: [], sent: [], articles: []});
      return {ok: !reply.refusal, status: reply.refusal || 200, json: async () => reply.body || reply};
    }};
  for (const file of ['live-page', 'webflow']) runInNewContext(readFileSync(join(__dirname, '../../site/app', file + '.js'), 'utf8'), context, {filename: file + '.js'});
  const press = async (name, root) => { const b = byText(root, name); assert.ok(b, 'no button ' + name + ' in ' + root.textContent); await b.fire('click'); await settle(); };
  return {CB, asked, windows, toasts, press, last: () => windows.at(-1), sent: () => asked.map(b => b.action).filter(a => !['status', 'fixes', 'articles'].includes(a)),
    note: () => all(windows[0].body).find(n => n.attrs.class === 'wf-msg').textContent};
}

test('a fix on the to-do shows now and new, and says that the site must still be published', async () => {
  const ui = site({fix_look: LOOK, send_fix: {next: NEXT, ignored: [], left: [], action_recorded: true}});
  let refreshed = 0;
  const slot = ui.CB.webflowUI.fixButton('shop', FIX, () => { refreshed += 1; });
  await settle(); await ui.press('Send to Webflow', slot);
  assert.equal(ui.last().title, 'Change this page in Webflow?');
  assert.match(ui.last().body.textContent, /Search title.*Now.*Old.*New.*Also change.*Shared.*goes live when you publish your site there/s);
  await ui.press('Send to Webflow', ui.last().foot);
  const sent = ui.asked.find(b => b.action === 'send_fix');
  assert.deepEqual([sent.action_id, sent.seen, sent.confirm, sent.shared_title], [ID, 'one', true, undefined]);
  assert.match(ui.toasts[0], /^Saved in Webflow\. Publish your site/);
  assert.equal(refreshed, 1);
});

test('a sent fix has Undo on its to-do and in the window, and only when the old words were kept', async () => {
  const undo = {...LOOK, undo: true, fields: [{key: 'search_title', label: 'Search title', now: 'New', new: 'Old', same: false}], seen: 'u'};
  const ui = site({status: {configured: true, connected: true, site: 'Example', undo: {[ID]: {at: '2026-12-26'}}}, fixes: {fixes: [], sent: [{action_id: ID, title: 'Better title', page_url: PAGE, at: '2026-12-26'}]},
    undo_look: undo, undo: {undone: true, next: 'The old words are back in Webflow. Publish your site in Webflow to make it live.', ignored: [], action_recorded: true}});
  const done = ui.CB.webflowUI.fixButton('shop', {...FIX, status: 'done'}), other = ui.CB.webflowUI.fixButton('shop', {...FIX, id: 'act-' + 'b'.repeat(32), status: 'done'});
  await settle();
  assert.ok(byText(done, 'Undo')); assert.equal(byText(other, 'Undo'), undefined);
  ui.windows.length = 0; ui.CB.webflowUI.sendDialog('shop'); await settle();
  await ui.press('Undo', ui.windows[0].body);
  assert.match(ui.last().body.textContent, /Back to.*Old/s);
  await ui.press('Put the old words back', ui.last().foot);
  assert.match(ui.toasts[0], /^The old words are back in Webflow\. Publish your site/);
  assert.match(ui.note(), /old words are back/);
});

test('an article whose answer got lost leaves one button, and it looks', async () => {
  const ui = site({articles: [{articles: [ARTICLE]}, {articles: [{...ARTICLE, sent: {status: 'outcome_unknown'}}]}, {articles: [ARTICLE]}, {articles: [{...ARTICLE, sent: {status: 'outcome_unknown'}}]}, {articles: [{...ARTICLE, sent: {status: 'draft_in_webflow'}}]}],
    article_send: LOST, article_find: [{found: false}, {found: true, status: 'draft_in_webflow'}]});
  ui.CB.webflowUI.sendDialog('shop'); await settle();
  const win = ui.windows[0].body, send = async () => { await ui.press('Send as draft', win); await ui.press('Send as draft', ui.last().foot); };
  await send();
  assert.match(ui.note(), /We don’t know/); assert.equal(ui.last().closed, true);
  assert.equal(byText(win, 'Send as draft'), undefined);
  await ui.press('Look in Webflow', win);
  assert.match(ui.note(), /not in Webflow\. You can send it again/);
  await send(); await ui.press('Look in Webflow', win);
  assert.match(ui.note(), /It arrived/); assert.ok(byText(win, 'Publish'));
});

test('publishing whose answer got lost is looked up too', async () => {
  const draft = {...ARTICLE, sent: {status: 'draft_in_webflow'}}, unknown = {...ARTICLE, sent: {status: 'publish_unknown'}};
  const ui = site({articles: [{articles: [draft]}, {articles: [unknown]}, {articles: [draft]}, {articles: [unknown]}, {articles: [{...ARTICLE, sent: {status: 'published'}}]}],
    article_publish: LOST, article_find: [{found: true, status: 'draft_in_webflow'}, {found: true, status: 'published'}]});
  ui.CB.webflowUI.sendDialog('shop'); await settle();
  const win = ui.windows[0].body, publish = async () => { all(win).find(n => n.attrs.type === 'checkbox').checked = true; await ui.press('Publish', win); };
  await publish();
  assert.match(ui.note(), /We don’t know/); assert.equal(byText(win, 'Publish'), undefined);
  await ui.press('Look in Webflow', win);
  assert.match(ui.note(), /not live yet/);
  await publish(); await ui.press('Look in Webflow', win);
  assert.match(ui.note(), /live on your website/);
});
