'use strict';
// What a person typed and did not save: it comes back in the same form, for the same account, until it is saved.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {createHash} = require('node:crypto');
const {El, all, byText, settle, h} = require('./browser/_dom.cjs');

// The browser's hashing without its helper threads: how long it takes must not depend on how busy the computer is.
const crypto = {subtle: {digest: async (_, bytes) => new Uint8Array(createHash('sha256').update(bytes).digest()).buffer}};

El.prototype.querySelectorAll = function () { return all(this).slice(1).filter(n => ['input', 'textarea', 'select'].includes(n.tag)); };
Object.defineProperty(El.prototype, 'type', {get() { return this.attrs.type || (this.tag === 'input' ? 'text' : this.tag); }, configurable: true});
El.prototype.removeEventListener = function (type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); };
El.prototype.dispatchEvent = function (event) { for (let n = this; n; n = n.parentNode) (n.listeners[event.type] || []).forEach(f => f(event)); };

// A browser tab: its storage outlives a reload. `who` signs in; null: Apify does not say who it is.
function tab() {
  const kept = new Map();
  const sessionStorage = new Proxy({getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); }},
    {ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({enumerable: true, configurable: true})});
  let account = 0;
  return {kept, open(who, extra = {}) {
    const id = ++account, CB = {h, demo: false, sessionId: () => CB.id, id, whoami: async () => who, ...extra};
    const context = {window: {CB, addEventListener() {}}, sessionStorage, localStorage: {}, crypto, TextEncoder, Event: class { constructor(type) { this.type = type; } }, Date, fetch() {}, navigator: {}};
    for (const file of ['session.js', 'typed.js']) runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), context);
    return CB;
  }};
}
const form = (title = '', note = '') => h('div', {}, h('input', {name: 'Action', value: title}), h('textarea', {name: 'Note'}, ), h('input', {type: 'password', name: 'Password'}), h('input', {type: 'checkbox', name: 'Done'}));
const field = (root, name) => all(root).find(n => n.attrs.name === name);
function type(root, name, value) { const f = field(root, name); if (typeof value === 'boolean') f.checked = value; else f.value = value; f.dispatchEvent({type: 'input'}); }

test('unsaved words come back after a reload, in every kind of field, and the line says so', async () => {
  const t = tab(); let CB = t.open('ann'), root = form();
  CB.typed.guard(root, 'shop/todo/new'); await settle();
  type(root, 'Action', 'Call the printer'); type(root, 'Note', 'Before Friday'); type(root, 'Done', true); type(root, 'Password', 'secret');
  assert.ok(![...t.kept.values()].join().includes('secret'), 'a password is never kept');
  CB = t.open('ann'); root = form();
  const guard = CB.typed.guard(root, 'shop/todo/new'); await settle();
  assert.deepEqual([field(root, 'Action').value, field(root, 'Note').value, field(root, 'Done').checked, field(root, 'Password').value], ['Call the printer', 'Before Friday', true, '']);
  assert.ok(root.textContent.includes('Your unsaved text is back.'));
  assert.ok(guard.changed());
});

test('another form, another account and a sign-out find nothing', async () => {
  const t = tab(); let CB = t.open('ann'), root = form();
  CB.typed.guard(root, 'shop/todo/new'); await settle(); type(root, 'Action', 'Mine');
  for (const [who, key] of [['ann', 'shop/todo/other'], ['bob', 'shop/todo/new']]) {
    const other = form(); t.open(who).typed.guard(other, key); await settle();
    assert.equal(field(other, 'Action').value, '', who + ' ' + key);
  }
  t.open('ann').typed.forget();
  assert.deepEqual([...t.kept.keys()], []);
});

test('a save forgets the words, and what is typed after it is new', async () => {
  const t = tab(), CB = t.open('ann'), root = form('Old');
  const guard = CB.typed.guard(root, 'k'); await settle();
  type(root, 'Action', 'New'); guard.saved();
  assert.equal(guard.changed(), false); assert.equal(CB.typed.kept('k'), null);
  type(root, 'Action', 'Newer'); assert.ok(guard.changed());
  type(root, 'Action', 'New'); assert.equal(CB.typed.kept('k'), null, 'typed back to what is saved: nothing to keep');
});

test('throwing it away puts the saved text back', async () => {
  const t = tab(); let CB = t.open('ann'), root = form('Saved');
  CB.typed.guard(root, 'k'); await settle(); type(root, 'Action', 'Changed');
  CB = t.open('ann'); root = form('Saved'); CB.typed.guard(root, 'k'); await settle();
  await byText(root, 'Throw it away').fire('click');
  assert.equal(field(root, 'Action').value, 'Saved'); assert.equal(CB.typed.kept('k'), null);
  assert.ok(!root.textContent.includes('unsaved'));
});

test('when the saved text changed in the meantime the line says it', async () => {
  const t = tab(); let CB = t.open('ann'), root = form('Saved');
  CB.typed.guard(root, 'k'); await settle(); type(root, 'Action', 'Mine');
  CB = t.open('ann'); root = form('By somebody else'); CB.typed.guard(root, 'k'); await settle();
  assert.equal(field(root, 'Action').value, 'Mine'); assert.ok(root.textContent.includes('changed in the meantime'));
});

test('words typed before the account is known win over older ones, and are kept', async () => {
  const t = tab(); let CB = t.open('ann'), root = form();
  CB.typed.guard(root, 'k'); await settle(); type(root, 'Action', 'Old words'); type(root, 'Note', 'Old note');
  let tell; CB = t.open('ann', {whoami: () => new Promise(r => { tell = r; })}); root = form();
  CB.typed.guard(root, 'k'); type(root, 'Action', 'Typed at once'); tell('ann'); await settle();
  assert.equal(field(root, 'Action').value, 'Typed at once');
  const again = form(); t.open('ann').typed.guard(again, 'k'); await settle();
  assert.equal(field(again, 'Action').value, 'Typed at once');
});

test('words are a day old at most, and the sample keeps none', async () => {
  const t = tab(); let CB = t.open('ann'), root = form();
  CB.typed.guard(root, 'k'); await settle(); type(root, 'Action', 'Old');
  const [name, text] = [...t.kept][0]; t.kept.set(name, text.replace(/"at":\d+/, '"at":' + (Date.now() - 25 * 36e5)));
  root = form(); t.open('ann').typed.guard(root, 'k'); await settle();
  assert.equal(field(root, 'Action').value, '');
  const u = tab(); root = form(); u.open('ann', {demo: true}).typed.guard(root, 'k'); type(root, 'Action', 'Sample'); await settle();
  assert.equal(u.kept.size, 0);
});

test('the sample keeps the words for the visit, in memory only', async () => {
  const t = tab(), CB = t.open('ann', {demo: true}); let root = form(), guard = CB.typed.guard(root, 'shop/todo/new');
  type(root, 'Action', 'Call the printer'); guard.stop();
  root = form(); guard = CB.typed.guard(root, 'shop/todo/new'); await settle();
  assert.equal(field(root, 'Action').value, 'Call the printer');
  assert.ok(root.textContent.includes('Your unsaved text is back.') && guard.changed());
  assert.equal(CB.typed.any(), false, 'the sign-in page promises nothing');
  assert.equal(t.kept.size, 0, 'nothing is written to the browser');
  guard.discard(); guard.stop();
  root = form(); CB.typed.guard(root, 'shop/todo/new');
  assert.equal(field(root, 'Action').value, '');
  root = form(); t.open('ann', {demo: true}).typed.guard(root, 'shop/todo/new'); await settle();
  assert.equal(field(root, 'Action').value, '', 'a new visit starts empty');
});

test('what is being sent is noted until its end is known, also over a reload', async () => {
  const t = tab(); let CB = t.open('ann'), root = form();
  let guard = CB.typed.guard(root, 'k'); await settle(); type(root, 'Action', 'First');
  guard.trying({title: 'First'});
  guard.trying({title: 'Refused'})(); // the service said no: nothing was saved
  CB = t.open('ann'); root = form(); guard = CB.typed.guard(root, 'k'); await settle();
  assert.equal(guard.tries().map(one => one.title).join(), 'First');
  guard.saved();
  assert.deepEqual([guard.tries().length, CB.typed.kept('k')], [0, null]);
  guard.trying({title: 'Second'}); guard.discard();
  assert.deepEqual([guard.tries().length, CB.typed.kept('k')], [0, null]);
});

test('a late answer for a closed window leaves the newer words of the next one alone', async () => {
  const CB = tab().open('ann'), one = form(), two = form();
  const first = CB.typed.guard(one, 'k'); await settle(); type(one, 'Action', 'Sent'); first.stop();
  const second = CB.typed.guard(two, 'k'); type(two, 'Action', 'Written since');
  first.saved();
  assert.equal(CB.typed.kept('k').Action.now, 'Written since');
  type(two, 'Action', 'Sent'); second.stop(); first.saved();
  assert.equal(CB.typed.kept('k'), null);
});

test('a late answer never touches the words of the next account', async () => {
  const CB = tab().open('ann'), root = form(), guard = CB.typed.guard(root, 'k'); await settle(); type(root, 'Action', 'Ann');
  CB.id = 99; CB.typed.keep('k', {Action: {now: 'Ann', was: ''}});
  guard.saved();
  assert.ok(CB.typed.kept('k'));
});

test('words come back into sight, also inside a closed part', async () => {
  const t = tab(), fold = root => { const box = {open: false, parentElement: null}; field(root, 'Note').closest = what => what === 'details' ? box : null; return box; };
  let root = form(); fold(root); t.open('ann').typed.guard(root, 'k'); await settle(); type(root, 'Note', 'Deep inside');
  root = form(); const box = fold(root); t.open('ann').typed.guard(root, 'k'); await settle();
  assert.equal(field(root, 'Note').value, 'Deep inside'); assert.equal(box.open, true);
});

test('a form that was looked after once is let go when the place is open', async () => {
  const CB = tab().open('ann'), old = form();
  CB.typed.guard(old, 'shop/todo/new'); await settle();
  CB.typed.forget();
  CB.typed.keep('shop/todo/new', {Action: {now: 'Typed later', was: ''}});
  await CB.typed.ready();
  assert.equal(field(old, 'Action').value, '', 'the old form is not held and filled for the rest of the visit');
  const now = form(); CB.typed.guard(now, 'shop/todo/new');
  assert.equal(field(now, 'Action').value, 'Typed later');
});

test('words that are saved already are not kept any more, unless a save of them is still unconfirmed', async () => {
  for (const unsure of [false, true]) {
    const t = tab(); let CB = t.open('ann'), root = form('Old');
    const guard = CB.typed.guard(root, 'k'); await settle();
    type(root, 'Action', 'New'); if (unsure) guard.trying({Action: 'New'});
    CB = t.open('ann'); CB.typed.guard(form('New'), 'k'); await settle();
    assert.equal(!!CB.typed.kept('k'), unsure); assert.equal(CB.typed.any(), unsure);
  }
  // A field that is not on the page yet may still get its words back.
  const t = tab(); let CB = t.open('ann'), root = form();
  CB.typed.guard(root, 'k'); await settle(); type(root, 'Note', 'Before Friday');
  CB = t.open('ann'); CB.typed.guard(h('div', {}, h('input', {name: 'Action', value: ''})), 'k'); await settle();
  assert.ok(CB.typed.kept('k'));
});

test('a deleted project takes its words with it, and only its own', async () => {
  const t = tab(), CB = t.open('ann'); await CB.typed.ready();
  for (const key of ['shop/brief', 'shop/business/fact/summary', 'shop-2/brief', 'import/1']) CB.typed.keep(key, {Goal: {now: 'x', was: ''}});
  CB.typed.dropProject('shop');
  const again = t.open('ann'); await again.typed.ready();
  assert.deepEqual(['shop/brief', 'shop/business/fact/summary', 'shop-2/brief', 'import/1'].map(key => !!again.typed.kept(key)), [false, false, true, true]);
});

// The real "Plan a check" window of work.js, with the guard that a window of flows.js puts on what is typed in it.
function planWindow(CB) {
  const {standInWindow, clear} = require('./browser/_dom.cjs');
  const made = [];
  Object.assign(CB, {clear, ENGINES: [['chatgpt', 'ChatGPT', 'e1']], num: String, day: String, engine: e => e, safeUrl: u => u, nav: {href: () => '#'}, toast() {},
    work: async () => ({}), usage: {errorDetails: () => null}, flows: {aboutLink: () => h('a', {}), dialog(title, body, buttons, opts) {
      const win = standInWindow(title, body, buttons);
      made.push(Object.assign(win, {key: opts.typed, typed: CB.typed.guard(body, opts.typed)}));
      return win;
    }}});
  require('./browser/_retry.cjs').real(CB);
  const context = {window: {CB}, document: {body: new El('body'), createElement: tag => new El(tag)}, Intl, URL, URLSearchParams, location: {hash: ''}, requestAnimationFrame() {}};
  for (const file of ['loading.js', 'settings-models.js', 'record-save.js', 'days.js', 'parts.js', 'alerts.js', 'work.js']) runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), context);
  CB.workUI.scheduleTools.editor('shop', () => {}, null, []);
  return made[0];
}
// The same window as it was before its labels got shorter: typed.js knew each box by its label then.
const OLD_BOXES = {Frequency: 'monthly', 'Day of the month (1–28)': '1', 'Local start time': '08:00', 'Maximum pages per site check': '15', 'Most checks a month (optional)': ''};
const OLD_TICKS = ['Ask the AI tools each time', 'Track Google positions', 'Track Bing positions', 'Track backlinks', 'Monthly rival snapshot (up to 3 rivals)'];
const oldPlanWindow = () => h('div', {}, Object.entries(OLD_BOXES).map(([label, value]) => h('input', {'aria-label': label, value})),
  OLD_TICKS.map(label => h('input', {type: 'checkbox', 'aria-label': label})));
const labelled = (root, label) => all(root).find(n => n.attrs['aria-label'] === label);

test('a schedule somebody was writing before its labels changed comes back whole', async () => {
  const t = tab(); let CB = t.open('ann');
  const old = oldPlanWindow();
  CB.typed.guard(old, 'shop/schedule/plan'); await settle();
  const write = (label, value) => { const box = labelled(old, label); if (value === true) box.checked = true; else box.value = value; box.dispatchEvent({type: 'input'}); };
  for (const [label, value] of [['Frequency', 'weekly'], ['Day of the month (1–28)', '12'], ['Local start time', '15:45'], ['Maximum pages per site check', '7'],
    ['Most checks a month (optional)', '9']]) write(label, value);
  OLD_TICKS.forEach(label => write(label, true));
  // The page is loaded again, with the window of today.
  CB = t.open('ann');
  const win = planWindow(CB); await settle();
  assert.equal(win.key, 'shop/schedule/plan', 'kept under the same name as before');
  const now = label => labelled(win.body, label);
  assert.deepEqual(['How often', 'Day of the month', 'Time', 'Maximum pages per site check', 'Most checks a month (optional)'].map(label => now(label).value),
    ['weekly', '12', '15:45', '7', '9']);
  assert.deepEqual(['AI answers', 'Google positions', 'Bing positions', 'Backlinks', 'Rivals once a month'].map(label => now(label).checked), [true, true, true, true, true]);
  assert.ok(win.body.textContent.includes('Your unsaved text is back.'));
  // What is typed from now on is kept under the old names too, so the tab that is still open on the older page loses nothing either.
  now('Time').value = '16:00'; now('Time').dispatchEvent({type: 'input'});
  assert.equal(CB.typed.kept('shop/schedule/plan')['Local start time'].now, '16:00');
  assert.ok(!('Time' in CB.typed.kept('shop/schedule/plan')));
});
