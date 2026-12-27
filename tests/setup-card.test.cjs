'use strict';
// Setup card (site/app/setup-card.js) and waiting screen words (site/app/waiting.js): done count and next step.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// appearance.js is the real place the choice is saved; storage stands in for the browser's.
function load(projectWork, storage) {
  const document = {documentElement: {dataset: {}}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}};
  const window = {CB: {hasProjectWork: projectWork, h: () => ({}), s: () => ({})}, addEventListener() {}, matchMedia: () => ({matches: false, addEventListener() {}})};
  const context = vm.createContext({window, document, localStorage: storage, setInterval, clearInterval, Date});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/appearance.js'), 'utf8'), context, {filename: 'appearance.js'});
  for (const file of ['journey.js', 'setup-card.js', 'waiting.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  }
  return window.CB;
}
// Words about what a check costs. They live on the glossary page only.
const MONEY = /\$\d|\b(charg\w*|costs?|pric\w*|fees?|paid|pay|spend\w*|billing|credits?|usage|budget|cents?|free)\b/i;
const plain = value => JSON.parse(JSON.stringify(value));
const CB = load(true), basic = load(false);
const site = {brand: {name: 'Acme', site: 'https://acme.example/', domain: 'acme.example', competitors: []}};

test('a brand-new project has its website done and "Pick the questions" next', () => {
  const st = CB.setupCard.state(site, true);
  assert.equal(st.total, 5);
  assert.equal(st.done, 1);
  assert.equal(st.summary, '1 of 5 done');
  assert.equal(st.next.key, 'questions');
  assert.equal(st.next.label, 'Pick the questions buyers ask AI');
  // Each step can be the one next step of Home, and that always says why.
  for (const step of st.steps) assert.match(step.hint || '', /\.$/, step.key);
  assert.equal(st.complete, false);
});

test('steps count in any order and the next step is the first one not done', () => {
  const d = {brand: {site: 'https://acme.example/', competitors: ['Rival']}, questions: [{prompt: 'q'}]};
  const st = CB.setupCard.state(d, true);
  assert.equal(st.done, 3);
  assert.equal(st.next.key, 'site');
  assert.equal(st.next.where.run, 'checkSite');
  assert.equal(st.next.hint, 'A score out of 100 and what to fix first.');
  // Rivals added before questions: still "2 of 5 done. Next: Pick the questions".
  const early = CB.setupCard.state({brand: {site: 'x', competitors: ['Rival']}}, true);
  assert.equal(early.done, 2);
  assert.equal(early.next.key, 'questions');
});

test('a saved AI check counts for questions and the AI step (journey rules)', () => {
  const d = Object.assign({}, site, {snapshots: [{snapshot: 'baseline'}], audits: [{score: 80}]});
  const st = CB.setupCard.state(d, true);
  assert.deepEqual(plain(st.steps.filter(s => s.done).map(s => s.key)), ['website', 'questions', 'site', 'ai']);
  assert.equal(st.next.key, 'rivals');
});

test('all 5 done means the card is complete and has no next step', () => {
  const d = {brand: {site: 'x', competitors: ['R']}, questions: [{}], audits: [{}], snapshots: [{}]};
  const st = CB.setupCard.state(d, true);
  assert.equal(st.done, 5);
  assert.equal(st.next, null);
  assert.equal(st.complete, true);
});

test('steps go to the exact page, or open in place for the two checks', () => {
  const work = Object.fromEntries(CB.setupCard.state({}, true).steps.map(s => [s.key, plain(s.where)]));
  assert.deepEqual(work, {website: {section: 'setup'}, questions: {section: 'setup'}, rivals: {section: 'competitors'},
    site: {run: 'checkSite'}, ai: {run: 'aiCheck'}});
  const noWork = Object.fromEntries(basic.setupCard.state({}, false).steps.map(s => [s.key, plain(s.where)]));
  assert.equal(noWork.questions.section, 'questions');
  assert.equal(noWork.rivals.section, 'answers');
  // The two checks say what they show. No step says anything about money.
  const steps = CB.setupCard.state({}, true, {projectWork: true, queue: {to_approve: [{prospectId: 'p1'}]}, actions: [{id: 'a1', status: 'approved', page_url: 'https://acme.example/', after_title: 'New'}], gscEmpty: true, schedules: []}).steps;
  assert.equal(steps.length, 9);
  assert.equal(steps.find(s => s.key === 'ai').hint, 'See who AI tools recommend when buyers ask.');
  for (const step of steps) {
    assert.equal('cost' in step, false, step.key);
    assert.doesNotMatch(step.label + ' ' + (step.hint || ''), MONEY, step.key);
  }
});

test('hiding is per project and survives blocked browser storage', () => {
  const store = new Map();
  const storage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v)};
  const ok = load(true, storage).setupCard;
  assert.equal(ok.isHidden('acme'), false);
  assert.equal(ok.setHidden('acme'), true);
  assert.equal(ok.isHidden('acme'), true);
  assert.equal(ok.isHidden('other'), false);
  // A fresh page reads the saved choice back.
  assert.equal(load(true, storage).setupCard.isHidden('acme'), true);
  // Blocked storage: no error, and the choice still holds for this tab.
  const blocked = load(true, {getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }}).setupCard;
  assert.equal(blocked.isHidden('acme'), false);
  assert.equal(blocked.setHidden('acme'), true);
  assert.equal(blocked.isHidden('acme'), true);
});

test('the waiting screen counts real progress and rotates plain tips', () => {
  assert.equal(CB.waiting.counter('Checking AI tools', 3, 7), 'Checking AI tools… 3 of 7');
  assert.ok(CB.waiting.TIPS.length >= 4);
  assert.equal(CB.waiting.tipAt(0), CB.waiting.TIPS[0]);
  assert.equal(CB.waiting.tipAt(CB.waiting.TIPS.length + 1), CB.waiting.TIPS[1]);
  assert.equal(CB.waiting.tipAt(-1), CB.waiting.TIPS.at(-1));
});

// ---------- "Your first week": follow-on steps from real state ----------
const ready = {brand: {site: 'https://acme.example/', competitors: ['Rival']}, questions: [{prompt: 'q'}], audits: [{}], snapshots: [{}]};

test('without what Home read, the card holds the 5 setup steps only', () => {
  assert.equal(CB.setupCard.state(ready, true).total, 5);
  assert.equal(CB.setupCard.state(ready, true).complete, true);
});

test('a follow-on step is left out when its state is not known, never guessed', () => {
  assert.deepEqual(plain(CB.setupCard.weekDone({})), {email: null, fix: null, gsc: null, schedule: null});
  assert.equal(CB.setupCard.week({}).length, 0);
  // Outreach needs project work; a queue alone is not enough.
  assert.equal(CB.setupCard.weekDone({projectWork: false, queue: {to_approve: []}}).email, null);
  const st = CB.setupCard.state(ready, true, {gscEmpty: true});
  assert.equal(st.total, 6);
  assert.equal(st.next.key, 'gsc');
  assert.equal(st.next.where.section, 'connections');
});

test('each follow-on step ticks from real data', () => {
  const none = {projectWork: true, queue: {to_approve: [{prospectId: 'p 1'}]}, prospects: [{outcome: 'new'}], actions: [{status: 'open'}], gscEmpty: true, schedules: []};
  assert.deepEqual(plain(CB.setupCard.weekDone(none)), {email: false, fix: false, gsc: false, schedule: false});
  assert.equal(CB.setupCard.weekDone({projectWork: true, queue: {to_send: [{}]}}).email, true);
  assert.equal(CB.setupCard.weekDone({projectWork: true, prospects: [{draft: {approved: true}}]}).email, true);
  assert.equal(CB.setupCard.weekDone({projectWork: true, prospects: [{outcome: 'sent'}]}).email, true);
  assert.equal(CB.setupCard.weekDone({actions: [{status: 'open'}, {status: 'done'}]}).fix, true);
  assert.equal(CB.setupCard.weekDone({gscEmpty: false}).gsc, true);
  assert.equal(CB.setupCard.weekDone({schedules: [{enabled: true, check_status: 'active'}]}).schedule, true);
  assert.equal(CB.setupCard.weekDone({schedules: [{enabled: false, check_status: 'active'}, {enabled: true, check_status: 'paused'}]}).schedule, false);
  for (const check_status of ['changed', 'unknown', 'allowance_reached', 'allowance_unverified'])
    assert.equal(CB.setupCard.weekDone({schedules: [{enabled: check_status === 'unknown' ? null : true, check_status}]}).schedule, true, check_status + ' was turned on');
  assert.equal(CB.setupCard.weekDone({schedules: [{enabled: false, check_status: 'gone'}]}).schedule, false);
});

test('follow-on steps go to the real place, and the email step opens the first waiting draft', () => {
  const fix = {id: 'a 1', status: 'open', page_url: 'https://acme.example/', after_title: 'Payroll for bakeries'};
  const src = {projectWork: true, queue: {to_approve: [{prospectId: 'p 1'}]}, prospects: [], actions: [fix], gscEmpty: true, schedules: []};
  const week = CB.setupCard.week(src);
  assert.deepEqual(plain(week.map(i => [i.key, i.where.section])), [['email', 'outreach'], ['fix', 'todo'], ['gsc', 'connections'], ['schedule', 'schedules']]);
  assert.equal(week[0].where.query, 'open=p%201');
  assert.equal(week[1].where.query, 'record=a%201');
  const st = CB.setupCard.state(ready, true, src);
  assert.equal(st.summary, '5 of 9 done');
  assert.equal(st.next.label, 'Approve your first email');
  assert.equal(st.complete, false);
  const all = CB.setupCard.state(ready, true, {projectWork: true, queue: {to_send: [{}]}, actions: [{status: 'done'}], gscEmpty: false, schedules: [{check_status: 'active'}]});
  assert.equal(all.summary, '9 of 9 done');
  assert.equal(all.complete, true);
});

test('an email or a fix is a step only when there is one to say yes to', () => {
  const keys = src => plain(CB.setupCard.week({projectWork: true, gscEmpty: false, schedules: [], ...src}).map(s => s.key));
  assert.deepEqual(keys({queue: {to_write: [{prospectId: 'p1'}]}, prospects: [{outcome: 'new'}], actions: [{id: 'a1', status: 'open', title: 'Call the host'}]}), ['gsc', 'schedule']);
  assert.deepEqual(keys({queue: {}, prospects: [], actions: []}), ['gsc', 'schedule']);
  // Done once, it stays ticked.
  assert.deepEqual(keys({queue: {to_send: [{}]}, actions: [{status: 'done'}]}), ['email', 'fix', 'gsc', 'schedule']);
});

test('the rivals step ticks from real rivals: saved, measured in an AI check, or named in answers', () => {
  const step = d => CB.setupCard.state(d, true).steps.find(s => s.key === 'rivals').done;
  assert.equal(step({brand: {site: 'x'}}), false);
  assert.equal(step({brand: {site: 'x', competitors: ['Gusto']}}), true);
  assert.equal(step({brand: {site: 'x'}, rivals: {brands: [{name: 'Acme', you: true}]}}), false);
  assert.equal(step({brand: {site: 'x'}, rivals: {brands: [{name: 'Acme', you: true}, {name: 'Gusto'}]}}), true);
  assert.equal(step({brand: {site: 'x'}, citation_gap: {sites: [{site: 'a.com', rivals_named: ['ADP']}]}}), true);
  assert.equal(step({brand: {site: 'x'}, citation_gap: {sites: [{site: 'a.com', rivals_named: []}]}}), false);
});
