'use strict';
// The filter row of AI answers, Questions and Competitors (site/app/slice.js) and the sample data behind it (demo.js).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {El, all, byLabel, byText, settle, h, clear} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
const plain = value => JSON.parse(JSON.stringify(value));
const run = (file, page) => vm.runInContext(fs.readFileSync(path.join(APP, file), 'utf8'), page, {filename: file});

const check = (snapshot, saved_on, tools = ['chatgpt', 'gemini']) => ({snapshot, saved_on, prompts: 4, recommendation_share: .2, engines: tools,
  by_engine: Object.fromEntries(tools.map(tool => [tool, {prompts: 4, recommendation_share: .2}]))});
const project = () => ({project: 'acme', brand: {name: 'Acme'}, snapshots: [check('baseline', '2026-10-01'), check('2026-11', '2026-11-15'), check('2026-12', '2026-12-14')],
  questions: [{prompt_id: 'q1', question: 'best payroll', topic: 'Payroll', answers: 2, engines: {}}, {prompt_id: 'q2', question: 'time off', topic: 'HR', answers: 2, engines: {}},
    {prompt_id: 'q3', question: 'payroll price', topic: 'payroll ', answers: 2, engines: {}}],
  rivals: {round: '2026-12', brands: []}, citation_gap: null, engine_report: null, fact_check_summary: {snapshot: '2026-12'}});
const answerTo = (d, view, more) => ({snapshots: d.snapshots.slice(-1), questions: [], rivals: null, citation_gap: null, engine_report: null, fact_check_summary: null,
  view: {first: null, last: '2026-12', topic: null, engines: null, checks: 1, matched: true, since_first: null, ...view}, ...more});

// A page with the parts slice.js asks for. asked: every call to the service; answer(args): what it gives.
function open(hash = '#/p/acme/answers', answer = () => new Promise(() => {})) {
  const asked = [], location = {hash, pathname: '/app/', search: ''}, timers = [];
  const page = vm.createContext({URLSearchParams, Date, JSON, Promise, WeakMap, WeakSet, Map, location,
    history: {state: null, writes: 0, replaceState(_state, _title, url) { this.writes += 1; location.hash = url.slice(url.indexOf('#')); }},
    setTimeout: fn => timers.push(fn), clearTimeout: id => { timers[id - 1] = null; }});
  page.window = page;
  const CB = page.CB = {h, clear, ENGINES: [['chatgpt', 'ChatGPT'], ['google-aio', 'Google AI Overviews'], ['gemini', 'Gemini']], ecls: key => key, logoTile: () => h('i'),
    engine: key => ({chatgpt: 'ChatGPT', gemini: 'Gemini'}[key] || key), day: value => value, short: value => value.slice(5), roundName: x => x.snapshot, sessionId: () => 1,
    refreshed: 0, refresh() { CB.refreshed += 1; return 'read again'; },
    tool: async (name, args) => { asked.push([name, plain(args)]); return answer(args); },
    // The real one shows a loading line; here only the order of the answers counts.
    retry: {load(host, o) { host.appendChild(h('p', {text: 'Loading ' + o.what})); o.ask(false).then(o.draw, error => { if (o.current()) { clear(host); host.appendChild(h('p', {text: 'Could not load ' + error.message})); } }); }}};
  run('days.js', page); run('slice.js', page);
  return {CB, S: CB.slice, asked, location, history: page.history, tick() { timers.splice(0).forEach(fn => fn && fn()); }};
}
const pick = async (row, label, value) => { const el = byLabel(row, label); el.value = value; await el.fire('change'); };
const chip = (row, key) => all(row).find(n => n.attrs['data-engine'] === key).fire('click');

/* ---------- which checks ---------- */
test('the last 30 and 90 days count back from today, with both ends inside', () => {
  const {S} = open(), snaps = [check('a', '2026-10-02'), check('b', '2026-10-03'), check('c', '2026-12-01'), check('d', '2026-12-02'), check('e', '2026-12-31'), check('f', '2027-01-02')];
  const seen = days => plain(S.windowOf(snaps, {...S.fresh(), dates: days}, '2026-12-31'));
  assert.deepEqual(seen('30'), {first: 'c', last: 'e', count: 3}, 'a check dated after today is not in the last 30 days');
  assert.deepEqual(seen('90'), {first: 'a', last: 'e', count: 5});
  assert.deepEqual(seen('all'), {first: 'a', last: 'f', count: 6});
});

test('custom dates include both days, and either end may be left open', () => {
  const {S} = open(), snaps = project().snapshots;
  const seen = (from, to) => plain(S.windowOf(snaps, {...S.fresh(), dates: 'custom', from, to}, '2026-12-31'));
  assert.deepEqual(seen('2026-10-01', '2026-11-15'), {first: 'baseline', last: '2026-11', count: 2});
  assert.deepEqual(seen('2026-10-02', '2026-11-14'), {first: null, last: null, count: 0});
  assert.deepEqual(seen('', '2026-11-15'), {first: 'baseline', last: '2026-11', count: 2});
  assert.deepEqual(seen('2026-11-15', ''), {first: '2026-11', last: '2026-12', count: 2});
  assert.deepEqual(seen('', ''), {first: 'baseline', last: '2026-12', count: 3}, 'no date chosen yet is every date');
  assert.deepEqual(seen('2026-12-20', '2026-10-01'), {first: null, last: null, count: 0});
});

test('a check saved in the evening is on the day the page shows for it', () => {
  const {CB, S} = open(), late = check('late', '2026-12-14T23:30:00Z'), day = CB.days.saved(late.saved_on, new Date('2026-12-31T12:00:00')).slice(0, 10);
  const on = value => S.windowOf([late], {...S.fresh(), dates: 'custom', from: value, to: value}, '2026-12-31').count;
  assert.equal(on(day), 1);
  assert.equal(['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'].reduce((n, value) => n + on(value), 0), 1, 'one check, one day');
});

test('no checks and one check', () => {
  const {S} = open(), one = {...project(), snapshots: [check('baseline', '2026-10-01')]};
  assert.deepEqual(plain(S.windowOf([], S.fresh())), {first: null, last: null, count: 0});
  assert.equal(S.viewOf(one, {...S.fresh(), dates: 'custom', from: '2026-10-01'}), null, 'the only check in view is the whole project');
  assert.equal(S.nothing(one, {...S.fresh(), dates: 'custom', from: '2026-10-02'}), true);
  assert.ok(S.row(one, 'acme', () => {}).node);
});

/* ---------- what is asked ---------- */
test('no filter, every AI tool or dates around every check ask for nothing', async () => {
  const {S, asked} = open(), d = project();
  for (const more of [{}, {engines: ['chatgpt', 'gemini']}, {dates: 'custom', from: '2026-01-01', to: '2026-12-31'}, {dates: 'custom'}]) {
    const state = {...S.fresh(), ...more};
    assert.equal(S.viewOf(d, state), null);
    assert.equal(await S.load(d, 'acme', state), d, 'the very same data');
    assert.equal(S.ready(d, 'acme', state), d);
  }
  assert.equal(asked.length, 0);
});

test('a filter is asked once, joined with the project, and the project is not changed', async () => {
  const d = project(), before = JSON.stringify(d), {S, CB, asked} = open(undefined, () => answerTo(d));
  const state = {...S.fresh(), dates: 'custom', from: '2026-11-01', topic: 'HR', engines: ['gemini']};
  const [one, two] = await Promise.all([S.load(d, 'acme', state), S.load(d, 'acme', state)]);
  assert.deepEqual(asked, [['get_history', {project: 'acme', view: {first: '2026-11', last: '2026-12', topic: 'HR', engines: ['gemini']}}]]);
  assert.equal(one, two);
  assert.equal(one.brand, d.brand);
  assert.equal(one.snapshots.length, 1);
  assert.equal(JSON.stringify(d), before);
  assert.equal(S.ready(d, 'acme', state), one);
  assert.equal(CB.refresh(), 'read again', 'the refresh of the rest of the page still runs');
  assert.equal(CB.refreshed, 1);
  assert.equal(S.ready(d, 'acme', state), null);
  await S.load(d, 'acme', state);
  assert.equal(asked.length, 2, 'asked anew after a refresh');
});

test('a read that failed is asked again', async () => {
  let down = true;
  const d = project(), {S, asked} = open(undefined, () => { if (down) throw new Error('no line'); return answerTo(d); }), state = {...S.fresh(), topic: 'HR'};
  await assert.rejects(S.load(d, 'acme', state), /no line/);
  down = false;
  assert.ok((await S.load(d, 'acme', state)).view);
  assert.equal(asked.length, 2);
});

test('an older service without filters gives the whole project, and the row says so', async () => {
  const d = project(), {S, asked} = open(undefined, () => project()), host = h('div'), drawn = [];
  const row = S.row(d, 'acme', state => reader.read(state)), reader = S.reader(d, 'acme', host, {row, what: 'x', draw: data => { drawn.push(data); }});
  await pick(row.node, 'Topic', 'HR'); await settle();
  assert.equal(drawn[0], d);
  assert.match(row.node.textContent, /Filters need the newest Citebase version\./);
  await pick(row.node, 'Topic', 'Payroll'); await settle();
  assert.equal(asked.length, 1, 'it is not asked again');
});

test('an older service that refuses filters gives the whole project too, and no failed read', async () => {
  const d = project(), {S, asked} = open(undefined, () => { throw new Error("'get_history' does not take view. It takes: answer_review, project."); });
  assert.equal(await S.load(d, 'acme', {...S.fresh(), topic: 'HR'}), d);
  assert.ok(S.isOlder(d));
  assert.equal(await S.load(d, 'acme', {...S.fresh(), topic: 'Payroll'}), d);
  assert.equal(asked.length, 1, 'it is not asked again');
});

test('a change names its check when that is not the one just before', () => {
  const d = project(), {S} = open(), names = d.snapshots.map(s => s.snapshot), last = names.at(-1);
  const seen = {...d, checks: d.snapshots, view: {last}};
  assert.equal(S.sinceWords(d, names[0]), 'the check before', 'without a filter as before');
  assert.equal(S.sinceWords(seen, names.at(-2)), 'the check before');
  if (names.length > 2) assert.notEqual(S.sinceWords(seen, names[0]), 'the check before');
});

/* ---------- the address ---------- */
test('a choice goes into the address and comes back out of it', () => {
  const {S} = open(), d = project();
  for (const more of [{}, {dates: '30'}, {dates: '90', topic: 'HR'}, {dates: 'custom', from: '2026-10-01', to: ''}, {dates: 'custom', from: '2026-10-01', to: '2026-11-15', topic: 'Payroll', engines: ['chatgpt', 'gemini']}]) {
    const state = {...S.fresh(), ...more};
    assert.deepEqual(plain(S.parse(S.format(state), d)), plain(state));
  }
  assert.deepEqual(plain(S.parse('tool=chatgpt', d).engines), ['chatgpt'], 'the links from Home');
  assert.equal(S.parse('topic=PAYROLL', d).topic, 'Payroll');
});

test('junk in the address is left out', () => {
  const {S} = open(), d = project();
  for (const query of ['dates=7', 'dates=all', 'from=yesterday', 'to=2026-02-31', 'from=0002-01-01', 'topic=nothing', 'tool=clippy', 'tool=,', 'topic=%3Cb%3E', 'view=1']) {
    assert.deepEqual(plain(S.parse(query, d)), plain(S.fresh()), query);
  }
  assert.deepEqual(plain(S.parse('tool=clippy,gemini&from=x&to=2026-12-01', d)), {...plain(S.fresh()), dates: 'custom', to: '2026-12-01', engines: ['gemini']});
});

test('the row writes the choice without a new step for Back, and keeps what is not its own', async () => {
  const page = open('#/p/acme/answers?tool=chatgpt&why=1'), {S, location} = page, d = project(), changes = [];
  const row = S.row(d, 'acme', state => changes.push(plain(state)));
  assert.equal(chipOn(row.node), 'chatgpt');
  assert.equal(page.history.writes, 1);
  await pick(row.node, 'Dates', '30');
  assert.equal(location.hash, '#/p/acme/answers?why=1&dates=30&tool=chatgpt');
  row.clear();
  assert.equal(location.hash, '#/p/acme/answers?why=1');
  assert.equal(changes.length, 2);
  location.hash = '#/p/acme/home';
  row.set({...S.fresh(), dates: '90'});
  assert.equal(location.hash, '#/p/acme/home', 'a row of a page that was left writes nothing');
});
const chipOn = row => all(row).filter(n => n.attrs['data-engine'] != null && n.attrs['aria-pressed'] === 'true').map(n => n.attrs['data-engine']).join();

test('a choice stays while the person is in the project, and not in the next one', async () => {
  const page = open(), {S, location} = page, d = project();
  await pick(S.row(d, 'acme', () => {}).node, 'Topic', 'HR');
  location.hash = '#/p/acme/answers/questions';
  assert.equal(S.row(d, 'acme', () => {}).state().topic, 'HR');
  assert.equal(location.hash, '#/p/acme/answers/questions?topic=HR');
  location.hash = '#/p/acme/answers?tool=gemini';
  assert.deepEqual(plain(S.stateOf(d, 'acme')), {...plain(S.fresh()), engines: ['gemini']}, 'a link counts whole');
  location.hash = '#/p/other/answers';
  assert.deepEqual(plain(S.row(d, 'other', () => {}).state()), plain(S.fresh()));
  assert.equal(location.hash, '#/p/other/answers');
});

/* ---------- the row ---------- */
test('every control has a name, and Topic shows only when there is something to choose', () => {
  const {S} = open(), row = S.row(project(), 'acme', () => {}).node;
  ['Dates', 'Topic', 'From', 'To', 'AI tools', 'Filters'].forEach(name => assert.ok(byLabel(row, name), name));
  assert.deepEqual(byLabel(row, 'Topic').children.map(o => o.textContent), ['All topics', 'HR', 'Payroll'], 'the same topic in other letters is one topic');
  const single = {...project(), questions: project().questions.slice(0, 1)};
  assert.equal(byLabel(S.row(single, 'acme', () => {}).node, 'Topic'), undefined);
});

test('on a phone one button opens the topic and the AI tools, and says how many are on', async () => {
  const {S} = open(), row = S.row(project(), 'acme', () => {}).node, button = all(row).find(n => n.attrs['aria-controls']);
  assert.equal(button.textContent, 'Filters');
  assert.equal(button.attrs['aria-expanded'], 'false');
  const box = all(row).find(n => n.attrs.id === button.attrs['aria-controls']);
  assert.ok(byLabel(box, 'Topic') && byLabel(box, 'AI tools'), 'it names the box it opens');
  assert.equal(byLabel(box, 'Dates'), undefined, 'the dates stay in sight');
  await pick(row, 'Topic', 'HR'); await chip(row, 'gemini');
  assert.equal(button.textContent, 'Filters (2)');
  await button.fire('click');
  assert.equal(button.attrs['aria-expanded'], 'true');
  await button.fire('click');
  assert.equal(button.attrs['aria-expanded'], 'false');
});

test('several AI tools can be on, and the last one off means all', async () => {
  const {S} = open(), row = S.row(project(), 'acme', () => {});
  await chip(row.node, 'gemini'); await chip(row.node, 'chatgpt');
  assert.deepEqual(plain(row.state().engines), ['chatgpt', 'gemini']);
  await chip(row.node, 'gemini'); await chip(row.node, 'chatgpt');
  assert.equal(row.state().engines, null);
  assert.equal(chipOn(row.node), '');
});

test('a date counts when it is typed out, not at every digit', async () => {
  const page = open(), {S} = page, seen = [], row = S.row(project(), 'acme', state => seen.push(state.from));
  await pick(row.node, 'Dates', 'custom');
  assert.equal(seen.length, 0, 'custom dates without a date show the same as before');
  await pick(row.node, 'From', '0002-11-01'); page.tick();
  assert.equal(seen.length, 0, 'half a year is no date');
  await pick(row.node, 'From', '2026-11-01'); await pick(row.node, 'From', '2026-11-10');
  assert.equal(seen.length, 0);
  page.tick();
  assert.deepEqual(seen, ['2026-11-10']);
  assert.equal(byLabel(row.node, 'From').parentNode.hidden, false);
});

test('one line says which checks are in view', () => {
  const {S} = open(), d = project(), say = more => S.describe(d, {...S.fresh(), ...more});
  assert.equal(say({}), '');
  assert.equal(say({dates: 'custom', from: '2026-12-01'}), 'Showing AI check 2026-12, saved Dec 14, 2026.');
  assert.equal(say({dates: 'custom', to: '2026-10-01'}), 'Showing the starting point, saved Oct 1, 2026.');
  assert.equal(say({dates: 'custom', from: '2026-10-01', topic: 'HR', engines: ['gemini']}), '3 AI checks, Oct 1, 2026 to Dec 14, 2026. The numbers are from the last one. Topic: HR. AI tool: Gemini.');
});

/* ---------- a part that follows the row ---------- */
test('a slow answer to an earlier choice never replaces a later one, and old numbers leave at once', async () => {
  const d = project(), waiting = {}, {S} = open(undefined, args => new Promise(done => { waiting[args.view.topic] = done; })), host = h('div'), blanks = [];
  const row = S.row(d, 'acme', state => reader.read(state));
  const reader = S.reader(d, 'acme', host, {row, what: 'your answers', blank: why => blanks.push(why), draw: data => { host.appendChild(h('b', {text: data.view ? data.view.topic : 'everything'})); }});
  reader.read(row.state());
  assert.equal(host.textContent, 'everything');
  await pick(row.node, 'Topic', 'HR');
  assert.equal(host.textContent, 'Loading your answers');
  await pick(row.node, 'Topic', 'Payroll'); await settle();
  waiting.Payroll(answerTo(d, {topic: 'Payroll'})); await settle();
  assert.equal(host.textContent, 'Payroll');
  waiting.HR(answerTo(d, {topic: 'HR'})); await settle();
  assert.equal(host.textContent, 'Payroll');
  await pick(row.node, 'Topic', 'HR');
  assert.equal(host.textContent, 'HR', 'the late answer is kept for the next time');
  assert.deepEqual(blanks, ['wait', 'wait']);
});

test('dates without a check say so and offer all dates; nothing is asked', async () => {
  const d = project(), {S, asked} = open(), host = h('div'), blanks = [];
  const row = S.row(d, 'acme', state => reader.read(state)), reader = S.reader(d, 'acme', host, {row, what: 'x', blank: why => blanks.push(why), draw: () => { host.appendChild(h('b', {text: 'numbers'})); }});
  row.set({...S.fresh(), dates: 'custom', from: '2026-12-20', topic: 'HR'});
  assert.match(host.textContent, /^No AI check in these dates\.Show all dates$/);
  assert.deepEqual(blanks, ['none']);
  assert.equal(asked.length, 0);
  await byText(host, 'Show all dates').fire('click');
  assert.equal(row.state().dates, 'all');
  assert.equal(row.state().topic, 'HR', 'only the dates are cleared');
});

test('a last check without answers for the choice shows no number of an older check', async () => {
  const d = project(), {S} = open(undefined, () => answerTo(d, {matched: false}, {snapshots: d.snapshots.slice(0, 1)})), host = h('div');
  const row = S.row(d, 'acme', state => reader.read(state)), reader = S.reader(d, 'acme', host, {row, what: 'x', draw: () => { host.appendChild(h('b', {text: 'numbers'})); }});
  row.set({...S.fresh(), dates: 'custom', from: '2026-11-01', topic: 'HR'}); await settle();
  assert.equal(host.textContent, 'The last AI check in these dates has no answers for this choice.Clear filters');
  assert.match(row.node.textContent, /has no answers for this choice/);
  await byText(host, 'Clear filters').fire('click');
  assert.equal(host.textContent, 'numbers');
  row.set({...S.fresh(), topic: 'HR'}); await settle();
  assert.match(host.textContent, /^The last AI check has no answers for this choice\./, 'no dates were chosen, so none are named');
});

/* ---------- the lead card ---------- */
test('with dates chosen the change runs from the first check in view', () => {
  const page = vm.createContext({}); page.window = page; page.CB = {engine: key => key};
  run('compare.js', page); run('page-models.js', page);
  const M = page.CB.pageModels, at = (snapshot, share, more) => ({...check(snapshot, '2026-10-01', ['chatgpt']), recommendation_share: share, by_engine: {chatgpt: {prompts: 4, recommendation_share: share}}, ...more});
  const snaps = [at('a', .1), at('b', .4), at('c', .5, {since_last: {previous: 'b', engines: ['chatgpt'], before: .4, now: .5, by_engine: {chatgpt: .1}}})];
  const first = {previous: 'a', engines: ['chatgpt'], engines_gone: [], engines_new: [], before: .1, now: .5, change: .4, clear: true, by_engine: {chatgpt: .4}};
  assert.equal(M.lead(snaps).change, 10);
  assert.equal(M.lead(snaps, first).change, 40);
  assert.equal(M.lead(snaps, first).clear, true);
  assert.equal(M.toolBars(snaps, first)[0].change, 40);
  assert.equal(M.toolBars(snaps)[0].change, 10);
  assert.equal(M.lead(snaps, null).change, null, 'nothing to compare with: no change, and never the one since the check before');
});

/* ---------- the sample ---------- */
const sample = () => { const page = vm.createContext({}); page.window = page; run('demo.js', page); return (name, view) => plain(page.CB_DEMO.call('get_history', view === undefined ? {project: name} : {project: name, view})); };
const PROJECTS = ['acme-payroll', 'northwind-cafe'], PARTS = ['snapshots', 'questions', 'rivals', 'citation_gap', 'fact_check_summary'];
const count = (rows, tool, key) => rows.reduce((n, q) => n + (q.engines[tool] ? q.engines[tool][key] : 0), 0);

test('the sample without a filter is the sample as it was', () => {
  const ask = sample();
  for (const name of PROJECTS) {
    const whole = ask(name), same = ask(name, {});
    assert.equal(whole.view, undefined);
    PARTS.forEach(part => assert.deepEqual(same[part], whole[part], `${name} ${part}`));
    assert.equal(same.view.matched, true);
  }
});

test('the questions of an older sample check add up to the rates of that check', () => {
  const ask = sample();
  for (const name of PROJECTS) for (const {snapshot} of ask(name).snapshots.slice(0, -1)) {
    const d = ask(name, {last: snapshot}), last = d.snapshots.at(-1);
    assert.equal(last.snapshot, snapshot);
    assert.equal(d.rivals.round, snapshot);
    assert.equal(d.fact_check_summary.snapshot, snapshot);
    for (const tool of last.engines) {
      const answers = count(d.questions, tool, 'answers'), rec = count(d.questions, tool, 'recommended');
      assert.ok(Math.abs(rec - last.by_engine[tool].recommendation_share * answers) <= .5, `${name} ${snapshot} ${tool}: ${rec} of ${answers}`);
      d.questions.forEach(q => { const cell = q.engines[tool]; assert.ok(cell.recommended <= cell.named && cell.named <= cell.answers); });
    }
  }
});

test('the sample filtered by topic and AI tool counts the same rows the whole sample shows', () => {
  const ask = sample();
  for (const name of PROJECTS) {
    const whole = ask(name);
    for (const topic of new Set(whole.questions.map(q => q.topic))) for (const tool of whole.snapshots.at(-1).engines) {
      const d = ask(name, {topic: topic.toUpperCase(), engines: [tool]}), rows = whole.questions.filter(q => q.topic === topic);
      assert.deepEqual(d.questions.map(q => q.prompt_id), rows.map(q => q.prompt_id));
      assert.deepEqual(d.questions.map(q => Object.keys(q.engines)), rows.map(() => [tool]));
      assert.equal(d.rivals.answers, count(rows, tool, 'answers'));
      assert.equal(d.rivals.brands.find(b => b.you).answers, count(rows, tool, 'named'));
      assert.deepEqual(Object.keys(d.snapshots.at(-1).by_engine).sort(), whole.snapshots.at(-1).engines.slice().sort(), 'the checks keep every AI tool');
      assert.ok(d.citation_gap.sites.every(site => site.engines.join() === tool));
    }
  }
});

test('the sample has a check that did not ask a topic, and says where the change begins', () => {
  const ask = sample();
  for (const [name, topic] of [['acme-payroll', 'switching'], ['northwind-cafe', 'hours']]) {
    const names = ask(name).snapshots.map(x => x.snapshot), none = ask(name, {last: names[0], topic});
    assert.equal(none.view.matched, false);
    assert.equal(none.view.last, names[0]);
    assert.deepEqual([none.questions, none.rivals, none.citation_gap], [[], null, null]);
    assert.equal(ask(name, {engines: ['clippy']}).view.matched, false);
    const {view, snapshots} = ask(name, {first: names[1]}), first = view.since_first;
    assert.equal(first.previous, names[1]);
    assert.ok(Math.abs(first.change - (snapshots.at(-1).recommendation_share - snapshots[0].recommendation_share)) < .002);
    assert.equal(ask(name, {first: names.at(-1)}).view.since_first, null);
    assert.equal(snapshots.some(x => 'since_first' in x), false);
  }
  assert.throws(() => ask('acme-payroll', {last: 'never'}), /has no AI check called/);
});
