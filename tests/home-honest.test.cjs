'use strict';
// Home stays honest: a big fall comes first and blocks "All done", and a read that failed is never shown as "nothing waiting".
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = path.join(__dirname, '../site/app');
const plain = value => JSON.parse(JSON.stringify(value));
function load(files, CB) {
  const window = {CB: {hasProjectWork: true, ...CB}}, context = vm.createContext({window});
  for (const file of files) vm.runInContext(fs.readFileSync(path.join(APP, file), 'utf8'), context, {filename: file});
  return window;
}
const win = load(['demo.js', 'nav-map.js', 'days.js', 'compare.js', 'search-data.js', 'audit-words.js', 'site-findings.js', 'jobs.js', 'journey.js', 'setup-card.js', 'home-data.js', 'home-queue.js']);
const H = win.CB.homeData, Q = win.CB.homeQueue, R = H.RULES;
const sample = name => win.CB_DEMO.call('get_history', {project: name});

const round = (date, share, prompts = 24, engines = ['chatgpt']) => ({saved_on: date, prompts, recommendation_share: share, engines});
const ai = (before, now, prompts) => ({snapshots: [round('2027-01-01', before, prompts), round('2027-02-01', now, prompts)]});
const site = (before, now) => ({audits: [{date: '2027-01-01', health_score: before, pages_checked: 20}, {date: '2027-02-01', health_score: now, pages_checked: 20}]});
const ranks = pairs => ({ranks: {saved_on: '2027-02-01', positions: pairs.map(([before, now], i) => ({keyword: 'search ' + i, engine: 'google', before, now, checked_before: true}))}});
const clicks = (before, now) => ({start_date: '2027-01-08', end_date: '2027-02-04', rows: [], daily: [], totals: {clicks: now, impressions: now * 20},
  previous: {start_date: '2026-12-11', end_date: '2027-01-07', totals: {clicks: before, impressions: before * 20}, daily: [], rows: [], pages: []}});
const keys = falls => plain(falls.map(f => f.key));

test('a big fall says what fell from what to what and links to the page that explains it', () => {
  const d = {...ai(1, .06), ...site(97, 8), ...ranks([[3, null], [5, 40], [8, 22], [2, 2]])};
  const falls = H.bigFalls(d, clicks(4000, 400));
  assert.deepEqual(plain(falls.map(f => [f.key, f.title, f.action.section])), [
    ['ai', 'AI recommendations fell from 100% to 6%', 'answers'],
    ['clicks', 'Google clicks fell from 4,000 to 400', 'search'],
    ['site', 'Site health fell from 97 to 8', 'site'],
    ['google', 'Searches on Google page one fell from 4 to 1', 'traffic']]);
  for (const f of falls) {
    assert.ok(f.text && f.action.label, f.key);
    const {page, section} = win.CB.nav.resolve(...win.CB.nav.href('shop', f.action.section).split('/').slice(3));
    assert.ok(page && section === f.action.section, f.key + ' has no page');
  }
});

test('an AI fall needs a real size, and more of it when few questions were asked', () => {
  assert.deepEqual(keys(H.bigFalls(ai(.40, .38), null)), []);
  assert.deepEqual(keys(H.bigFalls(ai(.40, .40 - (R.aiFallPts - 1) / 100), null)), []);
  assert.deepEqual(keys(H.bigFalls(ai(.40, .40 - R.aiFallPts / 100), null)), ['ai']);
  // Five questions: one question is 20 points, so two lost questions can be a normal swing. Three are not.
  assert.deepEqual(keys(H.bigFalls(ai(.80, .40, 5), null)), []);
  assert.deepEqual(keys(H.bigFalls(ai(.80, .20, 5), null)), ['ai']);
  // A rise, a first check and two checks that cannot be compared are never a fall.
  assert.deepEqual(keys(H.bigFalls(ai(.06, 1), null)), []);
  assert.deepEqual(keys(H.bigFalls({snapshots: [round('2027-02-01', .01)]}, null)), []);
  assert.deepEqual(keys(H.bigFalls({snapshots: [round('2027-01-01', .9), round('2027-02-01', .1, 24, ['gemini'])]}, null)), []);
});

test('site health and Google page one ignore everyday movement', () => {
  assert.deepEqual(keys(H.bigFalls(site(90, 90 - R.siteFallPts + 1), null)), []);
  assert.deepEqual(keys(H.bigFalls(site(90, 90 - R.siteFallPts), null)), ['site']);
  // Two searches slipping past position 10 is an ordinary week; so are three out of twenty.
  assert.deepEqual(keys(H.bigFalls(ranks([[9, 12], [8, 11], [3, 3]]), null)), []);
  assert.deepEqual(keys(H.bigFalls(ranks([...Array(17).fill([3, 3]), [9, 12], [8, 11], [9, 14]]), null)), []);
  assert.deepEqual(keys(H.bigFalls(ranks([[9, 12], [8, 11], [9, 14], [3, 3]]), null)), ['google']);
  // Searches that came in balance the ones that left, and a search with no earlier check counts for neither.
  assert.deepEqual(keys(H.bigFalls(ranks([[9, 12], [8, 11], [9, 14], [15, 3], [18, 4]]), null)), []);
});

test('Google clicks need both a large share and enough clicks to mean something', () => {
  assert.deepEqual(keys(H.bigFalls({}, clicks(10, 1))), []);
  assert.deepEqual(keys(H.bigFalls({}, clicks(1000, 800))), []);
  assert.deepEqual(keys(H.bigFalls({}, clicks(1000, 700))), ['clicks']);
  assert.deepEqual(keys(H.bigFalls({}, clicks(0, 40))), []);
  // No report, or one from before the previous period was saved: nothing to compare, so nothing is claimed.
  assert.deepEqual(keys(H.bigFalls({}, null)), []);
  assert.deepEqual(keys(H.bigFalls({}, {rows: [{term: 'x', clicks: 3}]})), []);
});

test('the sample projects have no big fall', () => {
  for (const name of ['acme-payroll', 'northwind-cafe']) assert.deepEqual(keys(H.bigFalls(sample(name), null)), [], name);
});

test('the next steps do not repeat a fall that already leads the page', () => {
  const alerts = {alerts: [{kind: 'ai_lost', severity: 'high', title: 'You lost recommendations on 9 questions.'},
    {kind: 'rank_drop', severity: 'high', title: '4 Google positions dropped'}, {kind: 'backlinks_lost', severity: 'high', title: 'Backlinks changed: 2 lost.'}]};
  const d = {brand: {site: 'https://acme.example/'}, snapshots: [round('2027-02-01', .1)], audits: [{date: '2027-02-01', health_score: 90}], questions: [{}]};
  const titles = falls => plain(H.nextSteps(d, {projectWork: true, alerts, falls}).all.map(x => x.title));
  assert.equal(titles([]).length, 3);
  const fall = (key, title) => ({key, title, text: '', action: {label: 'See it', section: 'answers'}});
  assert.deepEqual(titles([fall('ai', 'AI recommendations fell'), fall('google', 'Searches on Google page one fell')]),
    ['AI recommendations fell', 'Searches on Google page one fell', 'Backlinks changed: 2 lost.']);
});

test('"All done" needs every read to work and no big fall', () => {
  const done = {complete: true}, d = {snapshots: [{}], audits: [{}]};
  assert.equal(Q.emptyState(d, done, {missed: [], falls: []}), 'done');
  assert.equal(Q.emptyState(d, done), 'done');
  assert.equal(Q.emptyState(d, done, {missed: ['alerts_list'], falls: []}), 'unread');
  assert.equal(Q.emptyState({}, null, {missed: ['outreach_queue'], falls: []}), 'unread');
  assert.equal(Q.emptyState(d, done, {missed: [], falls: [{}]}), 'fell');
  assert.equal(Q.emptyState(d, done, {missed: ['alerts_list'], falls: [{}]}), 'unread');
  // Setup still open keeps its own card: it already says there is something to do.
  assert.equal(Q.emptyState(d, {complete: false, next: {key: 'questions'}}, {missed: ['alerts_list'], falls: []}), 'setup');
});

test('a failed read is named in plain words', () => {
  assert.equal(Q.unreadText(['outreach_queue']), 'Couldn’t load your outreach emails. Something may be waiting for you.');
  assert.equal(Q.unreadText(['outreach_queue', 'actions_list', 'alerts_list']),
    'Couldn’t load your outreach emails, to-dos and alerts. Something may be waiting for you.');
  // A long list says less than the short truth.
  assert.equal(Q.unreadText(Object.keys(Q.READS)), 'Couldn’t load your saved work. Something may be waiting for you.');
  for (const text of Object.values(Q.READS)) assert.doesNotMatch(text, /_|undefined/);
});

test('trouble with the automatic checks blocks "All done" and is not told twice', () => {
  const done = {complete: true}, d = {audits: [{}], snapshots: []};
  assert.equal(Q.emptyState(d, done, {missed: [], falls: [{key: 'schedule'}], drops: []}), 'fell');
  const alerts = {alerts: [{kind: 'schedule_failed', severity: 'high', title: 'Automatic checks: Failed on Dec 3.', detail: 'It broke.'}]};
  const next = trouble => H.nextSteps(d, {alerts, trouble, projectWork: true}).all.filter(x => /^Automatic checks/.test(x.title));
  const once = next({label: 'Failed on Dec 3', reason: 'It broke.', button: 'Confirm the schedule again'});
  assert.deepEqual(plain(once.map(x => x.id)), ['schedule'], 'the step says it, the alert does not say it again');
  assert.equal(next(null)[0].action.section, 'schedules', 'the page with the button, not the AI answers');
});

/* ---------- home.js: what a failed read becomes ---------- */
const ANSWERS = {outreach_queue: {to_approve: [], to_send: []}, prospects_list: {prospects: []}, actions_list: {actions: []}, research_get: {first_party: {gsc: null}},
  project_focus: {items: []}, alerts_list: {alerts: []}, schedule_list: {schedules: []}};
function home(answers, more) {
  const all = {...ANSWERS, ...answers};
  return load(['nav-map.js', 'days.js', 'compare.js', 'search-data.js', 'audit-words.js', 'site-findings.js', 'jobs.js', 'journey.js', 'setup-card.js', 'home-data.js', 'home-queue.js', 'home.js'], {...more, h() {}, s() {},
    history: async () => ({projects: []}), work: async (slug, op) => { if (all[op] instanceof Error) throw all[op]; return all[op]; }}).CB.homeUI;
}
const down = Error('Service unavailable (502).');

test('the reads that failed are listed, also when the service answers with something else', async () => {
  assert.deepEqual(plain((await home({}).load('shop', {})).missed), []);
  const some = await home({outreach_queue: down, alerts_list: {ok: true}}).load('shop', {});
  assert.deepEqual(plain(some.missed), ['outreach_queue', 'alerts_list']);
  const none = await home({outreach_queue: down, prospects_list: down, actions_list: down, research_get: down, project_focus: down, alerts_list: down, schedule_list: down}).load('shop', {});
  assert.deepEqual(plain(none.missed), Object.keys(Q.READS));
  // What was read still arrives.
  const part = await home({alerts_list: down, outreach_queue: {to_approve: [{prospectId: 'a', email: 'a@site.example'}]}}).load('shop', {});
  assert.equal(part.queue.to_approve.length, 1);
});

test('Search Console is asked for once: a connected one without searches yet is not', async () => {
  const jobs = async gsc => plain((await home({research_get: {first_party: {gsc}}}, {googleUI: {}}).queueFor('shop', {})).groups.flatMap(g => g.items.map(i => i.id)));
  assert.deepEqual(await jobs(null), ['conn-gsc']);
  assert.deepEqual(await jobs({provenance: 'user_imported', rows: []}), ['conn-gsc'], 'an empty file from somewhere else connects nothing');
  assert.deepEqual(await jobs({provenance: 'google_sync', rows: []}), []);
  assert.deepEqual(await jobs({provenance: 'google_sync', rows: [{term: 'oats', clicks: 1}]}), []);
});

test('the inbox over all projects never counts an unread project as empty', async () => {
  await assert.rejects(home({outreach_queue: down}).queueFor('shop', {}), /load your outreach emails/);
  assert.equal((await home({}).queueFor('shop', {})).total, 0);
  // Something was found: it is shown, and the gaps are named.
  const part = await home({actions_list: down, outreach_queue: {to_approve: [{prospectId: 'a', email: 'a@site.example'}]}}).queueFor('shop', {});
  assert.equal(part.total, 1);
  assert.deepEqual(plain(part.missed), ['actions_list']);
});
