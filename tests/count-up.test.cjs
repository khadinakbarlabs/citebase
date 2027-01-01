'use strict';
// A headline number counts up only when it is not the number this browser showed last time (site/app/motion.js).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, '../site/app', name), 'utf8');
// No page here: motion.js sets up its helper and leaves the watching of the page to the browser.
const window = {CB: {}};
new Function('window', 'document', read('motion.js'))(window, {getElementById: () => null});
const C = window.CB.countUp;

test('only a whole number of two or more is counted, and the words around it stay', () => {
  assert.deepEqual({...C.parts('74')}, {head: '', end: 74, tail: ''});
  assert.deepEqual({...C.parts('about 12 visits')}, {head: 'about ', end: 12, tail: ' visits'});
  assert.deepEqual({...C.parts('38%')}, {head: '', end: 38, tail: '%'});
  for (const still of ['1', '0', '–', 'Not yet', '4.5', '3,200', '']) assert.equal(C.parts(still), null, still);
});

test('a number moves the first time and after it changed, not when it is the one seen last', () => {
  let memory = {}, step = C.seen(memory, 'shop', 'home-big:0', 74);
  assert.equal(step.changed, true);
  assert.deepEqual(memory, {}, 'what was given is not changed');
  memory = step.memory;
  step = C.seen(memory, 'shop', 'home-big:0', 74);
  assert.deepEqual([step.changed, step.memory === memory], [false, true]);
  step = C.seen(memory, 'shop', 'home-big:0', 80);
  assert.equal(step.changed, true);
  assert.equal(C.seen(step.memory, 'shop', 'home-big:0', 80).changed, false);
  // Each project and each number has its own memory.
  assert.equal(C.seen(step.memory, 'cafe', 'home-big:0', 80).changed, true);
  assert.equal(C.seen(step.memory, 'shop', 'home-big:1', 80).changed, true);
});

test('the memory holds numbers under a short code of the project, never its name, and stays small', () => {
  let memory = {};
  for (let i = 0; i < C.MOST + 20; i++) memory = C.seen(memory, 'project-' + i, 'home-big:0', i + 2).memory;
  const kept = Object.keys(memory);
  assert.equal(kept.length, C.MOST);
  assert.ok(kept.every(code => /^[a-z0-9]{1,8}$/.test(code)), kept.join(' '));
  assert.doesNotMatch(JSON.stringify(memory), /project/);
  assert.equal(C.seen(memory, 'project-' + (C.MOST + 19), 'home-big:0', C.MOST + 21).changed, false, 'the newest are the ones kept');
  assert.equal(C.seen(memory, 'project-0', 'home-big:0', 2).changed, true);
});

test('one helper: a screen reader hears the final number only, less motion shows it at once', () => {
  const motion = read('motion.js');
  assert.doesNotMatch(read('feedback.js'), /countUp|COUNT_MS|metric-value/, 'the second helper is gone');
  assert.match(motion, /'aria-hidden', 'true'/);
  assert.match(motion, /sr-only/);
  assert.match(motion, /prefers-reduced-motion: reduce/);
  assert.match(motion, /--t-page/, 'it lasts as long as the slowest of the three speeds');
  assert.doesNotMatch(motion, /console\.log|innerHTML/);
});

/* ---------- the real page: what is really stored after the page is looked at ---------- */
// A stand-in page, enough for motion.js to look at numbers by itself: a place for them, an address, the tab's store.
function page(hash) {
  const store = new Map(), clocks = [], location = {hash};
  const main = {numbers: [], querySelectorAll() { return this.numbers; }};
  const window = {CB: {}, matchMedia: () => ({matches: false})};
  const span = () => ({isConnected: true, setAttribute() {}, remove() {}, nextSibling: null});
  class Observer { observe() {} }
  new Function('window', 'document', 'location', 'sessionStorage', 'MutationObserver', 'setTimeout', 'clearTimeout', 'performance',
    'requestAnimationFrame', 'getComputedStyle', read('motion.js'))(window, {getElementById: () => main, createElement: span, documentElement: {}},
    location, {getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v))}, Observer,
    run => { clocks.push(run); return clocks.length; }, () => {}, {now: () => 0}, () => {}, () => ({getPropertyValue: () => '360ms'}));
  // A number on the page. `card` is the link of the project card it stands in, on the Projects page.
  const number = (kind, text, card) => {
    const box = card ? {querySelector: sel => sel === '.pc-link' ? {getAttribute: () => card} : null} : null;
    return {classList: [kind], childNodes: [{nodeType: 3, nodeValue: text}], counted: 0, replaceChild() { this.counted += 1; }, insertBefore() {},
      closest: sel => sel === '.pc' ? box : null};
  };
  // Draws these numbers afresh, lets the page settle and says how many of them counted up.
  const show = list => { main.numbers = list; clocks.splice(0).forEach(run => run()); window.CB.countUp.look(); return list.filter(n => n.counted).length; };
  return {location, number, show, kept: () => store.get(window.CB.countUp.STORE) || ''};
}

test('what the tab keeps after a real look at a project page holds no part of the project\'s name', () => {
  const lab = page('#/p/northwind-cafe/home?range=30');
  const home = () => [lab.number('home-big', '74'), lab.number('home-big', '3'), lab.number('home-bar-val', '42%')];
  assert.equal(lab.show(home()), 3, 'the first time every number counts');
  assert.match(lab.kept(), /74/);
  assert.doesNotMatch(lab.kept(), /northwind|cafe|#\/p\//i, lab.kept());
  assert.equal(lab.show(home()), 0, 'the same page again stands still');
  lab.location.hash = '#/p/northwind-cafe/answers';
  assert.equal(lab.show([lab.number('home-big', '74')]), 1, 'another page of the project has its own numbers');
  lab.location.hash = '#/p/old-kiln/home';
  assert.equal(lab.show(home()), 3, 'and so has another project');
  assert.doesNotMatch(lab.kept(), /northwind|cafe|kiln|#\/p\//i, lab.kept());
  lab.location.hash = '#/p/northwind-cafe/home';
  assert.equal(lab.show(home()), 0);
});

test('on the Projects page a card\'s number belongs to its project: finding and sorting count nothing again', () => {
  const lab = page('#/');
  const card = (slug, checks, todos) => [lab.number('pc-big', String(checks), '#/p/' + slug + '/overview'), lab.number('pc-big', String(todos), '#/p/' + slug + '/overview')];
  const harbor = () => card('harbor-studio', 5, 3), kiln = () => card('old-kiln', 7, 4);
  assert.equal(lab.show([...harbor(), ...kiln()]), 4);
  assert.equal(lab.show([...kiln()]), 0, 'typed in the search: the second card is now the first');
  assert.equal(lab.show([...kiln(), ...harbor()]), 0, 'sorted the other way round');
  assert.equal(lab.show([...harbor(), ...kiln()]), 0);
  assert.equal(lab.show([...card('harbor-studio', 6, 3), ...kiln()]), 1, 'one more AI check for one project: that number counts');
  assert.doesNotMatch(lab.kept(), /harbor|studio|kiln|#\/p\//i, lab.kept());
});

test('signing out on purpose leaves no numbers behind for the next person at this computer', () => {
  const core = read('core.js'), leave = core.slice(core.indexOf('function leaveNothing()'), core.indexOf('// The service says `ended`'));
  assert.ok(leave.includes("'" + C.STORE + "'"), 'the store of motion.js is among what leaveNothing clears');
});
