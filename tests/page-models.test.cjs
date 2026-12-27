const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

function load(proof) {
  const window = {CB: proof ? {proof} : {}};
  for (const file of ['days.js', 'compare.js', 'settings-models.js', 'page-models.js']) runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), {window});
  return window.CB.pageModels;
}
const M = load();
const plain = v => JSON.parse(JSON.stringify(v));
const draft = (approved, version) => ({version: version || 'v1', revision: 1, approved: !!approved, subject: 'Hi', body: 'Hello'});

test('lead number uses the latest current check and the change since the one before', () => {
  const snaps = [
    {snapshot: 'baseline', recommendation_share: 0.12, by_engine: {chatgpt: {prompts: 5, recommendation_share: 0.15}}},
    {snapshot: '2027-01', older_metric: true, recommendation_share: 0.9},
    {snapshot: '2027-02', saved_on: '2027-02-14', recommendation_share: 0.31, rs_low: 0.23, rs_high: 0.41,
      by_engine: {chatgpt: {prompts: 5, recommendation_share: 0.39}, gemini: {prompts: 5, recommendation_share: 0.22}, copilot: {prompts: 0, recommendation_share: 0}}}];
  const top = M.lead(snaps);
  assert.equal(top.pct, 31);
  assert.equal(top.change, 19);
  assert.equal(top.low, 0.23);
  assert.equal(M.lead([]), null);
  assert.equal(M.lead([{recommendation_share: 0.2}]).change, null);
  assert.deepEqual(plain(M.toolBars(snaps)), [{key: 'chatgpt', value: 0.39, pct: 39, change: 24}, {key: 'gemini', value: 0.22, pct: 22, change: null}]);
});

test('place sentence says where you stand among rivals', () => {
  const rivals = {brands: [{name: 'Acme', you: true, share: 0.5, before: 0.41, answers: 99}, {name: 'Gusto', share: 0.57}, {name: 'ADP', share: 0.22}]};
  const spot = M.place(rivals);
  assert.equal(spot.text, 'You are 2nd of 3. Gusto is 1st, named in 57% of answers.');
  assert.deepEqual(plain(spot.rows).map(r => r.name), ['Gusto', 'Acme', 'ADP']);
  assert.equal(spot.rows[1].change, 9);
  assert.equal(M.place({brands: [{name: 'Acme', you: true, share: 0.6}, {name: 'ADP', share: 0.2}]}).text, 'You are 1st of 2. ADP is next, named in 20% of answers.');
  assert.equal(M.place({brands: [{name: 'Acme', you: true, share: 0.6}]}), null);
  assert.equal(M.place({brands: [{name: 'Gusto', share: 0.6}, {name: 'ADP', share: 0.2}]}), null);
  assert.equal(M.ordinal(11), '11th');
  assert.equal(M.ordinal(23), '23rd');
});

test('answer panel offers "Get listed" only for quoted sites where you were left out', () => {
  const answer = {engine: 'chatgpt', question: ' best payroll ', text: 'Gusto is best. See https://www.capterra.com/payroll and https://gusto.com/pricing'};
  const check = {namesYou: false, rivals: ['Gusto'], links: [{url: 'https://www.capterra.com/payroll', host: 'www.capterra.com'}, {url: 'https://gusto.com/pricing', host: 'gusto.com'}]};
  const ctx = {rivals: ['Gusto'], gapSites: [{site: 'capterra.com', answers_for_rivals_without_you: 7}], outreach: true};
  const model = M.answerPanel(answer, check, ctx);
  assert.equal(model.question, 'best payroll');
  assert.equal(model.verdict, 'Leaves you out');
  assert.deepEqual(plain(model.sites).map(s => [s.host, s.getListed, s.rival]), [['capterra.com', true, false], ['gusto.com', false, true]]);
  assert.equal(model.sites[0].note, 'Quoted in 7 answers that named a rival, not you');
  // Names you, and the site is not on the saved gap list: nothing to chase.
  const named = M.answerPanel(answer, {namesYou: true, links: [{url: 'https://blog.example/x', host: 'blog.example'}]}, ctx);
  assert.equal(named.verdict, 'Names you');
  assert.equal(named.sites[0].getListed, false);
  // No outreach on this project (for example a sign-in without project work): never a link.
  assert.equal(M.answerPanel(answer, check, {...ctx, outreach: false}).sites[0].getListed, false);
  assert.equal(M.answerPanel({}, {}, {}).question, 'Saved question');
  assert.equal(M.answerPanel(answer, {links: Array.from({length: 9}, (_, i) => ({host: 's' + i + '.example'}))}, {}).sites.length, M.RULES.maxQuotedSites);
});

test('pipeline counts each saved site once, at its furthest step', () => {
  const sites = [
    {id: 'a', outcome: 'new', draft: draft(false)},
    {id: 'b', outcome: 'new', draft: draft(true)},
    {id: 'c', outcome: 'contacted', draft: draft(true)},
    {id: 'd', outcome: 'new', draft: draft(true, 'v2'), closedDraftVersion: 'v2'},
    {id: 'e', outcome: 'contacted', draft: draft(true), lastReply: {classification: 'interested'}},
    {id: 'f', outcome: 'contacted', draft: draft(true), lastReply: {classification: 'auto_reply'}},
    {id: 'g', outcome: 'placement_verified', draft: draft(true)},
    {id: 'h', outcome: 'replied', proofUrl: 'https://site.example/list'},
    {id: 'i', outcome: 'opted_out', draft: draft(false)},
    {id: 'j', outcome: 'new', suppressed: true, draft: draft(true)},
    {id: 'k', outcome: 'new'}];
  assert.deepEqual(sites.map(M.stageOf), ['waiting', 'approved', 'sent', 'sent', 'replied', 'sent', 'won', 'won', 'stopped', 'stopped', 'none']);
  const pipe = M.pipeline(sites);
  assert.deepEqual(plain(pipe.stages).map(s => [s.key, s.count]), [['waiting', 1], ['approved', 1], ['sent', 3], ['replied', 1], ['won', 2]]);
  assert.deepEqual([pipe.total, pipe.stopped, pipe.none], [11, 2, 1]);
  assert.deepEqual(plain(M.pipeline(null).stages).map(s => s.count), [0, 0, 0, 0, 0]);
  assert.deepEqual(plain(M.doNotContact(sites)).map(s => [s.id, s.why]), [['i', 'Asked to stop'], ['j', 'Asked to stop, or blocked']]);
  assert.deepEqual(sites.slice(0, 3).concat(sites[10], sites[8]).map(p => M.mainAction(p).label),
    ['Read and approve', 'Review and send', 'Open', 'Write draft', 'Update site to contact']);
});

test('send step never unlocks before approval, a verified contact and a connected mailbox', () => {
  const waiting = {outcome: 'new', draft: draft(false), citationVerified: true};
  const approved = {outcome: 'new', draft: draft(true), citationVerified: true};
  assert.equal(M.sendStep({outcome: 'new'}, {gmail: true}).state, 'none');
  assert.equal(M.sendStep(waiting, {gmail: true}).state, 'locked');
  assert.equal(M.sendStep({...approved, citationVerified: false}, {gmail: true}).state, 'confirm');
  assert.match(M.sendStep({...approved, citationVerified: false, email: 'jo@site.example'}, {gmail: true}).reason, /jo@site\.example/);
  // Handed to a mailbox without a clear answer: never offered as ready to send.
  assert.equal(M.sendStep({...approved, draft: {...approved.draft, handoff: 'unconfirmed'}}, {gmail: true}).state, 'unsure');
  assert.equal(M.sendStep(approved, {gmail: false, outlook: null}).state, 'connect');
  assert.equal(M.sendStep(approved, {}).state, 'connect');
  // A check that failed is not "not connected": nobody is asked to connect a mailbox that may be connected.
  assert.equal(M.sendStep(approved, {gmail: null, outlook: false, failed: true}).state, 'unread');
  assert.doesNotMatch(M.sendStep(approved, {gmail: null, outlook: null, failed: true}).reason, /connect gmail/i);
  assert.equal(M.sendStep(approved, {gmail: true, outlook: null, failed: true}).state, 'ready');
  assert.deepEqual([M.sendStep(approved, {gmail: true}).state, M.sendStep(approved, {gmail: true}).label], ['ready', 'Send from Gmail']);
  assert.equal(M.sendStep(approved, {gmail: false, outlook: true}).label, 'Send from Outlook');
  assert.equal(M.sendStep({...approved, suppressed: true}, {gmail: true}).state, 'stopped');
  assert.equal(M.sendStep({...approved, outcome: 'contacted'}, {gmail: true}).state, 'done');
});

test('what needs the person comes first and finished emails last', () => {
  const sites = [{id: 'won', outcome: 'placement_verified'}, {id: 'sent', outcome: 'contacted', draft: draft(true)}, {id: 'none', outcome: 'new'},
    {id: 'ok', outcome: 'new', draft: draft(true)}, {id: 'yes', outcome: 'new', draft: draft(false)},
    {id: 'unsure', outcome: 'new', draft: {...draft(true), handoff: 'unconfirmed'}}, {id: 'ask', outcome: 'replied', hold: {reason: 'maybe_stop'}},
    {id: 'stop', outcome: 'replied', hold: {reason: 'maybe_stop'}, suppressed: true}, {id: 'yes2', outcome: 'new', draft: draft(false)}];
  assert.deepEqual(plain(M.inOrder(sites)).map(p => p.id), ['ask', 'unsure', 'yes', 'yes2', 'ok', 'none', 'sent', 'won', 'stop']);
  assert.equal(M.stageOf({outcome: 'replied', lastReply: {classification: 'other'}, draft: {...draft(true), handoff: 'unconfirmed'}}), 'unsure', 'also after an earlier reply');
  assert.deepEqual([M.stageOf(sites[5]), M.mainAction(sites[5]).label, M.mainAction(sites[6]).label], ['unsure', 'Check this email', 'Answer this first']);
  assert.equal(M.pipeline(sites).stages.find(s => s.key === 'approved').count, 1);
  assert.equal(M.sentToday({sent_today: 3, cap_today: 5}), '3 of 5 emails sent today, all your projects together.');
  assert.match(M.sentToday({sent_today: 5, cap_today: 5}), /more tomorrow/);
  assert.equal(M.sentToday(null), '');
});

test('follow-ups come only from the saved queue', () => {
  const sites = [{id: 'c', email: 'tips@site.example', sourceUrl: 'https://www.site.example/best'}];
  assert.deepEqual(plain(M.followUps({follow_up_due: [{prospectId: 'c', followUps: 1, nextFollowUp: '2027-02-11T00:00:00Z'}, {email: 'no-id@x.example'}]}, sites)),
    [{id: 'c', site: 'site.example', email: 'tips@site.example', sent: 1, due: '2027-02-11'}]);
  assert.deepEqual(plain(M.followUps(null, sites)), []);
});

test('who can do a to-do is read only from what is saved', () => {
  const copy = {status: 'open', page_url: 'https://acme.example/pricing', after_title: 'New title'};
  assert.equal(M.whoCanDo(copy, 'on_page', {wordpress: true}), 'citebase');
  assert.equal(M.whoCanDo(copy, 'on_page', {webflow: true}), 'citebase');
  assert.equal(M.whoCanDo(copy, 'on_page', {wordpress: false, webflow: false}), 'web');
  assert.equal(M.whoCanDo(copy, 'on_page'), 'web');
  assert.equal(M.whoCanDo({...copy, page_url: ''}, 'on_page', {wordpress: true}), 'unsorted');
  assert.equal(M.whoCanDo({status: 'open'}, 'technical', {wordpress: true}), 'web');
  assert.equal(M.whoCanDo({status: 'open'}, 'off_page', {}), 'you');
  assert.equal(M.whoCanDo({status: 'open'}, 'on_page', {wordpress: true}), 'unsorted');
  assert.equal(M.whoCanDo({status: 'open'}, 'general', {}), 'unsorted');
  const groups = M.whoGroups([{status: 'open', _who: 'web'}, {status: 'approved', _who: 'web'}, {_who: 'you'}, {status: 'done', _who: 'you'}, {status: 'in_progress', _who: 'unsorted'}]);
  assert.deepEqual(plain(groups).map(g => [g.key, g.label, g.count]), [['web', 'Your web person', 2], ['you', 'You', 1], ['unsorted', 'Not sorted yet', 1]]);
  assert.deepEqual([M.fixAction(copy), M.fixAction({status: 'open'}), M.fixAction({status: 'done'}), M.fixAction({...copy, status: 'approved'})],
    ['review', 'done', 'review', 'publish']);
});

test('report summary shows only the numbers that are saved', () => {
  const full = load({changes: () => [1, 2, 3]}).reportSummary({
    snapshots: [{recommendation_share: 0.23}, {recommendation_share: 0.31}],
    rivals: {brands: [{name: 'Acme', you: true, share: 0.5}, {name: 'Gusto', share: 0.57}]},
    audits: [{health_score: 79}, {health_score: 88}]});
  assert.deepEqual(plain(full).map(s => [s.key, s.value, s.change]), [['ai', '31%', 8], ['place', '2nd of 2', null], ['health', '88', 9], ['changes', '3', null]]);
  assert.deepEqual(plain(M.reportSummary({})), []);
  assert.deepEqual(plain(M.reportSummary({snapshots: [{recommendation_share: 0.2}]})).map(s => s.note), ['First saved AI check']);
});

test('one meaning of open to-do: open, in progress or approved; ideas are counted apart', () => {
  const actions = [{status: 'open'}, {status: 'in_progress'}, {status: 'approved'}, {status: 'done'}, {status: 'skipped'}, {}];
  assert.equal(M.openTodoCount(actions), 4);
  assert.equal(M.openTodoCount(null), 0);
  assert.equal(M.todoTally(actions).text, '4 open to-dos · 2 done or skipped');
  assert.equal(M.todoTally([{status: 'open'}]).text, '1 open to-do');
  assert.deepEqual(plain(M.queueSplit({review: 1, overdue: 1, open: 3, opportunity: 10})),
    {todos: 5, ideas: 10, text: '5 to-dos and 10 ideas'});
  assert.equal(M.queueSplit({review: 0, overdue: 0, open: 1, opportunity: 1}).text, '1 to-do and 1 idea');
});

test('schedule glance reads state, rule, next date and checks left', () => {
  const g = M.scheduleGlance({enabled: true, frequency: 'weekly', weekday: 6, local_time: '09:00', timezone: 'UTC', planned_next_check: '2026-12-20T09:00:00Z',
    checks_remaining: 2, monthly_allowance: 4, check_status: 'active'});
  assert.deepEqual(plain(g), {state: 'On', tone: 'good', rule: 'Every Sunday at 09:00', next: '2026-12-20T09:00:00Z', zone: 'UTC', left: 2, total: 4, reason: '', open: false, text: '2 of 4 checks left this month'});
  assert.equal(M.scheduleGlance({enabled: false, frequency: 'monthly', month_day: 3}).tone, 'off');
  assert.equal(M.scheduleGlance({check_status: 'allowance_reached', cadence: 'Weekly'}).tone, 'action');
  assert.equal(M.scheduleGlance(null), null);
  assert.equal(M.scheduleGlance({enabled: true}).left, null);
});
