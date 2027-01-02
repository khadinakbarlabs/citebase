'use strict';
// Loading that looks like the page (site/app/loading.js): grey blocks in the shape of each page, the same shape before any
// script runs, cards drawn as rows or a chart line, one small sentence beside the blocks of a whole page (for screen
// readers only inside a project), one part for long work with named steps, and a small card for an AI check that goes on
// while the person is somewhere else.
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
  const CB = {h, s: h, clear: dom.clear, icon: name => h('svg', {'data-icon': name}), demo, sessionId: () => 'me',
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
  assert.match(main, /<div class="loading2" role="status"><p class="load-line"><span class="load-say">Loading Citebase<\/span><span class="load-note"><\/span><\/p>/);
  assert.doesNotMatch(main, /class="spin"/);
});

test('the old blocks that nobody used are gone', () => {
  assert.doesNotMatch(read('app.css'), /\.skeleton|shimmer/);
  const sheets = fs.readdirSync(APP).filter(name => name.endsWith('.css')).map(read).join('\n');
  for (const dead of ['.progress-steps', '.bone-stats', '.bone-rows', '.bones.inner', '.bones.part', '.livebox .track', '.livebox .fill', '.load-bar']) {
    assert.ok(!sheets.includes(dead), dead + ' styles nothing any more');
  }
});

test('the inside of a card is drawn, not filled: rows of a list, or the rising line of a chart', () => {
  const {CB} = lab(), look = bare(read('parts.css')), place = bare(read('page-loading.css')), theme = read('theme.css');
  for (const card of cls(CB.bones('home', true), 'b-card')) {
    assert.deepEqual(card.children.map(kid => kid.tag), ['b', 'b', 'b'], 'its name, its number, its inside');
    const inside = card.children[2];
    assert.deepEqual(inside.children.map(kid => kid.tag), ['svg', 'u', 'u', 'u', 'u', 'u', 'u', 'u', 'u'], 'a chart line and eight rows: the sheet shows one of the two');
    assert.equal(inside.children[0].attrs.class, 'b-chart');
    assert.match(inside.children[0].children[0].attrs.d, /^M0 \d+C/, 'one stroke, no numbers of anybody');
  }
  for (const tile of cls(CB.bones('questions'), 'b-tile')) assert.deepEqual(tile.children.map(kid => kid.tag), ['b', 'b'], 'a number tile stays a name and a number');
  // No grey wall: the inside has no fill of its own, a row is a line of words and a lighter value at its end.
  assert.match(look, /\.bones b \{[^}]*background: var\(--line-2\)/, 'a line of text keeps its tone');
  assert.match(look, /\.bones > \.b-card > b:nth-child\(3\) \{[^}]*background: none/);
  assert.match(look, /\.bones u::before, \.bones u::after \{[^}]*background: var\(--line-2\)/);
  assert.match(look, /\.bones u::after \{ background: var\(--fill-2\); \}/, 'the value at the end of a row is one step lighter');
  assert.match(look, /\.bones \.b-chart \{[^}]*fill: none;[^}]*stroke: var\(--brand-soft-2\)/);
  assert.match(look, /\.b-chart path \{ vector-effect: non-scaling-stroke; \}/, 'the line keeps its width in a card of any size');
  for (const tone of ['fill-2', 'brand-soft-2']) assert.equal((theme.match(new RegExp('--' + tone + ':', 'g')) || []).length, 2, tone + ' has a light and a dark value');
  // Rows show unless the page has a chart in that card: the three score cards of Home and the chart of Google Search.
  assert.match(place, /\.bones \.b-chart \{ display: none;/);
  assert.match(place, /\.bones u \{ display: flex;/);
  const charts = /([^{}]+)\{ display: none; \}\s*([^{}]+)\{ display: block; \}/.exec(place.slice(place.indexOf('.bones .b-chart')));
  assert.deepEqual(charts[1].split(/,(?![^(]*\))/).map(one => one.trim()), ['.is-home > :is(.c1, .c2, .c3) u', '.is-search > .c2 u']);
  assert.deepEqual(charts[2].split(/,(?![^(]*\))/).map(one => one.trim()), ['.is-home > :is(.c1, .c2, .c3) .b-chart', '.is-search > .c2 .b-chart']);
});

test('a whole page says its sentence small beside the blocks; inside a project it is for screen readers', () => {
  const {CB} = lab(), look = bare(read('parts.css'));
  standIns(CB);
  const said = (shape) => { const host = h('div'); CB.loadingView(host, 'Opening Acme…', shape); return cls(host, 'load-line')[0].children[0].attrs.class; };
  assert.equal(said({shape: 'home', framed: true}), 'load-say', 'a project that opens: beside its name');
  for (const page of ['projects', 'activity', 'schedules', 'account']) assert.equal(said(page), 'load-say', page + ' has a title to stand beside');
  for (const part of ['home', 'answers', 'search', 'settings', 'activity-body', 'page', 'nothing']) assert.equal(said(part), 'sr-only', part + ': the tab says what loads');
  assert.equal(CB.bones.says('constructor'), false);
  // It takes no room, so the blocks stay where the page will be. With a word about a slow page it stands in the line.
  assert.match(look, /\.loading2 \{ position: relative;/);
  assert.match(look, /\.load-say \{ position: absolute; top: 8px; right: 0;[^}]*-webkit-line-clamp: 2;[^}]*max-width: max\(calc\(30% - 16px\), calc\(100% - 296px\)\)/);
  assert.match(look, /\.load-line:has\(> \.load-note:not\(:empty\)\) > \.load-say, \.loading2:has\(> \.wait-note\.is-on\) \.load-say \{ position: static;/, 'a slow page, or an account that is still opening: the sentence stands in the line, under nothing');
  assert.match(look, /@media \(scripting: none\) \{ \.loading2 \.load-say \{ display: none; \} \}/, 'without scripts nothing loads, and the page says so itself');
  assert.match(read('app.js'), /h\('span', \{ class: 'load-say', text: text \}\), note\), CB\.bones\(look\.shape, look\.framed\)/, 'while the sign-in is checked');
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

test('a save that did not work yet is tried again in a minute, and the card does not say it is over', async () => {
  let asked = 0;
  const lost = {job: JOB, runs: [{}, {}, {}], done: 3, total: 3, retry: true, error: 'Could not confirm that the results were saved.'};
  const page = lab({hash: '#/', jobs: [JOB], names: {acme: 'Acme Payroll'}, watch: async () => { asked++; return lost; }});
  await page.CB.checkFollow.look(); await settle();
  const card = cls(page.dock, 'job-card')[0];
  assert.match(text(card), /AI check for Acme Payroll/);
  assert.match(text(card), /tries again in a minute/);
  assert.doesNotMatch(text(card), /needs a look/);
  assert.deepEqual(page.timers.map(t => t.ms), [60000], 'the same wait as inside the project');
  page.timers[0].run(); await settle();
  assert.equal(asked, 2, 'it did ask again');
});

test('one card stays in the corner: a look changes its words only when they differ, so focus stays where it is', async () => {
  let done = 0;
  const page = lab({hash: '#/', jobs: [JOB], names: {acme: 'Acme Payroll'}, watch: async () => ({job: JOB, runs: [{}, {}, {}], done: ++done, total: 3})});
  await page.CB.checkFollow.look(); await settle();
  const card = cls(page.dock, 'job-card')[0], parts = all(card).filter(n => ['a', 'button', 'b', 'span'].includes(n.tag));
  let written = 0;
  const title = parts.find(n => n.tag === 'b'), own = Object.getOwnPropertyDescriptor(dom.El.prototype, 'textContent');
  Object.defineProperty(title, 'textContent', {get() { return own.get.call(this); }, set(v) { written++; own.set.call(this, v); }});
  page.timers[0].run(); await settle();
  assert.equal(cls(page.dock, 'job-card').length, 1);
  assert.equal(cls(page.dock, 'job-card')[0], card, 'the same card');
  assert.deepEqual(all(card).filter(n => ['a', 'button', 'b', 'span'].includes(n.tag)), parts, 'the same link and the same button');
  assert.match(text(card), /Asking AI tools: 2 of 3/);
  assert.equal(written, 0, 'words that did not change are not written again');
  assert.equal(card.attrs.role, 'status');
});

test('a check that needs a look does not hide the one that still runs in another project', async () => {
  const other = {project: 'beta', round: '2026-12-31', runs: ['r9'], at: '2026-12-31T11:00:00.000Z'}, asked = [];
  let ended = false;
  const watch = async project => { asked.push(project);
    if (project === 'acme') return {job: JOB, error: 'This check was started twice.'};
    return ended ? {job: other, imported: {}} : {job: other, runs: [{}], done: 0, total: 1}; };
  const page = lab({hash: '#/', jobs: [JOB, other], names: {acme: 'Acme Payroll', beta: 'Beta Books'}, watch});
  await page.CB.checkFollow.look(); await settle();
  let card = cls(page.dock, 'job-card')[0];
  assert.deepEqual(asked, ['acme', 'beta']);
  assert.match(text(card), /AI check for Beta Books.*Asking AI tools: 0 of 1/);
  assert.equal(all(card).find(n => n.tag === 'a').attrs.href, '#/p/beta/home');
  assert.deepEqual(page.timers.map(t => t.ms), [15000]);
  page.timers[0].run(); await settle();
  assert.deepEqual(asked, ['acme', 'beta', 'beta'], 'the one that ended is not asked at every look');
  ended = true;
  page.timers[0].run(); await settle();
  card = cls(page.dock, 'job-card')[0];
  assert.match(text(card), /AI check finished: Beta Books/);
  assert.equal(page.timers.length, 0);
  await all(card).find(n => n.tag === 'button').fire('click'); await settle();
  card = cls(page.dock, 'job-card')[0];
  assert.match(text(card), /AI check needs a look: Acme Payroll/, 'the other one is still there to see');
  assert.equal(all(card).find(n => n.tag === 'a').attrs.href, '#/p/acme/home');
});

test('when no answer comes the card waits longer each time, then stops and says so with a way back', async () => {
  let works = true;
  const watch = async () => { if (!works) throw new Error('Failed to fetch'); return {job: JOB, runs: [{}, {}, {}], done: 1, total: 3}; };
  const page = lab({hash: '#/', jobs: [JOB], names: {acme: 'Acme Payroll'}, watch});
  await page.CB.checkFollow.look(); await settle();
  works = false;
  for (const wait of [15000, 30000, 60000, 120000]) {
    page.timers[0].run(); await settle();
    assert.deepEqual(page.timers.map(t => t.ms), [wait]);
    assert.match(text(cls(page.dock, 'job-card')[0]), /Asking AI tools: 1 of 3/, 'what it said last stays');
  }
  page.timers[0].run(); await settle();
  const card = cls(page.dock, 'job-card')[0];
  assert.equal(page.timers.length, 0, 'it does not ask for ever');
  assert.match(text(card), /AI check for Acme Payroll/);
  assert.match(text(card), /Citebase could not check how it is going/);
  assert.equal(all(card).find(n => n.tag === 'a').attrs.href, '#/p/acme/home');
  // An answer starts the count again; so does a page change.
  works = true;
  await page.go('#/activity'); await settle();
  assert.match(text(cls(page.dock, 'job-card')[0]), /Asking AI tools: 1 of 3/);
  works = false;
  page.timers[0].run(); await settle();
  assert.deepEqual(page.timers.map(t => t.ms), [15000]);
});

test('a first look without an answer shows no card yet, and still asks again', async () => {
  const page = lab({hash: '#/', jobs: [JOB], watch: async () => { throw new Error('Failed to fetch'); }});
  await page.CB.checkFollow.look(); await settle();
  assert.equal(cls(page.dock, 'job-card').length, 0);
  assert.deepEqual(page.timers.map(t => t.ms), [15000]);
});

/* ---------- when loading.js is late or missing ---------- */
test('without loading.js a part that is being read says its sentence, and nothing breaks', () => {
  const CB = require('./browser/_retry.cjs').real({h, clear: dom.clear}), host = h('div');
  assert.equal(CB.partWait, undefined, 'this page has no loading.js');
  CB.retry.load(host, {what: 'your to-dos', ask: () => new Promise(() => {}), draw() {}});
  const box = cls(host, 'loading2')[0];
  assert.equal(box.attrs.role, 'status');
  assert.equal(box.textContent, 'Loading your to-dos');
  assert.equal(cls(box, 'sr-only').length, 0, 'the sentence can be seen');
});

// The part of feedback.js from its stand-ins to the loading page, run on a small page.
function standIns(CB) {
  const source = read('feedback.js'), start = source.indexOf('  /* ---------- when loading.js is not here'), end = source.indexOf('  /* ---------- errors:');
  assert.ok(start > 0 && end > start, 'the stand-ins are where this test expects them');
  Object.assign(CB, {h, accountWait: {active: () => false, text: ''}});
  new Function('CB', 'h', 'setTimeout', 'clearTimeout', source.slice(start, end))(CB, h, () => 0, () => {});
  return CB;
}

test('feedback.js stands in for each loading part that is missing: plain sentences that a screen reader hears', () => {
  const CB = standIns({});
  const wait = CB.partWait('Reading saved answers…', 'list');
  assert.equal(wait.attrs.role, 'status'); assert.equal(wait.textContent, 'Reading saved answers…');
  const line = h('p', {role: 'status'});
  CB.waitLine(line, 'Reading saved answers…', true);
  assert.equal(line.textContent, 'Reading saved answers…');
  assert.equal(CB.bones('home', true), null);
  assert.equal(CB.bones.at('#/p/acme/home').shape, 'page'); assert.equal(CB.bones.section('answers'), 'page');
  const host = h('div');
  CB.loadingView(host, 'Loading your projects…', CB.bones.at('#/'));
  const box = cls(host, 'loading2')[0];
  assert.equal(box.attrs.role, 'status'); assert.match(box.textContent, /Loading your projects…/);
  assert.equal(cls(box, 'sr-only').length, 0, 'without blocks the sentence can be seen');
  let stopped = 0;
  const job = CB.jobSteps({title: 'Reading acme.com', steps: [{label: 'Open the website', state: 'done'}, {label: 'Read the pages', state: 'now'}], onCancel: () => { stopped++; }, cancel: 'Stop reading'});
  assert.equal(job.title.attrs.role, 'status'); assert.equal(job.title.textContent, 'Reading acme.com: Read the pages');
  job.set({steps: [{label: 'Write the report', state: 'now'}], elapsed: 4000});
  assert.equal(job.title.textContent, 'Reading acme.com: Write the report');
  all(job.el).find(n => n.tag === 'button' && n.textContent === 'Stop reading').listeners.click[0]();
  assert.equal(stopped, 1);
  assert.equal(typeof CB.jobSteps.clock(61000), 'string');
  assert.ok(CB.checkFollow.look() instanceof Promise); CB.checkFollow.stop();
});

test('the stand-ins step aside for loading.js: its parts are kept, and the loading page shows blocks again', () => {
  const {CB} = lab(), parts = {bones: CB.bones, partWait: CB.partWait, waitLine: CB.waitLine, jobSteps: CB.jobSteps, checkFollow: CB.checkFollow};
  standIns(CB);
  for (const [name, part] of Object.entries(parts)) assert.equal(CB[name], part, name);
  const host = h('div');
  CB.loadingView(host, 'Loading your projects…', 'projects');
  assert.equal(cls(host, 'load-say')[0].textContent, 'Loading your projects…');
  assert.equal(cls(host, 'bones')[0].attrs.class, 'bones is-projects');
});

test('every check in another project is asked at each look, and the card shows the one that still runs', async () => {
  const other = {project: 'beta', round: '2026-12-31', runs: ['r9'], at: '2026-12-31T11:00:00.000Z'}, asked = [];
  const watch = async project => { asked.push(project);
    return project === 'acme' ? {job: JOB, runs: [{}], done: 1, total: 1, retry: true, error: 'Could not confirm that the results were saved.'} : {job: other, runs: [{}], done: 0, total: 1}; };
  const page = lab({hash: '#/', jobs: [JOB, other], names: {acme: 'Acme Payroll', beta: 'Beta Books'}, watch});
  await page.CB.checkFollow.look(); await settle();
  assert.match(text(cls(page.dock, 'job-card')[0]), /AI check for Beta Books.*Asking AI tools: 0 of 1/);
  assert.deepEqual(page.timers.map(t => t.ms), [15000]);
  page.timers[0].run(); await settle();
  assert.deepEqual(asked, ['acme', 'beta', 'acme', 'beta'], 'so the answers of each one are saved when it finishes');
});

/* ---------- every shape has enough blocks: read from the sheet, without a browser ---------- */
// A small reader of page-loading.css: its rules with their screen widths, and which one decides `display` for a block.
function sheetRules(text, media = '', out = []) {
  for (let at = 0; ;) {
    const open = text.indexOf('{', at);
    if (open < 0) return out;
    let depth = 1, close = open + 1;
    for (; depth; close++) { if (text[close] === '{') depth++; else if (text[close] === '}') depth--; }
    const head = text.slice(at, open).trim(), body = text.slice(open + 1, close - 1);
    if (head.startsWith('@media')) sheetRules(body, head, out);
    else if (!head.startsWith('@')) out.push({media, selectors: head.split(/,(?![^(]*\))/).map(s => s.trim()), display: (/(?:^|;)\s*display:\s*([\w-]+)/.exec(body) || [])[1]});
    at = close;
  }
}
const onScreen = (media, width) => [...media.matchAll(/\((min|max)-width:\s*(\d+)px\)/g)].every(([, kind, px]) => kind === 'min' ? width >= +px : width <= +px);
// One part of a selector: a tag, classes and :is() lists. null: something this reader does not know, so the rule is left out.
function compound(text) {
  const lists = [];
  const rest = text.replace(/:is\(([^()]*)\)/g, (_, list) => { lists.push(list.split(',').map(one => compound(one.trim()))); return ''; });
  if (/[^\w.-]/.test(rest) || lists.some(list => list.includes(null))) return null;
  return {tag: (/^[a-z]+/.exec(rest) || [''])[0], classes: [...rest.matchAll(/\.([\w-]+)/g)].map(m => m[1]), lists};
}
const fits = (part, el) => (!part.tag || part.tag === el.tag) && part.classes.every(name => el.classes.includes(name)) && part.lists.every(list => list.some(one => fits(one, el)));
const weight = part => part.classes.length * 10 + (part.tag ? 1 : 0) + part.lists.reduce((sum, list) => sum + Math.max(...list.map(weight)), 0);
// The `display` the sheet gives a block that stands directly in its parent, on a screen this wide.
function displayOf(rules, kid, parent, width) {
  let best = {weight: -1, display: 'inline'};
  for (const rule of rules) {
    if (!rule.display || !onScreen(rule.media, width)) continue;
    for (const selector of rule.selectors) {
      const parts = selector.split('>').map(part => compound(part.trim()));
      if (parts.length !== 2 || parts.includes(null) || !fits(parts[0], parent) || !fits(parts[1], kid)) continue;
      const heavy = weight(parts[0]) + weight(parts[1]);
      if (heavy >= best.weight) best = {weight: heavy, display: rule.display};
    }
  }
  return best.display;
}
const WIDTHS = [320, 390, 768, 1024, 1440];
function blocksSeen(CB, rules, shape, framed, width) {
  const el = node => ({tag: node.tag, classes: (node.attrs.class || '').split(' ')}), blocks = CB.bones(shape, framed);
  return blocks.children.filter(kid => displayOf(rules, el(kid), el(blocks), width) !== 'none').map(kid => kid.attrs.class.split(' ').pop());
}

test('the reader of the sheet knows which blocks a page shows', () => {
  const {CB} = lab(), rules = sheetRules(bare(read('page-loading.css')));
  assert.deepEqual(blocksSeen(CB, rules, 'home', true, 1440), ['b-head', 'b-tabs', 'b-sub', 'c1', 'c2', 'c3', 'c4', 'c5']);
  assert.deepEqual(blocksSeen(CB, rules, 'site', true, 390), ['b-head', 'b-title', 'b-sub', 'c1', 'c2', 'c3'], 'a page with one section has no tabs');
  assert.deepEqual(blocksSeen(CB, rules, 'activity-body', false, 1440), ['t1', 't2', 't3', 't4', 'c1', 'c2'], 'a page whose title stands already');
  assert.deepEqual(blocksSeen(CB, rules, 'schedules', false, 1440), ['b-title', 'b-sub', 'c1'], 'Automatic checks: its heading, one line, the list of checks');
});

test('each of the 16 page shapes shows at least three blocks when it is first seen, on a phone and on a wide screen', () => {
  const {CB} = lab(), rules = sheetRules(bare(read('page-loading.css')));
  assert.equal(ROUTES.length, 16);
  for (const shape of [...ROUTES, 'page']) for (const width of WIDTHS) {
    const framed = CB.bones.at('#/p/acme/x').framed && ROUTES.indexOf(shape) < 12;   // a project page comes with the name and tabs of its project
    const seen = blocksSeen(CB, rules, shape, framed, width);
    assert.ok(seen.length >= 3, shape + ' at ' + width + ' shows only ' + seen.join(', '));
    // Inside a project whose name and tabs stand already, the section alone still shows its cards.
    assert.ok(blocksSeen(CB, rules, shape, false, width).length >= 2, shape + ' alone at ' + width);
  }
});

/* ---------- one shape from the first paint to the page ---------- */
test('boot.js gives the blocks the shape of the address in the turn in which they are first there, before a frame is painted', () => {
  // The page itself carries the blocks of the project list. boot.js stands in the head, so its observer is set up before
  // the blocks are read, and it changes them in the same turn of the browser in which they arrive: no frame shows the list.
  const bones = {className: 'bones is-projects'}, made = [];
  let there = false;
  const root = {classList: {add() {}}};
  const document = {readyState: 'loading', documentElement: root, addEventListener() {}, querySelector: selector => there && /\.bones/.test(selector) ? bones : null};
  class MutationObserver { constructor(run) { this.run = run; made.push(this); } observe(node, how) { this.node = node; this.how = how; } disconnect() { this.off = true; } }
  vm.runInNewContext(read('boot.js'), {window: {addEventListener() {}, MutationObserver}, MutationObserver, document, location: {hash: '#/p/acme/answers/questions'}, setTimeout() {}});
  assert.equal(made.length, 1, 'set up while boot.js runs, not later');
  assert.equal(made[0].node, root); assert.equal(made[0].how.childList, true); assert.equal(made[0].how.subtree, true);
  made[0].run();
  assert.equal(bones.className, 'bones is-projects'); assert.ok(!made[0].off, 'the blocks are not read yet: it keeps looking');
  there = true; made[0].run();
  assert.equal(bones.className, 'bones is-questions in-project'); assert.equal(made[0].off, true);
  const page = read('index.html');
  assert.ok(page.indexOf('<script src="boot.js">') < page.indexOf('<main id="main"'), 'boot.js runs before the blocks are read');
});

test('on the way to a page every loading view asks for the shape of the address that is opened', () => {
  const app = read('app.js'), body = name => { const start = app.indexOf('\n  function ' + name + '('); assert.ok(start > 0, name); return app.slice(start, app.indexOf('\n  }\n', start)); };
  // While the sign-in is checked, and while a part that is fetched later comes.
  assert.match(body('waitingFor'), /look = CB\.bones\.at\(location\.hash\)[\s\S]*CB\.bones\(look\.shape, look\.framed\)/);
  assert.match(read('late.js'), /CB\.loadingView\(host, [^\n]*, CB\.bones\.at\(location\.hash\)\.shape\)/);
  // A project address goes straight to its project: first with the name and tabs of the project, then inside them.
  assert.match(body('route'), /return project\(slug, CB\.nav\.resolve\(m\[2\], m\[3\]\)\)/);
  assert.match(body('project'), /loading\([^\n]*\{ shape: CB\.bones\.section\(where\.section\), framed: true \}/);
  assert.match(app, /CB\.loadingView\(host, [^\n]*, CB\.bones\.section\(where\.section\), again\)/);
  // The shape of the project list is asked for where the list is opened, and nowhere else.
  for (const name of ['overview', 'inbox']) assert.match(body(name), /loading\([^\n]*, 'projects', read\.again\)/, name);
  assert.equal((app.match(/loading\([^\n]*'projects'/g) || []).length, 2);
  for (const file of fs.readdirSync(APP).filter(name => name.endsWith('.js') && name !== 'loading.js')) {
    assert.doesNotMatch(read(file), /(?:loadingView|bones)\([^\n]*'projects'/, file);
    if (file !== 'app.js') assert.doesNotMatch(read(file), /\bloading\([^\n]*'projects'/, file);
  }
});
