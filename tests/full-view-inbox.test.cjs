'use strict';
// The Inbox reads every client with one question, also the sixtieth, and says which one could not be read.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, byText, settle, h} = require('./browser/_dom.cjs');

// The little page has no selectors: a table heading looks for its arrow.
El.prototype.querySelector = function (what) { return all(this).find(n => what === '.' + n.attrs.class) || null; };
El.prototype.replaceWith = function (node) { this.parentNode.insertBefore(node, this); this.remove(); };
const APP = path.join(__dirname, '../site/app');
const FILES = ['nav-map.js', 'loading.js', 'days.js', 'compare.js', 'home-data.js', 'home-queue.js', 'retry.js', 'full-data.js', 'projects-page.js', 'full-ui.js'];
const slug = n => 'client-' + String(n).padStart(2, '0');
const row = (n, more) => ({project: slug(n), to_approve: [], to_send: [], actions: [], google_report: true, ...more});
const email = id => ({prospectId: id, email: id + '@paper.example', sourceUrl: 'https://paper.example/best', subject: 'Hello', updated: '2026-12-01T08:00:00Z'});

function page({waiting, history, mail} = {}) {
  const asked = [], badge = [], list = Array.from({length: 60}, (_, n) => ({project: slug(n), brand: 'Client ' + n, site: 'https://client' + n + '.example'}));
  const window = {addEventListener() {}, CitebasePrefs: {get: () => ({view: 'full', density: 'comfortable'}), set() {}}};
  const document = {addEventListener() {}, hidden: false};
  const CB = {h, clear: el => { el.replaceChildren(); return el; }, sessionId: () => 's', refresh() {}, hasProjectWork: true, icon: () => h('i', {class: 'ic'}), host: s => s.replace(/^https:\/\//, ''),
    short: String, day: String, pagesRead: String, bones: () => h('div'), readTrouble: (e, what) => ({kind: 'down', text: 'Could not load ' + what + '.'}), googleUI: {}, journey: {badge: () => h('i')},
    flows: {}, shell: {setInbox: (total, known) => badge.push([total, known])},
    homeUI: {mailState: async project => { asked.push('mail ' + project); return mail ? mail(project) : {gmail: true, outlook: false}; }},
    work: async (project, op) => { asked.push(op); return waiting(asked.filter(a => a === op).length); },
    history: async project => { asked.push('history'); return project ? (history ? history(project) : {snapshots: [], audits: []}) : {projects: list}; }};
  window.CB = CB;
  const context = vm.createContext({window, document, location: {hash: '#/inbox'}, URLSearchParams, setTimeout: () => 0, clearTimeout() {}, console});
  for (const file of FILES) vm.runInContext(fs.readFileSync(path.join(APP, file), 'utf8'), context, {filename: file});
  const main = new El('main');
  Object.defineProperty(El.prototype, 'isConnected', {configurable: true, get() { let at = this; while (at.parentNode) at = at.parentNode; return at === main; }});
  return {CB, main, list, asked, badge, url: (s, tab) => '#/p/' + s + '/' + tab};
}
const everyone = more => ({projects: Array.from({length: 60}, (_, n) => row(n, (more || {})[n])), failed: []});
const cards = main => all(main).filter(n => n.attrs['data-inbox-project']).map(n => n.attrs['data-inbox-project']);
const big = main => all(main).find(n => (n.attrs.class || '') === 'fv-bignum').textContent;

test('an email that waits at the sixtieth client is in the Inbox, and one question found it', async () => {
  const p = page({waiting: () => everyone({59: {to_approve: [email('late')]}, 3: {to_send: [email('ready')]}, 4: {google_report: false}})});
  p.CB.fullUI.inboxPage(p.main, p.list, p.url);
  await settle();
  assert.deepEqual(cards(p.main).sort(), [slug(3), slug(4), slug(59)]);
  assert.equal(big(p.main), '3');
  assert.deepEqual(p.asked, ['waiting_counts', 'mail ' + slug(3)], 'a mailbox is asked for only where an approved email waits');
  assert.deepEqual(p.badge.at(-1), [3, 3]);
  assert.match(p.main.textContent, /Email to paper\.example/);
  assert.match(p.main.textContent, /Send the approved email to paper\.example/);
  assert.match(p.main.textContent, /Connect Google Search Console/);
});

test('without a mailbox the Inbox asks to connect one', async () => {
  const p = page({waiting: () => everyone({3: {to_send: [email('ready')]}}), mail: () => ({gmail: false, outlook: null})});
  p.CB.fullUI.inboxPage(p.main, p.list, p.url);
  await settle();
  assert.equal(big(p.main), '2');
  assert.match(p.main.textContent, /Connect Gmail/);
});

test('a client that could not be read is named, the number says at least, and Try again completes it', async () => {
  const p = page({waiting: time => time > 1 ? everyone({7: {to_approve: [email('back')]}, 8: {to_approve: [email('here')]}})
    : {projects: everyone({8: {to_approve: [email('here')]}}).projects.filter(r => r.project !== slug(7)), failed: [slug(7)]}});
  p.CB.fullUI.inboxPage(p.main, p.list, p.url);
  await settle();
  assert.equal(big(p.main), 'At least 1');
  assert.match(p.main.textContent, /Could not read 1 project: Client 7/);
  await byText(p.main, 'Try again').fire('click');
  await settle();
  assert.equal(big(p.main), '2');
  assert.doesNotMatch(p.main.textContent, /Could not read/);
});

test('when nothing could be read the Inbox never says all caught up, and the count keeps its last number', async () => {
  const p = page({waiting: time => { if (time === 2) throw new Error('down'); return everyone({1: {to_approve: [email('a')]}}); }});
  p.CB.fullUI.warm();
  await settle();
  assert.deepEqual(p.badge.at(-1), [1, 1]);
  p.CB.refresh();
  p.CB.fullUI.inboxPage(p.main, p.list, p.url);
  await settle();
  assert.match(p.main.textContent, /Could not load what waits for your yes/);
  assert.doesNotMatch(p.main.textContent, /All caught up/);
  assert.deepEqual(p.badge.at(-1), [1, 1]);
  await byText(p.main, 'Try again').fire('click');
  await settle();
  assert.deepEqual(cards(p.main), [slug(1)]);
});

test('the table reads all sixty, asks only what failed again and says at least until then', async () => {
  let down = true;
  const p = page({waiting: () => everyone({1: {to_approve: [email('a')]}}), history: project => { if (down && project === slug(50)) throw new Error('down'); return {snapshots: [], audits: []}; }});
  p.main.appendChild(p.CB.fullUI.directory(p.list, {projectUrl: p.url}));
  for (let n = 0; n < 20; n++) await settle();
  assert.equal(p.asked.filter(a => a === 'history').length, 60);
  assert.equal(p.asked.filter(a => a === 'waiting_counts').length, 1);
  // The three number tiles became one line of words: it names only counts above zero (tests/projects-page.test.cjs has "At least").
  assert.match(p.main.textContent, /1 waiting for your yes in 1 project/, 'what waits was read for everybody');
  assert.doesNotMatch(p.main.textContent, /dropping since/, 'a count of zero is not named');
  assert.match(p.main.textContent, /1 project could not be read\. Their cells show a dash\./);
  down = false;
  await byText(p.main, 'Try again').fire('click');
  await settle();
  assert.equal(p.asked.filter(a => a === 'history').length, 61);
  assert.match(p.main.textContent, /1 waiting for your yes in 1 project/);
  assert.doesNotMatch(p.main.textContent, /At least|could not be read/);
});
