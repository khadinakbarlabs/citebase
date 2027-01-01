'use strict';
// Automatic checks say the same on Settings, Home, the project card and All automatic checks: one label, one reason, one button.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {plainText} = require('./browser/_plain_words.cjs');
const {El, text, all, byText, settle, h, clear, standInWindow} = require('./browser/_dom.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const row = (health, more) => ({project: 'acme', plan_id: 'p0', schedule_id: 's0', enabled: true, check_status: 'active', scope: 'site_only', frequency: 'weekly', weekday: 0,
  local_time: '09:00', timezone: 'UTC', cadence: 'Every Monday at 09:00', max_pages: 5, checks_per_occurrence: 1, monthly_allowance: 5, checks_remaining: 4,
  planned_next_check: '2027-02-15T09:00:00Z', last_occurrence: null, tracking: {}, ...more, health: {since: null, reason: null, failures: 0, fix: null, ...health}});
const GOOD = {ok: row({state: 'ok', label: 'On'}), waiting: row({state: 'waiting', label: 'On'})};
const QUIET = {paused: row({state: 'paused', label: 'Paused', fix: 'resume'}, {enabled: false, check_status: 'paused', planned_next_check: null}),
  ended: row({state: 'paused', label: 'Ended', reason: 'The last day you chose has passed.'}, {enabled: false, check_status: 'ended', planned_next_check: null}),
  used: row({state: 'paused', label: 'Used up this month', reason: 'It starts again on Jan 1.'}, {check_status: 'allowance_reached'})};
const TROUBLE = {
  missed: [row({state: 'missed', label: 'Missed on Dec 3', reason: 'The check did not start.', failures: 1, fix: 'confirm'}), 'Confirm the schedule again'],
  failed: [row({state: 'failed', label: 'Failed 3 times in a row', reason: 'It broke.', failures: 3, fix: 'confirm'}), 'Confirm the schedule again'],
  stuck: [row({state: 'stuck', label: 'Did not finish on Dec 3', reason: 'It was cut short.', failures: 1, fix: 'confirm'}), 'Confirm the schedule again'],
  gone: [row({state: 'gone', label: 'Deleted in Apify', reason: 'It was deleted in Apify.', fix: 'turn_on'}, {enabled: false, check_status: 'gone', planned_next_check: null}), 'Turn on again'],
  changed: [row({state: 'changed', label: 'Changed in Apify', reason: 'Its settings were changed in Apify.', fix: 'restore'}, {check_status: 'changed', planned_next_check: null}), 'Use Citebase’s plan'],
  unknown: [row({state: 'unknown', label: 'Could not check with Apify', reason: 'Apify did not answer.', fix: 'retry'}, {enabled: null, check_status: 'unknown', planned_next_check: null}), 'Try again']
};

// A selector as the pages use it: a tag, or .one-class.
const find = (root, sel) => all(root).slice(1).find(n => sel[0] === '.' ? (n.attrs.class || '').split(' ').includes(sel.slice(1)) : n.tag === sel) || null;
for (const [name, value] of [['querySelector', function (sel) { return find(this, sel); }], ['dispatchEvent', function (e) { this.fire(e.type); }],
  ['replaceWith', function (...nodes) { nodes.forEach(n => this.parentNode.insertBefore(n, this)); this.remove(); }]]) Object.defineProperty(El.prototype, name, {value, configurable: true});
Object.defineProperty(El.prototype, 'style', {get() { return {setProperty() {}}; }, configurable: true});
Object.defineProperty(El.prototype, 'isConnected', {value: true, configurable: true});

function load(work, more) {
  const dialogs = [], calls = [], toasts = [];
  const CB = {h, clear, s: h, late: {load: async parts => { assert.deepEqual(plain(parts), ['tools']); }}, sessionId: () => 1, plainText, demo: false, hasProjectWork: true, cfg: {}, ENGINES: [['chatgpt', 'ChatGPT', 'e1']], icon: () => new El('svg'), num: String,
    day: String, short: String, engine: e => e, safeUrl: u => u, host: u => new URL(u).host, summaryBar: () => null, toast: t => toasts.push(t), pagesRead: n => n + ' pages',
    nav: {href: (slug, tab) => '#/p/' + slug + '/' + tab, path: (slug, tab) => '#/p/' + slug + '/' + tab}, usage: {async verify() {}, errorDetails: () => null},
    work: async (project, op, data) => { calls.push([op, plain(data || {}), project]); return work(op, data, project); }, history: async () => ({questions: [{prompt_id: 'q1', question: 'Which payroll app?'}]}),
    flows: {dialog(title, body, buttons) { const d = standInWindow(title, body, buttons); dialogs.push(d); return d; }, aboutLink: () => h('a', {text: 'About this check'})}, ...more};
  require('./browser/_retry.cjs').real(CB);
  const document = {body: new El('body'), createElement: tag => new El(tag), createTextNode: text};
  const context = {window: {CB}, document, Intl, URL, URLSearchParams, Event: class { constructor(type) { this.type = type; } }, location: {hash: ''}, requestAnimationFrame() {}, setTimeout};
  for (const file of ['loading.js', 'settings-models.js', 'record-save.js', 'work.js', 'page-models.js', 'schedule-health.js', 'settings-ui.js', 'pages.js', 'journey.js'])
    runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), context);
  // Home says it in its next step: home-data.js makes the job and page-home.js draws it with the buttons of schedule-health.js.
  function home(entries) {
    if (!CB.pageHome) for (const file of ['days.js', 'parts.js', 'jobs.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'setup-card.js', 'home-data.js', 'home-queue.js', 'page-home.js'])
      runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), context);
    const entry = CB.scheduleHealth.trouble(entries), d = {brand: {site: 'https://acme.example/'}};
    const step = CB.homeData.nextSteps(d, {projectWork: true, trouble: entry ? CB.settingsModels.health(entry) : null}).next;
    return step.id === 'schedule' ? CB.pageHome.nextStep(step, {slug: 'acme', run: {}}, CB.scheduleHealth.buttons('acme', entry, {questions: [], parts: true, reload() {}})) : null;
  }
  return {CB, dialogs, calls, toasts, home};
}
const press = async (dialog, n = 1) => { await dialog.buttons[n].onclick(() => dialog.close(), new El('button')); await settle(); };
const seen = el => el.hidden || 'hidden' in el.attrs ? '' : (el._text || '') + el.children.map(seen).join('');
const buttons = root => all(root).filter(n => n.tag === 'button').map(n => n.textContent);

async function settings(entry, more) {
  const page = load(op => op === 'schedule_list' ? {schedules: [entry]} : {}, more), body = new El('div');
  const count = {reloads: 0};
  page.CB.settingsUI.automatic(body, {questions: []}, 'acme', () => { count.reloads++; });
  await settle();
  return {...page, count, body, head: find(body, '.c6-head-card')};
}
async function overview(entry) {
  const page = load(op => op === 'schedule_list' ? {schedules: [entry]} : {}), body = new El('main');
  page.CB.pages.schedules(body, [{project: 'acme'}]);
  await settle();
  return {...page, glance: find(body, '.sched-glance-host'), more: find(body, '.sched-more')};
}
async function cards(entry, project = {}) {
  const page = load(op => { if (entry instanceof Error) throw entry; return {schedules: entry ? [entry] : []}; });
  const watch = page.CB.scheduleHealth.directory();
  const grid = page.CB.journey.cards([{project: 'acme', site: 'https://example.com', health_score: 90, rounds: 2, open_todos: 0, scheduled: true, ...project}], () => '#', null, null, watch);
  const early = grid.textContent;
  await settle();
  return {...page, grid, early};
}

test('all four places say the same words, with the same reason and one button', async () => {
  for (const [state, [entry, button]] of Object.entries(TROUBLE)) {
    const {label, reason} = entry.health;
    const s = await settings(entry), o = await overview(entry), c = await cards(entry);
    const home = s.home([entry]);
    for (const [place, el] of Object.entries({settings: s.head, overview: o.glance, card: c.grid, home})) {
      assert.ok(el, state + ' is not on ' + place);
      assert.ok(el.textContent.includes(label), `${place}: ${el.textContent}`);
      assert.ok(el.textContent.includes(reason), `${place} gives no reason for ${state}`);
      assert.equal(buttons(el).filter(b => b === button).length, 1, `${place} has no “${button}”`);
      assert.doesNotMatch(seen(el), /On track|Active|undefined|null/, place);
    }
    assert.equal(s.head.attrs['data-state'], 'stopped', state + ' is never green');
    assert.equal(find(o.glance, '.sched-glance').attrs['data-tone'], 'action');
    for (const box of all(s.body).filter(n => n.attrs['data-check'] === 'site')) assert.equal(find(box, '.c6-state').textContent, label);
  }
});

test('green is only for a schedule that runs; one that the person paused is no trouble', async () => {
  for (const entry of Object.values(GOOD)) {
    const s = await settings(entry), o = await overview(entry), c = await cards(entry);
    assert.deepEqual([s.head.attrs['data-state'], find(s.head, '.c6-state').textContent], ['on', 'On']);
    assert.equal(find(o.glance, '.sched-state').textContent, 'On');
    assert.equal(find(o.glance, '.sched-glance').attrs['data-tone'], 'good');
    assert.equal(s.home([entry]), null);
    assert.ok(c.grid.textContent.includes('On track'));
  }
  for (const [name, entry] of Object.entries(QUIET)) {
    const s = await settings(entry), o = await overview(entry), c = await cards(entry);
    assert.notEqual(s.head.attrs['data-state'], 'on');
    assert.equal(find(s.head, '.c6-state').textContent, entry.health.label);
    assert.equal(find(o.glance, '.sched-state').textContent, entry.health.label);
    if (entry.health.reason) assert.ok(s.head.textContent.includes(entry.health.reason) && o.glance.textContent.includes(entry.health.reason), name);
    assert.equal(s.home([entry]), null, 'they chose this themselves');
    assert.equal(find(c.grid, '.sched-trouble'), null);
  }
});

test('a deleted schedule opens the window with the old choices, and only a yes makes a new one', async () => {
  const entry = row(TROUBLE.gone[0].health, {...TROUBLE.gone[0], local_time: '09:15', stop_date: '2020-01-01'});
  const {CB, dialogs, calls, body} = await settings(entry);
  assert.equal(byText(body, 'Pause all automatic checks'), undefined);
  assert.equal(byText(body, 'Resume automatic checks'), undefined);
  CB.work = async (project, op, data) => { calls.push([op, plain(data || {}), project]);
    return op === 'schedule_preview' ? {...entry, plan_id: 'p1', scope: 'site_only'} : op === 'schedule_list' ? {schedules: [entry]} : entry; };
  await byText(body, 'Turn on again').fire('click'); await settle();
  assert.equal(dialogs[0].title, 'Turn on again');
  const values = Object.fromEntries(all(dialogs[0].body).filter(n => n.attrs.type === 'time' || n.attrs.type === 'date').map(n => [n.attrs.type, n.value]));
  assert.deepEqual(values, {time: '09:15', date: ''}, 'a last day that has passed would stop it again');
  await press(dialogs[0]);
  assert.equal(calls.filter(c => c[0] === 'schedule_apply').length, 0);
  assert.equal(dialogs.length, 2);
  await press(dialogs[1]);
  assert.deepEqual(calls.filter(c => c[0] === 'schedule_apply').map(c => c[1]), [{plan_id: 'p1', confirmed: true}]);
});

test('a changed schedule goes back to the plan or off, each after a yes', async () => {
  const [entry] = TROUBLE.changed;
  const page = await settings(entry), {dialogs, calls, body} = page;
  assert.deepEqual(buttons(page.head), ['Use Citebase’s plan', 'Turn off']);
  await byText(body, 'Use Citebase’s plan').fire('click'); await settle();
  assert.ok(dialogs[0].body.textContent.includes(entry.health.reason), 'the window says what was changed');
  assert.ok(dialogs[0].body.textContent.includes('Every Monday at 09:00'), 'and what comes back');
  await press(dialogs[0]);
  await byText(body, 'Turn off').fire('click'); await settle();
  await press(dialogs[1]);
  assert.deepEqual(calls.filter(c => /apply|pause/.test(c[0])).map(c => [c[0], c[1]]),
    [['schedule_apply', {plan_id: 'p0', confirmed: true}], ['schedule_pause', {plan_id: 'p0', schedule_id: 's0', confirmed: true}]]);
  assert.equal(page.count.reloads, 2, 'the page is read again after each');
});

test('Try again only reads again, and the sample shows no button that changes something', async () => {
  const {calls, dialogs, body, count} = await settings(TROUBLE.unknown[0]);
  await byText(body, 'Try again').fire('click'); await settle();
  assert.deepEqual([...new Set(calls.map(c => c[0]))].filter(op => !/_list|_get/.test(op)), []);
  assert.deepEqual([dialogs.length, count.reloads], [0, 1]);
  const demo = await settings(TROUBLE.gone[0], {demo: true});
  assert.equal(byText(demo.head, 'Turn on again'), undefined);
});

test('the details under both pages agree with the line above them', async () => {
  for (const [state, [entry, button]] of Object.entries(TROUBLE)) {
    const {more} = await overview(entry), said = find(more, '.record-state').textContent;
    assert.equal(said, entry.health.label, state);
    assert.ok(more.textContent.includes(entry.health.reason), state);
    if (['gone', 'changed', 'unknown'].includes(state)) {
      assert.ok(buttons(more).includes(button), state);
      for (const wrong of ['Pause schedule', 'Resume schedule']) assert.ok(!buttons(more).includes(wrong), `${state} still offers ${wrong}`);
    }
  }
});

test('a project card waits for the answer, and one that could not be read never says On track', async () => {
  const entry = TROUBLE.missed[0], shown = await cards(entry);
  assert.ok(shown.early.includes('Checking automatic checks') && !shown.early.includes('On track'));
  assert.match(find(shown.grid, '.pc-link').attrs['aria-label'], /Automatic checks: Missed on Dec 3/);
  const lost = await cards(new Error('Service unavailable'));
  assert.doesNotMatch(seen(lost.grid), /On track/);
  assert.ok(buttons(lost.grid).includes('Try again'));
  // No schedule, no question to Apify.
  const none = await cards(entry, {scheduled: false});
  assert.deepEqual(none.calls, []);
  assert.ok(none.grid.textContent.includes('On track'));
});

test('many projects are asked a few at a time and only once, however often the list is drawn', async () => {
  let now = 0, most = 0;
  const {CB, calls} = load(async () => { now++; most = Math.max(most, now); await new Promise(r => setImmediate(r)); now--; return {schedules: [GOOD.ok]}; });
  const watch = CB.scheduleHealth.directory(), list = Array.from({length: 9}, (_, i) => ({project: 'p' + i, rounds: 2, health_score: 90, scheduled: true}));
  CB.journey.cards(list, () => '#', null, null, watch);
  const again = CB.journey.cards(list, () => '#', null, null, watch);
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(calls.length, 9);
  assert.ok(most <= 3, most + ' at once');
  assert.equal(again.textContent.match(/On track/g).length, 9, 'the list on the screen gets the answers too');
});

test('older answers without a state keep the words they had', () => {
  const M = load(() => ({})).CB.settingsModels;
  const old = more => { const {health, ...entry} = row({}, more); return plain(M.health(entry)); };
  assert.deepEqual([old({}).state, old({}).label, old({}).tone], ['ok', 'On', 'on']);
  assert.equal(old({enabled: false, check_status: undefined}).label, 'Paused');
  const failed = old({last_occurrence: {status: 'failed', plan_id: 'p0', reason: 'It broke.', fix: 'confirm'}});
  assert.deepEqual([failed.reason, failed.fix], ['It broke.', 'confirm']);
  assert.equal(M.health(null), null);
});
