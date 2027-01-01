// A window, the side panel or the Customize panel that closes is closed and off the page at once. What fades for one
// --t-move is a stand-in: an empty sheet nobody can reach, read or find (CB.leave in site/app/motion.js).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, '../site/app', name), 'utf8');
const bare = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
// What the browser says a window looks like: every property by its long name.
const LOOK = Object.assign(['background-color', 'box-shadow', 'border-top-left-radius', 'border-left-width', 'color', 'width', 'display'], {getPropertyValue: name => 'its ' + name});
function load(calm) {
  const timers = [], heard = {}, lab = {timers, heard, watch: null};
  const body = {children: [], appendChild(node) { this.children.push(node); node.isConnected = true; node.parent = this; }};
  const made = tag => ({tag, attrs: {}, children: [], className: '', inert: false, isConnected: false, style: {setProperty(name, value) { this[name] = value; }}, listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(type, run) { this.listeners[type] = run; },
    remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.isConnected = false; }});
  class Watch { constructor(tell) { lab.watch = tell; } observe() {} }
  const window = {CB: {}, matchMedia: () => ({matches: calm}), addEventListener(type, run) { heard[type] = run; }};
  new Function('window', 'document', 'setTimeout', 'clearTimeout', 'getComputedStyle', 'MutationObserver', read('motion.js'))(window,
    {getElementById: () => null, documentElement: {}, body, createElement: made},
    (run, ms) => { timers.push({run, ms}); return timers.length; }, id => { timers[id - 1] = null; }, () => LOOK, Watch);
  return Object.assign(lab, {leave: window.CB.leave, body, left: () => body.children});
}
// A window as the page has it: a <dialog> of class dlg, open, with a field inside.
function windowNode(kind = '') {
  const log = [];
  return {log, tag: 'dialog', className: 'dlg' + kind, open: true, isConnected: true, dataset: {page: '#/'}, children: [{tag: 'input', label: 'Action'}],
    close() { this.open = false; log.push('close'); }, remove() { this.isConnected = false; log.push('remove'); },
    matches(sel) { return sel.split(', ').some(one => kind.includes(one)); }, getBoundingClientRect: () => ({left: 100, top: 48, width: 520, height: 300})};
}
// Every element the page holds for a window: nothing may match dialog[open] or dialog.dlg, and no field may be found.
const windowsOn = lab => lab.left().filter(node => node.tag === 'dialog' || /\bdlg\b/.test(node.className) || node.children.length);

test('closing closes the window for the browser and takes it off the page at once, as before the fade', () => {
  const lab = load(false), dlg = windowNode();
  lab.leave(dlg);
  assert.deepEqual(dlg.log, ['close', 'remove'], 'the close event, the keyboard going back and the top layer are the browser\'s own, at once');
  assert.deepEqual([dlg.open, dlg.isConnected, dlg.dataset.page], [false, false, '#/'], 'and what listens for "close" still reads the page it belonged to');
  assert.deepEqual(windowsOn(lab), [], 'no dialog[open], no dialog.dlg and no field of it is left on the page');
});

test('what fades is an empty stand-in of the window\'s size, place and surface, that nobody can reach or read', () => {
  const lab = load(false);
  lab.leave(windowNode());
  const [sheet, ...more] = lab.left();
  assert.deepEqual([more.length, sheet.tag, sheet.className, sheet.inert, sheet.attrs['aria-hidden'], sheet.children.length], [0, 'div', 'window-leaving', true, 'true', 0]);
  assert.deepEqual([sheet.style.left, sheet.style.top, sheet.style.width, sheet.style.height], ['100px', '48px', '520px', '300px']);
  assert.deepEqual(Object.keys(sheet.style).filter(k => k.includes('-')).sort(), ['background-color', 'border-left-width', 'border-top-left-radius', 'box-shadow'], 'its surface, not its words');
  assert.equal(sheet.style['box-shadow'], 'its box-shadow');
  sheet.listeners.animationend();
  assert.deepEqual([lab.left().length, lab.timers.filter(Boolean).length], [0, 0], 'gone when the fade has ended, and the safety clock is stopped');
  // The side panel and the Customize panel go the way they came.
  for (const kind of [' .side-panel', ' .cz-panel']) { const side = load(false); side.leave(windowNode(kind)); assert.equal(side.left()[0].className, 'window-leaving is-sliding'); }
});

test('closing twice is safe, and a fade that never ends still takes the stand-in away', () => {
  const lab = load(false), dlg = windowNode();
  lab.leave(dlg); lab.leave(dlg); lab.leave(null);
  assert.deepEqual([dlg.log, lab.left().length, lab.timers.length], [['close', 'remove'], 1, 1]);
  const clock = lab.timers[0];
  assert.ok(clock.ms >= 220 && clock.ms <= 400, 'a little longer than --t-move');
  clock.run(); clock.run();
  assert.equal(lab.left().length, 0);
});

test('nothing of the last window is left when the next one opens, when the address moves or when another one closes', () => {
  const lab = load(false);
  lab.leave(windowNode());
  lab.watch([{addedNodes: [{nodeName: 'DIV'}]}]);
  assert.equal(lab.left().length, 1, 'a toast or a tip is not a window');
  lab.watch([{addedNodes: [{nodeName: 'DIV'}, {nodeName: 'DIALOG'}]}]);
  assert.equal(lab.left().length, 0, 'the next window, or the same one opened again');
  lab.leave(windowNode());
  lab.heard.hashchange();
  assert.equal(lab.left().length, 0, 'another page');
  const first = windowNode(), second = windowNode(' .side-panel');
  lab.leave(first); lab.leave(second);
  assert.deepEqual(lab.left().map(node => node.className), ['window-leaving is-sliding'], 'one stand-in at a time');
});

test('with less motion a window is gone at once and nothing fades', () => {
  const lab = load(true), dlg = windowNode();
  lab.leave(dlg);
  assert.deepEqual([dlg.log, lab.timers.length, lab.left().length], [['close', 'remove'], 0, 0]);
});

test('windows, the side panel and the Customize panel all leave this way', () => {
  assert.match(read('flows.js'), /function close\(\) \{[^\n]*leaveWindow\(dlg\); \}/);
  assert.match(read('side-panel.js'), /CB\.flows\.leaveWindow\(dlg\);/);
  assert.match(read('customize.js'), /function close\(\) \{ CB\.flows\.leaveWindow\(dlg\); if \(opener\) opener\.focus\(\); \}/);
  // One copy of the way out, in flows.js, which the page loads before either panel can be opened.
  const copies = ['flows.js', 'side-panel.js', 'customize.js'].map(f => (read(f).match(/CB\.leave\(/g) || []).length);
  assert.deepEqual(copies, [1, 0, 0]);
  assert.match(read('index.html'), /<script src="flows\.js"><\/script>/);
  assert.doesNotMatch(read('customize.js'), /setTimeout|'closing'/, 'no clock of its own that could cut the movement short');
  const app = fs.readdirSync(path.join(__dirname, '../site/app'));
  const css = app.filter(f => f.endsWith('.css')).map(f => bare(read(f))).join('\n'), js = app.filter(f => f.endsWith('.js')).map(read).join('\n');
  assert.match(css, /\.window-leaving\{position:fixed;[^}]*pointer-events:none;animation:leave var\(--t-move\) var\(--ease\) forwards\}\.window-leaving\.is-sliding\{animation-name:slide-out\}/);
  assert.doesNotMatch(css, /is-leaving|\.closing/, 'no window is styled as leaving: a closed window is not on the page');
  assert.doesNotMatch(js, /is-leaving|dataset\.leaving|delete dlg\.dataset\.page/);
});

test('a closed window is not "still open": late answers do nothing in it, and a save that failed is said aloud', () => {
  // flows.js has the one helper; the other files ask the same two things of their own window.
  const flows = read('flows.js');
  assert.match(flows, /function isOpen\(el\) \{ return !!el\.isConnected && el\.open !== false; \}/);
  assert.match(flows, /if \(!isOpen\(dlg\) && account === CB\.sessionId\(\)\) CB\.toast\(/, 'the message of a save that failed after the window closed');
  assert.match(flows, /if \(isOpen\(dlg\.el\)\) ask\(keys\)/);
  assert.match(read('setup-flow.js'), /function active\(\) \{ return account === CB\.sessionId\(\) && d\.el\.isConnected && d\.el\.open !== false; \}/);
  const left = {'flows.js': /(dlg|dialog)(\.el)?\.isConnected/, 'project-load.js': /d\.el\.isConnected(?! && d\.el\.open !== false)/,
    'share.js': /d\.el\.isConnected(?! (\|\| d\.el\.open === false|&& d\.el\.open !== false))/, 'outreach-page.js': /panel\.el\.isConnected(?! && panel\.el\.open !== false)/,
    'live-page.js': /win\.el\.isConnected (=== false(?! \|\| win\.el\.open === false)|!== false(?! && win\.el\.open !== false))/};
  for (const [file, bare] of Object.entries(left)) assert.doesNotMatch(read(file), bare, file + ' still takes "on the page" for "open"');
});

test('a save that fails just after the window was closed is said in a toast, even if the closed window were still on the page', async () => {
  const {h: el, clear} = require('./browser/_dom.cjs'), toasts = [];
  // A window of the stand-in page opens and closes as a real one does.
  const h = (tag, ...rest) => { const node = el(tag, ...rest);
    if (tag === 'dialog') Object.assign(node, {showModal() { this.open = true; this.isConnected = true; }, close() { this.open = false; }, contains: () => false});
    return node; };
  const CB = {h, clear, sessionId: () => 'one', toast: (text, bad) => toasts.push([text, bad]), icon: () => h('i', {}), a11y: null,
    checkJob: {pending() {}, starting() {}, watching() {}, key() {}}};
  const body = h('body', {}), window = {CB, addEventListener() {}, removeEventListener() {}};
  const document = {body, activeElement: null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, getElementById: () => null, createElement: tag => h(tag, {})};
  new Function('window', 'document', 'location', read('flows.js'))(window, document, {hash: '#/'});
  const made = CB.flows.dialog('Rename project', h('div', {}), [{label: 'Save'}]), dlg = made.el;
  // Closed, and for some reason not yet off the page: it still does not count as open.
  assert.deepEqual([dlg.open, dlg.isConnected], [true, true]);
  CB.leave = el => { el.open = false; };
  const save = h('button', {text: 'Save'});
  const failing = made.hold(save, 'Saving…', () => new Promise((_, no) => setImmediate(() => no(new Error('The save did not arrive.')))));
  made.close();
  assert.deepEqual([dlg.open, dlg.isConnected], [false, true]);
  await assert.rejects(failing, /did not arrive/);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0][0], /Rename project.*did not arrive/);
});
