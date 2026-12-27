// Site tab speed card and Traffic tab drop card (site/app/site-health.js).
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
  replaceChildren(...nodes) { this.children = nodes.flat(Infinity).filter(Boolean); }
  replaceWith() {}
  addEventListener(name, fn) { this.listeners[name] = fn; }
}
const texts = node => [node.textContent || '', ...node.children.filter(c => c instanceof Node).flatMap(texts)];
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function load(work) {
  const calls = [];
  const CB = {h:(tag, attrs, ...children) => new Node(tag, attrs || {}, children), safeUrl:u => u,
    work:async (slug, op, data) => { calls.push([slug, op, data]); return work(op, data); }, refresh() {},
    flows:{copyBox:text => new Node('div', {text}, [])}};
  require('./browser/_retry.cjs').small(CB);
  vm.runInNewContext(fs.readFileSync('site/app/site-health.js', 'utf8'), {window:{CB}, URL});
  return {CB, calls};
}

test('speed card lists saved pages with scores, Core Web Vitals and fixes', async () => {
  const {CB, calls} = load(() => ({tested:1, updated:'2026-12-15', lowest_score:41, failing_core_web_vitals:1,
    pages:[{url:'https://acme.io/pricing', strategy:'mobile', performance:41, core_web_vitals:'FAILED', lcp_ms:4200,
      tbt_ms:900, fix_first:['Reduce unused JavaScript']}]}));
  const card = CB.siteHealth.speed('acme');
  await tick();
  const all = texts(card).join(' | ');
  assert.deepEqual(calls[0].slice(0, 2), ['acme', 'speed_get']);
  for (const want of ['/pricing', '41', 'Failed', '4.2 s', '900 ms', 'Reduce unused JavaScript']) assert.ok(all.includes(want), want);
});

test('speed card never starts a run itself: it only lists the pages when opened, and names no amounts', async () => {
  const {CB, calls} = load(op => op === 'speed_get' ? {tested:0, pages:[]} :
    {jobs:[{maxTotalChargeUsd:0.02, platform_usage_separate:true}], pages:['https://acme.io/'], next:''});
  const card = CB.siteHealth.speed('acme');
  await tick();
  assert.deepEqual(calls.map(c => c[1]), ['speed_get']);
  const find = node => node.tag === 'details' ? node : node.children.filter(c => c instanceof Node).map(find).find(Boolean);
  const details = find(card);
  details.open = true;
  const status = details.children.find(c => c.tag === 'p');
  status.replaceWith = (...nodes) => { details.shown = nodes; };
  await details.listeners.toggle();
  assert.deepEqual(calls.map(c => c[1]), ['speed_get', 'speed_plan']);
  const shown = details.shown.map(texts).flat().join(' | ');
  assert.match(shown, /Tests 1 page on mobile/);
  assert.match(shown, /ask me before running it/);
  assert.doesNotMatch(shown + texts(card).join(' '), /charge|cost|paid|spend|bill|usage|\$/i);
});

test('drop card shows the verdict, each check and what to do', async () => {
  const {CB} = load(() => ({verdict:'Most likely the season.', checks:[{check:'Is it the season?', status:'ok',
    finding:'Last year clicks down 20%.'}], next:['Wait two weeks.'], updates_source:'status.search.google.com'}));
  const card = CB.siteHealth.drop('acme');
  await tick();
  const all = texts(card).join(' | ');
  for (const want of ['Most likely the season.', 'Is it the season?', 'Last year clicks down 20%.', 'Wait two weeks.']) assert.ok(all.includes(want), want);
});
