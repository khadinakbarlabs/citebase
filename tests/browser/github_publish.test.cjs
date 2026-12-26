'use strict';
// "Publish as pull request": why it cannot open is said in place, waiting fixes are linked, and a lost answer is looked up.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {El, all, byText, settle, h, clear, standInWindow} = require('./_dom.cjs');
const PLAIN_WORDS = require('./_plain_words.cjs');

const URL9 = 'https://github.com/acme/site/pull/9';
const PLAN = {plan: 'p1', repo: 'acme/site', branch: 'main', files: [{path: 'a.html', change: 'update', kind: 'fix'}], skipped: [], errors: [], waiting: [],
  applied: [{action_id: 'a1', title: 'Fix 1', page_url: 'https://example.com/', field: 'title', before: 'Old', after: 'New'}]};
const WAITS = [{action_id: 'a1', title: 'Fix 1', number: 9, url: URL9}];
const LOST = {refusal: 409, body: {error: 'We don’t know if it arrived.', lost: true}};

function site(replies) {
  const asked = [], windows = [], location = {hash: '#/p/shop/home/todo'};
  const CB = {...PLAIN_WORDS, h, clear, token: 't', hasProjectWork: true, safeUrl: u => u, day: d => d, toast() {}, nav: {href: (slug, tab) => '#/p/' + slug + '/' + tab},
    connectSteps: {indicator: () => new El('p')},
    flows: {dialog: (title, body, buttons) => { const win = standInWindow(title, body, buttons); windows.push(win); return win; }}};
  runInNewContext(readFileSync(join(__dirname, '../../site/app/github.js'), 'utf8'), {window: {CB}, location, fetch: async (url, request) => {
    const body = JSON.parse(request.body), list = replies[body.action], reply = Array.isArray(list) ? list.length > 1 ? list.shift() : list[0] : list;
    asked.push(body.action);
    return {ok: !reply.refusal, status: reply.refusal || 200, json: async () => reply.body || reply};
  }});
  const press = async (name, root) => { const b = byText(root, name); assert.ok(b, 'no button ' + name + ' in ' + root.textContent); await b.fire('click'); await settle(); };
  return {CB, asked, windows, location, press, last: () => windows.at(-1), said: () => windows.at(-1).body.textContent};
}
async function opened(replies) {
  const ui = site(replies);
  ui.CB.githubUI.publish('shop'); await settle();
  const agree = async () => { const box = all(ui.last().body).find(n => n.attrs.type === 'checkbox'); box.checked = true; await box.fire('change'); await ui.press('Open pull request', ui.last().foot); };
  return {...ui, agree};
}

test('without GitHub or a repository the button says why in place, with a link, and never jumps', async () => {
  for (const [state, words, link] of [[{configured: true, connected: false}, /^Connect GitHub first\./, true], [{configured: true, connected: true, repo: null}, /^Choose your repository first\./, true],
    [{configured: false}, /not switched on/, false]]) {
    const ui = site({status: state}), slot = ui.CB.githubUI.publishButton('shop');
    await ui.press('Publish as pull request', slot);
    const note = all(slot).find(n => n.attrs.role === 'status');
    assert.match(note.textContent, words);
    assert.equal(all(note).find(n => n.tag === 'a')?.attrs.href, link ? '#/p/shop/connections' : undefined);
    assert.deepEqual([ui.location.hash, ui.windows.length], ['#/p/shop/home/todo', 0]);
  }
});

test('fixes that wait in an open pull request are named with its link', async () => {
  let ui = await opened({preview: {...PLAN, waiting: [{...WAITS[0], title: 'Fix 2'}]}});
  assert.match(ui.said(), /Already waiting on GitHub.*Fix 2.*#9/s);
  assert.equal(all(ui.last().body).find(n => n.tag === 'a').attrs.href, URL9);
  assert.ok(byText(ui.last().foot, 'Open pull request'));
  ui = await opened({preview: {...PLAN, files: [], applied: [], waiting: WAITS}});
  assert.match(ui.said(), /Every approved fix is in an open pull request already\./);
  assert.doesNotMatch(ui.said(), /Approve a title/); assert.equal(byText(ui.last().foot, 'Open pull request'), undefined);
});

test('a lost answer leaves one button, and it looks', async () => {
  const ui = await opened({preview: [PLAN, PLAN, {...PLAN, files: [], applied: [], waiting: WAITS}], publish: LOST});
  await ui.agree();
  assert.match(ui.said(), /We don’t know if it arrived/);
  assert.equal(byText(ui.last().foot, 'Open pull request'), undefined);
  await ui.press('Look on GitHub', ui.last().foot);
  assert.equal(ui.windows[0].closed, true); assert.match(ui.said(), /It did not arrive\. You can open it again\./);
  await ui.agree(); await ui.press('Look on GitHub', ui.last().foot);
  assert.match(ui.said(), /It arrived\..*#9/s);
  assert.deepEqual(ui.asked, ['preview', 'publish', 'preview', 'publish', 'preview']);
});

test('looking while GitHub is still busy can be tried again', async () => {
  const ui = await opened({preview: [PLAN, {refusal: 503, body: {error: 'GitHub is not answering. Nothing was changed. Try again in a minute.'}}, {...PLAN, files: [], applied: [], waiting: [], arrived: {number: 9, url: URL9}}], publish: LOST});
  await ui.agree(); await ui.press('Look on GitHub', ui.last().foot);
  assert.match(ui.said(), /not answering/);
  await ui.press('Look on GitHub', ui.last().foot);
  assert.match(ui.said(), /It arrived/);
});

test('a plan that changed since the review is shown again as it is now', async () => {
  const ui = await opened({preview: PLAN, publish: {refusal: 409, body: {error: 'Something changed since you reviewed this. Review the changes again before publishing.', review: {...PLAN, files: [], applied: [], waiting: WAITS}}}});
  await ui.agree();
  assert.match(ui.said(), /Something changed.*#9/s);
  assert.equal(byText(ui.last().foot, 'Open pull request'), undefined);
});

test('the chooser says how many repositories are not shown', async () => {
  const ui = site({repos: {installed: true, repos: [{id: 1, full_name: 'acme/site', can_write: true}], not_shown: 234}});
  ui.CB.githubUI.chooseRepo('shop'); await settle();
  assert.match(ui.said(), /234 more repositories are not shown/);
});
