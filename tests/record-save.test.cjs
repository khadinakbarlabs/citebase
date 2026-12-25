'use strict';
// One record saved from a window: lost answers, corrections after them, and somebody else who was faster.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

const CB = {usage: {errorDetails: e => e.bill || null}};
runInNewContext(readFileSync(join(__dirname, '../site/app/record-save.js'), 'utf8'), {window: {CB}, Set, Error, JSON});
const LOST = () => Object.assign(new Error('Something went wrong.'), {status: 502});
const REFUSED = said => Object.assign(new Error(said), {status: 400, raw: said});
const CLASH = () => REFUSED('This revision has changed or was omitted. Read the record again.');

// A service with one to-do in it, and the window that edits it. answers: what goes wrong with each next save.
function world({saved = null, base = saved || {}, values = {}, answers = [], reads = [], ...extra} = {}) {
  const w = {saved, sent: [], typed: {title: '', owner: '', ...(base.revision ? {title: base.title, owner: base.owner} : {})}};
  let tries = [];
  const keeper = {tries: () => tries.slice(), trying(what) { tries.push(what); return () => { tries = tries.filter(one => one !== what); }; }};
  w.tries = () => tries;
  const form = {spec: [['title', 'Action'], ['owner', 'Owner']], now: () => ({...w.typed}), data: () => ({...w.typed})};
  w.saver = CB.recordSave({forms: [form], base, name: 'action', mark: {finding_id: 'm1'}, handsBack: true, already: 'Already there.',
    find: async () => { const wrong = reads.shift(); if (wrong) throw wrong; return w.saved; },
    send: async (sent, over) => {
      w.sent.push({...sent, over: over.revision || 0});
      const wrong = answers.shift();
      if (wrong && wrong.before) throw wrong.before;
      if (w.saved && !over.revision) return {action: w.saved}; // the engine hands back what it has
      if (w.saved && w.saved.revision !== over.revision) throw CLASH();
      w.saved = {...sent, revision: (w.saved ? w.saved.revision : 0) + 1};
      if (wrong && wrong.after) throw wrong.after;
      return {action: w.saved};
    }, ...extra}, () => keeper);
  Object.assign(w.typed, values);
  return w;
}

test('a plain save sends once', async () => {
  const w = world({values: {title: 'A'}});
  assert.equal((await w.saver.save()).action.title, 'A'); assert.equal(w.sent.length, 1);
});

test('an answer that got lost after the save is looked up, not sent again', async () => {
  const w = world({values: {title: 'A'}, answers: [{after: LOST()}]});
  assert.equal((await w.saver.save()).action.title, 'A'); assert.equal(w.sent.length, 1);
});

test('a correction after a lost save goes over it, for a new record and for an older one', async () => {
  for (const saved of [null, {title: 'Old', owner: '', revision: 4}]) {
    const w = world({saved, values: {title: 'First'}, answers: [{after: LOST()}], reads: [LOST()]});
    await assert.rejects(w.saver.save(), /may not be saved yet\. Your text is still here/);
    w.typed.title = 'Corrected';
    assert.equal((await w.saver.save()).action.title, 'Corrected');
    assert.equal(w.saved.title, 'Corrected');
  }
});

test('the earlier version that the engine hands back is written over once more', async () => {
  // The look finds nothing yet, but the engine has the first text.
  const w = world({values: {title: 'First'}, answers: [{after: LOST()}], reads: [LOST()]});
  await assert.rejects(w.saver.save());
  let looks = 0; const saved = w.saved;
  w.saved = null; w.typed.title = 'Corrected';
  const late = world({values: {title: 'Corrected'}, find: async () => { looks++; return null; }});
  late.tries().push({title: 'First', owner: '', finding_id: 'm1'}); late.saved = saved;
  assert.equal((await late.saver.save()).action.title, 'Corrected'); assert.equal(late.saved.title, 'Corrected'); assert.ok(looks);
});

test('a save that never arrived says so and works the next time', async () => {
  const w = world({values: {title: 'A'}, answers: [{before: LOST()}]});
  await assert.rejects(w.saver.save(), /not saved yet\. Your text is still here/);
  assert.equal((await w.saver.save()).action.title, 'A');
});

test('somebody else was faster: asked first, then only my own changes go over theirs', async () => {
  const w = world({saved: {title: 'Old', owner: 'Ann', revision: 1}, values: {title: 'Mine'}});
  w.saved = {title: 'Theirs', owner: 'Bea', revision: 2};
  const clash = await w.saver.save().catch(e => e);
  assert.equal(clash.message, 'This changed while you were writing.'); assert.equal(w.saved.title, 'Theirs');
  assert.deepEqual(JSON.parse(JSON.stringify(w.saver.differences(clash.theirs))), [{label: 'Action', text: 'Theirs'}, {label: 'Owner', text: 'Bea'}]);
  assert.equal(w.tries().length, 0, 'a refusal saved nothing');
  w.saver.over(clash.theirs);
  await w.saver.save();
  assert.deepEqual({...w.saved}, {title: 'Mine', owner: 'Bea', revision: 3});
});

test('and once more, when a third version comes in between', async () => {
  const w = world({saved: {title: 'Old', owner: '', revision: 1}, values: {title: 'Mine'}});
  w.saved = {title: 'Two', owner: '', revision: 2};
  w.saver.over((await w.saver.save().catch(e => e)).theirs);
  w.saved = {title: 'Three', owner: 'Cy', revision: 3};
  const again = await w.saver.save().catch(e => e);
  assert.equal(again.theirs.title, 'Three');
  w.saver.over(again.theirs); await w.saver.save();
  assert.deepEqual([w.saved.title, w.saved.owner], ['Mine', 'Cy']);
});

test('a newer version that reads the same as before needs no question', async () => {
  const w = world({saved: {title: 'Old', owner: '', revision: 1}, values: {title: 'Mine'}});
  w.saved = {title: 'Old', owner: '', revision: 5};
  await w.saver.save(); assert.equal(w.saved.title, 'Mine');
});

test('a new one that is on the list already is never dropped or written over in silence', async () => {
  const w = world({values: {title: 'Mine'}});
  w.saved = {title: 'Theirs', owner: '', revision: 1};
  const clash = await w.saver.save().catch(e => e);
  assert.equal(clash.message, 'Already there.'); assert.equal(w.saved.title, 'Theirs');
  w.saver.over(clash.theirs); await w.saver.save(); assert.equal(w.saved.title, 'Mine');
});

test('a record that was deleted meanwhile is called that, and a plain refusal is passed on', async () => {
  const gone = world({base: {title: 'Old', owner: '', revision: 1}, values: {title: 'Mine'}, answers: [{before: CLASH()}]});
  await assert.rejects(gone.saver.save(), /deleted while you were writing\. Your text is still here/);
  const no = world({values: {title: 'Mine'}, answers: [{before: REFUSED('Use a shorter title.')}]});
  await assert.rejects(no.saver.save(), /shorter title/); assert.equal(no.tries().length, 0);
});

test('a sign-in that ended and a stop from Apify are passed on as they are', async () => {
  const out = Object.assign(new Error('Sign in again.'), {status: 401}), bill = Object.assign(new Error('Stopped.'), {bill: {}});
  for (const wrong of [out, bill]) {
    const w = world({values: {title: 'Mine'}, answers: [{before: wrong}]});
    assert.equal(await w.saver.save().catch(e => e), wrong); assert.equal(w.sent.length, 1);
  }
});

test('after a reload the window knows that its last text was saved after all', async () => {
  const w = world({values: {title: 'A'}});
  assert.equal(await w.saver.wasSaved(), null);
  w.tries().push({title: 'A', owner: '', finding_id: 'm1'}); assert.equal(await w.saver.wasSaved(), null);
  w.saved = {title: 'A', owner: '', revision: 1}; assert.equal(await w.saver.wasSaved(), w.saved);
  w.typed.title = 'B'; assert.equal(await w.saver.wasSaved(), null);
});

test('a window goes on from the version that was saved after all, and the next save goes over it', async () => {
  const w = world({values: {title: 'A'}});
  w.tries().push({title: 'A', owner: '', finding_id: 'm1'}); w.saved = {title: 'A', owner: 'Ann', revision: 1};
  w.typed.owner = 'Ann';
  w.saver.goOnFrom(w.saved);
  w.tries().length = 0; // the words are saved
  w.typed.title = 'B';
  assert.equal((await w.saver.save()).action.title, 'B');
  assert.deepEqual(w.sent, [{title: 'B', owner: 'Ann', over: 1}]);
  // Somebody else changed it since: only my own change goes over theirs.
  w.saver.goOnFrom(w.saved);
  w.typed.title = 'C'; w.saved = {title: 'B', owner: 'Bea', revision: 3};
  await assert.rejects(w.saver.save(), e => e.theirs.owner === 'Bea');
});
