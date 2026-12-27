'use strict';
// The right score on every page: one length per percentage, words that say what a number counts, one verdict per card,
// and no "All done" beside a number that went down.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, h, settle} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
Object.defineProperty(El.prototype, 'style', {get() { return this._style = this._style || {setProperty(name, value) { this[name] = value; }}; }, configurable: true});
El.prototype.querySelectorAll = () => [];
El.prototype.querySelector = () => null;
Object.defineProperty(El.prototype, 'isConnected', {value: true, configurable: true});
const cls = (root, name) => all(root).filter(n => String(n.attrs.class || '').split(' ').includes(name));
const pct = v => v == null ? '–' : Math.round(v * 100) + '%';
function load(files, more = {}) {
  const window = {CB: {h, s: h, pct, num: String, day: String, short: String, hasProjectWork: true, engine: k => k, ecls: k => k, icon: () => h('i', {}),
    nav: {href: (slug, page) => '#/p/' + slug + '/' + page}, journey: {badge: () => h('i', {}), icon: () => h('i', {}), emptyState: o => h('p', {text: o.title})}, ...more}};
  require('./browser/_retry.cjs').real(window.CB);
  const context = vm.createContext({window, document: {activeElement: null, addEventListener() {}}, Event: class {}, Intl, URL, console});
  for (const file of files) vm.runInContext(read(file), context, {filename: file});
  return window.CB;
}
const brands = [{name: 'Gusto', share: .57, answers: 57}, {name: 'Acme', you: true, share: .5, answers: 50}, {name: 'Deel', share: 0, answers: 0}];
const rivals = {brands, answers: 100, note: ''};
const round = (name, share, more) => ({snapshot: name, saved_on: '2026-12-01', prompts: 20, recommendation_share: share, engines: ['chatgpt'], by_engine: {}, ...more});

/* ---------- bars ---------- */
test('a bar beside a percentage fills that part of its track, on every page', () => {
  const CB = load(['days.js', 'compare.js', 'proof.js', 'page-models.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'first-result.js', 'answers-page.js']);
  assert.deepEqual([0, .005, .5, 1, 2].map(CB.compare.barWidth), ['0%', '1%', '50%', '100%', '100%']);
  const table = CB.answersPage.rivalsBoard(rivals), older = CB.proof.leaderboard(rivals, pct, () => null);
  for (const board of [table, older]) assert.deepEqual(cls(board, 'board-bar').map(n => n.style.width), ['57%', '50%', '0%']);
  const first = CB.firstResult.panel(CB.firstResult.model({snapshots: [round('baseline', .3)], rivals}), {practice: true});
  assert.deepEqual(cls(first, 'fr-bar-fill').map(n => n.style.width), ['57%', '50%', '0%']);
  for (const file of fs.readdirSync(APP).filter(f => f.endsWith('.js'))) {
    assert.doesNotMatch(read(file), /share \/ (top|scale|max)\b/, file + ' draws a percentage against the biggest one');
  }
});

/* ---------- competitors ---------- */
async function competitors(d) {
  const body = h('div', {}), seen = [];
  const CB = load(['days.js', 'compare.js', 'competitors.js'], {addBox: {guard: () => ({changed: () => false, saved() {}, discard() {}, stop() {}}), free() {}, unsure: () => false},
    loadingView: () => ({stop() {}}), work: async () => null, safeUrl: x => x});
  CB.competitorsUI.render(body, d, 'shop', {rivalsCard: got => { seen.push(got); return h('div', {class: 'ranking'}); }, gapCard: () => h('i', {}), aiCheck() {}});
  await settle();
  return {body, seen};
}
test('Competitors hands the whole project to its ranking, on one scale from 0 to 100 with the You marker', async () => {
  const d = {rivals, snapshots: [round('baseline', .3)], brand: {competitors: ['Gusto', 'Deel']}}, {body, seen} = await competitors(d);
  assert.equal(seen[0], d, 'the card needs the project, not only its rivals');
  assert.equal(cls(body, 'cx-grid')[0].style['--you'], '0.5');
  assert.deepEqual(cls(body, 'cx-bar-fill').map(n => n.style['--cx-w']), ['0.57', '0']);
  assert.match(cls(body, 'cx-you-head')[0].textContent, /Named in AI answers.*You 50%/);
});
test('a rival named as often as you is level, not behind', async () => {
  const same = {brands: [{name: 'Acme', you: true, share: .502}, {name: 'Gusto', share: .498}, {name: 'Deel', share: .1}]};
  const {body} = await competitors({rivals: same, brand: {competitors: ['Gusto', 'Deel']}});
  assert.deepEqual(cls(body, 'cx-lead').map(n => n.children[1].textContent), ['Level', 'You lead']);
});

/* ---------- what a number counts ---------- */
test('the share is said as a part of the answers, not as a number of questions', () => {
  const CB = load(['days.js', 'compare.js', 'proof.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js', 'first-result.js']);
  const d = {snapshots: [round('baseline', .31)], rivals};
  assert.match(CB.homeData.weekSentence(d), /^AI tools recommend you in 31% of their answers to buying questions\./);
  assert.match(CB.homeQueue.week(d, {}, Date.parse('2026-12-02T12:00:00Z'))[0].text, /recommended in 31% of answers to buying questions$/);
  assert.equal(CB.firstResult.model(d).headline.join(''), 'AI tools recommend you in 31% of their answers to buying questions.');
  for (const file of fs.readdirSync(APP).filter(f => f.endsWith('.js'))) assert.doesNotMatch(read(file), /% of buying questions/, file);
});
test('Home and Competitors say named beside a named share', () => {
  assert.match(read('home.js'), /'How often AI names you and your rivals'/);
  assert.match(read('competitors.js'), /stat\('AI names you'/);
});
test('the range under the big number is called likely, with one line on why, and named is never under recommended', () => {
  const CB = load(['days.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js', 'page-models.js', 'answers-page.js']);
  const card = (share, named) => CB.answersPage.leadCard({snapshots: [round('baseline', share, {rs_low: .16, rs_high: .44})],
    rivals: {brands: [{name: 'Acme', you: true, share: named}, {name: 'Gusto', share: .2}]}}, {}, () => {}).node;
  assert.equal(cls(card(.3, .5), 'c4-range')[0].textContent, 'Likely 16% to 44%');
  assert.match(cls(card(.3, .5), 'c4-why')[0].textContent, /answer a little differently each time/);
  assert.match(cls(card(.3, .5), 'c4-yard')[0].textContent, /^Named in 50%/);
  assert.equal(cls(card(.67, .4), 'c4-yard').length, 0, 'recommended counts per question and named per answer: two sums that do not fit on one card');
});

/* ---------- one verdict ---------- */
test('the first result never praises a place beside "AI tools do not recommend you yet"', () => {
  const {firstResult} = load(['days.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'first-result.js']);
  const line = (value, mine, theirs) => firstResult.model({snapshots: [round('baseline', value)], rivals: {brands: [{name: 'Acme', you: true, share: mine}, {name: 'Gusto', share: theirs}, {name: 'Deel', share: 0}]}}).line;
  assert.equal(line(.3, .5, .4), 'You are 1st of 3 brands. Great start.');
  assert.equal(line(.3, .5, .5), 'AI names you and Gusto most often of 3 brands.');
  assert.equal(line(0, .5, .5), 'They do name you, as often as Gusto.');
  assert.equal(line(0, .5, .4), 'They do name you, more often than any rival.');
  assert.match(line(0, 0, 0), /starting point/);
  assert.equal(line(0, .1, .4), 'Gusto is 1st. You are 2nd of 3 brands.');
});
test('two brands with one share have one place', () => {
  const CB = load(['days.js', 'compare.js', 'page-models.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'first-result.js']);
  const tie = {brands: [{name: 'Acme', you: true, share: .5}, {name: 'Gusto', share: .5}, {name: 'Deel', share: .1}]};
  assert.deepEqual(plain(CB.pageModels.place(tie).rows.map(r => r.rank)), [1, 1, 3]);
  assert.equal(CB.pageModels.place(tie).text, 'You are 1st of 3. Gusto is level with you, named in 50% of answers.');
  assert.deepEqual(plain(CB.firstResult.model({snapshots: [round('baseline', .3)], rivals: tie}).rows.map(r => r.place)), [1, 1, 3]);
});

/* ---------- "All done" ---------- */
const lost = {saved_on: '2026-12-01', positions: [[4, 14], [6, 12], [2, 2], [3, 3], [30, 9]].map(([before, now], i) => ({keyword: 'search ' + i, engine: 'google', before, now, checked_before: true}))};
const clicks = (before, now) => ({start_date: '2026-11-03', end_date: '2026-11-30', rows: [], daily: [], totals: {clicks: now, impressions: 9}, previous: {start_date: '2026-10-06', end_date: '2026-11-02', totals: {clicks: before, impressions: 9}}});
test('nothing that went down stands beside "All done"', () => {
  const CB = load(['days.js', 'compare.js', 'search-data.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js']), {drops} = CB.homeData, ready = {snapshots: [{}], audits: [{}]};
  assert.deepEqual(plain(drops({ranks: lost}, null, null)), ['2 searches dropped off Google page one.']);
  assert.deepEqual(plain(drops({snapshots: [round('a', .34), round('b', .31)]}, null, null)), ['AI recommendations went down 3 points, to 31%.']);
  assert.deepEqual(plain(drops({audits: [{date: '2026-11-01', health_score: 90}, {date: '2026-12-01', health_score: 89}]}, null, null)), ['Site health went down 1 point, to 89.']);
  assert.deepEqual(plain(drops({}, clicks(100, 86), null)), ['Google clicks went down 14%.']);
  assert.deepEqual(plain(drops({}, clicks(100, 96), null)), [], 'a few clicks fewer is a normal week');
  const alerts = {alerts: [{kind: 'rank_drop', severity: 'medium', title: '2 Google positions dropped.'}, {kind: 'backlinks_lost', severity: 'medium', title: 'Backlinks changed: 1 lost.'}, {kind: 'backlinks_new', severity: 'good', title: 'New links.'}]};
  assert.deepEqual(plain(drops({ranks: lost}, null, alerts)), ['2 searches dropped off Google page one.', 'Backlinks changed: 1 lost.']);
  assert.deepEqual(plain(drops({}, null, alerts)), ['2 Google positions dropped.', 'Backlinks changed: 1 lost.']);
  assert.equal(CB.homeQueue.emptyState(ready, {complete: true}, {missed: [], falls: [], drops: ['x']}), 'dropped');
  assert.equal(CB.homeQueue.emptyState(ready, {complete: true}, {missed: [], falls: [], drops: []}), 'done');
});

/* ---------- counted again ---------- */
test('answers that were counted again say whether the score went up or down', () => {
  const {brandDetails: B} = load(['brand-details.js']);
  const text = (before, after, named = [3, 3]) => B.recountText({answers: 9, recommended_before: before, recommended_after: after, named_before: named[0], named_after: named[1]});
  assert.match(text(2, 5), /^Citebase now counts answers more exactly, and your score went up\. Read 9 saved answers again\./);
  assert.match(text(5, 2), /your score went down\./);
  assert.match(text(2, 2, [3, 6]), /AI names you in more answers than before\./);
  assert.match(text(2, 2, [6, 3]), /AI names you in fewer answers than before\./);
  for (const file of ['app.js', 'brand-details.js']) assert.doesNotMatch(read(file), /strictly/);
});

/* ---------- 200 questions ---------- */
test('a table with fewer questions than the tracked list says so', () => {
  const {questionsEditor: Q} = load(['questions-editor.js']);
  assert.equal(Q.shownText(80, 200), 'This table shows 80 of your 200 questions.');
  assert.equal(Q.shownText(12, 12), '');
  assert.equal(Q.shownText(12, null), '');
  assert.deepEqual([Q.countText(12), Q.countText(50), Q.countText(200)], ['12 of 50', '50 of 50', '200 questions'], 'never "200 of 50"');
});

/* ---------- to-dos ---------- */
test('a to-do has one state: the next steps say the same one as its own row', async () => {
  const body = h('div', {}), item = (id, more) => ({kind: 'action', record_id: id, title: 'Fix ' + id, reason: 'Why', next_step: 'Do it', priority: 'review', ...more});
  const items = [item('a', {status: 'approved'}), item('b')];
  const CB = load(['days.js', 'focus.js'], {clear: el => el.replaceChildren(), workUI: {actionState: s => ({approved: 'Approved'})[s]},
    work: async () => ({items, total: 2, matched_total: 2, counts: {review: 2, overdue: 0, open: 0, opportunity: 0}, as_of: null})});
  await CB.focusUI.mount(body, {}, 'shop'); await settle();
  const states = all(body).filter(n => String(n.attrs.class || '').startsWith('focus-state'));
  assert.deepEqual(states.map(n => n.textContent), ['Approved', 'Page change']);
  assert.doesNotMatch(read('focus.js'), /Needs review/);
  assert.match(read('work.js'), /\['done','Done'\]/);
});

test('a move that can be chance is no growth, on any page', () => {
  const CB = load(['days.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'home-data.js']), C = CB.compare, H = CB.homeData;
  const two = (now, extra) => [{snapshot: 'a', saved_on: '2026-12-01', prompts: 20, engines: ['chatgpt'], recommendation_share: .4},
    {snapshot: 'b', saved_on: '2026-12-20', prompts: 20, engines: ['chatgpt'], recommendation_share: now,
      since_last: {previous: 'a', engines: ['chatgpt'], engines_gone: [], engines_new: [], before: .4, now: now, questions: 20, by_engine: {}, ...extra}}];
  assert.equal(H.scores({snapshots: two(.42, {clear: false})})[0].word, 'No clear change');
  assert.equal(H.scores({snapshots: two(.7, {clear: true})})[0].word, 'Growing');
  assert.equal(H.scores({snapshots: two(.1, {clear: true})})[0].word, 'Dropping');
  assert.deepEqual([.42, .7].map(v => H.scores({snapshots: two(v, {clear: v > .5})})[0].clear), [false, true]);
  assert.deepEqual(plain(H.bigFalls({snapshots: two(.1, {clear: false})}, null)), [], 'no alarm for a move that can be chance');
  assert.equal(C.since(two(.7, {clear: true, questions: 12})).text, 'The change is counted on the 12 questions both checks asked.');
});

test('the page says for how many questions Google showed an AI answer', () => {
  const CB = load(['days.js', 'compare.js']), said = g => CB.compare.silentText({no_ai_answer: g});
  assert.equal(said({searches: 9, without: 2}), 'Google showed an AI answer for 7 of 9 questions.');
  assert.equal(said({searches: 3, without: 3}), 'Google showed no AI answer for any of your 3 questions.');
  assert.equal(said({searches: 1, without: 1}), 'Google showed no AI answer for your question.');
  assert.equal(said(null), '');
});

test('the result says how often each question was asked, and nothing for a usual check', () => {
  const CB = load(['days.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js', 'page-models.js']);
  const said = n => CB.compare.askedText({asked_times: n});
  assert.equal(said(3), 'Each question was asked 3 times. The likely range uses all answers.');
  assert.deepEqual([said(1), said(null), said(undefined), CB.compare.askedText(null)], ['', '', '', '']);
  const d = {snapshots: [{snapshot: 'a', saved_on: '2026-12-01', prompts: 20, engines: ['chatgpt'], recommendation_share: .5, asked_times: 3, by_engine: {}}]};
  assert.match(CB.homeData.scores(d)[0].note, /Each question was asked 3 times/);
});

test('a report strip and the projects table follow the same rule', () => {
  const CB = load(['days.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js', 'page-models.js', 'full-data.js']);
  const d = clear => ({snapshots: [{snapshot: 'a', saved_on: '2026-12-01', prompts: 20, engines: ['chatgpt'], recommendation_share: .5, by_engine: {}},
    {snapshot: 'b', saved_on: '2026-12-20', prompts: 22, engines: ['chatgpt'], recommendation_share: .62, by_engine: {},
      since_last: {previous: 'a', engines: ['chatgpt'], engines_gone: [], engines_new: [], before: .55, now: .5, questions: 18, by_engine: {}, clear}}]});
  const strip = CB.pageModels.reportSummary(d(false))[0];
  assert.deepEqual([strip.change, strip.clear], [-5, false]);
  assert.match(strip.note, /^since the check before\. The change is counted on the 18 questions/);
  const row = CB.fullData.row({project: 'x', site: 'x.example'}, d(false), {total: 0});
  assert.deepEqual([row.waiting, row.fell, row.dropped], [0, false, true], 'so the table does not say All done');
  // The sentence about the drop never names a number that stands nowhere on the page.
  assert.match(CB.homeData.drops(d(false))[0], /^AI recommendations went down 5 points\. The change is counted on the 18 questions/);
});
