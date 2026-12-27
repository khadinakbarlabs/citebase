// Small faults testers met on the live dashboard: a label that named the wrong thing, a period that did not follow the
// switch, chart text too small to read on a phone, and two counts under one name.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = path.join(__dirname, '../site/app');
function load(files, extra) {
  const window = { CB: {}, ...extra };
  const context = vm.createContext({ window, URL, console, innerWidth: window.innerWidth });
  for (const file of files) vm.runInContext(fs.readFileSync(path.join(app, file), 'utf8'), context, { filename: file });
  return window.CB;
}
const read = file => fs.readFileSync(path.join(app, file), 'utf8');

function report() {
  // 14 days before and 14 days now. The last 7 days fall while the whole period grows.
  const day = i => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
  const row = (i, clicks) => ({ date: day(i), clicks, impressions: clicks * 10, position: 5 });
  const daily = Array.from({ length: 14 }, (_, i) => row(14 + i, i < 7 ? 40 : 20));
  const before = Array.from({ length: 14 }, (_, i) => row(i, 20));
  return { start_date: day(14), end_date: day(27), daily, rows: [], pages: [{ page: 'https://harbor.example/pricing', clicks: 300 }], countries: [], devices: [],
    previous: { start_date: day(0), end_date: day(13), daily: before, rows: [], pages: [{ page: 'https://harbor.example/pricing', clicks: 150 }] } };
}

test('the clicks line says the page is where most of it came from, not whose number it is', () => {
  const D = load(['search-data.js']).searchData, model = D.prepare(report(), { name: 'Harbor' });
  const clicks = D.insights(model).find(i => /clicks/.test(i.label));
  assert.equal(clicks.big, '▲ 50%');
  assert.equal(clicks.label, 'clicks on the whole site, mostly from /pricing');
});

test('the clicks line follows the 7 day switch', () => {
  const D = load(['search-data.js']).searchData, model = D.prepare(report(), { name: 'Harbor' });
  const clicks = D.insights(model, 7).find(i => /clicks/.test(i.label));
  assert.equal(clicks.big, '▼ 50%');
  assert.match(clicks.text, /the previous 7 days/);
  // Google gives pages for the whole period only, so no page is named for a part of it.
  assert.doesNotMatch(clicks.label + clicks.text, /pricing/);
});

test('the links and counts of the small faults stay fixed', () => {
  assert.match(read('competitors.js'), /'\?step=competitors&show=1'/);
  assert.match(read('work.js'), /\['open','Not started'\]/);
  assert.match(read('focus.js'), /key: 'open', label: 'Next up'/);
  assert.doesNotMatch(read('pages.js'), /g\.left \+ '\/' \+ g\.total/);
});

test('a typed address loses the full stop of a sentence, and half an address is refused with the reason', () => {
  const window = { CB: { checkJob: {} } };
  const source = read('flows.js');
  const projectWebsite = vm.runInNewContext('(' + source.slice(source.indexOf('function projectWebsite'), source.indexOf('  F.projectWebsite =')) + ')', { URL, window });
  assert.equal(projectWebsite('bakery.example.').href, 'https://bakery.example/');
  assert.equal(projectWebsite(' https://www.bakery.example./cakes ').href, 'https://www.bakery.example/cakes');
  assert.equal(projectWebsite('bäckerei.example').hostname, 'xn--bckerei-5wa.example');
  assert.equal(projectWebsite('10.0.0.1').hostname, '10.0.0.1');
  for (const half of ['localhost', 'localhost.', 'bakery..example', '.example', 'bakery']) {
    assert.throws(() => projectWebsite(half), /Enter a website such as yourbrand\.com\./, half);
  }
});
