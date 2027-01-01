'use strict';
// The optional AI reading of a website (site/app/ai-reading.js): the tick box, and the silent question whether this
// service can do it at all. A service that cannot, or does not say so in time, still gives an audit: without AI.
// The service and the page are made up here.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const turn = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 6; i++) await turn(); };
const plain = value => JSON.parse(JSON.stringify(value));

// Just enough of a page: nodes that remember their text, children and state.
function node(tag, attrs, kids) {
  const el = {tag, attrs: {...attrs}, kids: [], hidden: false, checked: false, disabled: false,
    get textContent() { return this.kids.map(k => typeof k === 'string' ? k : k.textContent).join(''); }};
  if (attrs && attrs.text != null) el.kids.push(String(attrs.text));
  kids.flat().filter(k => k != null && k !== false).forEach(k => el.kids.push(k));
  return el;
}
function find(el, tag) {
  if (typeof el === 'string') return null;
  if (el.tag === tag) return el;
  for (const kid of el.kids) { const hit = find(kid, tag); if (hit) return hit; }
  return null;
}

// reply: what quote_cost answers, or an Error. held: the reply waits until answer() is called.
function rig({reply = {suggested_cap_usd: 0.01}, demo = false, held = false} = {}) {
  const calls = [], timers = [], state = {session: 1, reply};
  let open;
  const gate = held ? new Promise(resolve => { open = resolve; }) : Promise.resolve();
  const CB = {demo, sessionId: () => state.session, h: (tag, attrs, ...kids) => node(tag, attrs, kids),
    tool: async (name, args) => {
      calls.push({name, args: plain(args)});
      await gate;
      if (state.reply instanceof Error) throw state.reply;
      return state.reply;
    }};
  const context = vm.createContext({window: {CB}, setTimeout: (run, ms) => { timers.push({run, ms}); return timers.length; }, clearTimeout(id) { timers[id - 1].cleared = true; }});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app/ai-reading.js'), 'utf8'), context, {filename: 'ai-reading.js'});
  return {A: CB.aiReading, calls, timers, state, answer: async () => { open(); await settle(); }};
}

/* ---------- can this service do it? ---------- */
test('the service is asked once, and every screen shares the answer', async () => {
  const r = rig();
  assert.deepEqual(await Promise.all([r.A.ready(true), r.A.ready(true)]), [true, true]);
  assert.equal(await r.A.ready(true), true);
  assert.deepEqual(r.calls, [{name: 'quote_cost', args: {items: [{job: 'website_ai_reading', units: 1}]}}]);
});

test('no valid limit, no AI: a service that does not know the reading, a lost answer and an empty limit', async () => {
  for (const reply of [new Error("Unknown job 'website_ai_reading'."), {}, null, {suggested_cap_usd: 0}, {suggested_cap_usd: -1}, {suggested_cap_usd: NaN}, {suggested_cap_usd: Infinity}, {suggested_cap_usd: '0.01'}]) {
    const r = rig({reply});
    assert.equal(await r.A.ready(true), false);
    r.state.reply = {suggested_cap_usd: 0.01};
    assert.equal(await r.A.ready(true), true, 'the next screen asks again');
  }
});

test('the answer for one account is never used for the next', async () => {
  const r = rig({held: true}), first = r.A.ready(true);
  r.state.session = 2;
  await r.answer();
  assert.equal(await first, false);
  assert.equal(await r.A.ready(true), true);
  assert.equal(r.calls.length, 2);
});

test('a reading nobody wants asks nothing and holds nothing up', async () => {
  const r = rig({held: true});
  assert.equal(await r.A.ready(false), false);
  assert.deepEqual([r.calls.length, r.timers.length], [0, 0]);
});

test('an answer in time is used, and one that takes longer than four seconds means: go on without AI', async () => {
  const quick = rig({held: true}), soon = quick.A.ready(true);
  assert.deepEqual(quick.timers.map(t => t.ms), [4000]);
  await quick.answer();
  assert.equal(await soon, true);
  assert.equal(quick.timers[0].cleared, true);

  const slow = rig({held: true}), late = slow.A.ready(true);
  slow.timers[0].run();
  assert.equal(await late, false);
  await slow.answer();
  assert.equal(await slow.A.ready(true), true, 'the answer that came late serves the next press');
  assert.equal(slow.calls.length, 1);
});

// The line "Citebase uses AI to read what you sell" waits for this answer: a slow one must never read as a no.
test('the plain question has no time limit: it answers when the service does, however late', async () => {
  const r = rig({held: true}), asking = r.A.offered();
  let said = 'nothing yet';
  asking.then(yes => { said = yes; });
  await settle();
  assert.deepEqual([r.timers.length, said], [0, 'nothing yet']);
  await r.answer();
  assert.equal(said, true);
  assert.equal(await rig({reply: {}}).A.offered(), false);
  assert.equal(await rig({demo: true}).A.offered(), false);
});

/* ---------- the tick box ---------- */
test('the box is there at once, ticked, with one plain line and no price', async () => {
  const r = rig({held: true, reply: {total_usd: 0.0451, suggested_cap_usd: 0.06}}), box = r.A.box(true);
  for (const when of ['before', 'after']) {
    if (when === 'after') await r.answer();
    assert.deepEqual([box.el.hidden, box.el.textContent, find(box.el, 'input').checked, box.choice()], [false, 'Let AI read what you sell', true, true], when);
  }
  find(box.el, 'input').checked = false;
  assert.equal(box.choice(), false);
});

test('a box that starts unticked can be ticked, and unticks itself after use', () => {
  const box = rig().A.box(false), input = find(box.el, 'input');
  assert.equal(box.choice(), false);
  input.checked = true;
  assert.equal(box.choice(), true);
  box.lock(true); box.untick();
  assert.deepEqual([box.choice(), input.disabled], [false, true]);
});

test('a service that cannot do it takes the box away, and nothing was chosen', async () => {
  const r = rig({held: true, reply: new Error("Unknown job 'website_ai_reading'.")}), box = r.A.box(true);
  assert.equal(box.choice(), true);
  await r.answer();
  assert.deepEqual([box.el.hidden, box.choice()], [true, null]);
});

test('the sample dashboard has no box and never calls the service', async () => {
  const r = rig({demo: true}), box = r.A.box(true);
  await settle();
  assert.deepEqual([box.el.hidden, box.choice(), await r.A.ready(true), r.calls.length], [true, null, false, 0]);
});
