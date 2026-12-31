'use strict';
// What stands on a page while its answer is on the way (site/app/loading.js): the shape of the page that comes, what is
// known already, one sentence, and the same blocks in index.html for the time before the script.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h, byText} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app'), read = name => fs.readFileSync(path.join(APP, name), 'utf8');
Object.defineProperty(El.prototype, 'isConnected', {get() { return !this.gone; }, configurable: true});
Object.defineProperty(El.prototype, 'style', {get() { return this._style ||= {set: {}, setProperty(k, v) { this.set[k] = v; }}; }, configurable: true});
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));

function lab({hash = '#/', demo = false, projects = 'cards', busy = false} = {}) {
  const timers = [], CB = {h, s: h, demo, hasProjectWork: true, accountWait: {text: 'Apify is still opening your account. Trying again.', active: () => busy},
    journey: {badge: name => h('span', {class: 'jr-badge', text: name.slice(0, 2)})}, retry: {button: again => h('button', {text: 'Try again', onclick: again})}};
  const window = {CB, CitebasePrefs: {get: () => ({projects})}};
  const context = vm.createContext({window, location: {hash}, performance: {now: () => 5000}, setTimeout: (run, ms) => timers.push({run, ms}), clearTimeout: id => { if (timers[id - 1]) timers[id - 1].off = true; }});
  for (const file of ['nav-map.js', 'loading.js']) vm.runInContext(read(file), context, {filename: file});
  return {CB, timers, pass: ms => timers.filter(t => !t.off && !t.done && t.ms <= ms).forEach(t => { t.done = true; t.run(); })};
}

test('every section of a project has the shape of its own page, and nothing spins', () => {
  const {CB} = lab(), shape = name => CB.bones(name).attrs.class;
  assert.deepEqual(['home', 'answers', 'questions', 'competitors', 'search', 'traffic', 'site', 'setup', 'outreach', 'todo', 'part'].map(shape),
    ['home', 'answers', 'tiles', 'tiles', 'chart', 'chart', 'score', 'form', 'rows', 'rows', 'part'].map(name => 'bones of-' + name));
  const host = h('main', {});
  CB.loadingView(host, 'Opening your project…', {section: 'home', tabs: 2});
  assert.equal(cls(host, 'spin').length, 0);
  assert.equal(cls(cls(host, 'load-tabs')[0], 'ink').length, 2);
});

test('the placeholders carry no words and no numbers, so nobody takes them for results', () => {
  const {CB} = lab();
  for (const name of ['projects', 'home', 'answers', 'tiles', 'chart', 'score', 'rows', 'form', 'part']) assert.equal(CB.bones(name).textContent, '', name);
});

test('Projects waits in the layout the person chose', () => {
  assert.equal(cls(lab().CB.bones('projects'), 'b-three').length, 1);
  assert.equal(cls(lab({projects: 'table'}).CB.bones('projects'), 'b-three').length, 0);
});

test('the name of a project that is known already stands there; an unknown one shows no internal name', () => {
  const {CB} = lab(), known = h('main', {}), unknown = h('main', {});
  CB.loadingView(known, 'Opening Mail Otter…', {section: 'home', name: 'Mail Otter', site: 'mailotter.example'});
  assert.match(cls(known, 'load-who')[0].textContent, /Mail Otter.*mailotter\.example/);
  CB.loadingView(unknown, 'Opening your project…', {section: 'home'});
  assert.equal(cls(unknown, 'load-who')[0].textContent, '');
});

test('inside a page the sentence stands where the first title comes', () => {
  const {CB} = lab(), host = h('div', {});
  CB.loadingView(host, 'Loading Questions…', 'questions');
  assert.equal(cls(host, 'load-head').length, 0);
  assert.equal(cls(host, 'load-say')[0].parentNode.attrs.class, 'b-card');
});

test('a long wait says why, then that it goes on, then offers a button; a page that arrived says nothing more', () => {
  const asked = [], l = lab(), host = h('main', {}), view = l.CB.loadingView(host, 'Opening your projects…', {section: 'projects'}, () => asked.push(1));
  l.pass(3000); assert.match(host.textContent, /Citebase is starting in your Apify account/);
  l.pass(16_000); assert.match(host.textContent, /longer than usual/); assert.ok(!byText(host, 'Try again'));
  l.pass(30_000); assert.ok(byText(host, 'Try again'));
  view.stop(); assert.ok(l.timers.every(t => t.off));
  const late = lab(), file = h('div', {}); // a part of the website itself: the account has nothing to do with it
  late.CB.loadingView(file, 'Opening this page…'); late.pass(3000);
  assert.match(file.textContent, /Still working/); assert.doesNotMatch(file.textContent, /Apify/);
});

test('while Apify opens the account the line for it is there from the start', () => {
  const {CB} = lab({busy: true}), host = h('main', {});
  CB.loadingView(host, 'Opening your projects…', {section: 'projects'});
  assert.match(cls(host, 'is-on')[0].textContent, /still opening your account/);
});

test('while the sign-in is checked the page has the shape of the address that is open', () => {
  const here = hash => JSON.parse(JSON.stringify(lab({hash}).CB.loadingHere()));
  assert.deepEqual(here(''), {section: 'projects'});
  assert.deepEqual(here('#/activity'), {section: 'rows'});
  assert.deepEqual(here('#/p/desk/answers/questions'), {section: 'questions', tabs: 4});
  assert.deepEqual(here('#/p/desk/site'), {section: 'site', tabs: 0});
});

test('index.html holds the same blocks, so nothing moves when the script takes over', () => {
  const html = node => node.tag === '#text' ? node.textContent
    : `<${node.tag}${Object.entries(node.attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}>${node.children.map(html).join('')}</${node.tag}>`;
  const {CB} = lab(), page = read('index.html');
  assert.ok(page.includes(html(CB.bones('projects'))), 'Projects');
  const home = CB.bones('home');
  for (const block of home.children.slice(0, 3)) assert.ok(page.includes(html(block)), block.attrs.class);
});

test('the light and the stroke rest for people who asked for less motion', () => {
  const css = read('loading.css'), calm = css.slice(0, css.indexOf('@media (prefers-reduced-motion: no-preference)'));
  assert.doesNotMatch(calm, /animation|@keyframes/);
});
