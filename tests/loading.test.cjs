'use strict';
// Loading that looks like the page (site/app/loading.js): grey blocks in the shape of each page, the same shape before any
// script runs, a sentence for screen readers instead of a sentence on screen, one part for long work with named steps,
// and a small card for an AI check that goes on while the person is somewhere else.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dom = require('./browser/_dom.cjs');
const {h, all, settle} = dom;

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const bare = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const ROUTES = ['home', 'todo', 'answers', 'questions', 'competitors', 'search', 'traffic', 'keywords', 'site', 'outreach', 'reports', 'settings',
  'projects', 'activity', 'schedules', 'account'];
const cls = (root, name) => all(root).filter(n => (n.attrs.class || '').split(' ').includes(name));
const html = el => el.tag === '#text' ? el._text : '<' + el.tag + Object.entries(el.attrs).map(([k, v]) => ' ' + k + '="' + v + '"').join('') + '>'
  + (el._text || '') + el.children.map(html).join('') + '</' + el.tag + '>';

function lab({hash = '#/', jobs = [], watch = async () => null, names = {}, demo = false} = {}) {
  const heard = {}, timers = [], dock = h('div', {class: 'toast-dock'});
  const location = {hash};
  const CB = {h, clear: dom.clear, icon: name => h('svg', {'data-icon': name}), demo, sessionId: () => 'me',
    checkJob: {pending: () => jobs.slice()}, flows: {watch: project => watch(project)},
    history: async () => ({projects: Object.entries(names).map(([project, label]) => ({project, label}))})};
  const window = {CB, addEventListener: (kind, run) => { (heard[kind] ||= []).push(run); }};
  const document = {querySelector: selector => selector === '.toast-dock' ? dock : null, hidden: false};
  const ticks = [];
  const context = {window, document, location, Date, Promise, decodeURIComponent, encodeURIComponent, setInterval: run => { ticks.push(run); return ticks.length; }, clearInterval() {},
    setTimeout: (run, ms) => { const timer = {run, ms}; timers.push(timer); return timer; }, clearTimeout: timer => { const at = timers.indexOf(timer); if (at >= 0) timers.splice(at, 1); }};
  vm.runInNewContext(read('nav-map.js'), context);
  vm.runInNewContext(read('loading.js'), context);
  return {CB, dock, timers, ticks, location, run: file => vm.runInNewContext(read(file), context), go: async address => { location.hash = address; CB.checkFollow.look(); await settle(); }};
}

/* ---------- a grey shape per page ---------- */
test('every page has a shape of its own, hidden from screen readers, and a word nobody knows gives the plain page', () => {
  const {CB} = lab();
  assert.deepEqual(Array.from(CB.bones.SHAPES).filter(name => name !== 'page'), ROUTES);
  for (const name of ROUTES) {
    const el = CB.bones(name);
    assert.equal(el.attrs.class, 'bones is-' + name);
    assert.equal(el.attrs['aria-hidden'], 'true');
    assert.equal(el.textContent, '', 'no words: the sentence beside it is for screen readers');
    assert.ok(el.children.length >= 8, name);
  }
  assert.equal(CB.bones('home', true).attrs.class, 'bones is-home in-project');
  for (const odd of ['', undefined, 'nothing-like-this', 'cards']) assert.equal(CB.bones(odd).attrs.class, 'bones is-page');
  // The words the pages used before still give blocks, about as tall as before.
  assert.equal(CB.bones('part').attrs.class, 'bones is-rows');
  assert.equal(cls(CB.bones('part'), 'b-row').length, 3); assert.equal(cls(CB.bones('part'), 'b-title').length, 1);
  assert.equal(CB.bones('activity-body').attrs.class, 'bones is-activity is-body', 'a page whose title stands already');
  assert.equal(CB.bones('nothing-body').attrs.class, 'bones is-page is-body');
  assert.equal(cls(CB.bones('list'), 'b-row').length, 6);
  assert.equal(cls(CB.bones('lines'), 'b-line').length, 3);
  assert.equal(CB.bones('line').attrs.class, 'bones is-line'); assert.equal(CB.bones('line').children.length, 1);
  assert.equal(CB.bones('number').attrs.class, 'bones is-number');
  assert.equal(CB.bones('constructor').attrs.class, 'bones is-page');
});

test('the style sheet places every shape, and only places: the look is in parts.css', () => {
  const sheet = bare(read('page-loading.css')), parts = bare(read('parts.css'));
  for (const name of [...ROUTES, 'page', 'rows', 'lines', 'line', 'number']) assert.match(sheet, new RegExp('\\.is-' + name + '\\b'), name);
  assert.match(parts, /\.bones :is\(i, b\)|\.bones b\b/);
  assert.match(read('index.html'), /<link rel="stylesheet" href="page-loading\.css">/);
  // Seen in light and in dark: a colour of the theme that differs from the page and from a card in both.
  const tone = /\.bones b[^{]*\{[^}]*background:\s*var\(--([\w-]+)\)/.exec(parts)[1], theme = read('theme.css');
  const [light, dark] = [theme.split(':root[data-theme="dark"]')[0], theme.split(':root[data-theme="dark"]')[1]];
  for (const half of [light, dark]) {
    const value = name => new RegExp('--' + name + ':\\s*(#\\w+)').exec(half)[1];
    assert.notEqual(value(tone), value('card')); assert.notEqual(value(tone), value('paper'));
  }
  // No pulsing for somebody who asked for less motion, and nothing moves but opacity.
  assert.match(parts, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.bones[^}]*animation: none/);
  assert.match(parts, /@keyframes bone-pulse \{ 50% \{ opacity: [.\d]+; \} \}/);
});

test('the address says which shape: a project page inside its frame, the other pages alone', () => {
  const {CB} = lab();
  const at = hash => { const found = CB.bones.at(hash); return found.shape + (found.framed ? ' framed' : ''); };
  assert.equal(at(''), 'projects'); assert.equal(at('#/'), 'projects'); assert.equal(at('#/inbox'), 'projects');
  assert.equal(at('#/activity'), 'activity'); assert.equal(at('#/schedules'), 'schedules'); assert.equal(at('#/account'), 'account');
  assert.equal(at('#/p/acme/home'), 'home framed'); assert.equal(at('#/p/acme'), 'home framed');
  assert.equal(at('#/p/acme/home/todo?record=1'), 'todo framed');
  assert.equal(at('#/p/acme/answers/questions'), 'questions framed'); assert.equal(at('#/p/acme/answers/competitors'), 'competitors framed');
  assert.equal(at('#/p/acme/google'), 'search framed'); assert.equal(at('#/p/acme/google/traffic'), 'traffic framed');
  assert.equal(at('#/p/acme/google/keywords'), 'keywords framed');
  for (const page of ['site', 'outreach', 'reports']) assert.equal(at('#/p/acme/' + page), page + ' framed');
  for (const tab of ['', '/all', '/setup', '/connections', '/schedules', '/assistants']) assert.equal(at('#/p/acme/settings' + tab), 'settings framed');
  assert.equal(CB.bones.section('schedules'), 'settings', 'the automatic checks of one project are a settings page');
});

/* ---------- before any script ---------- */
function bootShape(hash) {
  const bones = {className: 'bones is-projects'};
  const document = {readyState: 'loading', documentElement: {classList: {add() {}}}, addEventListener() {}, querySelector: selector => /\.bones/.test(selector) ? bones : null};
  class MutationObserver { constructor(run) { this.run = run; } observe() { this.run(); } disconnect() { this.off = true; } }
  vm.runInNewContext(read('boot.js'), {window: {addEventListener() {}, MutationObserver}, MutationObserver, document, location: {hash}, setTimeout() {}});
  return {shape: bones.className};
}

test('the first screen has the shape of the page in the address, before the dashboard runs', () => {
  const {CB} = lab();
  const addresses = ['', '#/', '#/activity', '#/schedules', '#/account', '#/inbox', '#/p/acme', '#/p/acme/home', '#/p/acme/home/todo', '#/p/acme/answers',
    '#/p/acme/answers/questions', '#/p/acme/answers/competitors', '#/p/acme/answers/evidence', '#/p/acme/google', '#/p/acme/google/traffic', '#/p/acme/google/keywords',
    '#/p/acme/site', '#/p/acme/outreach', '#/p/acme/reports', '#/p/acme/settings', '#/p/acme/settings/all', '#/p/acme/settings/setup',
    '#/p/acme/settings/connections', '#/p/acme/settings/schedules', '#/p/acme/settings/assistants', '#/p/acme/home?x=1', '#/p/acme/overview', '#/p/acme/todo', '#/p/acme/traffic', '#/p/acme/nothing', '#/p/acme/home/nothing', '#/p/acme/site/todo'];
  for (const address of addresses) {
    const want = CB.bones.at(address);
    assert.equal(bootShape(address).shape, CB.bones(want.shape, want.framed).attrs.class, address);
  }
  assert.equal(bootShape('#/p/acme/home').shape, 'bones is-home in-project');
  assert.equal(bootShape('#/p/acme/constructor').shape, 'bones is-home in-project', 'an address nobody knows still gets blocks');
});

test('the blocks in the page itself are the ones the dashboard draws, so nothing moves when it takes over', () => {
  const {CB} = lab(), main = /<main id="main"[^>]*>([\s\S]*?)<\/main>/.exec(read('index.html'))[1];
  assert.ok(main.includes(html(CB.bones('projects'))), html(CB.bones('projects')));
  assert.match(main, /<div class="loading2" role="status"><p class="load-line"><span class="sr-only">Loading your projects<\/span><span class="load-note"><\/span><\/p>/);
  assert.doesNotMatch(main, /class="spin"/);
});

test('the old blocks that nobody used are gone', () => {
  assert.doesNotMatch(read('app.css'), /\.skeleton|shimmer/);
});

/* ---------- a wait inside a page ---------- */
test('a part that is being read shows blocks, and keeps its sentence for screen readers', () => {
  const {CB} = lab(), part = CB.partWait('Reading saved answers…');
  assert.equal(part.textContent, 'Reading saved answers…');
  assert.equal(cls(part, 'sr-only').length, 1);
  assert.equal(cls(part, 'sr-only')[0].textContent, 'Reading saved answers…');
  assert.equal(cls(part, 'bones')[0].attrs.class, 'bones is-lines');
  assert.equal(cls(CB.partWait('Loading your to-dos', 'part'), 'bones')[0].attrs.class, 'bones is-rows');
  // A status line: plain words when it only says something, blocks while it reads.
  const line = h('p', {role: 'status'});
  CB.waitLine(line, 'No saved answers yet.', false);
  assert.equal(line.textContent, 'No saved answers yet.'); assert.equal(cls(line, 'bones').length, 0);
  CB.waitLine(line, 'Reading saved answers…', true);
  assert.equal(line.textContent, 'Reading saved answers…'); assert.equal(cls(line, 'bones')[0].attrs.class, 'bones is-line', 'one bar, as tall as the line of words');
  CB.waitLine(line, '', true);
  assert.equal(line.textContent, ''); assert.equal(cls(line, 'bones').length, 0);
});

test('no page waits with a sentence alone any more', () => {
  const waits = {'home-cards.js': 3, 'page-home.js': 1, 'answers-page.js': 2, 'answers-grouped.js': 1, 'fact-checks.js': 1, 'about-website.js': 1, 'connect-steps.js': 1,
    'settings-ui.js': 1, 'project-pages.js': 1, 'flows.js': 1, 'retry.js': 1};
  for (const [file, count] of Object.entries(waits)) {
    const found = (read(file).match(/CB\.(?:partWait|waitLine)\(/g) || []).length;
    assert.ok(found >= count, file + ' shows blocks in ' + found + ' of ' + count + ' waits');
  }
  for (const file of ['feedback.js', 'retry.js', 'app.js']) assert.doesNotMatch(read(file), /class: 'spin'/, file + ': the blocks say that it loads');
});

/* ---------- long work as named steps ---------- */
test('long work shows named steps: the finished ones ticked, the running one marked, the rest waiting', () => {
  const {CB} = lab(); let cancelled = 0;
  const job = CB.jobSteps({title: 'Reading shop.example', steps: [{label: 'Open shop.example', state: 'done'}, {label: 'Read up to 12 pages', state: 'now', note: '3 of 12'},
    {label: 'Find what you sell', state: 'todo'}], note: 'This can take up to 2 minutes.', elapsed: 65000, onCancel: () => { cancelled++; }});
  const list = cls(job.el, 'job-steps')[0], rows = list.children;
  assert.deepEqual([list.tag, list.attrs.role, list.attrs['aria-label']], ['ol', 'list', 'Progress']);
  assert.deepEqual(rows.map(row => row.attrs.class), ['is-done', 'is-now', 'is-todo']);
  assert.deepEqual(rows.map(row => row.textContent), ['Open shop.example. Done', 'Read up to 12 pages. Working on it3 of 12', 'Find what you sell. Next']);
  assert.equal(rows[1].attrs['aria-current'], 'step');
  assert.equal(all(rows[0]).filter(n => n.tag === 'svg').length, 1, 'a tick only on what is done');
  assert.equal(all(rows[1]).filter(n => n.tag === 'svg').length, 0);
  assert.equal(job.title.textContent, 'Reading shop.example');
  assert.equal(cls(job.el, 'job-time')[0].textContent, 'This can take up to 2 minutes. 1 min 5 s so far.');
  const stop = all(job.el).find(n => n.tag === 'button');
  assert.equal(stop.textContent, 'Cancel');
  stop.fire('click'); assert.equal(cancelled, 1);
});

test('a step that finishes is said once to a screen reader, and the time moves without drawing the steps again', () => {
  const {CB} = lab();
  const job = CB.jobSteps({steps: [{label: 'Send your file', state: 'now', note: '10%'}, {label: 'Check it', state: 'todo'}]});
  const said = all(job.el).find(n => n.attrs.role === 'status'), list = cls(job.el, 'job-steps')[0];
  assert.equal(said.textContent, '', 'nothing at the start');
  const first = list.children[0];
  job.set({elapsed: 12000});
  assert.equal(list.children[0], first); assert.equal(cls(job.el, 'job-time')[0].textContent, '12 s so far.');
  job.set({steps: [{label: 'Send your file', state: 'done', note: '100%'}, {label: 'Check it', state: 'now'}]});
  assert.equal(said.textContent, 'Send your file: 100%');
  job.set({steps: [{label: 'Send your file', state: 'done', note: '100%'}, {label: 'Check it', state: 'fail', note: 'Did not arrive'}]});
  assert.equal(list.children[1].textContent, 'Check it. Did not workDid not arrive');
  assert.equal(all(job.el).filter(n => n.tag === 'button').length, 0, 'no Cancel when nothing can be cancelled');
  assert.equal(CB.jobSteps.clock(9000), '9 s'); assert.equal(CB.jobSteps.clock(125000), '2 min 5 s');
});

test('a step that knows how far it is says so as a progress bar; a notice gets closer rows and no heading', () => {
  const {CB} = lab();
  const job = CB.jobSteps({title: 'Checking AI tools… 1 of 3', level: 0, small: true, steps: [{label: 'Load the file', state: 'now', share: 0.424}]});
  const bar = all(job.el).find(n => n.attrs.role === 'progressbar');
  assert.deepEqual([bar.textContent, bar.attrs['aria-valuenow'], bar.attrs['aria-valuemin'], bar.attrs['aria-valuemax'], bar.attrs['aria-label']], ['42%', '42', '0', '100', 'Load the file']);
  assert.equal(job.el.attrs.class, 'job is-small'); assert.equal(job.title.tag, 'p');
  assert.equal(CB.jobSteps({title: 'Reading', steps: []}).title.tag, 'h3');
  job.set({steps: [{label: 'Load the file', state: 'now', share: 7}]});
  assert.equal(all(job.el).find(n => n.attrs.role === 'progressbar').attrs['aria-valuenow'], '100');
});

test('the reading of a website is drawn with the shared steps, and keeps its preview, its slow word and its way out', () => {
  const page = lab(), {CB} = page; let left = 0, now = [['Open shop.example', 'done', ''], ['Read your pages', 'doing', '3 so far'], ['Write your questions', 'waiting', '']];
  CB.setupModel = {shownHost: address => address, steps: () => now.map(([label, state, found]) => ({key: label, label, state, found})), reading: () => null, readable: () => false};
  CB.waitNote = () => h('p', {class: 'wait-note'});
  page.run('setup-wait.js');
  const view = CB.setupWait.view({address: 'shop.example', cancel: () => { left++; }, useHome() {}});
  const rows = () => cls(view.el, 'job-steps')[0].children.map(row => row.attrs.class + ' ' + row.textContent);
  assert.deepEqual(rows(), ['is-done Open shop.example. Done', 'is-now Read your pages. Working on it3 so far', 'is-todo Write your questions. Next']);
  const title = all(view.el).find(n => n.tag === 'h2');
  assert.equal(title.textContent, 'Reading shop.example');
  assert.equal(cls(view.el, 'job-time')[0].textContent, 'This can take up to 2 minutes.', 'the clock starts after ten seconds');
  assert.equal(cls(view.el, 'su-peek').length, 1, 'the preview on the side waits for the home page');
  assert.equal(cls(view.el, 'wait-note').length, 1);
  now = now.map(([label], i) => [label, i < 2 ? 'done' : 'doing', i === 1 ? '12 pages' : '']);
  view.set(null, null, false);
  assert.equal(all(view.el).find(n => n.attrs.role === 'status').textContent, 'Read your pages: 12 pages');
  const out = all(view.el).find(n => n.tag === 'button');
  assert.equal(out.textContent, 'Cancel'); out.fire('click'); assert.equal(left, 1);
  assert.equal(CB.setupWait.view({address: 'shop.example', again: true, cancel() {}}).el.textContent.includes('Back to my report'), true);
  assert.equal(CB.setupWait.clock(65000), '1 min 5 s');
});

test('the four long waits all use the one part', () => {
  for (const file of ['setup-wait.js', 'waiting.js', 'flows.js', 'project-load.js']) assert.match(read(file), /CB\.jobSteps\(/, file);
  assert.doesNotMatch(read('flows.js'), /progress-steps/);
  assert.doesNotMatch(read('project-load.js'), /load-bar/);
  assert.doesNotMatch(read('waiting.js'), /class: 'track'|class: 'spin'/);
  assert.doesNotMatch(read('setup-wait.js'), /su-steps/);
});

/* ---------- an AI check that follows the person ---------- */
const JOB = {project: 'acme', round: '2026-12-31', runs: ['r1', 'r2', 'r3'], at: '2026-12-31T10:00:00.000Z'};
const text = node => node.textContent;

test('an AI check that runs in another project shows as a small card that leads back', async () => {
  const page = lab({hash: '#/activity', jobs: [JOB], names: {acme: 'Acme Payroll'}, watch: async () => ({job: JOB, runs: [{}, {}, {}], done: 1, total: 3})});
  await page.CB.checkFollow.look(); await settle();
  const card = cls(page.dock, 'job-card')[0];
  assert.ok(card, 'in the corner, with the notes');
  assert.match(text(card), /AI check for Acme Payroll/);
  assert.match(text(card), /Asking AI tools: 1 of 3/);
  const back = all(card).find(n => n.tag === 'a');
  assert.equal(back.attrs.href, '#/p/acme/home');
  assert.equal(page.timers.filter(t => t.ms === 15000).length, 1, 'looks again by itself');
});

test('inside the project of the check its own notice says it, so the card stays away', async () => {
  let asked = 0;
  const page = lab({hash: '#/p/acme/answers', jobs: [JOB], watch: async () => { asked++; return {job: JOB, runs: [{}], done: 0, total: 1}; }});
  await page.CB.checkFollow.look(); await settle();
  assert.equal(cls(page.dock, 'job-card').length, 0); assert.equal(asked, 0, 'the project page asks itself');
  await page.go('#/'); await settle();
  assert.equal(cls(page.dock, 'job-card').length, 1);
  await page.go('#/p/acme/home'); await settle();
  assert.equal(cls(page.dock, 'job-card').length, 0, 'gone as soon as the person is back');
});

test('the card says when the check is finished, stopped or in trouble, and can be put away', async () => {
  const ends = [[{imported: {}}, /AI check finished.*See the results/], [{imported: {}, stopped: true}, /AI check stopped/],
    [{error: 'Could not confirm.'}, /AI check needs a look/], [{nothing: true, stopped: true}, /AI check stopped/]];
  for (const [end, says] of ends) {
    const page = lab({hash: '#/', jobs: [JOB], names: {acme: 'Acme Payroll'}, watch: async () => ({job: JOB, ...end})});
    await page.CB.checkFollow.look(); await settle();
    const card = cls(page.dock, 'job-card')[0];
    assert.match(text(card), says);
    assert.equal(page.timers.filter(t => t.ms === 15000).length, 0, 'nothing more to ask');
    await all(card).find(n => n.tag === 'button' && n.attrs['aria-label'] === 'Hide this note').fire('click');
    assert.equal(cls(page.dock, 'job-card').length, 0);
  }
});

test('after a sign-out the card is gone and nothing is asked any more', async () => {
  const page = lab({hash: '#/', jobs: [JOB], watch: async () => ({job: JOB, runs: [{}], done: 0, total: 1})});
  await page.CB.checkFollow.look(); await settle();
  assert.equal(cls(page.dock, 'job-card').length, 1);
  page.CB.checkFollow.stop();
  assert.equal(cls(page.dock, 'job-card').length, 0); assert.equal(page.timers.length, 0);
  assert.match(read('app.js'), /CB\.shell\.signedOut\(\); CB\.checkFollow\.stop\(\)/);
  assert.match(read('app.js'), /clearTimeout\(watchTimer\); CB\.checkFollow\.look\(\)/);
});

test('no card without a check, in the sample, or for a check that ended somewhere else', async () => {
  for (const options of [{jobs: []}, {jobs: [JOB], demo: true}, {jobs: [JOB], watch: async () => null}, {jobs: [JOB], watch: async () => ({job: JOB, gone: true})},
    {jobs: [JOB], watch: async () => { throw new Error('signed out'); }}]) {
    const page = lab({hash: '#/', ...options});
    await page.CB.checkFollow.look(); await settle();
    assert.equal(cls(page.dock, 'job-card').length, 0, JSON.stringify(options));
  }
});
