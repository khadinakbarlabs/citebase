'use strict';
// The window before a change to a live page: what the page says now next to the new words, and what happens when the page
// moved on, the answer got lost, or there is nothing to send. WordPress is the app here; the others use the same window.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {El, all, byText, settle, h, standInWindow} = require('./_dom.cjs');
const PLAIN_WORDS = require('./_plain_words.cjs');

const ID = 'act-' + 'a'.repeat(32), PAGE = 'https://example.com/pricing';
const FIELDS = [{key: 'search_title', label: 'Search title', now: 'Old', new: 'New title', same: false},
  {key: 'headline', label: 'Headline visitors see', now: 'Our prices', new: 'New title', same: false, optional: true}];
const LOOK = {action_id: ID, page_url: PAGE, live: true, fields: FIELDS, notes: [], already: false, changed: '', seen: 'one'};
const item = {id: ID, status: 'approved', page_url: PAGE, after_title: 'New title'};
const no = (status, body) => ({refusal: status, body});

// answers(body) gives the reply of /api/wordpress/, or no(status, body).
function page(answers) {
  const asked = [], toasts = [], windows = [], clock = {now: 0};
  const CB = {...PLAIN_WORDS, h, hasProjectWork: true, sessionId: () => 1, token: 't', day: d => d, host: u => u, safeUrl: u => u,
    toast: (words, how) => toasts.push([words, how && how.tone]),
    flows: {dialog: (title, body, buttons) => {
      const win = standInWindow(title, body, buttons);
      Object.defineProperty(win.foot, 'firstElementChild', {get() { return this.children[0]; }});
      buttons.forEach(b => win.foot.append(h('button', {text: b.label, onclick: e => b.onclick ? b.onclick(() => win.close(), e.currentTarget) : win.close()})));
      windows.push(win);
      return win;
    }}};
  const context = {window: {CB}, performance: {now: () => clock.now}, location: {}, document: {},
    fetch: async (url, request) => {
      const body = JSON.parse(request.body);
      const reply = body.action === 'status' && !answers.status ? {configured: true, connected: true, site: {matches: true}, undo: answers.undo || {}} : answers.reply(body);
      asked.push(body);
      return {ok: !reply.refusal, status: reply.refusal || 200, json: async () => reply.body || reply};
    }};
  for (const file of ['live-page', 'wordpress']) runInNewContext(readFileSync(join(__dirname, '../../site/app', file + '.js'), 'utf8'), context, {filename: file + '.js'});
  const last = () => windows.at(-1), main = () => last().foot.lastElementChild;
  return {CB, asked, toasts, windows, last, main, press: async () => { await main().fire('click'); await settle(); }, words: () => last().body.textContent,
    changes: () => asked.filter(b => ['fix', 'undo'].includes(b.action))};
}
async function opened(answers, what = item, name = 'Send to WordPress') {
  const ui = page(answers);
  let refreshed = 0;
  const slot = ui.CB.wordpressUI.fixButton('shop', what, () => { refreshed++; });
  await settle();
  const button = byText(slot, name);
  assert.ok(button, 'no button ' + name + ' in ' + slot.textContent);
  await button.fire('click');
  await settle();
  return {...ui, slot, refreshed: () => refreshed};
}

test('the window shows what is on the page now next to the new words, and sends only the search words', async () => {
  const ui = await opened({reply: b => b.action === 'fix_look' ? LOOK : {ignored: [], left: [], action_recorded: true}});
  assert.equal(ui.last().title, 'Change this page in WordPress?');
  assert.match(ui.words(), /Search title.*Now.*Old.*New.*New title/s);
  assert.match(ui.words(), /Also change.*Headline visitors see.*Our prices/s);
  assert.equal(ui.changes().length, 0, 'opening the window changes nothing');
  await ui.press();
  assert.deepEqual(ui.changes(), [{action: 'fix', project: 'shop', action_id: ID, seen: 'one', confirm: true}]);
  assert.equal(ui.last().closed, true);
  assert.match(ui.toasts[0][0], /^Sent to WordPress\..*to-do is done/);
  assert.equal(ui.refreshed(), 1);
});

test('the headline goes along only when its box is ticked', async () => {
  const ui = await opened({reply: b => b.action === 'fix_look' ? LOOK : {ignored: [], left: [], action_recorded: true}});
  const box = all(ui.last().body).find(n => n.attrs.type === 'checkbox');
  assert.equal(box.checked, false);
  box.checked = true;
  await box.fire('change');
  await ui.press();
  assert.equal(ui.changes()[0].headline, true);
});

test('words that changed since the approval, and a page that is not live, are said', async () => {
  const ui = await opened({reply: () => ({...LOOK, live: false, changed: 'The title changed since you approved this fix.', notes: ['A note.'], fields: [{...FIELDS[0], now: ''}]})});
  assert.match(ui.words(), /The title changed since you approved this fix\./);
  assert.match(ui.words(), /Now.*Nothing/s);
  assert.match(ui.words(), /A note\./);
  assert.match(ui.words(), /not live/);
});

test('a page that moved on while the window was open is shown again, and the next press sends what was seen last', async () => {
  let sends = 0;
  const fresh = {...LOOK, seen: 'two', fields: [{...FIELDS[0], now: 'Typed today'}]};
  const ui = await opened({reply: b => b.action === 'fix_look' ? LOOK : ++sends === 1 ? no(409, {error: 'This page changed since you opened this window. Nothing was sent.', look: fresh}) : {ignored: [], left: [], action_recorded: true}});
  await ui.press();
  assert.match(ui.words(), /Typed today/);
  assert.match(ui.words(), /Nothing was sent/);
  assert.equal(ui.last().closed, undefined);
  await ui.press();
  assert.deepEqual(ui.changes().map(b => b.seen), ['one', 'two']);
});

test('new words that are there already: nothing to send, and one press marks the to-do done', async () => {
  const ui = await opened({reply: b => b.action === 'fix_look' ? {...LOOK, already: true, fields: [{...FIELDS[0], now: 'New title', same: true}]} : {already: true, ignored: [], left: [], action_recorded: true}});
  assert.match(ui.words(), /Nothing to send/);
  assert.equal(ui.main().textContent, 'Mark as done');
  await ui.press();
  assert.equal(ui.toasts[0][0], 'Marked as done.');
});

test('a site without search fields: the button marks done until a box is ticked, then it sends', async () => {
  const ui = await opened({reply: b => b.action === 'fix_look' ? {...LOOK, fields: [FIELDS[1]]} : {ignored: [], left: [], action_recorded: true}});
  assert.equal(ui.main().textContent, 'Mark as done');
  assert.match(ui.words(), /changed it by hand/);
  const box = all(ui.last().body).find(n => n.attrs.type === 'checkbox');
  box.checked = true;
  await box.fire('change');
  assert.equal(ui.main().textContent, 'Send to WordPress');
  box.checked = false;
  await box.fire('change');
  await ui.press();
  assert.equal(ui.changes()[0].done, true);
});

test('a lost answer says we do not know, with one button that looks', async () => {
  let looks = 0;
  const ui = await opened({reply: b => b.action === 'fix' ? no(409, {error: 'We don’t know if it arrived. WordPress stopped answering while Citebase was sending.', lost: true})
    : ++looks === 1 ? LOOK : {...LOOK, already: true, arrived: true, fields: [{...FIELDS[0], same: true}]}});
  await ui.press();
  assert.match(ui.words(), /We don’t know if it arrived/);
  assert.equal(ui.main().textContent, 'Look at the page');
  await ui.press();
  assert.equal(ui.changes().length, 1, 'looking sends nothing');
  assert.match(ui.words(), /It arrived/);
  assert.equal(ui.main().textContent, 'Mark as done');
});

test('a lost answer that did not arrive can be sent again', async () => {
  const ui = await opened({reply: b => b.action === 'fix' ? no(409, {error: 'We don’t know if it arrived.', lost: true}) : LOOK});
  await ui.press(); await ui.press();
  assert.match(ui.words(), /It did not arrive\. You can send it again\./);
  assert.equal(ui.main().textContent, 'Send to WordPress');
});

test('a look that fails says why, with a way to look again', async () => {
  let down = true;
  const ui = await opened({reply: () => down ? no(503, {error: 'WordPress is not answering. Nothing was changed. Try again in a minute.'}) : LOOK});
  assert.match(ui.words(), /WordPress is not answering/);
  assert.equal(ui.main().textContent, 'Try again');
  down = false;
  await ui.press();
  assert.equal(ui.main().textContent, 'Send to WordPress');
  assert.equal(ui.changes().length, 0);
  assert.doesNotMatch(ui.words(), /not answering/);
});

test('a field the site ignored, or one left to do by hand, is said in a window that stays', async () => {
  const ui = await opened({reply: b => b.action === 'fix_look' ? LOOK : {ignored: ['Search title'], left: ['description'], action_recorded: false}});
  await ui.press();
  assert.equal(ui.windows.length, 2);
  assert.match(ui.words(), /WordPress kept its own words for: Search title/);
  assert.match(ui.words(), /description is not on the page yet/);
  assert.equal(ui.toasts.length, 0);
});

test('Undo stands on a sent to-do only, and puts the old words back after its own look', async () => {
  const done = {...item, status: 'done'};
  const none = page({reply: () => ({})}), slot = none.CB.wordpressUI.fixButton('shop', done, () => {});
  await settle();
  assert.equal(slot.textContent, '', 'sent before this release: no Undo');
  const undo = {action_id: ID, page_url: PAGE, undo: true, live: true, fields: [{key: 'search_title', label: 'Search title', now: 'Typed by hand', new: 'Old', same: false}],
    already: false, changed: 'This page was changed after Citebase wrote to it. Undo replaces the words it has now.', seen: 'u'};
  const ui = await opened({undo: {[ID]: {at: 'x'}}, reply: b => b.action === 'undo_look' ? undo : {undone: true, ignored: [], action_recorded: true}}, done, 'Undo');
  assert.equal(byText(ui.slot, 'Send to WordPress'), undefined);
  assert.equal(ui.last().title, 'Put the old words back?');
  assert.match(ui.words(), /changed after Citebase wrote to it/);
  assert.match(ui.words(), /Typed by hand.*Old/s);
  assert.equal(ui.main().textContent, 'Put the old words back');
  await ui.press();
  assert.deepEqual(ui.changes(), [{action: 'undo', project: 'shop', action_id: ID, seen: 'u', confirm: true}]);
  assert.match(ui.toasts[0][0], /old words are back.*to-do is open again/i);
});

test('a click in the first moment after the words are drawn is the second half of a double-click', async () => {
  const {CB} = page({reply: () => LOOK});
  assert.equal(CB.livePage.tooSoon(1000, 1150), true);
  assert.equal(CB.livePage.tooSoon(1000, 1000 + CB.livePage.SETTLE_MS), false);
  assert.equal(CB.livePage.tooSoon(1000, 990), true, 'a click made before the window was drawn');
});

/* ---------- WordPress drafts ---------- */
const fill = win => { const inputs = all(win.body).filter(n => ['input', 'textarea'].includes(n.tag)); inputs[0].value = 'Payroll guide'; inputs[2].value = '<p>Hi</p>'; };
async function draft(replies) {
  const ui = page({reply: b => { const next = (replies[b.action] || []).shift(); return next || {}; }});
  const got = [];
  ui.CB.wordpressUI.draftForm('shop', 'example.com', sent => got.push(sent));
  fill(ui.last());
  return {...ui, got};
}
const FIRST = {kind: 'draft', post_id: 41, title: 'Payroll guide', edit_url: 'https://example.com/wp-admin/post.php?post=41&action=edit'};

test('the very same draft again asks first and links the first one', async () => {
  const ui = await draft({draft: [{...FIRST, duplicate: true, found: true}, {...FIRST, post_id: 42}]});
  await ui.press();
  assert.equal(ui.windows.length, 2);
  assert.equal(ui.last().title, 'This draft is already in WordPress');
  assert.equal(all(ui.last().body).find(n => n.tag === 'a').attrs.href, FIRST.edit_url);
  assert.equal(ui.got.length, 0);
  await ui.press();
  assert.equal(ui.asked.at(-1).again, true);
  assert.equal(ui.got[0].post_id, 42);
});

test('a draft whose answer got lost: one button looks for that very draft, and says what it found', async () => {
  const lost = no(409, {error: 'We don’t know if it arrived.', lost: true});
  const ui = await draft({draft: [lost, lost], draft_find: [{found: false}, {...FIRST, found: true}]});
  await ui.press();
  assert.equal(ui.main().textContent, 'Look in WordPress');
  all(ui.last().body).find(n => n.tag === 'input').value = 'Changed meanwhile';
  await ui.press();
  assert.equal(ui.asked.at(-1).draft.title, 'Payroll guide', 'it looks for what was sent');
  assert.match(ui.words(), /It is not in WordPress\. You can send it again\./);
  assert.equal(ui.main().textContent, 'Send as draft');
  await ui.press(); await ui.press();
  assert.equal(ui.got[0].post_id, 41);
  assert.equal(ui.last().closed, true);
});

test('while it only reads the page the window can be closed, and a late answer does nothing', async () => {
  const ui = page({reply: () => LOOK}), slot = ui.CB.wordpressUI.fixButton('shop', item, () => {});
  await settle();
  const {dialog} = ui.CB.flows, held = [];
  ui.CB.flows.dialog = (...args) => { const win = dialog(...args), hold = win.hold; win.hold = (btn, word, work) => { held.push(word); return hold(btn, word, work); }; return win; };
  let answer;
  const server = () => new Promise(resolve => { answer = resolve; });
  ui.CB.livePage.fixWindow('WordPress', server, ID, () => {});
  assert.deepEqual([held, ui.main().textContent, ui.main().disabled], [[], 'Looking…', true], 'nothing is being saved, so nothing holds the window');
  ui.last().close(); ui.last().el.isConnected = false;
  answer(LOOK); await settle();
  assert.doesNotMatch(ui.words(), /Old/);
  assert.ok(slot);
});
