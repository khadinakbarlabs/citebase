'use strict';
// Search Console on Home: connected, empty, not connected or not known. Only "really not connected" may say Connect.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const plain = value => JSON.parse(JSON.stringify(value));
const ANSWERS = {outreach_queue: {to_approve: [], to_send: []}, prospects_list: {prospects: []}, actions_list: {actions: []}, project_focus: {items: []}, alerts_list: {alerts: []}, schedule_list: {schedules: []}};
const ready = {project: 'shop', brand: {site: 'https://shop.example/', competitors: ['Rival']}, questions: [{}], audits: [{}], snapshots: [{}]};
// gsc: the saved report, or an Error when the read fails. status: the answer about the connection, or an Error.
function home(gsc, status) {
  const asked = [], all = {...ANSWERS, research_get: gsc instanceof Error ? gsc : {first_party: {gsc}}};
  const CB = {hasProjectWork: true, h() {}, s() {}, history: async () => ({projects: []}), sessionId: () => 1,
    work: async (slug, op) => { if (all[op] instanceof Error) throw all[op]; return all[op]; },
    googleUI: {report: async (slug, service) => { asked.push([slug, service]); if (status instanceof Error) throw status; return status; }}};
  const window = {CB}, context = vm.createContext({window});
  for (const file of ['nav-map.js', 'days.js', 'compare.js', 'search-data.js', 'audit-words.js', 'site-findings.js', 'jobs.js', 'journey.js', 'setup-card.js', 'home-data.js', 'home-queue.js', 'home.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  return {CB, asked, read: async () => {
    const src = await CB.homeUI.load('shop', ready);
    return {src, connect: CB.homeQueue.queue(ready, src).groups.some(g => g.items.some(i => i.id === 'conn-gsc')), step: CB.setupCard.weekDone(src).gsc};
  }};
}

test('a report with searches needs no question about the connection', async () => {
  const page = home({provenance: 'google_sync', rows: [{query: 'payroll'}]}, Error('not asked')), {src, connect, step} = await page.read();
  assert.deepEqual([connect, step, src.gscNote || '', page.asked], [false, true, '', []]);
});

test('connected without searches says so, and never asks to connect', async () => {
  const synced = await home({provenance: 'google_sync', rows: []}, Error('not asked')).read();
  assert.deepEqual([synced.connect, synced.step], [false, true]);
  assert.equal(synced.src.gscNote, 'Search Console is connected. Google has no searches for your site yet.');
  const waiting = await home(null, {configured: true, connected: true, property: 'sc-domain:shop.example'}).read();
  assert.deepEqual([waiting.connect, waiting.step], [false, true]);
  assert.equal(waiting.src.gscNote, 'Search Console is connected. Its first numbers are not here yet.');
  const open = await home(null, {configured: true, connected: true, property: null}).read();
  assert.deepEqual([open.connect, open.step], [false, null], 'connected, but the website is still to be picked');
  assert.equal(open.src.gscNote, 'Search Console is connected. Pick your website in Settings, Connections to see its numbers.');
});

test('a file that was imported empty says that, and still offers the connection', async () => {
  const {src, connect} = await home({provenance: 'import', rows: [], daily: []}, {configured: true, connected: false}).read();
  assert.equal(connect, true);
  assert.equal(src.gscNote, 'The Search Console file you imported has no searches in it.');
});

test('Connect stands there only when it is really not connected', async () => {
  const off = await home(null, {configured: true, connected: false}).read();
  assert.deepEqual([off.connect, off.step, off.src.gscNote || ''], [true, false, '']);
  const over = await home(null, {configured: true, connected: true, expired: true}).read();
  assert.equal(over.connect, true, 'a connection that ended is not connected');
});

test('a connection that could not be checked says that, and never says Connect', async () => {
  for (const status of [Error('offline'), {error: 'Google did not answer.'}, null]) {
    const {src, connect, step} = await home(null, status).read();
    assert.deepEqual([connect, step], [false, null]);
    assert.equal(src.gscNote, 'Citebase could not check your Search Console connection.');
  }
  // Google is switched off on this website: there is nothing to connect and nothing to say.
  const none = await home(null, {configured: false, error: 'Google connections are unavailable on this deployment.'}).read();
  assert.deepEqual([none.connect, none.step, none.src.gscNote || ''], [false, null, '']);
  // The saved Google numbers could not be read: Home says that already.
  const page = home(Error('502'), {configured: true, connected: false}), unread = await page.read();
  assert.deepEqual([unread.connect, unread.step, unread.src.gscNote || '', page.asked], [false, null, '', []]);
  assert.ok(plain(unread.src.missed).includes('research_get'));
});

test('while the setup steps are open, Search Console is not a second thing to do', () => {
  const {CB} = home(null, null), conn = d => CB.homeQueue.queue(d, {gscEmpty: true}).total;
  assert.equal(conn(ready), 1);
  assert.equal(conn({...ready, snapshots: []}), 0);
  assert.equal(conn({}), 1, 'the Inbox asks before it has read the project');
});
