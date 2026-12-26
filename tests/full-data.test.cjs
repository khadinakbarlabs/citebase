'use strict';
// Full view numbers (full-data.js): table rows, sort, search, cross-project inbox, rival compare, the one-time suggestion and the read pool.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const window = {CB: {hasProjectWork: true}};
  const context = vm.createContext({window});
  for (const file of ['demo.js', 'nav-map.js', 'days.js', 'compare.js', 'proof.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js', 'sample-work.js', 'full-data.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  }
  return window;
}
const win = load(), F = win.CB.fullData, Q = win.CB.homeQueue;
const plain = value => JSON.parse(JSON.stringify(value));
const sample = name => win.CB_DEMO.call('get_history', {project: name});
const list = win.CB_DEMO.call('get_history', {}).projects;
const acme = list.find(p => p.project === 'acme-payroll'), cafe = list.find(p => p.project === 'northwind-cafe');

test('a row uses only saved data and shows null where nothing is loaded', () => {
  const none = F.row(acme, null, null);
  assert.equal(none.name, 'Acme Payroll');
  assert.equal(none.loaded, false);
  assert.equal(none.ai, null);
  assert.equal(none.place, null);
  assert.equal(none.waiting, null);
  assert.equal(none.health, 88, 'site health comes from the projects list');
  // Sample dates follow today: the newest sample check is today's date.
  const now = new Date(), pad = n => String(n).padStart(2, '0');
  assert.equal(none.last, now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()));
  const full = F.row(acme, sample('acme-payroll'), {total: 3});
  assert.equal(full.ai.value, 31);
  assert.equal(full.ai.change, 8);
  assert.equal(full.place.text, '2nd of 5');
  assert.equal(full.waiting, 3);
});

test('place counts brands named more often than you, and needs you plus another brand', () => {
  assert.equal(F.place(sample('northwind-cafe')).text, '2nd of 4');
  assert.equal(F.place({rivals: {brands: [{name: 'Me', share: .3, you: true}]}}), null);
  assert.equal(F.place({}), null);
  const tie = {rivals: {brands: [{name: 'A', share: .4}, {name: 'Me', share: .4, you: true}, {name: 'B', share: .1}]}};
  assert.equal(F.place(tie).rank, 1);
  assert.equal(F.ordinal(11), '11th');
  assert.equal(F.ordinal(23), '23rd');
});

test('sort puts missing values last in both directions and breaks ties by name', () => {
  const rows = [
    F.row({project: 'b', brand: 'Beta'}, null, null),
    F.row(acme, sample('acme-payroll'), {total: 2}),
    F.row(cafe, sample('northwind-cafe'), {total: 0})];
  assert.deepEqual(plain(F.sort(rows, 'ai', -1).map(r => r.name)), ['Acme Payroll', 'Northwind Café', 'Beta']);
  assert.deepEqual(plain(F.sort(rows, 'ai', 1).map(r => r.name)), ['Northwind Café', 'Acme Payroll', 'Beta']);
  assert.deepEqual(plain(F.sort(rows, 'waiting', -1).map(r => r.name)), ['Acme Payroll', 'Northwind Café', 'Beta']);
  assert.deepEqual(plain(F.sort(rows, 'name', 1).map(r => r.name)), ['Acme Payroll', 'Beta', 'Northwind Café']);
  assert.deepEqual(plain(F.sort(rows, 'place', 1).map(r => r.name)), ['Acme Payroll', 'Northwind Café', 'Beta']);
  assert.deepEqual(plain(F.sort(rows, 'nonsense', 1).map(r => r.name)), ['Acme Payroll', 'Beta', 'Northwind Café']);
});

test('search and filters', () => {
  const rows = [F.row(acme, sample('acme-payroll'), {total: 2}), F.row(cafe, sample('northwind-cafe'), {total: 0})];
  assert.equal(F.search(rows, 'payroll').length, 1);
  assert.equal(F.search(rows, 'northwindcafe.example').length, 1);
  assert.equal(F.search(rows, '  ').length, 2);
  assert.equal(F.filter(rows, 'needs').length, 1);
  assert.equal(F.filter(rows, 'drop').length, 0);
  const down = Object.assign({}, rows[0], {ai: {value: 20, change: -30, clear: true}});
  assert.equal(F.filter([down], 'drop').length, 1);
  const chance = Object.assign({}, rows[0], {ai: {value: 20, change: -3, clear: false}});
  assert.equal(F.filter([chance], 'drop').length, 0);
  const check = (name, share, more) => ({snapshot: name, saved_on: '2026-12-0' + (name === 'a' ? 1 : 9), prompts: 30, engines: ['chatgpt'], recommendation_share: share, by_engine: {}, ...more});
  const read = clear => F.row(acme, {snapshots: [check('a', .7), check('b', .3, {since_last: {previous: 'a', engines: ['chatgpt'], engines_gone: [], engines_new: [], before: .7, now: .3, questions: 30, by_engine: {}, clear}})]}, null);
  assert.deepEqual([true, false].map(c => F.filter([read(c)], 'drop').length), [1, 0], 'a saved project, read the way the page reads it');
  const s = F.summary(rows);
  assert.deepEqual(plain({projects: s.projects, needing: s.needing, things: s.things, loaded: s.loaded}), {projects: 2, needing: 1, things: 2, loaded: 2});
});

const item = (id, group) => ({id, group, title: id, action: {label: 'Open', section: 'outreach'}, strong: true});
const queue = (groups) => ({total: groups.reduce((n, g) => n + g[2].length, 0), groups: groups.map(g => ({key: g[0], label: g[1], icon: 'mail', count: g[2].length, items: g[2]}))});

test('inbox groups by project, totals them and names the projects that could not load', () => {
  const m = F.inbox([
    {slug: 'a', name: 'Alpha', site: 'a.example', queue: queue([['emails', 'Emails', [item('e1', 'emails')]]])},
    {slug: 'b', name: 'Beta', site: 'b.example', queue: queue([['emails', 'Emails', [item('e2', 'emails'), item('e3', 'emails')]], ['fixes', 'Fixes', [item('f1', 'fixes')]]])},
    {slug: 'c', name: 'Gamma', site: 'c.example', queue: {total: 0, groups: []}},
    {slug: 'd', name: 'Delta', failed: true},
    {slug: 'e', name: 'Eps', queue: null}]);
  assert.equal(m.total, 4);
  assert.deepEqual(plain(m.projects.map(p => p.name)), ['Beta', 'Alpha']);
  assert.deepEqual(plain(m.kinds), {emails: 3, fixes: 1, connections: 0});
  assert.deepEqual(plain(m.failed), [{slug: 'd', name: 'Delta'}]);
  assert.equal(m.loading, 1);
  assert.ok(m.projects.every(p => p.groups.every(g => g.items.every(i => i.strong === false))), 'only the page decides which button is strong');
  const fixes = F.inboxFilter(m, 'fixes');
  assert.equal(fixes.total, 1);
  assert.deepEqual(plain(fixes.projects.map(p => p.name)), ['Beta']);
  assert.equal(F.inboxFilter(m, 'all'), m);
});

test('inbox from the sample projects matches each project queue and links to the existing screens', () => {
  const entries = [acme, cafe].map(p => {
    const d = sample(p.project);
    const prospects = win.CB.demoWork(p.project, 'prospects_list').prospects;
    const q = Q.queue(d, {queue: win.CB.demoWork(p.project, 'outreach_queue'), prospects, actions: win.CB.demoWork(p.project, 'actions_list').actions, mail: {gmail: false, outlook: false}});
    return {slug: p.project, name: p.brand, site: p.site, queue: q};
  });
  const m = F.inbox(entries);
  assert.equal(m.total, entries.reduce((n, e) => n + e.queue.total, 0));
  assert.ok(m.projects.length >= 1);
  m.projects.forEach(p => p.groups.forEach(g => g.items.forEach(i => assert.ok(i.action.section))));
});

test('compare you against one rival from saved AI-check data only', () => {
  const d = sample('acme-payroll');
  assert.deepEqual(plain(F.rivalNames(d)), ['Gusto', 'Rippling', 'ADP', 'Paychex']);
  const c = F.compare(d, 'gusto');
  assert.equal(c.you.pct, 50);
  assert.equal(c.rival.pct, 57);
  assert.equal(c.gap, -7);
  assert.equal(c.state, 'behind');
  assert.equal(c.text, 'Gusto is ahead of you by 7 points.');
  assert.equal(c.you.change, 9);
  assert.equal(c.rival.change, -4);
  assert.equal(c.since, 'Since the check before: you +9 pts, Gusto −4 pts.');
  assert.equal(c.total, 198);
  assert.equal(F.compare(d, 'Nobody'), null);
  assert.equal(F.compare(d, 'Acme Payroll'), null, 'you are not a rival');
  const first = {rivals: {round: '2027-02', brands: [{name: 'Me', share: .4, you: true, before: null}, {name: 'Them', share: .3, before: null}]}};
  const ahead = F.compare(first, 'Them');
  assert.equal(ahead.state, 'ahead');
  assert.equal(ahead.since, '');
  assert.equal(ahead.you.change, null);
});

test('a check nobody could judge says so in the table, like Home does', () => {
  const d = {snapshots: [{snapshot: 'baseline', saved_on: '2026-12-20', prompts: 4, judged: 0, unjudged: 8, recommendation_share: null, by_engine: {}}]};
  assert.deepEqual([F.row(acme, d, null).ai, F.row(acme, d, null).aiNone], [null, 'Not judged']);
  assert.equal(F.row(acme, sample('acme-payroll'), null).aiNone, '');
});

test('a project with a big fall is marked, so the table cannot call it done', () => {
  const at = (snapshot, share) => ({snapshot, saved_on: '2026-12-2' + (share ? 0 : 1), prompts: 20, engines: ['chatgpt'], recommendation_share: share, by_engine: {}});
  assert.equal(F.row(acme, {snapshots: [at('baseline', .6), at('later', 0)]}, {total: 0}).fell, true);
  assert.equal(F.row(acme, {snapshots: [at('baseline', .6), at('later', .6)]}, {total: 0}).fell, false);
  assert.equal(F.row(acme, null, null).fell, false);
});

test('the Full view is suggested once, from 3 projects, on the Simple view only', () => {
  assert.equal(F.suggest(3, {view: 'simple', viewAsked: false}), true);
  assert.equal(F.suggest(2, {view: 'simple', viewAsked: false}), false);
  assert.equal(F.suggest(5, {view: 'full'}), false);
  assert.equal(F.suggest(5, {view: 'simple', viewAsked: true}), false);
});

test('pool reads at most N at a time, always finishes and reports failures', async () => {
  let now = 0, peak = 0; const seen = [];
  const result = await F.pool([1, 2, 3, 4, 5, 6, 7], 3, async n => {
    now++; peak = Math.max(peak, now);
    await new Promise(r => setTimeout(r, 5));
    now--;
    if (n === 4) throw new Error('boom');
    return n * 2;
  }, r => seen.push(r.item));
  assert.equal(peak, 3);
  assert.equal(seen.length, 7);
  assert.deepEqual(plain(result.map(r => r.ok)), [true, true, true, false, true, true, true]);
  assert.equal(result[3].error.message, 'boom');
  assert.deepEqual(plain(await F.pool([], 3, async () => 1)), []);
});
