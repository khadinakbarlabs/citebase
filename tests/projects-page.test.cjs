'use strict';
// The Projects page with saved projects (projects-page.js, the Full view's list in full-ui.js, the page's head in app.js):
// no outer box, one line of plain words in place of the number tiles, one main button, one quiet menu, one view control.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {all, h, clear} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app'), read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const bare = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));
const buttons = root => all(root).filter(n => n.tag === 'button');
const said = root => buttons(root).map(n => n.textContent);
const shown = root => all(root).filter(n => n.tag === 'tr' && n.children.some(c => c.attrs.scope === 'row')).map(n => n.children[0].children[0].textContent);

const LIST = [
  {project: 'harbor', label: 'Harbor Studio', site: 'https://harbor.example', health_score: 61, last_site_check: '2027-01-02', rounds: 2, due: ['AI check is due']},
  {project: 'beacon', label: 'Beacon Studio', rounds: 0},
  {project: 'kiln', label: 'Old Kiln', site: 'https://kiln.example', health_score: 90, last_site_check: '2027-01-03', rounds: 1},
];
const DONE = LIST.filter(p => p.project === 'kiln');

function lab(stored = {}) {
  let kept = {view: 'simple', projects: 'cards', viewAsked: false, ...stored}, redrawn = 0;
  const CB = {h, clear, s: h, demo: false, hasProjectWork: false, sessionId: () => 'one', host: v => String(v).replace(/^https?:\/\//, ''),
    day: v => v, short: v => v, days: {saved: v => v}, pagesRead: n => n + ' pages read', fullUI: {changed: () => { redrawn += 1; }},
    journey: {cards: rows => h('ul', {class: 'pc-grid', 'aria-label': 'Saved projects'}, rows.map(p => h('li', {class: 'pc', text: p.label})))}};
  const window = {CB, CitebasePrefs: {get: () => ({...kept}), set: next => { kept = {...next}; }}};
  vm.runInContext(read('projects-page.js'), vm.createContext({window}), {filename: 'projects-page.js'});
  const P = CB.projectsPage;
  return {CB, P, prefs: () => kept, redrawn: () => redrawn, draw: (list = LIST) => P.directory(list, {url: (slug, tab) => '#/p/' + slug + '/' + tab})};
}

test('the line names only the counts above zero, and nothing when every count is zero', () => {
  const {P} = lab();
  const words = list => Array.from(P.line(list), part => part.text);
  assert.deepEqual(words(LIST), ['1 due for a check', '1 has no site audit', '1 has no AI check']);
  assert.deepEqual(words([LIST[1], {project: 'x'}]), ['2 have no site audit', '2 have no AI check']);
  assert.deepEqual(words(DONE), []);
  assert.deepEqual(words([]), []);
});

test('the list has no number tiles: one line of words, and it is hidden when there is nothing to name', () => {
  const {draw} = lab(), page = draw();
  assert.equal(page.attrs['aria-label'], 'Project directory');
  for (const gone of ['portfolio-filter-bar', 'filter-count', 'filter-name', 'fv-tile']) assert.equal(cls(page, gone).length, 0, gone);
  const line = cls(page, 'portfolio-line')[0];
  assert.equal(line.hidden, false);
  assert.equal(line.textContent, '1 due for a check·1 has no site audit·1 has no AI checkShow all 3');
  assert.equal(cls(draw(DONE), 'portfolio-line')[0].hidden, true, 'all counts are zero: no line');
});

test('a count in the line narrows the list, a second press or "Show all" brings every project back', async () => {
  const {draw} = lab(), page = draw(), line = cls(page, 'portfolio-line')[0];
  const part = text => buttons(line).find(b => b.textContent === text), all3 = part('Show all 3');
  assert.equal(shown(page).length, 3); assert.equal(all3.hidden, true, 'nothing is narrowed yet');
  await part('1 has no site audit').fire('click');
  assert.deepEqual(shown(page), ['Beacon Studio']);
  assert.equal(part('1 has no site audit').attrs['aria-pressed'], 'true'); assert.equal(all3.hidden, false);
  assert.equal(cls(page, 'portfolio-count')[0].textContent, '1 of 3 projects');
  await part('1 has no site audit').fire('click');
  assert.equal(shown(page).length, 3); assert.equal(part('1 has no site audit').attrs['aria-pressed'], 'false');
  await part('1 due for a check').fire('click');
  assert.deepEqual(shown(page), ['Harbor Studio']);
  await all3.fire('click');
  assert.equal(shown(page).length, 3); assert.equal(all3.hidden, true);
});

test('one control chooses how the projects are shown: cards, a table or the Full view', async () => {
  const {draw, prefs, redrawn} = lab(), page = draw();
  const groups = all(page).filter(n => n.attrs.role === 'group' && n.attrs['aria-label'] === 'Show projects as');
  assert.equal(groups.length, 1);
  assert.deepEqual(said(groups[0]), ['Cards', 'Table', 'Full view']);
  const pressed = () => buttons(groups[0]).filter(b => b.attrs['aria-pressed'] === 'true').map(b => b.textContent);
  const table = all(page).find(n => n.tag === 'table'), cards = cls(page, 'portfolio-cards')[0];
  assert.deepEqual(pressed(), ['Cards']); assert.equal(table.hidden, true); assert.equal(cards.hidden, false);
  await buttons(groups[0])[1].fire('click');
  assert.deepEqual(pressed(), ['Table']); assert.equal(table.hidden, false); assert.equal(cards.hidden, true);
  assert.equal(prefs().projects, 'table'); assert.equal(prefs().view, 'simple'); assert.equal(redrawn(), 0, 'cards and table swap in place');
  assert.equal(prefs().viewAsked, false, 'the offer of the Full view is not answered by this');
  await buttons(groups[0])[2].fire('click');
  assert.equal(prefs().view, 'full'); assert.equal(prefs().viewAsked, true); assert.equal(redrawn(), 1, 'the Full view draws the page again');
  // No second switch anywhere in the list: spacing is chosen in Customize.
  for (const word of ['Comfortable', 'Compact', 'Simple view']) assert.ok(!said(page).includes(word), word);
});

test('the same control leads back from the Full view to the cards or the table', async () => {
  const {P, prefs, redrawn} = lab({view: 'full', projects: 'table'});
  const control = P.viewControl();
  assert.deepEqual(buttons(control).filter(b => b.attrs['aria-pressed'] === 'true').map(b => b.textContent), ['Full view']);
  await buttons(control)[2].fire('click');
  assert.equal(redrawn(), 0, 'the chosen one does nothing');
  await buttons(control)[0].fire('click');
  assert.deepEqual([prefs().view, prefs().projects, redrawn()], ['simple', 'cards', 1]);
});

test('search, order and "Clear filters" still work, and the count says how many are shown', async () => {
  const {draw} = lab({projects: 'table'}), page = draw();
  const search = all(page).find(n => n.tag === 'input'), order = all(page).find(n => n.tag === 'select');
  assert.equal(cls(page, 'portfolio-count')[0].textContent, '3 projects');
  search.value = 'studio'; await search.fire('input');
  assert.deepEqual(shown(page).sort(), ['Beacon Studio', 'Harbor Studio']);
  order.value = 'name'; await order.fire('change');
  assert.deepEqual(shown(page), ['Beacon Studio', 'Harbor Studio']);
  search.value = 'nothing like this'; await search.fire('input');
  const none = cls(page, 'portfolio-no-results')[0];
  assert.equal(none.hidden, false);
  await buttons(none)[0].fire('click');
  assert.equal(shown(page).length, 3); assert.equal(none.hidden, true);
});

test('the Full view list has one line of words in place of its three tiles', () => {
  const window = {CB: {}};
  vm.runInContext(read('full-data.js'), vm.createContext({window}), {filename: 'full-data.js'});
  const line = window.CB.fullData.line;
  const sum = {projects: 4, loaded: 4, needing: 2, things: 5, dropping: 1, queuesKnown: 4};
  assert.deepEqual([...line(sum, 0)], ['5 waiting for your yes in 2 projects', '1 dropping since the last check']);
  assert.deepEqual([...line({...sum, needing: 1, things: 1, dropping: 0}, 0)], ['1 waiting for your yes in 1 project']);
  assert.deepEqual([...line({...sum, things: 0, needing: 0, dropping: 0}, 0)], [], 'nothing to name: no line');
  // Not everything is read yet: the number is a floor, and it says so.
  assert.deepEqual([...line({...sum, queuesKnown: 3}, 1)], ['At least 5 waiting for your yes in 2 projects', 'At least 1 dropping since the last check']);
  assert.deepEqual([...line({projects: 4, loaded: 0, needing: 0, things: 0, dropping: 0, queuesKnown: 0}, 0)], [], 'nothing is read yet');
  const ui = read('full-ui.js'), list = ui.slice(ui.indexOf('function directory('), ui.indexOf('/* ---------- Inbox'));
  assert.match(list, /FD\.line\(sum, unread\)/);
  assert.match(list, /CB\.projectsPage\.viewControl\(\)/);
  assert.doesNotMatch(list, /fv-tile|densitySwitch\(|'card fv-card'/, 'no tiles, no second switch, no outer box');
});

test('the head of the page: one main button, and what is used less waits in one quiet menu', () => {
  const app = read('app.js'), start = app.indexOf('\n  function overview('), page = app.slice(start, app.indexOf('\n  }\n', start));
  assert.match(page, /text: 'Add a project'/);
  assert.doesNotMatch(app, /\+ New project|Try the setup|Take the dashboard tour|sample-tour-link|viewSwitch\(/);
  assert.match(page, /toolMenu\(h\('summary', \{ class: 'project-tool-trigger', text: 'More' \}\), 'portfolio-more'\)/);
  assert.match(page, /more\.action\('Try practice setup'/); assert.match(page, /more\.action\('Take the tour'/);
  // One filled button in the head: every other entry is quiet.
  assert.equal((page.match(/class: 'btn'/g) || []).length, 2, 'the link of the sample and the button of an account: one of them is drawn');
  assert.match(page, /CB\.projectsPage\.directory\(list, /);
  assert.match(read('index.html'), /<script src="full-data\.js"><\/script>\n<script src="projects-page\.js"><\/script>\n<script src="full-ui\.js"><\/script>/);
});

test('no outer box around the list, and no rule left for the tiles or the old switches', () => {
  const css = file => bare(read(file));
  for (const [file, name] of [['portfolio.css', '.portfolio-directory'], ['full.css', '.fv-card']]) {
    for (const [, selector, body] of css(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!selector.split(',').some(s => s.trim() === name)) continue;
      assert.doesNotMatch(body, /(^|[;\s])(background|border|border-radius|box-shadow)\s*:/, file + ' ' + name + ' is not a box');
    }
  }
  const every = fs.readdirSync(APP).filter(f => f.endsWith('.css')).map(css).join('\n');
  for (const gone of ['portfolio-filter-bar', 'filter-count', 'filter-name', 'fv-tile', 'fv-switch', 'portfolio-view', 'sample-tour-link']) {
    assert.doesNotMatch(every, new RegExp('\\.' + gone + '\\b'), gone);
  }
  // Rows are parted by hairlines.
  assert.match(css('portfolio.css'), /\.portfolio-toolbar \{[^}]*border-block: 1px solid var\(--line\)/);
  // The blocks of the loading page have no tiles either, so nothing jumps when the list lands.
  assert.doesNotMatch(css('page-loading.css'), /\.is-projects > :is\([^)]*\.b-tile/);
  assert.doesNotMatch(css('page-loading.css'), /\.is-projects > \.b-tile/);
});

test('the small menu works with the arrow keys: down opens it and goes in, up and down move, Escape goes back', () => {
  const {P} = lab(), focused = [];
  const watch = el => { el.focus = () => { focused.push(el); }; return el; };
  const summary = watch(h('summary', {class: 'project-tool-trigger', text: 'More'})), menu = P.menu(summary, 'portfolio-more');
  const ran = [], items = ['Try practice setup', 'Take the tour', 'Load a backup'].map(label => watch(menu.action(label, () => ran.push(label))));
  const list = menu.menu.children[1];
  list.querySelectorAll = () => items;
  menu.menu.open = false;
  const press = (key, target) => { const e = {key, target, prevented: false, preventDefault() { this.prevented = true; }}; menu.menu.listeners.keydown.forEach(fn => fn(e)); return e; };
  const at = () => focused[focused.length - 1];
  assert.deepEqual([menu.menu.attrs.class, list.attrs.class], ['project-tools portfolio-more', 'project-tool-list']);
  assert.equal(press('ArrowUp', summary).prevented, false, 'up on the closed menu is left to the page');
  assert.deepEqual([press('ArrowDown', summary).prevented, menu.menu.open, at() === items[0]], [true, true, true]);
  press('ArrowDown', items[0]); assert.equal(at(), items[1]);
  press('ArrowDown', items[1]); press('ArrowDown', items[2]);
  assert.equal(at(), items[0], 'after the last comes the first');
  press('ArrowUp', items[0]); assert.equal(at(), items[2]);
  assert.equal(press('ArrowDown', h('input', {})).prevented, false, 'a key pressed elsewhere is not the menu\'s');
  assert.deepEqual([press('Escape', items[2]).prevented, menu.menu.open, at() === summary], [true, false, true]);
  items[1].listeners.click[0]();
  assert.deepEqual([ran, menu.menu.open, at() === summary], [['Take the tour'], false, true]);
  assert.match(read('app.js'), /function toolMenu\(summary, cls\) \{ return CB\.projectsPage\.menu\(summary, cls\); \}/, 'one menu, used by the page head, the project page and the cards');
});
