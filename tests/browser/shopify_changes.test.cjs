'use strict';
// "Send to Shopify" on the Connections card: the look before a change, Undo, and an article whose answer got lost.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {El, all, byText, settle, h, standInWindow} = require('./_dom.cjs');
const PLAIN_WORDS = require('./_plain_words.cjs');

Object.defineProperty(El.prototype, 'isConnected', {value: true, configurable: true});
El.prototype.querySelector = function (what) { return all(this).slice(1).find(n => what[0] === '.' ? (n.attrs.class || '').split(' ').includes(what.slice(1)) : n.tag === what) || null; };
El.prototype.replaceWith = function (node) { const parent = this.parentNode; parent.insertBefore(node, this); parent.removeChild(this); };
El.prototype.reset = function () { this.wasReset = true; };
const ID = 'act-' + 'a'.repeat(32);
const LOOK = {action_id: ID, page_url: 'https://shop.example/products/kit', live: true, fields: [{key: 'search_title', label: 'Search title', now: 'Old', new: 'New', same: false}], notes: [], already: false, changed: '', seen: 'one'};
const ITEMS = {shop: 'acme-payroll.myshopify.com', fixes: [], other_fixes: 0, articles: [], sent: [], blogs: [{id: 'gid://shopify/Blog/7', title: 'News'}]};
const no = (status, body) => ({refusal: status, body});

async function card(replies) {
  const asked = [], windows = [], toasts = [];
  const CB = {...PLAIN_WORDS, h, sessionId: () => 1, token: 't', safeUrl: u => u, day: d => d, toast: words => toasts.push(words), connectSteps: {},
    flows: {dialog: (title, body, buttons) => {
      const win = standInWindow(title, body, buttons);
      Object.defineProperty(win.foot, 'firstElementChild', {get() { return this.children[0]; }});
      buttons.forEach(b => win.foot.append(h('button', {text: b.label, onclick: e => b.onclick ? b.onclick(() => win.close(), e.currentTarget) : win.close()})));
      windows.push(win); return win;
    }}};
  const context = {window: {CB}, performance: {now: () => 0}, location: {}, document: {getElementById: () => null},
    fetch: async (url, request) => {
      const body = JSON.parse(request.body), list = replies[body.action];
      asked.push(body);
      const reply = body.action === 'status' ? {configured: true, connected: true, shop: ITEMS.shop} : Array.isArray(list) ? list.length > 1 ? list.shift() : list[0] : list || {};
      return {ok: !reply.refusal, status: reply.refusal || 200, json: async () => reply.body || reply};
    }};
  for (const file of ['live-page', 'shopify']) runInNewContext(readFileSync(join(__dirname, '../../site/app', file + '.js'), 'utf8'), context, {filename: file + '.js'});
  const slot = h('div');
  CB.shopifyUI.mount({slot, set() {}}, 'shop');
  await settle();
  const press = async (name, root) => { const b = byText(root || slot, name); assert.ok(b, 'no button ' + name + ' in ' + (root || slot).textContent); await b.fire('click'); await settle(); };
  await press('Send to Shopify');
  return {slot, asked, windows, toasts, press, note: () => all(slot).find(n => n.attrs.class === 'shp-note').textContent, last: () => windows.at(-1), actions: () => asked.map(b => b.action)};
}
async function writeArticle(ui) {
  all(ui.slot).find(n => n.attrs.name === 'title').value = 'Payroll for cafés';
  all(ui.slot).find(n => n.attrs.name === 'body').value = 'Text';
  const form = all(ui.slot).find(n => (n.attrs.class || '').includes('shp-article'));
  const submit = async () => { await form.fire('submit'); await settle(); };
  return {form, submit, label: () => all(form).find(n => n.attrs.type === 'submit').textContent};
}

test('a fix opens the window with now and new, and the list is read again after it', async () => {
  const fix = {id: ID, revision: 3, title: 'T', kind: 'product', handle: 'kit', after_title: 'New', after_description: ''};
  const ui = await card({items: [{...ITEMS, fixes: [fix]}, {...ITEMS, sent: [{action_id: ID, title: 'T', kind: 'product', handle: 'kit', at: '2026-12-26'}]}], fix_look: LOOK, send_fix: {ignored: [], left: [], action_recorded: true}, undo_look: {...LOOK, undo: true, seen: 'u'}});
  await ui.press('Send this fix');
  assert.equal(ui.last().title, 'Change this page in Shopify?');
  assert.match(ui.last().body.textContent, /Search title.*Now.*Old.*New/s);
  assert.doesNotMatch(ui.last().body.textContent, /description/i, 'only what changes is named');
  await ui.press('Send to Shopify', ui.last().foot);
  const sent = ui.asked.find(b => b.action === 'send_fix');
  assert.deepEqual([sent.action_id, sent.seen, sent.confirm], [ID, 'one', true]);
  assert.equal(byText(ui.slot, 'Send this fix'), undefined, 'it is not offered twice');
  await ui.press('Undo');
  assert.equal(ui.last().title, 'Put the old words back?');
});

test('the very same article again asks first and links the first one', async () => {
  const first = {article: 'gid://shopify/Article/100', title: 'Payroll for cafés', blog: 'News', url: 'https://acme-payroll.myshopify.com/admin/articles/100', duplicate: true, found: true};
  const ui = await card({items: ITEMS, article_draft: [first, {created: true, blog: 'News', activity_saved: true}]}), form = await writeArticle(ui);
  await form.submit();
  assert.equal(ui.last().title, 'This article is already in Shopify');
  assert.equal(all(ui.last().body).find(n => n.tag === 'a').attrs.href, first.url);
  await ui.press('Send a second copy', ui.last().foot);
  assert.equal(ui.asked.at(-1).again, true);
  assert.match(ui.note(), /Hidden draft created in News/);
});

test('an article whose answer got lost: one button looks for that very article', async () => {
  const lost = no(409, {error: 'We don’t know if it arrived.', lost: true});
  const ui = await card({items: ITEMS, article_draft: lost, article_find: [{found: false}, {found: true, blog: 'News', activity_saved: true}]}), form = await writeArticle(ui);
  await form.submit();
  assert.match(ui.note(), /We don’t know/); assert.equal(form.label(), 'Look in Shopify');
  all(ui.slot).find(n => n.attrs.name === 'title').value = 'Changed meanwhile';
  await form.submit();
  assert.equal(ui.asked.at(-1).title, 'Payroll for cafés');
  assert.match(ui.note(), /not in Shopify\. You can send it again/); assert.equal(form.label(), 'Create hidden draft');
  await form.submit(); await form.submit();
  assert.match(ui.note(), /It arrived\. Hidden draft created in News/); assert.equal(form.form.wasReset, true);
});

test('publishing whose answer got lost is looked up, and only finished when it is live', async () => {
  const article = {id: ID, revision: 1, title: 'Payroll for cafés', approved: true}, lost = no(409, {error: 'We don’t know if it arrived.', lost: true});
  const ui = await card({items: {...ITEMS, articles: [article]}, article_publish: [lost, {published: true}], article_status: {published: true}});
  await ui.press('Publish article'); await ui.press('Yes, publish article');
  assert.match(ui.note(), /We don’t know/); assert.equal(byText(ui.slot, 'Yes, publish article'), undefined);
  await ui.press('Look in Shopify');
  assert.deepEqual(ui.actions().slice(-2), ['article_status', 'article_publish']);
  assert.ok(byText(ui.slot, 'Published.'));
});
