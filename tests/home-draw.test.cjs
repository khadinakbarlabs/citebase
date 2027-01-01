'use strict';
// The cards of Home as they are drawn (page-home.js): one main button on the page, and every row says what it opens.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h, clear} = require('./browser/_dom.cjs');

Object.defineProperty(El.prototype, 'style', {get() { return this._style = this._style || {}; }, configurable: true});
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));
const window = {CB: {hasProjectWork: true, h, clear, engine: e => ({chatgpt: 'ChatGPT', gemini: 'Gemini'}[e] || e), icon: () => new El('svg')}};
require('./browser/_charts.cjs').real(window.CB); // the plain bar of charts.js
const context = vm.createContext({window, Intl});
for (const file of ['demo.js', 'nav-map.js', 'days.js', 'parts.js', 'jobs.js', 'compare.js', 'proof.js', 'audit-words.js', 'site-findings.js', 'journey.js', 'setup-card.js', 'home-data.js', 'home-queue.js', 'page-home.js'])
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
const CB = window.CB, P = CB.pageHome, HD = CB.homeData, HQ = CB.homeQueue;
const d = window.CB_DEMO.call('get_history', {project: 'acme-payroll'});
const mains = nodes => nodes.filter(Boolean).flatMap(n => cls(n, 'is-main'));
const draft = id => ({prospectId: id, sourceUrl: `https://${id}.example/`, email: `editor@${id}.example`});
const queue = drafts => HQ.queue(d, {queue: {to_approve: drafts.map(draft)}, prospects: [], actions: []});
const yes = more => P.needsYes({q: queue([]), d, slug: 'acme-payroll', rows: [], missed: [], falls: [], drops: [], next: null, retry() {}, ...more});
const ctx = {slug: 'acme-payroll', run: {aiCheck() {}}};

test('the next step has the one main button; what needs a yes and the jobs after it are quiet', () => {
  const plan = HD.nextSteps(d, {projectWork: true, actions: [{id: 'r1', status: 'open'}], focus: {items: [{kind: 'action', priority: 'overdue', record_id: 'r1', title: 'Fix pricing page'}, {kind: 'action', priority: 'open', record_id: 'r2', title: 'Add a sitemap'}]}});
  const page = [P.nextStep(plan.next, ctx), yes({q: queue(['a', 'b']), next: plan.next}), P.after(plan, ctx), P.tools(d, 'acme-payroll', HD.scores(d)[0]), P.named(d, 'acme-payroll')];
  assert.equal(mains(page).length, 1);
  assert.equal(cls(page[0], 'is-main').length, 1);
  assert.match(cls(page[2], 'p-card-top')[0].textContent, /See all to-dos \(1\)/);
});

test('"Waiting for you" opens the screen that does the work, and says that nothing is sent before a click', () => {
  const card = yes({q: queue(['a', 'b', 'c', 'd', 'e', 'f'])}), rows = all(card).filter(n => n.attrs['data-queue-item']);
  assert.match(card.textContent, /Waiting for you \(6\)/);
  assert.match(card.textContent, /Every email waits for your yes, unless you turn on autopilot\./);
  assert.deepEqual([rows.length, all(rows[0]).find(n => n.tag === 'a').attrs.href], [4, CB.nav.href('acme-payroll', 'outreach', 'open=a')]);
  assert.match(card.textContent, /Show all 6/);
  assert.equal(all(yes({q: queue(['a', 'b', 'c', 'd', 'e'])})).filter(n => n.attrs['data-queue-item']).length, 5, 'one more row is no reason for a button');
});

test('"All done" stands only where every read worked, nothing fell and nothing is offered', () => {
  const step = {id: 'focus-r1'};
  assert.match(yes().textContent, /^All done/);
  assert.doesNotMatch(yes({next: step}).textContent, /All done/);
  assert.match(yes({next: step}).textContent, /Nothing is waiting for your yes\./);
  assert.match(yes({drops: ['1 search dropped off Google page one.'], next: step}).textContent, /dropped off/);
  const unread = yes({missed: ['outreach_queue']});
  assert.match(unread.textContent, /Could not check everything.*Something may be waiting for you/);
  assert.equal(all(unread).filter(n => n.attrs.role === 'alert').length, 1);
  assert.match(yes({q: queue(['a']), missed: ['prospects_list']}).textContent, /at least 1/);
  assert.equal(cls(yes({missed: ['alerts_list'], next: step}), 'is-main').length, 0, 'the step has the main button');
});

test('each AI tool opens the answers of that tool, on a bar of 0 to 100', () => {
  const lines = cls(P.tools(d, 'acme-payroll', HD.scores(d)[0]), 'p-bars-row');
  assert.ok(lines.length > 1);
  for (const line of lines) assert.match(line.attrs.href, /answers\?tool=[a-z-]+$/);
  assert.match(lines[0].attrs['aria-label'], /recommends you in \d+% of its answers$/);
  assert.equal(P.tools({snapshots: []}, 'acme-payroll', {}), null);
});

test('what did not move is folded away under what did', () => {
  const since = changes => P.since({changes, rows: [], ask() {}});
  const both = since({moved: [{key: 'site', text: 'Site health went up 9 points, to 88.'}], same: ['AI recommendations are the same as at the check before.']});
  assert.equal(all(both).filter(n => n.tag === 'details' && /same as at the check before/.test(n.textContent)).length, 1);
  assert.match(since({moved: [], same: ['x']}).textContent, /Your numbers did not move\./);
  assert.match(since({moved: [], same: []}).textContent, /There is no earlier check to compare with yet\./);
});
