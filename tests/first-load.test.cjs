/* What a page loads first, what it loads later, and what it says when a file does not arrive.
   The list of late parts is in one place, site/app/index.html; late.js says which page or button needs which part. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = path.join(__dirname, '..', 'site', 'app');
const read = file => fs.readFileSync(path.join(APP, file), 'utf8');
const OWN = ['boot.js', 'config.js'];   // files of their own, never part of a bundle
const LATE = ['sample', 'setup', 'results', 'tools'];

function groups() {
  const found = {}; let group = 'first';
  for (const line of read('index.html').split('\n')) {
    const mark = /^<!--(?:LATE (\w+)|END)-->$/.exec(line), script = /^<script src="([a-z0-9-]+\.js)"><\/script>$/.exec(line);
    if (mark) group = mark[1] || 'after';
    if (script && !OWN.includes(script[1])) (found[group] ||= []).push(script[1]);
  }
  return found;
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('every script of the dashboard is loaded first or belongs to one late part', () => {
  const found = groups(), listed = Object.values(found).flat();
  assert.deepEqual(Object.keys(found), ['first', ...LATE]);
  const files = fs.readdirSync(APP).filter(name => name.endsWith('.js') && !name.startsWith('bundle.') && !OWN.includes(name));
  assert.deepEqual(files.filter(name => !listed.includes(name)), [], 'in no group: add a script line to index.html');
  assert.deepEqual(listed.filter((name, i) => listed.indexOf(name) !== i), [], 'listed twice');
  assert.deepEqual(listed.filter(name => !files.includes(name)), [], 'listed, but there is no such file');
});

test('a file that loads first uses a late part only where the page waits for it', () => {
  // schedule-health.js waits in act; app.js waits in renderSection and mount; the others are drawn on a page that waits, or go through a door of late.js.
  const waits = {'app.js': /./, 'late.js': /./, 'flows.js': /workUI\.schedule/, 'site-report.js': /workUI/, 'pages.js': /workUI|settingsUI/,
    'guide.js': /workUI/, 'home.js': /searchSample/, 'schedule-health.js': /T = CB\.workUI\.scheduleTools/, 'core.js': /demoWork/, 'first-project.js': /load\(\['setup'\]\)\.then\(.*CB\.aiReading/};
  const doors = [...read('late.js').matchAll(/door\(F, '(\w+)'/g)].map(m => m[1]);
  assert.deepEqual(doors, ['newProject', 'report', 'schedule']);
  const found = groups(), owner = {};
  for (const [group, files] of Object.entries(found)) for (const file of files)
    for (const m of read(file).matchAll(/\b(?:CB|CB\.flows|F)\.([A-Za-z]+)\s*=[^=]/g)) (owner[m[1]] ||= new Set()).add(group);
  const wrong = [];
  for (const file of found.first) for (const [i, line] of read(file).split('\n').entries()) {
    if (/^\s*(?:\/\/|\/?\*)/.test(line)) continue;
    for (const m of line.matchAll(/\bCB\.(?:flows\.)?([A-Za-z]+)/g)) {
      if (!doors.includes(m[1]) && owner[m[1]] && !owner[m[1]].has('first') && !(waits[file] && waits[file].test(line))) wrong.push(file + ':' + (i + 1) + ' ' + m[0]);
    }
  }
  assert.deepEqual(wrong, []);
});

/* ---------- late.js ---------- */
function fakePage(late) {
  const scripts = [];
  const document = {
    querySelector: selector => { const m = /name="late-(\w+)"/.exec(selector); return m && late[m[1]] ? {content: late[m[1]]} : null; },
    createElement: tag => ({tag, dataset: {}, remove() { this.gone = true; }}),
    head: {appendChild: el => { scripts.push(el); }},
  };
  return {document, scripts};
}
function lateLab({late = {setup: 'bundle.setup.1.js', results: 'bundle.results.1.js', tools: 'bundle.tools.1.js', sample: 'bundle.sample.1.js'}, demo = false} = {}) {
  const {document, scripts} = fakePage(late), toasts = [];
  const watched = [], shapes = [];
  const CB = {demo, flows: {}, clear: host => { host.length = 0; return host; }, loadingView: (host, text, shape) => { host.push('loading'); shapes.push(shape); return {stop() {}}; }, bones: {at: hash => ({shape: hash === '#/' ? 'projects' : 'page'})},
    errorView: (error, again) => ({error, again}), redraw: {free: () => true}, retry: {watch: (el, again) => { watched.push(again); return el; }}, toast: (text, options) => { toasts.push({text, options}); return {close() {}}; }};
  const window = {CB, setTimeout: () => 0, clearTimeout() {}};
  vm.runInNewContext(read('late.js'), {window, document, location: {hash: '#/'}, navigator: {}, setTimeout: () => 0, clearTimeout() {}, Promise});
  return {CB, scripts, toasts, watched, shapes, arrives: el => { CB.late.came(el.dataset.late); el.onload(); }, broken: el => el.onload(), fails: el => el.onerror()};
}

test('a late part is fetched once, and asked for again after it failed', async () => {
  const {CB, scripts, arrives, fails} = lateLab();
  assert.equal(CB.late.ready(['tools']), false);
  const one = CB.late.load(['tools']), two = CB.late.load(['tools']);
  assert.deepEqual(scripts.map(s => s.src), ['bundle.tools.1.js']);
  fails(scripts[0]);
  await assert.rejects(one); await assert.rejects(two);
  assert.equal(CB.late.ready(['tools']), false);
  const again = CB.late.load(['tools', 'results']);
  assert.deepEqual(scripts.map(s => s.src), ['bundle.tools.1.js', 'bundle.tools.1.js', 'bundle.results.1.js']);
  arrives(scripts[1]); arrives(scripts[2]);
  await again;
  assert.equal(CB.late.ready(['tools', 'results']), true);
  await CB.late.load(['tools']);
  assert.equal(scripts.length, 3);
});

test('a file that is not the part itself, such as the sign-in page of a guest network, counts as lost', async () => {
  const {CB, scripts, arrives, broken} = lateLab(), one = CB.late.load(['tools']);
  broken(scripts[0]);
  await assert.rejects(one, /did not load/);
  assert.equal(CB.late.ready(['tools']), false);
  const two = CB.late.load(['tools']);
  arrives(scripts[1]); await two;
  assert.equal(CB.late.ready(['tools']), true);
});

test('a page whose part did not arrive asks again by itself and keeps the card until it is there', async () => {
  const {CB, scripts, watched, shapes, arrives, fails} = lateLab(), host = [], drawn = [];
  host.appendChild = el => { host.push(el); return el; };
  let here = true;
  CB.late.show(host, ['tools'], () => here, () => drawn.push('page'));
  assert.deepEqual(host.slice(), ['loading']);
  assert.deepEqual(shapes, ['projects'], 'grey blocks in the shape of the page in the address');
  fails(scripts[0]); await tick(); await tick();
  assert.match(host[0].error.message, /did not load/); assert.equal(watched.length, 1);
  const asked = watched[0](); fails(scripts[1]);
  await assert.rejects(asked); assert.ok(host[0].error, 'the card stays'); assert.equal(watched.length, 1);
  const again = watched[0](); arrives(scripts[2]); await again;
  assert.deepEqual([host.length, drawn], [0, ['page']]);
  here = false; await watched[0](); assert.deepEqual(drawn, ['page'], 'not on another page');
});

test('a page that is not split has every part already', async () => {
  const {CB, scripts} = lateLab({late: {}});
  assert.equal(CB.late.ready(LATE), true);
  await CB.late.load(LATE);
  assert.equal(scripts.length, 0);
});

test('every page of the menu says which parts it needs', () => {
  const window = {CB: {}};
  vm.runInNewContext(read('nav-map.js'), {window, URLSearchParams});
  const {CB} = lateLab();
  for (const work of [true, false]) for (const page of window.CB.navFor ? window.CB.navFor(work).pages : []) for (const [section] of page.sections) CB.late.page(section);
  assert.deepEqual([...CB.late.page('home')], []);
  assert.deepEqual([...CB.late.page('setup')].sort(), ['results', 'setup', 'tools']);
  assert.throws(() => CB.late.page('nothing-like-this'), /late\.js/);
  const text = read('nav-map.js'), sections = [...text.matchAll(/\['(\w+)', '[A-Z][^']*'\]/g)].map(m => m[1]);
  assert.ok(sections.length >= 14, String(sections));
  for (const section of sections) assert.ok(Array.isArray([...CB.late.page(section)]), section);
  for (const page of ['/activity', '/schedules', '/account', '/assistants']) CB.late.page(page);
});

test('a button whose window comes later opens it once it is there', async () => {
  const {CB, scripts, arrives} = lateLab(), opened = [];
  CB.flows.report('acme-payroll', true);
  CB.flows.report('acme-payroll', true);   // a second press while the first one waits
  assert.equal(scripts.length, 1);
  CB.flows.report = (...args) => opened.push(args);
  arrives(scripts[0]);
  await tick(); await tick();
  assert.deepEqual(opened, [['acme-payroll', true]]);
});

test('a button whose window does not arrive says so and offers to try again', async () => {
  const {CB, scripts, toasts, arrives, fails} = lateLab(), opened = [];
  CB.flows.newProject(1);
  fails(scripts[0]);
  await tick(); await tick();
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].text, /did not load/);
  assert.equal(toasts[0].options.action.label, 'Try again');
  toasts[0].options.action.run();
  CB.flows.newProject = (...args) => opened.push(args);
  arrives(scripts[1]);
  await tick(); await tick();
  assert.deepEqual(opened, [[1]]);
});

/* ---------- a signed-in customer never sees the sample ---------- */
test('only ?demo=1 opens the sample, also when the settings file is missing', () => {
  const line = /demo: ([^,]+),/.exec(read('core.js'))[1];
  assert.equal(line, "QS.get('demo') === '1'");
});

/* ---------- boot.js ---------- */
function bootLab(kept = {}, search = '') {
  const heard = {}, timers = [], made = [];
  const element = tag => ({tag, children: [], attrs: {}, style: {}, append(...kids) { this.children.push(...kids); }, appendChild(kid) { this.children.push(kid); },
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(kind, run) { this['on' + kind] = run; }});
  const note = {textContent: ''};
  const root = new Set(), frame = new Set(['is-in']), box = {getItem: key => kept[key] || null, setItem(key, value) { kept[key] = value; }, removeItem(key) { delete kept[key]; }};
  const document = {readyState: 'loading', documentElement: {classList: root, dataset: {}}, body: {replaceChildren(...kids) { made.push(kids); }, className: '', classList: {remove: name => frame.delete(name)}}, createElement: element,
    addEventListener(kind, run) { (heard[kind] ||= []).push(run); }, querySelector: () => note, title: 'Citebase dashboard'};
  const window = {addEventListener(kind, run) { (heard[kind] ||= []).push(run); }, __CB: {}, CB: {}, MutationObserver: class { constructor(run) { this.run = run; } observe() { this.run(); } disconnect() {} }};
  let reloads = 0;
  const context = vm.createContext({window, document, MutationObserver: window.MutationObserver, localStorage: box, sessionStorage: box, location: {hash: '', search, reload() { reloads++; }}, setTimeout: (run, ms) => { timers.push({run, ms}); return timers.length; }, clearTimeout() {}});
  vm.runInContext(read('boot.js'), context);
  vm.runInContext(fs.readFileSync(path.join(APP, '../appearance.js'), 'utf8'), context);
  const say = (kind, event = {}) => (heard[kind] || []).forEach(run => run(event));
  const words = node => typeof node === 'string' ? node : (node.textContent || '') + (node.children || []).map(words).join(' ');
  const find = (node, tag) => node.tag === tag ? node : (node.children || []).map(kid => find(kid, tag)).find(Boolean);
  return {window, document, root, frame, say, timers, note, made, shown: () => made.map(kids => kids.map(words).join(' ')).join(' '), button: () => made.flat().map(kid => find(kid, 'button')).find(Boolean), reloads: () => reloads};
}
const script = {tagName: 'SCRIPT', dataset: {}, src: 'https://citebase.example/app/bundle.1.js'};

test('a first script, style or settings file that does not arrive gives a sentence and a Reload button', () => {
  for (const target of [script, {tagName: 'LINK', rel: 'stylesheet', dataset: {}}]) {
    const lab = bootLab();
    lab.say('error', {target});
    lab.say('DOMContentLoaded');
    assert.match(lab.shown(), /The dashboard did not load\. Reload the page\./);
    lab.button().onclick();
    assert.equal(lab.reloads(), 1);
    assert.equal(lab.window.CB_BOOT.failed, true);
  }
});

test('a script that arrives broken or empty is found once the page is read', () => {
  for (const spoil of [w => { delete w.__CB; w.CB.started = true; }, w => { w.CB = undefined; }, () => {}]) {
    const lab = bootLab();
    spoil(lab.window);
    lab.say('DOMContentLoaded');
    assert.match(lab.shown(), /did not load/);
  }
});

test('a picture, a late part or an error of the page itself is not a page that did not load', () => {
  const lab = bootLab();
  lab.say('error', {target: {tagName: 'IMG', dataset: {}}});
  lab.say('error', {target: {tagName: 'SCRIPT', dataset: {late: 'tools'}}});
  lab.say('error', {target: {tagName: 'LINK', rel: 'icon', dataset: {}}});
  lab.say('error', {target: lab.window, message: 'x is not a function'});
  lab.window.CB.started = true;
  lab.say('DOMContentLoaded');
  assert.equal(lab.shown(), '');
});

test('a slow page says so, and later offers Reload while it goes on waiting', () => {
  const lab = bootLab();
  lab.timers.sort((a, b) => a.ms - b.ms);
  assert.equal(lab.timers.length, 2);
  lab.timers[0].run();
  assert.match(lab.note.textContent, /longer than usual/);
  lab.window.CB.started = true;
  lab.timers[1].run();
  assert.equal(lab.shown(), '');
});

test('somebody who was never signed in here starts without the menu, everybody else with it', () => {
  assert.deepEqual([...bootLab().frame], []);
  for (const [kept, search] of [[{'cb.frame': '1'}, ''], [{'cb.t': 'x'}, ''], [{}, '?demo=1'], [{}, '?code=1&state=2']]) assert.deepEqual([...bootLab(kept, search).frame], ['is-in']);
  const kept = {}, lab = bootLab(kept);
  lab.window.CitebaseFrame.remember(true);
  assert.deepEqual(kept, {'cb.frame': '1'}, 'nothing about the person');
  lab.window.CitebaseFrame.remember(false);
  assert.deepEqual(kept, {});
  assert.match(read('shell.js'), /function signedOut\(\) \{\s+remember\(false\)/);
});

test('a page whose scripts all stay away ends in a sentence and a button', () => {
  assert.match(read('index.html'), /<main id="main"[^>]*><div class="load-lost"><h2>The dashboard did not load<\/h2><p>[^<]+<\/p><a class="btn" href="">Reload<\/a>/);
  assert.match(read('feedback.css'), /\.load-lost \{[^}]*animation: load-lost 1ms 15s backwards !important/); // also with less motion
  assert.ok(bootLab().root.has('booted'));
  assert.match(read('feedback.css'), /\.booted \.load-lost \{ display: none; \}/);
});

test('boot.js is tiny and needs nothing of the dashboard', () => {
  assert.ok(read('boot.js').length < 4000);
  assert.doesNotMatch(read('boot.js'), /CB\.h\(|innerHTML/);
  const html = read('index.html');
  assert.ok(html.indexOf('src="boot.js"') < html.indexOf('rel="stylesheet"'), 'it has to listen before the first file is asked for');
});

test('the page itself has the words and the grey placeholders, before any script', () => {
  const html = read('index.html'), main = /<main id="main"[^>]*>([\s\S]*?)<\/main>/.exec(html)[1];
  assert.match(main, /Loading your projects/);
  assert.match(main, /class="bones is-projects" aria-hidden="true"/);   // in the shape of the Projects page; boot.js picks another for another address
  assert.ok(html.indexOf('Loading your projects') < html.indexOf('src="config.js"'));
});

/* ---------- a new version ---------- */
function versionLab({own = 'aaa', answer = {version: 'bbb'}} = {}) {
  const heard = {}, timers = [], asked = [], shown = [];
  const lab = {answer, busy: false, hidden: false, heard, timers, asked, shown, now: 0, reloads: 0};
  const CB = {h: (tag, attrs, ...kids) => ({tag, attrs, kids, isConnected: true, remove() { this.isConnected = false; }}), icon: () => ({}), redraw: {typing: () => lab.busy}};
  const document = {querySelector: s => /name="version"/.test(s) ? (own ? {content: own} : null) : null, get hidden() { return lab.hidden; },
    addEventListener(kind, run) { (heard[kind] ||= []).push(run); }, body: {appendChild(el) { shown.push(el); }}};
  vm.runInNewContext(read('new-version.js'), {window: {CB, addEventListener(kind, run) { (heard[kind] ||= []).push(run); }}, document, location: {reload() { lab.reloads++; }},
    Date: {now: () => lab.now}, fetch: async (url, init) => { asked.push([url, init]); if (lab.answer instanceof Error) throw lab.answer; return {ok: true, json: async () => lab.answer}; },
    setInterval: (run, ms) => { timers.push({run, ms}); return timers.length; }, clearInterval() {}, setTimeout, Promise});
  lab.say = kind => (heard[kind] || []).forEach(run => run({}));
  lab.visible = () => shown.filter(el => el.isConnected);
  lab.back = async () => { lab.now += 61000; lab.say('visibilitychange'); await tick(); await tick(); };
  lab.CB = CB;
  return lab;
}

test('a page that comes back to the front hears of a new version and offers Reload', async () => {
  const lab = versionLab();
  await lab.back();
  assert.deepEqual([lab.asked[0][0], lab.asked[0][1].cache], ['version.json', 'no-store']);
  assert.equal(lab.visible().length, 1);
  await lab.back();
  assert.equal(lab.visible().length, 1, 'said once');
  const text = JSON.stringify(lab.visible()[0]);
  assert.match(text, /A new version is ready/);
  const press = (function find(el) { return el && el.attrs && el.attrs.text === 'Reload' ? el : (el && el.kids || []).flat().map(find).find(Boolean); })(lab.visible()[0]);
  press.attrs.onclick();
  assert.equal(lab.reloads, 1);
});

test('nothing is said for the same version, no answer, a strange answer or a page without a version', async () => {
  for (const options of [{answer: {version: 'aaa'}}, {answer: new Error('offline')}, {answer: {}}, {answer: null}, {own: ''}]) {
    const lab = versionLab(options);
    await lab.back();
    assert.equal(lab.visible().length, 0, JSON.stringify(options));
  }
});

test('it is looked at every 15 minutes, never while the tab is hidden', async () => {
  const lab = versionLab(), quarter = lab.timers.find(t => t.ms === 15 * 60000);
  assert.ok(quarter);
  lab.hidden = true; lab.now += 900000; quarter.run(); await tick(); await tick();
  assert.equal(lab.asked.length, 0);
  lab.hidden = false; quarter.run(); await tick(); await tick();
  assert.equal(lab.visible().length, 1);
});

test('it waits while something is half typed or a window is open, and steps aside when that starts', async () => {
  const lab = versionLab(), soon = lab.timers.find(t => t.ms < 60000);
  lab.busy = true;
  await lab.back();
  assert.equal(lab.visible().length, 0);
  lab.busy = false; soon.run();
  assert.equal(lab.visible().length, 1);
  lab.busy = true; soon.run();
  assert.equal(lab.visible().length, 0);
  lab.busy = false; soon.run();
  assert.equal(lab.visible().length, 1);
});

/* ---------- cookies ---------- */
test('cookies that are switched off are recognized before anybody is asked to sign in', () => {
  const look = (cookieEnabled, storage) => {
    const window = {addEventListener() {}};
    if (storage) window.localStorage = storage; else Object.defineProperty(window, 'localStorage', {get() { throw new Error('SecurityError'); }});
    vm.runInNewContext(read('session.js'), {window, navigator: {cookieEnabled}, document: {}});
    return window.CitebaseSession.cookiesOff();
  };
  assert.equal(look(true, {}), false);
  assert.equal(look(false, {}), true);
  assert.equal(look(true, null), true);
  assert.match(read('cookies-off.js'), /Citebase needs cookies to keep you signed in/);
});
