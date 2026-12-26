'use strict';
// Home "Needs your yes" (home-queue.js): one queue from real records, plus yardstick, "What worked", "This week" and prompts.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const window = {CB: {hasProjectWork: true}};
  const context = vm.createContext({window});
  for (const file of ['demo.js', 'nav-map.js', 'days.js', 'compare.js', 'proof.js', 'audit-words.js', 'site-findings.js', 'home-data.js', 'home-queue.js', 'sample-work.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  }
  return window;
}
const win = load(), Q = win.CB.homeQueue, H = win.CB.homeData;
const plain = value => JSON.parse(JSON.stringify(value));
const sample = name => win.CB_DEMO.call('get_history', {project: name});
const DAY = 86400000;

const approve = id => ({prospectId: id, email: id + '@site.example', sourceUrl: 'https://www.' + id + '.example/list'});
const prospects = [
  {id: 'a', email: 'a@site.example', draft: {subject: 'Hello A', updated: '2027-02-10', approved: false}},
  {id: 'b', email: 'b@site.example', draft: {subject: 'Hello B', approved: false}},
  {id: 'c', email: 'c@site.example', draft: {subject: 'Hello C', approved: true}}];
const actions = [
  {id: 'f1', title: 'Open task with no copy', status: 'open'},
  {id: 'f2', title: 'New home title', status: 'open', page_url: 'https://shop.example/', after_title: 'Better title', updated_at: '2027-02-09T10:00:00Z'},
  {id: 'f3', title: 'New pricing title', status: 'approved', page_url: 'https://shop.example/pricing?x=1', after_title: 'Pricing', owner: 'Sam'},
  {id: 'f4', title: 'Approved without a page', status: 'approved', after_title: 'x'},
  {id: 'f5', title: 'Already done', status: 'done', page_url: 'https://shop.example/a', after_title: 'x'}];

test('the queue groups emails, fixes and connections in that order with counts', () => {
  const d = {citation_gap: {sites: [{site: 'a.example', answers_citing_it: 12}, {site: 'b.example', answers_citing_it: 0}]}};
  const q = Q.queue(d, {queue: {to_approve: [approve('a'), approve('b')], to_send: [approve('c')]}, prospects, actions,
    mail: {gmail: false, outlook: false}, gscEmpty: true});
  assert.deepEqual(plain(q.groups.map(g => [g.key, g.label, g.count])), [['emails', 'Emails', 3], ['fixes', 'Fixes', 2], ['connections', 'Connections', 2]]);
  assert.equal(q.total, 7);
  assert.deepEqual(plain(q.counts), {outreach: 3, site: 2, settings: 2});
  assert.equal(q.groups[0].countLabel, '3 emails waiting');
  assert.equal(q.groups[1].countLabel, '2 fixes waiting');
});

test('emails to approve come before approved emails to send, and fixes ready to publish before fixes to approve', () => {
  const q = Q.queue({}, {queue: {to_send: [approve('c')], to_approve: [approve('a'), approve('b')]}, prospects, actions});
  assert.deepEqual(plain(q.groups[0].items.map(i => [i.id, i.kind])), [['approve-a', 'approve'], ['approve-b', 'approve'], ['send-c', 'send']]);
  assert.deepEqual(plain(q.groups[1].items.map(i => [i.id, i.kind])), [['fix-f3', 'publish'], ['fix-f2', 'approve-fix']]);
});

test('one strong button: the first row of the first group; Review all opens the first row and nothing else', () => {
  const q = Q.queue({}, {queue: {to_approve: [approve('a'), approve('b')]}, prospects, actions});
  const strong = q.groups.flatMap(g => g.items).filter(i => i.strong);
  assert.deepEqual(plain(strong.map(i => i.id)), ['approve-a']);
  assert.equal(q.groups[0].reviewAll.label, 'Review all 2');
  assert.deepEqual(plain(q.groups[0].reviewAll.action), plain(q.groups[0].items[0].action));
  // A single row needs no "Review all".
  assert.equal(Q.queue({}, {queue: {to_approve: [approve('a')]}, prospects}).groups[0].reviewAll, null);
  // With no emails the first fix is the strong one.
  const fixesOnly = Q.queue({}, {actions});
  assert.equal(fixesOnly.groups[0].key, 'fixes');
  assert.equal(fixesOnly.groups[0].items[0].strong, true);
});

test('each row says where it is and links to the screen that does the real work', () => {
  const d = {citation_gap: {sites: [{site: 'a.example', answers_citing_it: 12}, {site: 'b.example', answers_citing_it: 0}]}};
  const q = Q.queue(d, {queue: {to_approve: [approve('a'), approve('b')], to_send: [approve('c')]}, prospects, actions});
  const [a, b, c] = q.groups[0].items, [publish, review] = q.groups[1].items;
  assert.equal(a.title, 'Email to a.example');
  assert.equal(a.where, 'Hello A · a@site.example');
  assert.equal(a.when, '2027-02-10');
  assert.deepEqual(plain(a.action), {label: 'Read and approve', section: 'outreach', query: 'open=a'});
  assert.equal(win.CB.nav.href('acme', a.action.section, a.action.query), '#/p/acme/outreach?open=a');
  assert.equal(c.title, 'Send the approved email to c.example');
  assert.equal(c.action.label, 'Review and send');
  // The gain line shows only when the cited-sources data supports it.
  assert.equal(a.gain, 'Quoted in 12 AI answers');
  assert.equal(b.gain, '');
  assert.equal(c.gain, '');
  assert.equal(publish.where, 'shop.example/pricing');
  assert.equal(publish.who, 'Sam');
  assert.deepEqual(plain(publish.action), {label: 'Review and publish', section: 'todo', query: 'record=f3'});
  assert.equal(win.CB.nav.href('acme', publish.action.section, publish.action.query), '#/p/acme/home/todo?record=f3');
  assert.equal(review.action.label, 'Review fix');
  assert.equal(review.when, '2027-02-09');
  assert.equal(review.gain, '');
  // Nobody is named as the author unless the record names an owner.
  assert.equal(a.who, '');
});

test('an empty project has an empty queue and zero counts', () => {
  for (const src of [undefined, {}, {queue: null, prospects: null, actions: null}, {queue: {to_approve: [], to_send: []}, actions: []}]) {
    const q = Q.queue({}, src);
    assert.equal(q.total, 0);
    assert.deepEqual(plain(q.groups), []);
    assert.deepEqual(plain(q.counts), {outreach: 0, site: 0, settings: 0});
  }
});

test('a mail connection is asked for only when an approved email waits and no mail account is connected', () => {
  const waiting = {queue: {to_send: [approve('c'), approve('a')]}, prospects};
  const mail = src => Q.queue({}, src).groups.find(g => g.key === 'connections');
  const row = mail({...waiting, mail: {gmail: false, outlook: false}}).items[0];
  assert.equal(row.title, 'Connect Gmail or Outlook');
  assert.match(row.where, /send 2 approved emails/);
  assert.deepEqual(plain(row.action), {label: 'Connect', section: 'connections'});
  assert.equal(win.CB.nav.href('acme', row.action.section), '#/p/acme/settings/connections');
  // Only the services that can be connected are named.
  assert.equal(mail({...waiting, mail: {gmail: null, outlook: false}}).items[0].title, 'Connect Outlook');
  // One connected account is enough; unknown status asks for nothing.
  assert.equal(mail({...waiting, mail: {gmail: true, outlook: false}}), undefined);
  assert.equal(mail({...waiting, mail: {gmail: null, outlook: null}}), undefined);
  assert.equal(mail(waiting), undefined);
  // No approved email waiting: no mail connection is needed, even when none is connected.
  assert.equal(mail({queue: {to_approve: [approve('a')]}, prospects, mail: {gmail: false, outlook: false}}), undefined);
});

test('Search Console is asked for only when the Google page is known to be empty', () => {
  const conn = src => Q.queue({}, src).groups.find(g => g.key === 'connections');
  assert.equal(conn({gscEmpty: true}).items[0].title, 'Connect Google Search Console');
  assert.equal(conn({gscEmpty: false}), undefined);
  assert.equal(conn({}), undefined);
});

test('the sample project shows a full queue built from its own sample records', () => {
  const d = sample('acme-payroll'), work = op => win.CB.demoWork('acme-payroll', op, {});
  const q = Q.queue(d, {queue: work('outreach_queue'), prospects: work('prospects_list').prospects, actions: work('actions_list').actions,
    mail: {gmail: false, outlook: false}, gscEmpty: false});
  assert.deepEqual(plain(q.groups.map(g => [g.key, g.count])), [['emails', 2], ['fixes', 2], ['connections', 1]]);
  const email = q.groups[0].items[0];
  assert.equal(email.title, 'Email to teamfinance.example');
  const cited = d.citation_gap.sites.find(s => s.site === 'teamfinance.example');
  assert.equal(email.gain, 'Quoted in ' + cited.answers_citing_it + ' AI answers');
  assert.equal(q.groups[0].items[1].kind, 'send');
  assert.deepEqual(plain(q.groups[1].items.map(i => i.kind)), ['publish', 'approve-fix']);
  // The café sample has one email to approve and nothing else.
  const cafe = Q.queue(sample('northwind-cafe'), {queue: win.CB.demoWork('northwind-cafe', 'outreach_queue', {}),
    prospects: win.CB.demoWork('northwind-cafe', 'prospects_list', {}).prospects, actions: win.CB.demoWork('northwind-cafe', 'actions_list', {}).actions});
  assert.deepEqual(plain(cafe.counts), {outreach: 1, site: 0, settings: 0});
});

test('Suggested next keeps the ranking but leaves the emails to the queue', () => {
  const d = sample('acme-payroll');
  const src = {projectWork: true, queue: {to_approve: [{}, {}]}, alerts: {alerts: [{kind: 'rank_drop', severity: 'high', title: 'Two searches fell', items: ['a']}]},
    focus: {items: [{kind: 'action', priority: 'overdue', record_id: 'r1', title: 'Fix pricing page'}]}};
  assert.equal(H.nextSteps(d, src).top[0].id, 'approve');
  const quiet = H.nextSteps(d, {...src, queued: true});
  assert.deepEqual(plain(quiet.top.map(x => x.id)), ['alert-0', 'focus-r1', 'site-fixes']);
});

test('the yardstick compares you with the most-named brand and is left out without rivals', () => {
  const d = sample('acme-payroll'), y = Q.yardstick(d);
  const top = d.rivals.brands[0], me = d.rivals.brands.find(b => b.you);
  const gap = Math.round(top.share * 100) - Math.round(me.share * 100);
  assert.equal(y.text, 'Leader ' + top.name + ' ' + Math.round(top.share * 100) + '% · ' + gap + ' points to catch up');
  assert.equal(y.lead, false);
  const lead = Q.yardstick({rivals: {brands: [{name: 'Me', share: .5, you: true}, {name: 'B', share: .41}, {name: 'C', share: .2}]}});
  assert.equal(lead.text, 'You lead by 9 points. B is next at 41%.');
  assert.equal(Q.yardstick({rivals: {brands: [{name: 'Me', share: .5, you: true}, {name: 'B', share: .49}]}}).text, 'You lead by 1 point. B is next at 49%.');
  assert.equal(Q.yardstick({rivals: {brands: [{name: 'Me', share: .5, you: true}, {name: 'B', share: .5}]}}).text, 'Level with B at 50%.');
  for (const none of [{}, {rivals: {brands: []}}, {rivals: {brands: [{name: 'Me', share: .5, you: true}]}}, {rivals: {brands: [{name: 'A', share: .5}, {name: 'B', share: .2}]}}]) {
    assert.equal(Q.yardstick(none), null);
  }
});

const round = (date, share, engines) => ({saved_on: date, prompts: 10, recommendation_share: share, engines: engines || ['chatgpt']});
test('What worked needs a dated change between the last two AI checks and never claims the cause', () => {
  const base = {snapshots: [round('2027-01-01', .2), round('2027-02-01', .24)]};
  const one = Q.worked({...base, experiments: [{date: '2027-01-10', action: 'Published 3 fixes'}]}, null);
  assert.equal(one.label, 'What changed', 'four points can be chance');
  assert.equal(one.tone, 'flat');
  assert.equal(one.text, 'After “Published 3 fixes”, AI recommendations rose 4 points by the next check (20% → 24%). A move this small can be chance.');
  const clear = Q.worked({snapshots: [round('2027-01-01', .2), round('2027-02-01', .5)], experiments: [{date: '2027-01-10', action: 'Published 3 fixes'}]}, null);
  assert.deepEqual([clear.label, clear.tone], ['What worked', 'up']);
  assert.doesNotMatch(clear.text, /chance/);
  assert.equal(one.caution, Q.CAUTION);
  assert.match(one.caution, /does not prove/);
  assert.doesNotMatch(one.text, /because|thanks to|caused/i);
  const many = Q.worked({...base, experiments: [{date: '2027-01-10', action: 'Published 3 fixes'}]},
    [{title: 'Unblocked GPTBot', status: 'done', updated_at: '2027-01-20T09:00:00Z'}]);
  assert.match(many.text, /^After 2 changes you logged, AI recommendations rose 4 points/);
  assert.equal(many.marks.length, 2);
  const down = Q.worked({snapshots: [round('2027-01-01', .3), round('2027-02-01', .25)], experiments: [{date: '2027-01-10', action: 'Moved the blog'}]}, null);
  assert.equal(down.label, 'What changed');
  assert.match(down.text, /fell 5 points/);
  // Left out: no change in the last gap, a change after the last check, one check only, or checks on other AI tools.
  assert.equal(Q.worked(base, null), null);
  assert.equal(Q.worked({...base, experiments: [{date: '2026-12-01', action: 'Old'}, {date: '2027-02-05', action: 'Too new'}]}, null), null);
  assert.equal(Q.worked({snapshots: [round('2027-02-01', .2)], experiments: [{date: '2027-01-10', action: 'x'}]}, null), null);
  assert.equal(Q.worked({snapshots: [round('2027-01-01', .2), round('2027-02-01', .24, ['gemini'])], experiments: [{date: '2027-01-10', action: 'x'}]}, null), null);
  // The sample project has a logged change in its last gap.
  assert.match(Q.worked(sample('acme-payroll'), null).text, /^After “Published 3 site fixes/);
});

test('This week lists this project’s records from the last 7 days, newest first, six at most', () => {
  const now = Date.parse('2027-02-15T12:00:00Z'), iso = days => new Date(now - days * DAY).toISOString();
  const d = {snapshots: [round('2027-02-14', .31), round('2027-01-14', .23)], audits: [{date: '2027-02-10', health_score: 88}, {date: '2027-01-01', health_score: 70}],
    experiments: [{date: '2027-02-12', action: 'Published the pricing guide'}]};
  const runs = [
    {id: 'r1', startedAt: iso(1), finishedAt: iso(1), status: 'SUCCEEDED', actorTitle: 'Citebase', meta: {origin: 'SCHEDULER'}},
    {id: 'r2', startedAt: iso(2), status: 'FAILED', actorTitle: 'Citebase'},
    {id: 'other', startedAt: iso(1), status: 'SUCCEEDED', actorTitle: 'Citebase'},
    {id: 'r9', startedAt: iso(9), status: 'SUCCEEDED', actorTitle: 'Citebase'},
    {id: 'child', startedAt: iso(3), status: 'SUCCEEDED', actorTitle: 'AI Search Brand Monitor', meta: {actorRunId: 'r1'}},
    {id: 'data', startedAt: iso(6), status: 'SUCCEEDED', actorTitle: 'Google AI Overviews Scraper', defaultDatasetId: 'ds1'}];
  const project = {attributed_runs: {r1: 'x', r2: 'x', r9: 'x'}, imported_dataset_ids: ['ds1']};
  const rows = Q.week(d, {runs, project}, now);
  assert.equal(rows.length, 6);
  assert.deepEqual(plain(rows.map(r => r.at)), plain(rows.map(r => r.at).sort((a, b) => b - a)));
  const text = rows.map(r => r.text);
  assert.ok(text.includes('Citebase run finished') && text.includes('Citebase run failed') && text.includes('AI Search Brand Monitor run finished'));
  assert.ok(text.includes('Change logged: Published the pricing guide') && text.includes('Site check saved: 88 of 100'));
  // Who shows only when the record says: a scheduled run is Citebase; nothing else names anyone.
  assert.deepEqual(plain(rows.filter(r => r.who).map(r => [r.text, r.who])), [['Citebase run finished', 'Citebase']]);
  assert.equal(rows.find(r => r.text === 'Citebase run failed').tone, 'bad');
  // Seven records qualify; the oldest (the Google AI Overviews run) is cut.
  assert.ok(!text.some(t => /Overviews/.test(t)));
  // Runs of other projects and older records never show.
  assert.deepEqual(plain(Q.week({}, {runs}, now)), []);
  assert.deepEqual(plain(Q.week(d, {}, now + 30 * DAY)), []);
  assert.match(Q.weekSummary(rows), /^This week 1 change was logged and \d checks finished\.$/);
  assert.equal(Q.weekSummary([]), '');
});

test('assistant prompts are built from what is really waiting, four at most', () => {
  const d = sample('acme-payroll'), work = op => win.CB.demoWork('acme-payroll', op, {});
  const queue = Q.queue(d, {queue: work('outreach_queue'), prospects: work('prospects_list').prospects, actions: work('actions_list').actions});
  const list = Q.prompts({name: 'Acme Payroll', site: 'acmepayroll.example', queue, yard: Q.yardstick(d), update: 'Citebase update for Acme Payroll'});
  assert.equal(list.length, 4);
  assert.deepEqual(plain(list.map(p => p.key)), ['update', 'email', 'fix', 'leader']);
  assert.equal(list[1].title, 'Shorten the email to teamfinance.example');
  assert.match(list[1].prompt, /Do not send it\.$/);
  assert.match(list[2].prompt, /Do not publish anything\.$/);
  assert.match(list[3].title, /^How to catch up with Gusto$/);
  // With nothing waiting there is still a useful prompt, and none about emails or fixes.
  const bare = Q.prompts({name: 'New', site: 'new.example', queue: Q.queue({}, {})});
  assert.deepEqual(plain(bare.map(p => p.key)), ['today']);
});

test('the copied update lists what needs a yes', () => {
  const d = sample('acme-payroll'), queue = Q.queue(d, {queue: win.CB.demoWork('acme-payroll', 'outreach_queue', {}),
    prospects: win.CB.demoWork('acme-payroll', 'prospects_list', {}).prospects});
  const text = H.copyText('Acme Payroll', d, H.scores(d), H.nextSteps(d, {projectWork: true, queued: true}), queue);
  assert.match(text, /Needs my yes \(2\):\n- Email to teamfinance\.example/);
  assert.match(text, /Suggested next:\n1\. /);
});

test('strip gives one block per day, oldest first, with a failed day beating a saved day', () => {
  const now = new Date(2027, 1, 14, 12).getTime(); // noon where the test runs
  const iso = days => new Date(now - days * DAY).toISOString();
  const runs = [
    {id: 'r1', startedAt: iso(1), status: 'SUCCEEDED', actorTitle: 'Citebase'},
    {id: 'r2', startedAt: iso(1), status: 'FAILED', actorTitle: 'Citebase'},
    {id: 'r3', startedAt: iso(3), status: 'SUCCEEDED', actorTitle: 'Citebase'},
    {id: 'old', startedAt: iso(40), status: 'SUCCEEDED', actorTitle: 'Citebase'}];
  const project = {attributed_runs: {r1: 'x', r2: 'x', r3: 'x', old: 'x'}};
  const blocks = plain(Q.strip({}, {runs, project}, now));
  assert.equal(blocks.length, 14);
  assert.equal(blocks[13].day, '2027-02-14');
  assert.equal(blocks[0].day, '2027-02-01');
  assert.equal(blocks[12].state, 'bad');
  assert.equal(blocks[12].label, 'a check failed');
  assert.equal(blocks[10].state, 'ok');
  assert.equal(blocks[13].state, 'none');
  assert.equal(plain(Q.strip({}, {}, now, 3)).length, 3);
});

test('the empty queue card never says "All done" while setup is still open', () => {
  const context = vm.createContext({window: win});
  for (const file of ['journey.js', 'setup-card.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  }
  const state = d => win.CB.setupCard.state(d, true);
  // A site check is saved but no questions are picked: the AI check would refuse, so the card points at setup.
  const half = {brand: {site: 'https://shop.example/', name: 'Shop'}, audits: [{at: '2027-02-01'}], snapshots: []};
  assert.equal(Q.emptyState(half, state(half)), 'setup');
  assert.equal(state(half).next.key, 'questions');
  // Every setup step done: the calm "All done" card.
  const full = plain(sample('acme-payroll'));
  assert.equal(state(full).complete, true);
  assert.equal(Q.emptyState(full, state(full)), 'done');
  // No setup reading at all (older build): fall back to the old two states.
  assert.equal(Q.emptyState({}, null), 'fresh');
  assert.equal(Q.emptyState({audits: [{}]}, null), 'done');
});
