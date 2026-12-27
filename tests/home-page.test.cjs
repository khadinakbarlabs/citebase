'use strict';
// What Home says and in which order (home-data.js): one verdict, four numbers that say what they count, one next step.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = path.join(__dirname, '../site/app');
const plain = value => JSON.parse(JSON.stringify(value));
function load(CB) {
  const window = {CB: {hasProjectWork: true, ...CB}}, context = vm.createContext({window, URL});
  for (const file of ['demo.js', 'nav-map.js', 'days.js', 'compare.js', 'search-data.js', 'audit-words.js', 'site-findings.js', 'jobs.js', 'journey.js', 'setup-card.js', 'home-data.js', 'home-queue.js', 'sample-work.js'])
    vm.runInContext(fs.readFileSync(path.join(APP, file), 'utf8'), context, {filename: file});
  return window;
}
const win = load(), H = win.CB.homeData, Q = win.CB.homeQueue;
const round = (date, share, more) => ({snapshot: date, saved_on: date, prompts: 24, judged: 24, recommendation_share: share, engines: ['chatgpt'], ...more});
const brands = (...rows) => ({brands: rows.map(([name, share, you]) => ({name, share, ...(you ? {you: true} : {})}))});
const site = (score, date = '2027-02-01', pages = 20) => [{date, health_score: score, pages_checked: pages}];
const ready = {brand: {site: 'https://acme.example/', name: 'Acme', competitors: ['Gusto']}, questions: [{prompt: 'q'}], audits: site(90), snapshots: [round('2027-02-01', .31)]};
const say = (d, seen) => H.weekSentence(d, null, seen);
const next = (d, src) => H.nextSteps(d, {projectWork: true, ...src});

/* ---------- the verdict ---------- */
test('the verdict says how often AI recommends you and who it names most', () => {
  const d = {snapshots: [round('2027-02-01', .31)], rivals: brands(['Gusto', .57], ['Acme', .5, true], ['Deel', .1])};
  assert.equal(say(d), 'AI tools recommend you in 31% of their answers to buying questions and name you in 50%. Gusto is named most, in 57% of answers.');
  assert.match(say({...d, rivals: brands(['Acme', .6, true], ['Gusto', .57])}), / You are named most, in 60% of answers\. Gusto is next, in 57%\.$/);
  assert.match(say({...d, rivals: brands(['Acme', .5, true], ['Gusto', .5], ['Deel', .1])}), /buying questions\. You and Gusto are named most, in 50% of answers\.$/);
  // Nobody to compare with, or a check that does not say which brand is yours: only what is known.
  assert.equal(say({...d, rivals: null}), 'AI tools recommend you in 31% of their answers to buying questions.');
  assert.match(say({...d, rivals: brands(['Gusto', .57], ['Deel', .1])}), /Gusto is named most, in 57% of answers\.$/);
  assert.match(say({...d, snapshots: [round('2027-02-01', 0)]}), /^AI tools do not recommend you in any of their answers to buying questions yet\./);
});

test('the verdict tells a move only when it is bigger than chance', () => {
  const two = (a, b) => ({snapshots: [round('2027-01-01', a), round('2027-02-01', b)]});
  assert.doesNotMatch(say(two(.23, .31)), /up|down|points/);
  assert.match(say(two(.2, .5)), /^AI tools recommend you in 50% of their answers to buying questions, up 30 points since the check before\./);
});

test('a big fall and trouble with the automatic checks go into the verdict', () => {
  const d = {...ready, rivals: brands(['Gusto', .57], ['Acme', .5, true])};
  const falls = [{key: 'ai', title: 'AI recommendations fell from 60% to 31%'}, {key: 'clicks', title: 'Google clicks fell from 400 to 40'}, {key: 'site', title: 'Site health fell from 90 to 50'}];
  assert.match(say(d, {falls: falls.slice(0, 1)}), /^AI recommendations fell from 60% to 31%\. Gusto is named most/);
  assert.equal(say(d, {falls}), 'AI recommendations fell from 60% to 31%. Google clicks and site health fell too.');
  assert.equal(say(d, {falls: falls.slice(2)}), 'AI tools recommend you in 31% of their answers to buying questions. Site health fell from 90 to 50.');
  assert.match(say(d, {trouble: {label: 'Failed on Dec 3', reason: 'x'}}), / Automatic checks: Failed on Dec 3\.$/);
  assert.match(say(d, {falls, trouble: {label: 'Failed on Dec 3'}}), /fell too\. Automatic checks: Failed on Dec 3\.$/);
});

test('without numbers the verdict says what is missing', () => {
  assert.match(say({}), /^Your first checks are not in yet\./);
  assert.equal(say({audits: site(97)}), 'Your site health is good (97 of 100, from 20 pages). You have no AI check yet.');
  assert.match(say({audits: site(97)}, {checking: true}), /^Your first AI check is running\./);
  assert.match(say({audits: [], latest_audit: {status: 'unreadable', unreadable_kind: 'robot_check'}}), /^Citebase could not read your site at the last check\./);
  assert.match(say({...ready, latest_audit: {status: 'unreadable', unreadable_kind: 'robot_check'}}), /31%.* Citebase could not read your site at the last check\.$/);
});

/* ---------- dates and numbers ---------- */
test('one date for the verdict, and a number of another day carries its own', () => {
  const d = {...ready, audits: site(90, '2027-02-06')}, now = Date.parse('2027-02-08T12:00:00Z');
  assert.match(H.verdictNote(d, now), /^AI check of Feb 1, 2027/);
  const tiles = H.tiles(d);
  assert.match(tiles.find(t => t.key === 'site').note, /Checked Feb 6/);
  assert.doesNotMatch(tiles.find(t => t.key === 'ai').note || '', /Checked/);
  assert.equal(H.verdictNote({}, now), '');
  assert.match(H.verdictNote({audits: site(90)}, now), /^Site check of Feb 1, 2027/);
});

test('a check that is due says when the last one was, in plain words', () => {
  const due = text => next({...ready, due: [text]}).all.find(j => j.id === 'due');
  const ai = due('AI recommendation check is due (last round saved 2026-12-15).'), site = due('Site check is due (last one 2026-11-02).');
  assert.deepEqual([ai.title, ai.why], ['Your next AI check is due', 'The last one was on Dec 15. A new one shows whether your numbers moved.']);
  assert.deepEqual([site.title, site.why], ['Your next site check is due', 'The last one was on Nov 2. A new one shows whether your numbers moved.']);
  assert.equal(due('AI recommendation check is due.').why, 'A new one shows whether your numbers moved.');
});

test('Home and the To-do page count the same open to-dos', () => {
  const actions = [{id: 'a', status: 'open'}, {id: 'b'}, {id: 'c', status: 'approved'}, {id: 'd', status: 'in_progress', recheck: {status: 'verified'}}, {id: 'e', status: 'skipped'}, {id: 'f', status: 'done'}];
  const count = win.CB.jobs.openCount(actions);
  assert.equal(count, 3);
  assert.equal(H.tiles(ready, {actions}).find(t => t.key === 'todo').value, String(count));
  assert.equal(next(ready, {actions}).todos, count);
  assert.match(win.CB.jobs.sentence(actions, '2027-02-08'), /^You have 3 open to-dos/); // what the To-do page opens with
});

test('every number says what it counts and opens the page behind it', () => {
  const positions = Array.from({length: 12}, (_, i) => ({keyword: 'k' + i, engine: 'google', now: i < 3 ? 2 : 30, before: i < 2 ? 2 : 30, checked_before: true}));
  const d = {...ready, ranks: {saved_on: '2027-02-01', positions}};
  const tiles = plain(H.tiles(d, {actions: [{status: 'open'}, {status: 'done'}, {status: 'in_progress', due_date: '2027-01-01'}], today: '2027-02-08'}));
  assert.deepEqual(tiles.map(t => [t.key, t.value, t.of || '', t.section]), [['ai', '31%', 'of answers', 'answers'], ['google', '3', 'of the 12 searches you track', 'traffic'],
    ['site', '90', 'of 100', 'site'], ['todo', '2', '', 'todo']]);
  assert.match(tiles[1].note, /^1 new since the check before/);
  assert.match(tiles[2].note, /From 20 pages/);
  assert.equal(tiles[3].note, '1 is late');
  assert.equal(H.tiles(d, {actions: null}).find(t => t.key === 'todo').value, '–', 'to-dos that were not read are never 0');
  assert.match(H.tiles(d, {actions: null}).find(t => t.key === 'todo').note, /could not be read/i);
  assert.match(H.tiles(d).find(t => t.key === 'todo').note, /Counting/);
});

test('a number that is missing says when it comes, and an unread site has no score', () => {
  const tiles = H.tiles({});
  for (const key of ['ai', 'google', 'site']) {
    const tile = tiles.find(t => t.key === key);
    assert.equal(tile.value, '–', key);
    assert.match(tile.note, /first/, key);
  }
  assert.equal(H.tiles({latest_audit: {status: 'unreadable', unreadable_kind: 'parked'}}).find(t => t.key === 'site').value, 'Not read');
  assert.match(H.tiles({}, {checking: true})[0].note, /running/i);
});

/* ---------- the one next step ---------- */
test('the next step is the most urgent job, and each job is offered once', () => {
  const fall = {key: 'site', title: 'Site health fell from 90 to 50', text: 'Lower.', date: '2027-02-01', action: {label: 'See site fixes', section: 'site'}};
  const focus = {items: [{kind: 'action', priority: 'overdue', record_id: 'r1', title: 'Fix pricing page', reason: 'It was due.', next_step: 'Rewrite it', proof: [{kind: 'question', label: 'The question you lose', text: 'Best payroll?'}]},
    {kind: 'opportunity', priority: 'opportunity', record_id: 'o1', title: 'Answer a question', next_step: 'Write it'}]};
  const seen = next(ready, {falls: [fall], trouble: {label: 'Paused', reason: 'Why.'}, focus, actions: [{status: 'open'}]});
  assert.equal(seen.next.id, 'fall-site');
  assert.deepEqual(plain([seen.next, ...seen.rest].map(j => j.id)), ['fall-site', 'schedule', 'focus-r1', 'focus-o1']);
  assert.equal(seen.todos, 1);
  const own = next(ready, {focus, actions: []}).next;
  assert.equal(own.title, 'Fix pricing page');
  assert.equal(own.why, 'It was due.');
  assert.deepEqual(plain(own.proof), [['The question you lose', 'Best payroll?', '']]);
  assert.equal(win.CB.nav.href('acme', own.action.section, own.action.query), '#/p/acme/home/todo?record=r1');
  // A finding about one buying question opens the answers to that question.
  const asked = next(ready, {focus: {items: [{kind: 'opportunity', priority: 'opportunity', record_id: 'o2', prompt_id: 'q 1', title: 'AI names a rival', next_step: 'Write it'}]}, actions: []}).next;
  assert.deepEqual([asked.action.label, win.CB.nav.href('acme', asked.action.section, asked.action.query)], ['Read the answers', '#/p/acme/answers?question=q%201']);
  // Records the "Needs your yes" list already holds are not offered a second time.
  assert.equal(next(ready, {focus, queuedRecords: ['r1']}).next.id, 'focus-o1');
});

test('a proof link leads only to a web page or to a place in Citebase', () => {
  const step = url => plain(next(ready, {focus: {items: [{kind: 'opportunity', priority: 'opportunity', record_id: 'o', title: 'T', proof: [{label: 'Page', text: 'a.example', url}]}]}}).next.proof[0][2]);
  assert.equal(step('https://a.example/x'), 'https://a.example/x');
  assert.equal(step('#/p/acme/site'), '#/p/acme/site');
  assert.equal(step('javascript:alert(1)'), '');
});

test('setup gives one step at a time, in the order of the first-week card', () => {
  const ids = d => plain(next(d).all.map(j => j.id));
  assert.deepEqual(ids({brand: {site: 'https://a.example'}}), ['setup-questions']);
  assert.deepEqual(ids({brand: {site: 'https://a.example', competitors: ['B']}, questions: [{}]}), ['setup-site']);
  assert.deepEqual(ids({...ready, snapshots: []}), ['setup-ai']);
  assert.equal(next({...ready, snapshots: []}).next.action.run, 'aiCheck');
  // The check that could not read the site is the next step, not "Check your site" once more.
  const shut = next({...ready, audits: [], snapshots: [], latest_audit: {status: 'unreadable', unreadable_kind: 'robot_check', problems: [{check: 'x', level: 'fail'}]}});
  assert.equal(shut.next.title, 'A robot check stopped Citebase');
  assert.deepEqual(plain(shut.rest.map(j => j.id)), ['setup-ai']);
});

test('the worst site problem opens itself, with what the focus list knows about it, and one with a to-do is not an idea again', () => {
  const problems = [{check: 'Unique title tags', level: 'fail', how_to_fix: 'Give each page its own title.'}, {check: 'Image alt text', level: 'warn'}];
  const d = {...ready, latest_audit: {date: '2027-02-01', health_score: 90, problems}}, job = next(d).next;
  assert.equal(job.title, 'Several pages share the same title');
  assert.equal(job.why, 'Give each page its own title.');
  assert.equal(win.CB.nav.href('acme', job.action.section, job.action.query), '#/p/acme/site?problem=Unique%20title%20tags');
  const focus = {items: [{kind: 'opportunity', priority: 'opportunity', record_id: 'x', check: 'Unique title tags', title: 'Several pages share the same title', proof: [{label: 'Pages', text: '3 pages'}]}]};
  const told = next(d, {focus});
  assert.equal(told.rest.length, 0, 'the same problem once');
  assert.deepEqual(plain(told.next.proof), [['Pages', '3 pages', '']]);
  const saved = [{id: 't', status: 'done', finding_id: 'audit/unique-title-tags', title: 'Titles'}];
  assert.notEqual(next(d, {actions: saved}).next.check, 'Unique title tags');
});

test('with nothing to do, a schedule is offered once and never when one runs or the reads failed', () => {
  assert.equal(next(ready).next.id, 'again');
  assert.equal(next(ready, {schedules: [{enabled: true, check_status: 'active'}]}).next, null);
  assert.equal(next(ready, {missed: ['schedule_list']}).next, null);
  const waiting = {total: 2, groups: [{items: [{id: 'approve-a', action: {label: 'Read and approve', section: 'outreach', query: 'open=a'}}]}]};
  const yes = next(ready, {waiting}).next;
  assert.equal(yes.title, '2 things need your yes');
  assert.equal(yes.action.query, 'open=a');
});

/* ---------- what changed ---------- */
test('real changes come first and what stayed the same is apart', () => {
  const positions = [[2, 30], [3, 3], [30, 4]].map(([before, now], i) => ({keyword: 'k' + i, engine: 'google', before, now, checked_before: true}));
  const seen = H.changes({snapshots: [round('2027-01-01', .23), round('2027-02-01', .31)], audits: [...site(90, '2027-01-01'), ...site(90)], ranks: {saved_on: '2027-02-01', positions}}, null);
  assert.deepEqual(plain(seen.moved.map(x => x.text)), ['AI recommendations went up 8 points, to 31%. A move this small can be chance.', '1 search reached Google page one and 1 dropped off.']);
  assert.deepEqual(plain(seen.same), ['Site health is the same as at the check before.']);
  assert.equal(seen.moved[0].tone, '', 'a move that can be chance has no colour');
  const none = H.changes({snapshots: [round('2027-01-01', .23)]}, null);
  assert.deepEqual(plain([none.moved, none.same]), [[], []]);
});

test('the copied update uses the sentences of the page', () => {
  const d = {...ready, snapshots: [round('2027-01-01', .23), round('2027-02-01', .31)], rivals: brands(['Gusto', .57], ['Acme', .5, true])};
  const plan = next(d, {focus: {items: [{kind: 'action', priority: 'open', record_id: 'r', title: 'Write the pricing page', reason: 'Buyers ask.'}]}}), text = H.copyText('Acme', d, H.scores(d), plan, null);
  assert.ok(text.includes(say(d)));
  for (const change of H.changes(d, null).moved) assert.ok(text.includes(change.text), change.text);
  assert.match(text, /Next step: Write the pricing page\. Buyers ask\./);
});

test('"All done" is not said while a job is offered', () => {
  const quiet = {missed: [], falls: [], drops: []}, done = {complete: true};
  assert.equal(Q.emptyState(ready, done, {...quiet, next: null}), 'done');
  assert.equal(Q.emptyState(ready, done, {...quiet, next: {id: 'again', kind: 'idea'}}), 'done');
  assert.equal(Q.emptyState(ready, done, {...quiet, next: {id: 'focus-r', kind: 'todo'}}), 'todo');
});

/* ---------- a site that keeps Citebase out ---------- */
test('Home remembers why the last check could not read the site, and makes it the next step', () => {
  const d = {...ready, latest_audit: {date: '2027-02-01', problems: []}, site_unread: {date: '2027-02-08', unreadable_kind: 'robot_check', headline: 'x'}};
  assert.match(say(d), / Citebase could not read your site at the last check\.$/);
  const tile = H.tiles(d).find(t => t.key === 'site');
  assert.deepEqual([tile.value, tile.note], ['Not read', 'A robot check stopped Citebase. Checked Feb 8']);
  const step = next(d).next;
  assert.equal(step.title, 'A robot check stopped Citebase');
  assert.match(step.why, /Ask your host or security service to let Citebase in/);
  assert.equal(step.action.label, 'Check my site again');
  // The first check of a new project: the reason stands there in place of "Check your site", which would only fail again.
  const first = H.nextSteps({...d, audits: [], latest_audit: null, snapshots: []}, {projectWork: true});
  assert.equal(first.next.title, 'A robot check stopped Citebase');
  assert.ok(!first.all.some(j => j.id === 'setup-site'));
});

test('Home never says "none" for a few, and "yet" only when there was nothing before', () => {
  assert.match(say({snapshots: [round('2027-02-01', .004)]}), /^AI tools recommend you in less than 1% of their answers/);
  assert.equal(H.tiles({snapshots: [round('2027-02-01', .004)]})[0].value, '<1%');
  assert.match(say({snapshots: [round('2027-01-01', .04), round('2027-02-01', 0)]}), /in any of their answers to buying questions any more\./);
  assert.match(say({snapshots: [round('2027-02-01', .3)], rivals: brands(['Gusto', .004], ['Acme', 0, true])}), /Gusto is named most, in less than 1% of answers\. You are not named\.$/);
});

test('an AI check that runs now is not due', () => {
  const d = {...ready, due: ['AI recommendation check is due (last round saved 2027-01-01).', 'Site check is due (last one 2027-01-01).']};
  assert.equal(next(d).next.title, 'Your next AI check is due');
  assert.deepEqual(plain(next(d, {running: true}).all.map(j => j.title)), ['Your next site check is due']);
});

test('a setup with only the competitors left still has a next step', () => {
  const plan = next({...ready, brand: {...ready.brand, competitors: []}}, {schedules: []});
  assert.deepEqual([plan.next.id, plan.next.action.label], ['rivals', 'Add rivals']);
});

test('one thing that needs a yes says what it is', () => {
  const waiting = (...groups) => ({total: groups.reduce((n, g) => n + g.items.length, 0), groups});
  const fix = {title: 'New title for the pricing page', where: '/pricing', action: {label: 'Review fix', section: 'todo'}};
  assert.equal(next(ready, {waiting: waiting({key: 'fixes', items: [fix]})}).next.why, 'New title for the pricing page (/pricing).');
  assert.match(next(ready, {waiting: waiting({key: 'emails', items: [fix]})}).next.why, /^Every email waits for your yes/);
  assert.doesNotMatch(next(ready, {waiting: waiting({key: 'emails', items: [fix]}, {key: 'fixes', items: [fix]})}).next.why, /email/);
});

test('a finding about a question gives way to the to-do saved on the page of that question', () => {
  const items = [{kind: 'opportunity', priority: 'opportunity', record_id: 'o1', prompt_id: 'q1', title: 'Answer: q'}, {kind: 'action', priority: 'open', record_id: 'a1', finding_id: 'question/q1', title: 'Write a page'}];
  assert.deepEqual(plain(next(ready, {focus: {items}}).all.map(j => j.id)), ['focus-a1']);
});
