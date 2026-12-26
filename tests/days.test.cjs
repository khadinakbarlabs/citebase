'use strict';
// Dates are the reader's own (site/app/days.js): a saved moment is shown on the day it was where the reader is.
const {test, afterEach} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = path.join(__dirname, '../site/app');
const plain = value => JSON.parse(JSON.stringify(value));
const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
// The same files in another part of the world. The clock is read inside, so the place is set first.
function at(place, ...files) {
  process.env.TZ = place;
  const window = {CB: {}};
  const context = vm.createContext({window, Date, Intl, URL});
  for (const file of ['days.js', ...files]) vm.runInContext(fs.readFileSync(path.join(APP, file), 'utf8'), context, {filename: file});
  return window.CB;
}
const LATE = '2026-12-24T23:30:00+00:00', EARLY = '2026-12-25T03:00:00+00:00';

test('a saved moment is shown on the day it was for the reader, a saved day stays that day', () => {
  let CB = at('Australia/Sydney');
  assert.equal(CB.day(LATE), 'Dec 25, 2026');
  assert.equal(CB.short(LATE), 'Dec 25');
  assert.equal(CB.day('2026-12-24'), 'Dec 24, 2026');
  assert.equal(CB.short('2026-12'), "Dec '26");
  CB = at('America/Los_Angeles');
  assert.equal(CB.day(EARLY), 'Dec 24, 2026');
  assert.equal(CB.day('2026-12-25T03:00:00'), 'Dec 24, 2026', 'a moment without a zone is London time');
  assert.equal(CB.day('2026-12-25 03:00:00Z'), 'Dec 24, 2026');
  assert.equal(CB.day('2026-12-24'), 'Dec 24, 2026');
  assert.deepEqual([CB.day(''), CB.day(null), CB.day('soon'), CB.short('')], ['–', '–', 'soon', '']);
});
test('a schedule shows its days by its own clock', () => {
  const CB = at('America/Los_Angeles');
  assert.equal(CB.day('2026-12-24T22:00:00+00:00', 'Australia/Sydney'), 'Dec 25, 2026');
  assert.equal(CB.day('2026-12-24T22:00:00+00:00', 'Not/AZone'), 'Dec 24, 2026');
});
test('nothing was saved tomorrow, and an old check says how old it is', () => {
  const {days} = at('America/Los_Angeles'), now = Date.parse(EARLY); // the evening of Dec 24 there
  assert.equal(days.today(now), '2026-12-24');
  assert.equal(days.saved('2026-12-25', now), '2026-12-24');
  assert.equal(days.saved('2026-12-26', now), '2026-12-26');
  assert.equal(days.saved('2026-12-20', now), '2026-12-20');
  assert.deepEqual(plain(days.last(3, now)), ['2026-12-22', '2026-12-23', '2026-12-24']);
  assert.deepEqual(['2026-12-24', '2026-12-17', '2026-12-14', '2026-11-26', '2026-08-20', '2024-12-24'].map(d => days.ago(d, now)),
    ['', '', '10 days ago', '4 weeks ago', '4 months ago', '2 years ago']);
});
test('the days of Home and the name of the next check are the reader’s', () => {
  const now = Date.parse(EARLY), run = {id: 'r', startedAt: EARLY, finishedAt: EARLY, status: 'SUCCEEDED', actorTitle: 'Citebase'};
  const {homeQueue, compare} = at('America/Los_Angeles', 'compare.js', 'proof.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js');
  const strip = plain(homeQueue.strip({audits: [{date: '2026-12-25', health_score: 80}]}, {runs: [run], project: {attributed_runs: {r: 'x'}}}, now, 2));
  assert.deepEqual(strip.map(d => [d.day, d.state]), [['2026-12-23', 'none'], ['2026-12-24', 'ok']]);
  assert.equal(homeQueue.week({}, {runs: [run], project: {attributed_runs: {r: 'x'}}}, now)[0].day, '2026-12-24');
  assert.equal(compare.nextRound([{snapshot: 'baseline'}], new Date(now)), '2026-12-24');
});
test('the schedule cards carry the clock of the schedule', () => {
  const {settingsModels: M} = at('America/Los_Angeles', 'settings-models.js');
  const entry = {enabled: true, check_status: 'active', scope: 'site_only', frequency: 'weekly', timezone: 'Australia/Sydney', next_run: LATE};
  assert.equal(M.checkCards(entry, null).find(c => c.key === 'site').zone, 'Australia/Sydney');
  assert.equal(M.scheduleHeader(entry).zone, 'Australia/Sydney');
});
test('no page cuts the day out of a saved moment by itself', () => {
  for (const file of ['github.js', 'sheets.js', 'slack.js', 'webflow.js', 'outlook.js', 'home-queue.js', 'full-data.js', 'pages.js', 'home.js', 'flows.js', 'work.js', 'compare.js', 'proof.js'])
    assert.doesNotMatch(fs.readFileSync(path.join(APP, file), 'utf8'), /(?:toISOString\(\)|\|\| '')\)?\.slice\(0, 10\)/, file);
});
