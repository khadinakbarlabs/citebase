'use strict';
// The one chart set of the dashboard and the tables that become rows on a phone (site/app/charts.js).
// A chart only draws what a page gives it: no number is counted, rounded or blended here.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {El, all, h, clear} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
Object.defineProperty(El.prototype, 'style', {get() { return this._style = this._style || {setProperty(name, value) { this[name] = value; }}; }, configurable: true});
El.prototype.contains = function (node) { return all(this).includes(node); };

const source = read('charts.js');
const tips = [];
const pct = x => x == null || isNaN(x) ? '–' : Math.round(x * 100) + '%';
const CB = {h, s: h, clear, pct, num: x => x == null ? '–' : String(Math.round(x)), tip: (at, title, lines) => tips.push({at, title, lines}), untip: () => tips.push(null)};
const page = {addEventListener() {}, removeEventListener() {}};
new Function('window', 'document', source)({CB, innerWidth: 1280, addEventListener() {}}, page);

const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));
const tags = (root, tag) => all(root).filter(n => n.tag === tag);
const words = root => all(root).filter(n => n.tag === '#text' || n._text).map(n => n._text).filter(Boolean);
const key = (el, name) => { const e = {key: name, prevented: false, preventDefault() { this.prevented = true; }}; el.listeners.keydown.forEach(fn => fn(e)); return e; };

test('the chart set has its own file, and core.js draws no chart', () => {
  for (const name of ['lineChart', 'barChart', 'spark', 'bar', 'ring', 'table', 'phoneRows', 'heatCell', 'chartShape', 'shapeUnder']) assert.equal(typeof CB[name], 'function', name);
  assert.doesNotMatch(read('core.js'), /CB\.(lineChart|barChart|spark|table|phoneRows|heatCell|chartShape) = /);
  const page = read('index.html');
  assert.ok(page.includes('<script src="core.js"></script>\n<script src="charts.js"></script>'), 'charts.js is loaded right after core.js');
});

/* ---------- tables as rows on a phone ---------- */
const COLS = [{key: 'name', label: 'Search'}, {key: 'views', label: 'Views', num: true}, {key: 'place', label: 'Position', num: true, render: r => 'No. ' + r.place}];
const ROWS = [{name: 'payroll software', views: 880, place: 4}, {name: 'payroll app', views: 120, place: 9}];
const bodyRows = box => tags(box, 'tbody')[0].children;

test('every cell of a table says the name of its column, and the row has a name and a main number', () => {
  const box = CB.table(COLS, ROWS, {sort: 'views'}), table = tags(box, 'table')[0];
  assert.ok(table.classList.contains('t-rows'));
  const first = bodyRows(box)[0].children;
  assert.deepEqual(first.map(c => c.attrs['data-label']), ['Search', 'Views', 'Position']);
  assert.ok(first[0].classList.contains('t-name') && first[1].classList.contains('t-main') && !first[2].classList.contains('t-main'));
});

test('the numbers in the cells are the ones the page gave, in its own words', () => {
  const box = CB.table(COLS, ROWS, {sort: 'views'});
  assert.deepEqual(bodyRows(box).map(tr => tr.children.map(c => c.textContent)), [['payroll software', '880', 'No. 4'], ['payroll app', '120', 'No. 9']]);
});

test('the table stays a table for a screen reader when its rows are drawn as blocks', () => {
  const box = CB.table(COLS, ROWS), table = tags(box, 'table')[0];
  assert.equal(table.attrs.role, 'table');
  assert.deepEqual([tags(box, 'thead')[0].attrs.role, tags(box, 'tbody')[0].attrs.role], ['rowgroup', 'rowgroup']);
  assert.ok(tags(box, 'tr').every(tr => tr.attrs.role === 'row'));
  assert.ok(tags(box, 'th').every(th => th.attrs.role === 'columnheader'));
  assert.ok(tags(box, 'td').every(td => td.attrs.role === 'cell'));
});

test('a page can name the column of the main number, and a line over the whole row has no column', () => {
  const box = CB.table(COLS.map(c => c.key === 'place' ? Object.assign({main: true}, c) : c), ROWS);
  assert.ok(bodyRows(box)[0].children[2].classList.contains('t-main'));
  const none = CB.table(COLS, [], {empty: 'No search matches.'}), cell = bodyRows(none)[0].children[0];
  assert.ok(cell.classList.contains('t-wide'));
  assert.equal(cell.attrs['data-label'], undefined);
});

test('rows drawn again get their marks again, and a table built by hand gets them too', () => {
  const box = CB.table(COLS, ROWS);
  box.redraw([{name: 'new search', views: 5, place: 30}]);
  assert.deepEqual(bodyRows(box)[0].children.map(c => c.attrs['data-label']), ['Search', 'Views', 'Position']);
  const own = h('table', {}, h('thead', {}, h('tr', {}, h('th', {text: 'Page'}), h('th', {class: 'is-number', text: 'Clicks'}))),
    h('tbody', {}, h('tr', {}, h('th', {scope: 'row', text: '/pricing'}), h('td', {class: 'is-number', 'data-label': 'Clicks in 28 days', text: '31'}))));
  CB.phoneRows(own);
  const cells = tags(own, 'tbody')[0].children[0].children;
  assert.deepEqual(cells.map(c => c.attrs.role), ['rowheader', 'cell']);
  assert.equal(cells[1].attrs['data-label'], 'Clicks in 28 days', 'a name the page chose is kept');
  assert.equal(cells[1].textContent, '31');
});

test('a phone gets "Sort by" in the place of the column heads, and ten rows before "Show all"', () => {
  const many = Array.from({length: 12}, (_, i) => ({name: 'search ' + i, views: i, place: i}));
  const box = CB.table(COLS, many, {sort: 'views'}), pick = tags(box, 'select')[0], more = cls(box, 't-more')[0];
  assert.equal(pick.attrs['aria-label'], 'Sort by');
  assert.deepEqual(pick.children.map(o => o.textContent), ['Search', 'Views', 'Position']);
  assert.equal(bodyRows(box)[0].children[0].textContent, 'search 11');
  pick.value = 'name'; pick.listeners.change.forEach(fn => fn());
  assert.equal(bodyRows(box)[0].children[0].textContent, 'search 0');
  assert.equal(more.textContent, 'Show all 12');
  assert.equal(more.hidden, false);
  more.listeners.click.forEach(fn => fn());
  assert.ok(box.classList.contains('is-all') && more.hidden);
  assert.equal(bodyRows(box).length, 12, 'every row is in the page; the sheet shows ten on a phone');
  assert.equal(cls(CB.table(COLS, ROWS), 't-more')[0].hidden, true);
  assert.equal(tags(CB.table(COLS, ROWS, {plain: true}), 'select').length, 0);
});

/* ---------- line chart: read by day ---------- */
const DAYS = {labels: ['Dec 1', 'Dec 2', 'Dec 3'], series: [{name: 'Clicks', cls: 'cb', vals: [10, 14, 9]}], max: 20, fmt: v => v == null ? '–' : v + ' clicks', aria: 'Clicks per day',
  tipTitle: i => 'Day ' + (i + 1), tipExtra: i => ['Position ' + (i + 2)]};

test('a line chart keeps its words for screen readers and can be read with the arrow keys', () => {
  const svg = CB.lineChart(DAYS);
  assert.deepEqual([svg.attrs.role, svg.attrs['aria-label'], svg.attrs.tabindex], ['img', 'Clicks per day', '0']);
  tips.length = 0;
  assert.equal(key(svg, 'ArrowLeft').prevented, true);
  assert.deepEqual([tips[0].title, tips[0].lines], ['Day 3', ['Clicks: 9 clicks', 'Position 4']], 'the first press reads the latest day');
  key(svg, 'ArrowLeft'); key(svg, 'ArrowLeft'); key(svg, 'ArrowLeft');
  assert.deepEqual(tips.slice(1).map(t => t.title), ['Day 2', 'Day 1', 'Day 1'], 'it stops at the first day');
  key(svg, 'End');
  assert.equal(tips[tips.length - 1].lines[0], 'Clicks: 9 clicks');
  assert.equal(key(svg, 'a').prevented, false, 'other keys are left to the page');
  svg.listeners.blur.forEach(fn => fn());
  assert.equal(tips[tips.length - 1], null, 'the note goes when the chart loses focus');
});

test('a finger or a pointer on the chart shows the value of the day under it', () => {
  const svg = CB.lineChart(Object.assign({width: 460}, DAYS)), hit = cls(svg, 'hit')[0];
  svg.getBoundingClientRect = () => ({left: 0, top: 0, width: 460, height: 230});
  tips.length = 0;
  hit.listeners.pointermove.forEach(fn => fn({clientX: 452, clientY: 40, pointerType: 'touch'}));
  hit.listeners.pointermove.forEach(fn => fn({clientX: 30, clientY: 40, pointerType: 'touch'}));
  assert.deepEqual(tips.map(t => t.lines[0]), ['Clicks: 9 clicks', 'Clicks: 10 clicks']);
  hit.listeners.pointerleave.forEach(fn => fn({pointerType: 'touch'}));
  assert.equal(tips.length, 2, 'a finger that lifts leaves the value in view');
  hit.listeners.pointerleave.forEach(fn => fn({pointerType: 'mouse'}));
  assert.equal(tips[2], null);
});

test('a picture nobody reads a value from takes no focus', () => {
  const svg = CB.lineChart(Object.assign({still: true}, DAYS));
  assert.equal(svg.attrs.tabindex, undefined);
  assert.equal(cls(svg, 'hit').length, 0);
});

/* ---------- grid ---------- */
test('a cell of a grid always shows its number, and its colour only gets stronger with the share', () => {
  const cell = share => CB.heatCell({share, text: '3/5', said: '3 of 5 recommended you', title: 'ChatGPT: recommended in 3 of 5'});
  assert.deepEqual([0, 0.1, 0.25, 0.26, 0.5, 0.6, 0.75, 0.8, 1].map(v => cell(v).attrs.class), ['heat is-0', 'heat is-1', 'heat is-1', 'heat is-2', 'heat is-2', 'heat is-3', 'heat is-3', 'heat is-4', 'heat is-4']);
  const one = cell(0.6);
  assert.deepEqual(one.children.map(c => [c.attrs['aria-hidden'] || null, c.attrs.class || null, c.textContent]), [['true', null, '3/5'], [null, 'sr-only', '3 of 5 recommended you']]);
  assert.equal(one.attrs.title, 'ChatGPT: recommended in 3 of 5');
  const none = CB.heatCell({share: null, text: '·', title: 'Not asked'});
  assert.deepEqual([none.attrs.class, none.textContent, none.children[0].attrs['aria-hidden']], ['heat is-none', '·', undefined]);
});

test('the grid has one colour: every step is the same token at another strength', () => {
  const css = read('parts.css'), steps = [...css.matchAll(/\.heat\.is-[1-4]\s*\{([^}]*)\}/g)].map(m => m[1]);
  assert.equal(steps.length, 4);
  for (const step of steps) assert.match(step, /background:\s*(color-mix\(in srgb, var\(--solid\) \d+%, var\(--card\)\)|var\(--solid\))/);
  const strengths = steps.map(step => Number((/(\d+)%/.exec(step) || [0, 100])[1]));
  assert.deepEqual(strengths, strengths.slice().sort((a, b) => a - b), 'a higher share is never lighter');
});

/* ---------- the shape of a chart to come ---------- */
test('an empty page gets the faded shape of its chart: no numbers, no words, not for screen readers', () => {
  for (const kind of ['line', 'bars']) {
    const shape = CB.chartShape(kind);
    assert.deepEqual([shape.tag, shape.attrs['aria-hidden'], shape.attrs.role, shape.attrs.tabindex], ['svg', 'true', undefined, undefined], kind);
    assert.equal(shape.textContent, '', kind);
    assert.ok(shape.children.length >= 2, kind);
  }
  const empty = h('section', {}, h('span', {}), h('div', {}, h('h3', {text: 'No AI check yet'})));
  assert.equal(CB.shapeUnder(empty, 'line'), empty);
  assert.equal(empty.children[1].children[1].attrs.class, 'chart-shape');
});

/* ---------- the plain bar and the ring ---------- */
test('a plain bar draws the length the page gave, inside its track, under the names of the page', () => {
  const width = o => CB.bar({cls: 'p-bar', fillCls: 'p-bar-fill', ...o}).children[0].style.width;
  assert.deepEqual([0, 29, 33.3, 100, 140, -5].map(percent => width({percent})), ['0%', '29%', '33.3%', '100%', '100%', '0%']);
  assert.equal(width({width: '62.5%'}), '62.5%', 'a length the page has ready is not touched');
  const share = part => CB.bar({cls: 'sr-bar', fillTag: 'i', share: part, as: '--w'}).children[0].style['--w'];
  assert.deepEqual([0, 0.375, 1, 1.4, undefined].map(share), ['0', '0.375', '1', '1', '0']);
  const bar = CB.bar({cls: 'sr-bar', fillTag: 'i', share: 0.5, as: '--w'});
  assert.deepEqual([bar.tag, bar.attrs.class, bar.attrs['aria-hidden'], bar.children[0].tag, bar.textContent], ['span', 'sr-bar', 'true', 'i', '']);
  assert.equal(CB.bar({cls: 'track', percent: 50, hidden: false}).attrs['aria-hidden'], undefined, 'the page can leave the words to what stands around the bar');
});

test('every plain bar of the pages of this set goes through the chart set', () => {
  for (const [file, drawn] of [['parts.js', /p-bar-fill/], ['search.js', /sr-bar/], ['answers-classic.js', /'track'/], ['competitors-classic.js', /cx-bar-fill/], ['home-cards.js', /home-bar-track/]]) {
    const lines = read(file).split('\n').filter(line => drawn.test(line) && !/^\s*\/\//.test(line));
    assert.ok(lines.length && lines.every(line => /CB\.bar\(/.test(line)), file);
  }
});

test('the ring shows the score the page gave, with the page\'s words, and an empty ring for no score', () => {
  const ring = CB.ring(72, 'Site health 72 of 100'), arcs = tags(ring, 'circle'), around = 2 * Math.PI * 22;
  assert.deepEqual([ring.attrs.class, ring.attrs.title, ring.textContent], ['ring warn', 'Site health 72 of 100', '72']);
  assert.equal(tags(ring, 'svg')[0].attrs['aria-hidden'], 'true');
  assert.equal(arcs[1].attrs['stroke-dasharray'], (around * 72 / 100) + ' ' + around);
  assert.equal(arcs[1].style['--ring-len'], String(around * 72 / 100)); // the length the ring draws in from, once (motion.css)
  assert.deepEqual([80, 79, 60, 59, 0].map(score => CB.ring(score).attrs.class), ['ring good', 'ring warn', 'ring warn', 'ring bad', 'ring bad']);
  const none = CB.ring(null, 'Site health not checked');
  assert.deepEqual([none.attrs.class, none.textContent, tags(none, 'circle')[1].attrs['stroke-dasharray']], ['ring none', '–', '0 ' + around]);
  assert.match(read('site-report.js'), /CB\.ring\(score, 'Site health ' \+ \(score == null \? 'not checked' : score \+ ' of 100'\)\)/);
});

/* ---------- a table with a phone layout of its own ---------- */
// The rules of one sheet inside its phone blocks: [selector, declarations].
const phoneRules = file => {
  const css = read(file).replace(/\/\*[\s\S]*?\*\//g, ''), found = [];
  for (let at = css.search(/@media[^{]*max-width/); at >= 0;) {
    let from = css.indexOf('{', at) + 1, to = from, depth = 1;
    while (depth && to < css.length) { depth += css[to] === '{'; depth -= css[to] === '}'; to++; }
    for (const m of css.slice(from, to - 1).matchAll(/([^{}]+)\{([^}]*)\}/g)) for (const selector of m[1].split(/,(?![^(]*\))/)) found.push([selector.trim().replace(/\s+/g, ' '), m[2]]);
    const next = css.slice(to).search(/@media[^{]*max-width/); at = next < 0 ? -1 : to + next;
  }
  return found;
};

test('Activity lays out its own rows on a phone, so the shared rows step aside for it, every one of their rules', () => {
  const shared = ['page-rows.css', 'parts.css'].flatMap(phoneRules).filter(([selector]) => /\.t-rows(?![\w-])/.test(selector));
  assert.ok(shared.length >= 15, 'the shared rows have their rules');
  assert.deepEqual(shared.filter(([selector]) => !selector.includes('.t-rows:not(.act-table > *)') && !/\.t-box:not\([^)]*\.act-table/.test(selector)).map(([selector]) => selector), []);
  const rows = phoneRules('page-rows.css');
  const hidden = selector => rows.some(([s, body]) => s === selector && /display:\s*none/.test(body));
  assert.ok(hidden('.t-box.act-table > :is(.t-sort, .t-more)'), 'Activity gets no second way to sort and no "Show all": its list is whole');
  assert.match(read('pages.js'), /tbl\.classList\.add\('act-table'\)/, 'the name the sheets know Activity by');
  assert.ok(phoneRules('page-activity.css').some(([s, body]) => s === '.act-table tr' && /display:\s*grid/.test(body)), 'Activity still has its own rows');
});

test('the list of questions folds itself after ten rows, so the shared "Show all" is not drawn there a second time', () => {
  assert.match(read('page-answers.css'), /\.pq-table\.is-short tbody tr:nth-child\(n\+11\)/, 'the page cuts its own list');
  const rows = phoneRules('page-rows.css');
  const cut = rows.filter(([s]) => /tr:nth-child\(n \+ 11\)/.test(s)).map(([s]) => s);
  assert.equal(cut.length, 1);
  assert.match(cut[0], /\.t-box:not\([^)]*\.pq-table > \*/);
  assert.ok(rows.some(([s, body]) => s === '.pq-table > .t-box > .t-more' && /display:\s*none/.test(body)));
});

test('no other table that the shared rows touch has phone rows of its own', () => {
  // Every class under which a sheet lays table rows out anew on a phone. A new name here needs a look: is that table
  // made by CB.table or marked by CB.phoneRows? Then one layout has to own it, as with Activity above.
  const own = new Set();
  for (const file of fs.readdirSync(APP).filter(name => name.endsWith('.css') && !name.startsWith('bundle.') && !['page-rows.css'].includes(name)))
    for (const [selector, body] of phoneRules(file)) {
      const m = /^(?:\.scroll)?\.([\w-]+)[^,]*?(?<![\w-])(?:tbody tr|tr|tbody)$/.exec(selector);
      if (m && /display:\s*(grid|block|flex)/.test(body) && m[1] !== 't-rows') own.add(m[1]);
    }
  assert.deepEqual([...own].sort(), ['act-table', 'cp-table', 'portfolio-table', 'sr-stack']);
  const marked = ['search.js', 'page-todo.js'].map(read).join('\n');
  for (const name of ['cp-table', 'portfolio-table', 'sr-stack']) {
    assert.doesNotMatch(marked, new RegExp('phoneRows\\([^\\n]*' + name), name + ' is not marked as shared rows');
    assert.doesNotMatch(read('pages.js') + read('page-questions.js'), new RegExp("classList\\.add\\('" + name), name + ' is not a CB.table');
  }
});

/* ---------- what the Chrome walks found on a phone ---------- */
test('a brand and its "You" mark go onto two lines in the narrow list of brands: nothing of the name is cut', () => {
  const rows = phoneRules('page-rows.css');
  assert.ok(rows.some(([s, body]) => s === '.board .c4-name' && /grid-template-columns:\s*auto minmax\(0, 1fr\)/.test(body)), 'the name may shrink beside the mark of the brand');
  assert.ok(rows.some(([s, body]) => s === '.board .c4-name > .you-tag' && /grid-column:\s*2/.test(body)), '"You" goes under the name');
  assert.ok(rows.some(([s, body]) => s === '.board .c4-name' && /grid-template-columns:\s*minmax\(0, 1fr\)/.test(body)), 'one column where no mark is drawn');
  assert.ok(!rows.some(([s, body]) => /^\.board\b/.test(s) && /overflow:\s*hidden/.test(body)), 'no cell of the list cuts its words');
  assert.match(read('parts.css'), /\.board \.board-name \{[^}]*overflow-wrap:\s*anywhere/);
});

test('on a phone the trend of the AI score stands beside the score only when there is a line, and a long note never squeezes it', () => {
  const two = phoneRules('page-rows.css').filter(([s, body]) => /home-score\[data-tile="ai"\]/.test(s) && /grid-template-columns/.test(body));
  assert.equal(two.length, 1);
  assert.match(two[0][0], /\.has-engines:has\(> \.home-trend\)$/, 'the sentence "Your trend line starts after your next check." keeps the whole width');
  assert.match(two[0][1], /"big trend" "note note"/, 'the note is as wide as the card');
  for (const [s] of phoneRules('page-rows.css').filter(([s]) => /home-score\[data-tile="ai"\]\.has-engines/.test(s)))
    assert.match(s, /\.has-engines:has\(> \.home-trend\)/, s + ' is for the card with a line only');
});

test('on a phone the list of searches is not folded away: it is what a person came for', () => {
  const draw = /function draw\(body, report, d, slug\) \{[\s\S]*?\n  \}/.exec(read('search.js'))[0];
  const folded = /var more = \[([\s\S]*?)\]\.map\(folded\)/.exec(draw)[1];
  assert.doesNotMatch(folded, /queriesCard/, 'the list of searches is not among the folded parts');
  assert.match(draw, /h\('div', \{ class: 'p-pfolds' \}, more\) : null, searches, connection\(slug\)\]/, 'it keeps its place: after the other parts, before the connection');
});

/* ---------- a chart draws in the first time it is seen, once ---------- */
// The browser tells a chart's first size when the page is laid out, before it is painted: layout() is that moment.
function drawLab(calm, withWatcher = true, withSizes = true) {
  const watched = [], sized = [], lab = {watched, sized, report: null, place: null};
  class Watcher { constructor(tell) { lab.report = tell; } observe(el) { watched.push(el); } unobserve(el) { watched.splice(watched.indexOf(el), 1); } }
  class Sizes { constructor(tell) { lab.place = tell; } observe(el) { sized.push(el); } unobserve(el) { sized.splice(sized.indexOf(el), 1); } }
  const set = {h, s: h, clear, pct, num: String, tip() {}, untip() {}};
  new Function('window', 'document', source)({CB: set, innerWidth: 1280, innerHeight: 800, addEventListener() {}, location: {hash: '#/p/shop/home'},
    matchMedia: () => ({matches: calm}), IntersectionObserver: withWatcher ? Watcher : undefined, ResizeObserver: withSizes ? Sizes : undefined}, page);
  // A chart, put on the page at this height from the top of the screen (null: made, but not on the page yet).
  const put = (svg, top) => { if (top !== null) { svg.onPage = true; svg.reads = 0; svg.getBoundingClientRect = () => { svg.reads += 1; return {top, bottom: top + 230}; }; } return svg; };
  lab.chart = (top, name = 'Visits by month') => put(set.lineChart({labels: ['a', 'b'], max: 10, aria: name, series: [{name: 'Visits', cls: 'cb', vals: [1, 2]}]}), top);
  lab.bars = top => put(set.barChart({aria: 'Visits by assistant', items: [{label: 'x', value: 1}]}), top);
  lab.layout = () => { const now = sized.filter(svg => svg.onPage); if (now.length) lab.place(now.map(target => ({target}))); return now.length; };
  return lab;
}
const drawing = el => String(el.attrs.class).split(' ').includes('is-drawing');

test('a chart far down the page draws in when it comes into sight, and never again when the page is drawn again', () => {
  const lab = drawLab(false), first = lab.chart(2000);
  assert.deepEqual([lab.layout(), lab.watched.length, lab.sized.length, drawing(first)], [1, 1, 0, false], 'it waits until it is seen, and is whole while it waits');
  lab.report([{target: first, isIntersecting: false}]);
  assert.equal(drawing(first), false);
  lab.report([{target: first, isIntersecting: true}]);
  assert.deepEqual([drawing(first), lab.watched.length], [true, 0]);
  const again = lab.chart(2000);
  assert.deepEqual([lab.layout(), lab.watched.length, drawing(again)], [0, 0, false], 'the same chart of the same page, drawn again, stands still');
  const other = lab.bars(null);
  assert.deepEqual([lab.layout(), lab.sized[0] === other, lab.watched.length, drawing(other)], [0, true, 0, false], 'a chart made but not on the page yet is asked about when it is');
  // With less motion, or in a browser that cannot watch, a chart is simply there.
  for (const quiet of [drawLab(true), drawLab(false, false)]) { const svg = quiet.chart(100); assert.deepEqual([quiet.layout(), drawing(svg), quiet.watched.length], [0, false, 0]); }
  const old = drawLab(false, true, false), late = old.chart(100);
  assert.deepEqual([drawing(late), old.watched.length], [false, 1], 'a browser that tells no sizes leaves it to the watcher');
  const motion = read('motion.css');
  assert.match(motion, /svg\.chart\.is-drawing \{ animation: wipe var\(--t-page\) var\(--ease\) backwards; \}/);
  assert.doesNotMatch(motion, /main\.enter svg\.chart/, 'not on every draw of the page');
});

test('a chart that is in sight when it is drawn starts drawing in before it is first painted, so it never shows whole first', () => {
  const lab = drawLab(false), top = lab.chart(120, 'Visits by month'), low = lab.bars(1900), edge = lab.chart(790, 'Share of answers'), later = lab.chart(null, 'Site health by audit');
  assert.deepEqual([top, low, edge, later].map(drawing), [false, false, false, false]);
  assert.equal(lab.layout(), 3, 'one look for all charts of the page, when it is laid out and before it is painted');
  assert.deepEqual([top, low, edge].map(drawing), [true, false, true]);
  assert.deepEqual([top.reads, low.reads, edge.reads], [1, 1, 1], 'each chart is measured once');
  assert.deepEqual([lab.watched.length, lab.watched[0] === low], [1, true], 'only the one below the screen waits for the watcher');
  // Built first and put on the page a moment later, as a page does that waits for its numbers.
  later.onPage = true; later.getBoundingClientRect = () => ({top: 300, bottom: 530});
  assert.deepEqual([lab.layout(), drawing(later), lab.sized.length], [1, true, 0]);
  assert.equal(drawing(lab.chart(120, 'Visits by month')), false);
  assert.equal(lab.layout(), 0, 'seen once: drawn again, it stands still');
});

module.exports = {CB, cls, tags, words, key, tips};
