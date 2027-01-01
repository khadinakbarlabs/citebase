'use strict';
// A failed read repairs itself: when the line is back, when the person returns, and a few times by the clock. Never while
// somebody types in the card, never for a card that has gone, and never for ever.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {El, all, byText, settle, h, clear} = require('./browser/_dom.cjs');

const words = require('./browser/_plain_words.cjs');
const source = readFileSync(join(__dirname, '../site/app/retry.js'), 'utf8');
Object.defineProperty(El.prototype, 'parentElement', {get() { return this.parentNode; }, configurable: true});
Object.defineProperty(El.prototype, 'lastChild', {get() { return this.children[this.children.length - 1] || null; }, configurable: true});
Object.defineProperty(El.prototype, 'isConnected', {get() { let at = this; while (at.parentNode) at = at.parentNode; return at.tag === 'main'; }, configurable: true});
El.prototype.querySelector = function () { return this.children.find(c => /read-failed/.test(c.attrs.class || '')) || null; };

function page() {
  const main = h('main'), timers = new Set(), listeners = {}, typing = new Set();
  const clock = {now: 1000};
  const document = {hidden: false, body: main, addEventListener: (type, run) => { listeners[type] = run; }};
  const CB = {h, clear, ...words, partWait: (text, shape) => h('span', {class: 'part-wait'}, h('span', {class: 'sr-only', text}), h('span', {class: 'bones is-' + shape})), usage: {refusal: () => null, openLink: () => h('a')},
    redraw: {typedIn: el => all(el).some(n => typing.has(n))}};
  runInNewContext(source, {window: {CB, addEventListener: (type, run) => { listeners[type] = run; }}, document, Promise, WeakMap, Map, Array, Error,
    Date: class extends Date { static now() { return clock.now; } },
    setTimeout: (run, ms) => { const timer = {run, at: clock.now + ms}; timers.add(timer); return timer; }, clearTimeout: timer => timers.delete(timer)});
  // Lets the clock run, one timer after another.
  async function pass(ms) {
    const end = clock.now + ms;
    await settle();
    for (;;) {
      const next = [...timers].filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers.delete(next); clock.now = next.at; next.run(); await settle();
    }
    clock.now = end;
  }
  return {main, CB, clock, pass, timers, typing, document, fire: type => { listeners[type](); return settle(); }};
}
const down = Object.assign(new Error('x'), {status: 502});
const failed = () => { throw down; };

test('a failed card is asked again after ten seconds, then less often, and then the clock leaves it alone', async () => {
  const p = page(), card = p.main.appendChild(h('div')); let asked = [];
  p.CB.retry.watch(card, () => { asked.push(p.clock.now - 1000); return failed(); });
  await p.pass(9000); assert.deepEqual(asked, []);
  await p.pass(600_000); assert.deepEqual(asked, [10_000, 40_000, 100_000]);
  await p.CB.retry.lineBack(); await settle(); assert.equal(asked.length, 4, 'the line still brings it back');
});

test('the line, and coming back to the tab, ask at once; going to and fro does not ask each time', async () => {
  const p = page(), card = p.main.appendChild(h('div')); let asked = 0;
  p.CB.retry.watch(card, () => { asked++; return failed(); });
  await p.pass(1000); p.CB.retry.lineBack(); await settle(); assert.equal(asked, 1);
  await p.fire('focus'); assert.equal(asked, 1);
  p.clock.now += 5000; p.document.hidden = true; await p.fire('visibilitychange'); assert.equal(asked, 1);
  p.document.hidden = false; await p.fire('visibilitychange'); await p.fire('focus'); assert.equal(asked, 2);
});

test('nothing is asked while somebody types in the card, for a hidden tab, or for a card that has gone', async () => {
  const p = page(), field = h('input'), card = p.main.appendChild(h('div', {}, field)); let asked = 0;
  p.CB.retry.watch(card, () => { asked++; return failed(); });
  p.typing.add(field); await p.pass(25_000); p.CB.retry.lineBack(); await settle(); assert.equal(asked, 0);
  p.typing.clear(); await p.pass(10_000); assert.equal(asked, 1, 'once it is sent or thrown away');
  p.document.hidden = true; await p.pass(300_000); assert.equal(asked, 1);
  p.document.hidden = false; card.remove(); await p.fire('focus'); await p.pass(300_000);
  assert.equal(asked, 1); assert.equal(p.timers.size, 0);
});

test('a repaired card is left alone, also when the page drew a new failed card in its place meanwhile', async () => {
  const p = page(); let asked = 0, broken = true;
  const again = async () => { asked++; clear(p.main); const card = p.main.appendChild(h('div')); if (broken) p.CB.retry.watch(card, again); };
  p.CB.retry.watch(p.main.appendChild(h('div')), again);
  await p.pass(600_000); assert.equal(asked, 3, 'the clock goes on where the card before it stopped');
  broken = false; p.CB.retry.lineBack(); await settle(); assert.equal(asked, 4);
  await p.pass(600_000); p.CB.retry.lineBack(); await settle(); assert.equal(asked, 4);
});

test('the button and the page never ask the same twice at once, and a question that hangs does not hold the button', async () => {
  const p = page(), card = p.main.appendChild(h('div')); let asked = 0;
  const again = () => { asked++; return new Promise(() => {}); };
  p.CB.retry.watch(card, again); const button = card.appendChild(p.CB.retry.button(again));
  button.fire('click'); p.CB.retry.lineBack(); await settle(); assert.equal(asked, 1);
  assert.equal(button.disabled, true); assert.equal(button.textContent, 'Trying again…');
  await p.pass(31_000); assert.equal(button.disabled, false); assert.equal(button.textContent, 'Try again');
  button.fire('click'); await settle(); assert.ok(asked >= 2);
});

const part = (p, o) => { const host = p.main.appendChild(h('div')); return {host, view: p.CB.retry.load(host, {what: 'your to-dos', draw: a => host.appendChild(h('p', {text: a})), ...o})}; };
test('a part of a page: placeholders at once, a word at six seconds, a button at thirty, and the late first answer still counts', async () => {
  const p = page(), gates = [], {host} = part(p, {ask: () => new Promise(done => gates.push(done))});
  assert.match(host.textContent, /^Loading your to-dos/);
  await p.pass(6000); assert.match(host.textContent, /Still working/); assert.ok(!byText(host, 'Try again'));
  await p.pass(24_000); assert.match(host.textContent, /longer than usual/);
  byText(host, 'Try again').fire('click'); await settle(); assert.equal(gates.length, 2);
  gates[0]('first'); await settle(); assert.equal(host.textContent, 'first');
  gates[1]('second'); await settle(); assert.equal(host.textContent, 'second', 'the newer answer takes its place');
});

test('a late answer never replaces a newer one, and never draws on a page that was left', async () => {
  const p = page(), gates = [], ask = () => new Promise(done => gates.push(done)), {host} = part(p, {ask});
  await p.pass(30_000); byText(host, 'Try again').fire('click'); await settle();
  gates[1]('new'); await settle(); gates[0]('old'); await settle(); assert.equal(host.textContent, 'new');
  const left = part(p, {ask}); await settle(); left.host.remove(); gates[2]('nobody sees this'); await settle();
  assert.doesNotMatch(left.host.textContent, /nobody/);
});

test('after a new choice only the answer to that choice counts, and a failure never leaves the old choice on the page', async () => {
  const p = page(), gates = {}; let choice = 'A';
  const {host, view} = part(p, {question: () => choice, ask: () => { const asked = choice; return new Promise((yes, no) => { gates[asked] = {yes: () => yes('rows for ' + asked), no}; }); }});
  await settle(); choice = 'B'; view.refresh(); await settle();
  gates.A.yes(); await settle(); assert.doesNotMatch(host.textContent, /rows for A/);
  gates.B.yes(); await settle(); assert.equal(host.textContent, 'rows for B');
  choice = 'C'; view.refresh(); await settle(); choice = 'D'; view.refresh(); await settle();
  gates.D.no(down); await settle();
  assert.equal(host.textContent, 'Could not load your to-dos: Citebase is not answering right now.Try again', 'said although C still waits');
  gates.C.yes(); await settle(); assert.doesNotMatch(host.textContent, /rows/);
  p.CB.retry.lineBack(); await settle(); gates.D.yes(); await settle(); assert.equal(host.textContent, 'rows for D');
});

test('trouble beside a card that was just repaired gets a clock of its own', async () => {
  const p = page(), first = p.main.appendChild(h('div')); let tries = 0, asked = 0;
  p.CB.retry.watch(first, async () => { if (++tries < 3) failed(); });
  await p.pass(110_000); assert.equal(tries, 3);
  p.CB.retry.watch(p.main.appendChild(h('section')), async () => { asked++; failed(); });
  await p.pass(600_000); assert.equal(asked, 3);
});

test('the keyboard keeps its place when the page asked by itself', async () => {
  const p = page(), card = p.main.appendChild(h('div')), order = [];
  p.CB.redraw.keepFocus = () => { order.push('look'); return () => order.push('back'); };
  p.CB.retry.watch(card, async () => { order.push('ask'); });
  await p.pass(10_000); assert.deepEqual(order, ['look', 'ask', 'back']);
});

test('a failed part says one sentence with one button and repairs itself; what was read before stays', async () => {
  const p = page(); let answer = failed; const {host, view} = part(p, {ask: async () => answer()});
  await settle();
  assert.equal(host.textContent, 'Could not load your to-dos: Citebase is not answering right now.Try again');
  answer = () => 'two to-dos'; p.CB.retry.lineBack(); await settle(); assert.equal(host.textContent, 'two to-dos');
  answer = failed; await view.refresh(); await view.refresh();
  assert.match(host.textContent, /^Could not load your to-dos[^.]+\.Try againtwo to-dos$/);
  answer = () => 'three to-dos'; await p.pass(10_000); assert.equal(host.textContent, 'three to-dos');
  await p.pass(600_000); assert.equal(p.timers.size, 0);
});

test('a smaller part that is missing in a good answer is asked again too, and the clock ends there as well', async () => {
  const p = page(); let whole = false, asked = 0;
  const host = p.main.appendChild(h('div'));
  const view = p.CB.retry.load(host, {what: 'your findings', ask: async () => { asked++; return whole ? 'all' : 'half'; }, draw: a => {
    host.appendChild(h('p', {text: a})); if (a === 'half') p.CB.retry.watch(host, view.refresh); }});
  await p.pass(600_000); assert.equal(asked, 4); assert.equal(host.textContent, 'half');
  whole = true; p.CB.retry.lineBack(); await settle(); assert.equal(host.textContent, 'all');
  await p.pass(600_000); p.CB.retry.lineBack(); await settle(); assert.equal(asked, 5);
});

test('a page that waits: the first answer counts whoever asked, and it fails only when every question failed', async () => {
  const p = page(), gates = [], ask = () => new Promise((yes, no) => gates.push({yes, no}));
  const one = p.CB.retry.first(ask); let got; one.answer.then(a => { got = a; }, () => { got = 'failed'; });
  one.again(); gates[0].no(new Error('x')); await settle(); assert.equal(got, undefined);
  gates[1].yes('here'); await settle(); assert.equal(got, 'here');
  const two = p.CB.retry.first(ask); two.answer.catch(() => { got = 'failed'; }); gates[2].no(new Error('x')); await settle(); assert.equal(got, 'failed');
});

test('a page is not drawn again while a window is open on it; it is once the window is closed', async () => {
  const p = page(), card = p.main.appendChild(h('div')); let asked = 0, open = true;
  p.CB.retry.watch(card, async () => { asked++; }, () => !open);
  await p.pass(300_000); p.CB.retry.lineBack(); await settle(); assert.equal(asked, 0);
  open = false; await p.pass(60_000); assert.equal(asked, 1);
});

test('a quiet part shows one slim line of blocks while it loads, no word about being slow, and a sentence when it fails', async () => {
  const slow = page(), waiting = part(slow, {quiet: true, ask: () => new Promise(() => {})});
  assert.equal(waiting.host.textContent, 'Loading your to-dos', 'the sentence, for a screen reader');
  assert.equal(all(waiting.host).filter(n => n.attrs.class === 'bones is-line').length, 1);
  await slow.pass(31_000); assert.equal(waiting.host.textContent, 'Loading your to-dos');
  const p = page(), {host} = part(p, {quiet: true, ask: async () => failed()});
  await settle(); assert.match(host.textContent, /^Could not load your to-dos/);
});

test('a part that loads shows blocks in its own shape and no turning wheel', async () => {
  const p = page(), {host} = part(p, {shape: 'list', ask: () => new Promise(() => {})});
  assert.equal(all(host).filter(n => n.attrs.class === 'bones is-list').length, 1);
  assert.equal(all(host).filter(n => n.attrs.class === 'spin').length, 0);
  assert.equal(all(host).find(n => n.attrs.role === 'status').textContent, 'Loading your to-dos');
  assert.equal(host.attrs['aria-busy'], 'true');
});

test('trouble that comes back a moment later on the same spot goes on with the same clock; another page begins a new one', async () => {
  const p = page(); let asked = 0;
  // The page is drawn well first, and a second later one of its cards says that it could not be read.
  const again = async () => { asked++; clear(p.main); await null; setTimeoutIn(p, () => p.CB.retry.watch(p.main.appendChild(h('div')), again)); };
  p.CB.retry.watch(p.main.appendChild(h('div')), again);
  await p.pass(600_000); assert.equal(asked, 3, 'it ends');
  clear(p.main); await p.fire('hashchange');
  p.CB.retry.watch(p.main.appendChild(h('div')), async () => { asked++; });
  await p.pass(10_000); assert.equal(asked, 4, 'ten seconds, as on any first trouble');
});
function setTimeoutIn(p, run) { p.timers.add({run, at: p.clock.now + 1000}); }
