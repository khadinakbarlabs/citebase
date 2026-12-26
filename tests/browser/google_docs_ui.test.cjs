'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Plain-language states for the Google Docs card and draft buttons (site/app/google-docs.js).
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');
const CB={...PLAIN_WORDS, h:()=>({})};
runInNewContext(readFileSync(join(__dirname,'../../site/app/google-docs.js'),'utf8'),{window:{CB}});
const docs=CB.googleDocs;

test('the card never claims a connection it does not have',()=>{
 assert.equal(docs.docsStatus(null).tone,'checking');
 assert.equal(docs.docsStatus({configured:false}).label,'Not available');
 assert.equal(docs.docsStatus({configured:true,connected:false}).label,'Not set up');
 assert.equal(docs.docsStatus({error:'Sign in again.'}).tone,'action');
 const on=docs.docsStatus({configured:true,connected:true});
 assert.equal(on.label,'Connected');
 assert.match(on.detail,/only open the docs it makes/);
});

test('check results read as one short next step',()=>{
 assert.equal(docs.checksText(null),'');
 assert.match(docs.checksText({ready:true}),/Checks passed/);
 assert.equal(docs.checksText({ready:false,problems:['Add a source.']}),'Checks found something to fix: Add a source.');
});

test('a missing or wrong grant offers Connect Google Docs',()=>{
 assert.equal(docs.needsConnect('Connect your Google account.'),true);
 assert.equal(docs.needsConnect('Reconnect Google Docs and allow Citebase to make its own docs.'),true);
 assert.equal(docs.needsConnect('Your Google sign-in ended. Sign in again.'),true);
 assert.equal(docs.needsConnect('The Google Doc is empty.'),false);
});

/* ---------- the buttons on a draft ---------- */
const {h, all, byText, settle, standInWindow} = require('./_dom.cjs');
const URL_ = 'https://docs.google.com/document/d/' + 'd'.repeat(44) + '/edit', LINK = {doc_id: 'd'.repeat(44), url: URL_};
const ASK = {ask: 'import', both: true, draft_changed: true, doc_changed: true, left: ['1 footnote will stay in the Google Doc.'], again: false, seen: {draft: 4, doc: 'p'},
  doc: {title: 'Answer', text: 'Same line.\n\nFrom the doc.', left: []}, draft: {title: 'Answer', text: 'Same line.\n\nFrom Citebase.'}};
function screen(answers, {link = LINK, kind = 'content', work = {}} = {}) {
  const sent = [], windows = [], saved = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body), answer = answers.shift(); sent.push(body);
    if (answer instanceof Error) throw answer;
    const {status = 200, ...data} = answer;
    return {ok: status < 400, status, json: async () => { if (data.noJson) throw Error('no JSON'); return data; }};
  };
  const Own = {...PLAIN_WORDS, h, token: 't', sessionId: () => 1, safeUrl: u => /^https:/.test(u) ? u : null,
    flows: {dialog: (...args) => { const win = standInWindow(...args); windows.push(win); return win; }},
    work: async (project, operation, data) => { saved.push([operation, data]); return work[operation]; }};
  runInNewContext(readFileSync(join(__dirname, '../../site/app/google-docs.js'), 'utf8'), {window: {CB: Own}, fetch, setTimeout: () => {}});
  const box = Own.googleDocs.buttons('shop', kind, 'cd-1', link, () => {});
  const press = async label => { const done = byText(box, label).fire('click'); await settle(); return done; };
  const choose = async label => { const win = windows.at(-1); await win.buttons.find(b => b.label === label).onclick(() => win.close(), h('button', {})); await settle(); };
  return {box, sent, windows, saved, press, choose, says: () => all(box).find(n => n.attrs.role === 'status').textContent};
}
// Array.from: lists made in the page's own world are not equal to lists made here.
const labels = win => Array.from(win.buttons, b => b.label), primary = win => Array.from(win.buttons).filter(b => !b.ghost).map(b => b.label);

test('bringing back over an edited draft shows both texts and goes on with the choice', async () => {
  const s = screen([ASK, {imported: true, checks: {ready: true}, left: [], google_doc: {...LINK, earlier_at: '2026-12-27'}}]);
  s.press('Bring back edits'); await settle();
  const win = s.windows[0];
  assert.equal(win.title, 'Which text do you want to keep?');
  assert.deepEqual([labels(win), primary(win)], [['Cancel', 'Keep the Citebase draft', 'Keep the Google Doc'], ['Keep the Google Doc']]);
  for (const words of ['From the doc.', 'From Citebase.', 'edited in Citebase since it was last copied', '1 footnote will stay in the Google Doc.']) assert.ok(win.body.textContent.includes(words), words);
  assert.deepEqual(all(win.body).filter(n => n.tag === 'mark').map(n => n.textContent), ['From the doc.', 'From Citebase.'], 'only what differs is marked');
  await s.choose('Keep the Google Doc');
  assert.deepEqual(s.sent[1], {project: 'shop', service: 'docs', action: 'import', kind: 'content', id: 'cd-1', seen: ASK.seen, keep: 'google_doc'});
  assert.match(s.says(), /Edits brought back/);
  assert.ok(byText(s.box, 'Put back the earlier version'));
});

test('closing the question changes nothing', async () => {
  const s = screen([ASK]);
  s.press('Bring back edits'); await settle();
  await s.windows[0].buttons[0].onclick(() => s.windows[0].close()); await settle();
  assert.equal(s.sent.length, 1);
  assert.equal(s.says(), 'Nothing was changed.');
});

test('keeping the Citebase draft says what the other text became', async () => {
  const s = screen([ASK, {imported: false, kept: 'draft', left: [], google_doc: LINK}]);
  s.press('Bring back edits'); await settle(); await s.choose('Keep the Citebase draft');
  assert.equal(s.sent[1].keep, 'draft');
  assert.match(s.says(), /Your Citebase draft was kept\. The text from the Google Doc is now its earlier version\./);
});

test('updating a doc that was edited asks the other way round, and again when it changed meanwhile', async () => {
  const ask = {...ASK, ask: 'export', left: []};
  const s = screen([ask, {...ask, again: true, seen: {draft: 4, doc: 'q'}}, {exported: true, new_doc: false, left: [], url: URL_, google_doc: LINK}]);
  s.press('Update Google Doc'); await settle();
  assert.deepEqual(primary(s.windows[0]), ['Keep the Citebase draft']);
  assert.match(s.windows[0].body.textContent, /Your Google Doc was edited since the last copy/);
  await s.choose('Keep the Citebase draft');
  assert.match(s.windows[1].body.textContent, /changed a moment ago/);
  await s.choose('Keep the Citebase draft');
  assert.deepEqual(s.sent.map(b => [b.action, b.seen && b.seen.doc]), [['export', undefined], ['export', 'p'], ['export', 'q']]);
  assert.match(s.says(), /now matches this draft/);
  const other = screen([{...ask, doc_changed: null}, {imported: true, left: [], google_doc: LINK}]);
  other.press('Update Google Doc'); await settle();
  assert.match(other.windows[0].body.textContent, /cannot tell if your Google Doc was edited/);
  await other.choose('Keep the Google Doc');
  assert.deepEqual([other.sent[1].action, other.sent[1].keep], ['import', 'google_doc'], 'the doc wins: its text becomes the draft');
});

test('what stays behind is named before the copy', async () => {
  const s = screen([{ask: 'export', both: false, left: ['2 pictures will stay behind.'], seen: {draft: 1, doc: null}, draft: {title: 'a', text: 'b'}, doc: null},
    {exported: true, new_doc: true, left: ['Google could not take 1 picture. The doc shows a link instead.'], url: URL_, google_doc: LINK}], {link: null});
  s.press('Open in Google Docs'); await settle();
  assert.deepEqual([s.windows[0].title, primary(s.windows[0])], ['Some things will stay behind', ['Copy the rest']]);
  assert.match(s.windows[0].body.textContent, /2 pictures will stay behind\./);
  await s.choose('Copy the rest');
  assert.match(s.says(), /Your Google Doc is ready\. .*Google could not take 1 picture/);
});

test('a hiccup, a lost answer and an ended sign-in each say their own thing', async () => {
  const busy = 'Google is not answering. Nothing was changed. Try again in a minute.';
  const s = screen([{status: 503, error: busy}]);
  s.press('Update Google Doc'); await settle();
  assert.equal(s.says().trim(), busy);
  assert.equal(byText(s.box, 'Connect Google Docs'), undefined);
  for (const answer of [new TypeError('Failed to fetch'), {status: 504, noJson: true}]) {
    const lost = screen([answer, {exported: true, same: true, left: [], url: URL_, google_doc: LINK}]);
    lost.press('Update Google Doc'); await settle();
    assert.match(lost.says(), /We don’t know if it arrived/);
    lost.press('Look again'); await settle();
    assert.match(lost.says(), /already matches/);
  }
  const drive = screen([{status: 409, error: 'We don’t know if Google made the doc.', unsure: true, look: {url: 'https://drive.google.com/x', label: 'Look in Google Drive'}}], {link: null});
  drive.press('Open in Google Docs'); await settle();
  assert.equal(byText(drive.box, 'Look in Google Drive').attrs.href, 'https://drive.google.com/x');
  assert.equal(byText(drive.box, 'Look again'), undefined);
  const ended = screen([{status: 409, error: 'Your Google sign-in ended. Sign in again.', expired: true}]);
  ended.press('Update Google Doc'); await settle();
  assert.ok(byText(ended.box, 'Sign in again'));
});

test('the earlier version is shown before it is put back', async () => {
  const s = screen([], {link: {...LINK, earlier_at: '2026-12-27'}, work: {doc_draft_get: {draft: {title: 'Now', body: 'New words.', revision: 7}, earlier: {title: 'Then', body: 'Old words.'}},
    doc_put_back: {draft: {google_doc: {...LINK, earlier_at: '2026-12-28'}}, checks: {ready: true}}}});
  s.press('Put back the earlier version'); await settle();
  assert.match(s.windows[0].body.textContent, /Old words\./);
  assert.deepEqual(primary(s.windows[0]), ['Put it back']);
  await s.choose('Put it back');
  assert.deepEqual([s.saved.at(-1)[0], {...s.saved.at(-1)[1]}], ['doc_put_back', {kind: 'content', id: 'cd-1', expected_revision: 7}]);
  assert.match(s.says(), /The earlier version is back/);
});
