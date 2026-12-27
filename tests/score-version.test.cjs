'use strict';
// The site score is counted in a new way from score_version 2 on: a number from before never makes an arrow, a line or a
// "down 9 points" next to one from after. And small numbers on Home that said more than they knew.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(...files) {
  const window = {CB: {}};
  for (const file of files) vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), {window, Intl, URL, Date});
  return window.CB;
}
const CB = load('days.js', 'audit-words.js', 'site-findings.js', 'compare.js', 'proof.js', 'jobs.js', 'journey.js', 'setup-card.js', 'home-data.js', 'page-models.js');
const plain = value => JSON.parse(JSON.stringify(value));
const audit = (date, health_score, score_version, more) => ({date, health_score, ...(score_version ? {score_version} : {}), ...more});
const MIXED = {audits: [audit('2026-10-01', 92), audit('2026-11-01', 90), audit('2026-12-26', 61, 2, {pages_checked: 9})]};

test('only checks counted in the same way are compared', () => {
  const C = CB.compare.siteChecks(MIXED);
  assert.deepEqual(plain(C.same.map(a => a.date)), ['2026-12-26']);
  assert.equal(C.before, null);
  assert.equal(C.since, '2026-12-26');
  const later = CB.compare.siteChecks({audits: [...MIXED.audits, audit('2027-01-26', 70, 2)]});
  assert.equal(later.before.health_score, 61);
  assert.equal(later.since, '2026-12-26');
  assert.equal(CB.compare.siteChecks({audits: MIXED.audits.slice(0, 2)}).since, '', 'one way of counting: nothing to say');
});

test('the newest check knows its way of counting from the full record too, and an unread site changes nothing', () => {
  const C = CB.compare.siteChecks({audits: [audit('2026-11-01', 90), audit('2026-12-26', 61)], latest_audit: {date: '2026-12-26', health_score: 61, score_version: 2}});
  assert.equal(C.before, null);
  const gap = CB.compare.siteChecks({audits: [audit('2026-11-01', 60, 2), audit('2026-11-20', null), audit('2026-12-26', 61, 2)]});
  assert.equal(gap.before.health_score, 60);
  assert.equal(gap.since, '');
  assert.deepEqual(plain(CB.compare.siteChecks({}).same), []);
});

test('Home shows no arrow, no fall, no drop and no line across the two ways of counting', () => {
  const site = CB.homeData.scores(MIXED)[2];
  assert.equal(site.value, 61);
  assert.equal(site.change, null);
  assert.deepEqual(plain(site.trend), [61]);
  assert.match(site.changeText, /^Counted in a new way since 26 Dec|^Counted in a new way since Dec 26/);
  assert.deepEqual(plain(CB.homeData.bigFalls(MIXED, null)), []);
  assert.deepEqual(plain(CB.homeData.drops(MIXED, null, null)), []);
  const same = {audits: [audit('2026-11-01', 90, 2), audit('2026-12-26', 61, 2)]};
  assert.equal(CB.homeData.scores(same)[2].change, -29);
  assert.equal(CB.homeData.bigFalls(same, null).length, 1);
});

test('88 counted the old way and then 61 counted the new way is never a fall, on Home, in the update to share or in Reports', () => {
  const d = {audits: [audit('2026-11-26', 88), audit('2026-12-26', 61, 2)], snapshots: [], ranks: null};
  const said = JSON.stringify([CB.homeData.scores(d), CB.homeData.nextSteps(d, {projectWork: true}), CB.homeData.bigFalls(d, null), CB.homeData.drops(d, null, null),
    CB.homeData.weekSentence(d), CB.homeData.copyText('Oat Bakery', d, CB.homeData.scores(d), null, null), CB.pageModels.reportSummary(d)]);
  assert.doesNotMatch(said, /27|\b88\b|went down|since (?:the )?last check|since the check before/);
  assert.match(said, /Counted in a new way since/);
});

test('every place that shows more than one site score asks compare.js which ones belong together', () => {
  // A new place that reads d.audits scores by itself would compare the two ways of counting again.
  const app = path.join(__dirname, '../site/app');
  const readers = fs.readdirSync(app).filter(f => f.endsWith('.js') && /\.audits\b/.test(fs.readFileSync(path.join(app, f), 'utf8')) && /health_score/.test(fs.readFileSync(path.join(app, f), 'utf8')));
  const compares = readers.filter(f => !['demo.js', 'compare.js', 'home-queue.js', 'journey.js', 'full-data.js'].includes(f)); // the sample, the rule itself, and places with one score at a time
  assert.deepEqual(compares, ['home-data.js', 'page-models.js', 'site-report.js']);
  for (const file of compares) assert.match(fs.readFileSync(path.join(app, file), 'utf8'), /siteChecks\(d\)/, file);
});

test('Reports says the same', () => {
  const tile = CB.pageModels.reportSummary(MIXED).find(x => x.key === 'health');
  assert.equal(tile.change, null);
  assert.match(tile.note, /Counted in a new way since/);
});

test('Home names the first problem in plain words with its advice, without a time nobody measured', () => {
  const d = {...MIXED, latest_audit: {date: '2026-12-26', health_score: 61, score_version: 2, problems: [
    {check: 'Most pages do not open', level: 'fail', critical: true, how_to_fix: 'Ask your host.', detail: '7 of 9 -> 500'},
    {check: 'Image alt text', level: 'warn'}]}};
  const step = CB.homeData.nextSteps(d, {projectWork: true}).all.find(x => x.id === 'site-fixes');
  assert.equal(step.title, 'Most of your pages do not open', 'a closed site goes before a count of problems');
  assert.equal(step.why, 'Ask your host.');
  assert.equal('time' in step, false);
  const calm = CB.homeData.nextSteps({audits: d.audits, latest_audit: {...d.latest_audit, problems: [{check: 'Title tag present', level: 'fail', how_to_fix: 'Write a title.'}]}}, {projectWork: true});
  assert.deepEqual([calm.all.find(x => x.id === 'site-fixes')].map(x => [x.title, x.why])[0], ['Some pages have no title', 'Write a title.']);
  const focus = CB.homeData.nextSteps({audits: [{}], snapshots: [{}]}, {projectWork: true, focus: {items: [{record_id: 'a', kind: 'action', priority: 'open', title: 'Add a sitemap'}]}});
  assert.equal('time' in focus.all.find(x => x.id === 'focus-a'), false);
});

test('the update to share is plain sentences with a date people can read', () => {
  const d = {snapshots: [], audits: MIXED.audits, ranks: null};
  const text = CB.homeData.copyText('Oat Bakery', d, CB.homeData.scores(d), null, null);
  assert.equal(/\d{4}-\d{2}-\d{2}|[▲▼·]|\bpts\b/.test(text), false, text);
  assert.match(text, /Site health: 61 out of 100, fair\./);
});

test('no score stands beside a site that could not be read, only what was seen and the next step', () => {
  const d = {audits: [audit('2026-11-01', 90, 2)], latest_audit: {date: '2026-12-26', status: 'unreadable', unreadable_kind: 'parked', health_score: null, score_version: 2,
    problems: [{check: 'Site could not be read', level: 'fail', critical: true}]}};
  const site = CB.homeData.scores(d)[2];
  assert.equal(site.has, false);
  assert.match(site.empty, /^This address has no website yet\. /);
  d.audits.push(audit('2026-12-26', null, 2));
  assert.equal(CB.homeData.nextSteps(d, {projectWork: true}).all.find(x => x.id === 'site-fixes').title, 'This address has no website yet');
});

test('Home says which check its date belongs to', () => {
  const d = {snapshots: [{saved_on: '2026-10-02'}], audits: [audit('2026-12-26', 80, 2)]};
  assert.equal(CB.homeData.lastChecks(d), 'Last site check Dec 26, 2026 · last AI check Oct 2, 2026');
  assert.equal(CB.homeData.lastChecks({snapshots: [{saved_on: '2026-12-26'}], audits: d.audits}), 'Last check Dec 26, 2026');
  assert.equal(CB.homeData.lastChecks({}), '');
});
