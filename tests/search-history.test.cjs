// Search tab history and hidden-search cards (site/app/search-history.js).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');

class Node {
  constructor(tag, attrs, children) {
    Object.assign(this, attrs);
    this.tag = tag;
    this.children = children.flat(Infinity).filter(Boolean);
    this.textContent = attrs.text || '';
    this.listeners = {};
  }
  append(...nodes) { this.children.push(...nodes.flat(Infinity).filter(Boolean)); }
  replaceChildren(...nodes) { this.children = nodes.flat(Infinity).filter(Boolean); }
  addEventListener(name, fn) { this.listeners[name] = fn; }
}
const texts = node => [node.textContent || '', ...node.children.filter(c => c instanceof Node).flatMap(texts)];

function load() {
  const charts = [];
  const CB = {h:(tag, attrs, ...children) => new Node(tag, attrs || {}, children), safeUrl:u => u.startsWith('https://') ? u : null,
    num:x => x == null ? '–' : Math.round(x).toLocaleString('en-US'), short:m => m,
    lineChart:o => { charts.push(o); return new Node('svg', {}, []); }, searchData:{pathOf:u => u.replace(/^https:\/\/[^/]+/, '')}};
  vm.runInNewContext(fs.readFileSync('site/app/search-history.js', 'utf8'), {window:{CB}});
  return {CB, charts};
}
const months = [{month:'2025-11', clicks:100, impressions:2000, position:9, brand_clicks:40, other_clicks:60},
  {month:'2026-11', clicks:150, impressions:3000, position:7, brand_clicks:45, other_clicks:105}];

test('history card shows saved months, the year-before change and brand lines', () => {
  const {CB, charts} = load();
  const card = CB.searchHistory.historyCard({history:{months, first_month:'2025-11', beyond_google:0, brand_note:'Brand note',
    tops:[{month:'2026-11', searches:[{term:'acme pricing', clicks:30}], pages:[{page:'https://acme.io/pricing', clicks:20}]}]}});
  const all = texts(card).join(' | ');
  for (const want of ['Search history', '150', '100', '▲ 50%', '70%', 'Brand note', 'acme pricing', '/pricing']) assert.ok(all.includes(want), want);
  assert.deepEqual(JSON.parse(JSON.stringify(charts[0].series.map(s => s.name))), ['All clicks', 'Brand', 'Everything else']);
  assert.ok(all.includes('Searched your name: at least 30%') && all.includes('Everything else: up to 70%'), all);
});

test('before months are saved, Google 16 months show without the partial first and last month', () => {
  const {CB, charts} = load();
  const raw = ['2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((month, i) => ({month, clicks:i * 10, impressions:1, position:3}));
  const card = CB.searchHistory.historyCard({history_monthly:raw});
  assert.deepEqual(JSON.parse(JSON.stringify(charts[0].labels)), ['2025-09', '2025-10', '2025-11']);
  assert.equal(charts[0].series.length, 1, 'no brand split without saved months');
  assert.ok(texts(card).join(' ').includes('next Search Console sync'));
  assert.equal(CB.searchHistory.historyCard({history_monthly:raw.slice(0, 3)}), null);
});

test('hidden searches card: share, upper bound wording and safe links', () => {
  const {CB} = load();
  assert.equal(CB.searchHistory.hiddenCard({}), null);
  const card = CB.searchHistory.hiddenCard({hidden_searches:{clicks:200, hidden_clicks:50, share:0.25, exact:false, note:'n', pages_exact:false,
    pages:[{page:'https://acme.io/blog', clicks:40, hidden_clicks:20, share:0.5}, {page:'javascript:alert(1)', clicks:30, hidden_clicks:10, share:0.33}]}});
  const all = texts(card).join(' | ');
  assert.ok(all.includes('Up to 25%'));
  assert.ok(all.includes('up to 50%'));
  const links = [];
  (function walk(n) { if (n.tag === 'a') links.push(n.href); n.children.filter(c => c instanceof Node).forEach(walk); })(card);
  assert.deepEqual(links, ['https://acme.io/blog'], 'unsafe address shown as text, not a link');
});

test('the sample says one share of clicks from your name in both places', () => {
  const {CB} = load();
  vm.runInNewContext(fs.readFileSync('site/app/search-data.js', 'utf8'), {window: {CB}, URL, Intl});
  Object.assign(CB, {host: u => new URL(u).hostname, journey: {}});
  for (const file of ['search.js', 'search-sample.js']) vm.runInNewContext(fs.readFileSync('site/app/' + file, 'utf8'), {window: {CB}, URL, Intl});
  const brand = {name: 'Acme Payroll', site: 'https://acmepayroll.example'}, report = CB.searchSample({brand}), model = CB.searchData.prepare(report, brand);
  const said = CB.searchData.insights(model).find(i => /your name/.test(i.label)), last = report.history.months.slice(-1)[0];
  assert.equal(said.big, Math.round(last.brand_clicks / last.clicks * 100) + '%');
});
