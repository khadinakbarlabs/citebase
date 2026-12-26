'use strict';
// Saving a new project (site/app/setup-save.js) and the unfinished setup kept in the browser (setup-draft.js):
// what is sent and in which order, and what happens when a reply is lost on the way. The service here is made up.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ADDRESS = 'https://maplelane.example/';
const audit = {status: 'ok', pages_checked: 12, health_score: 72, problems: [], counts: {}, business: {name: 'Maple Lane Bakery', kind: 'local', offers: [{name: 'Rye loaf'}]}};
const plain = value => JSON.parse(JSON.stringify(value));

// The service keeps projects and business facts. fail(call, before) may throw before or after the work is done.
// losesCheck(call): the project is made, but its site check could not be saved. The service says so in its reply.
function rig({projects = [], fail = () => {}, losesCheck = () => false, work = true, account = async () => 'maple', keepsFacts = true, store = new Map()} = {}) {
  const calls = [], saved = projects.slice(), facts = {revision: 0};
  let count = 0;
  const run = async (name, args, action) => {
    const call = {name, args: plain(args), nth: ++count};
    calls.push(call);
    fail(call, 'before');
    const out = action(call);
    fail(call, 'after');
    return out;
  };
  // The rules that matter here are the service's own: a name is taken once, a saved question list changes only through
  // questions_update, and an old service does not know the business operations.
  const unknown = () => { throw Object.assign(new Error('Citebase could not do that.'), {raw: "Set 'operation' to one of: brief_get, brief_save."}); };
  const CB = {hasProjectWork: work, demo: false, sessionId: () => 'one', whoami: account,
    history: () => run('directory', {}, () => ({projects: saved.map(p => ({project: p.project, site: p.site}))})),
    tool: (name, args) => run(name, args, call => {
      let row = saved.find(p => p.project === args.project);
      if (args.create_only && row) throw new Error(`Project '${args.project}' already exists. Open it or choose a different project name.`);
      if (row && args.panel) throw new Error("This project's question list is frozen: results are only comparable while the questions stay identical.");
      if (!row) saved.push(row = {project: args.project, site: args.brand.site, questions: [], revision: 0});
      Object.assign(row, {brand: {...row.brand, ...plain(args.brand || {})}, settings: {...row.settings, ...plain(args.settings || {})}});
      if (args.panel) row.questions = plain(args.panel);
      if (!args.audit || losesCheck(call)) return {audit_saved: null};
      row.audit = plain(args.audit);
      return {audit_saved: {saved_on: '2026-12-25'}};
    }),
    work: (project, op, args) => run(op, args, () => {
      const row = saved.find(p => p.project === project);
      if (op === 'onboarding_get') return {questions: plain(row.questions || []), revision: row.revision || 0, questions_saved: !!(row.questions || []).length};
      if (op === 'questions_update') {
        assert.equal(args.revision, row.revision || 0);
        assert.ok((args.add || []).length <= 20 && ((args.add || []).length || (args.remove || []).length));
        const kept = (row.questions || []).filter(q => !(args.remove || []).includes(q.prompt_id));
        row.questions = kept.concat((args.add || []).filter(a => !kept.some(q => q.prompt === a.prompt)).map(a => ({...a, prompt_id: 'q-' + a.prompt})));
        assert.ok(row.questions.length, 'Keep at least one tracked question.');
        row.revision = (row.revision || 0) + 1;
        return {questions: plain(row.questions), revision: row.revision, questions_saved: true};
      }
      if (!keepsFacts) unknown();
      if (op === 'business_get') return {business: null, revision: facts.revision, edited: []};
      if (args.expected_revision !== facts.revision) throw new Error('This revision has changed or was omitted.');
      return {revision: ++facts.revision, edited: []};
    })};
  const localStorage = {get length() { return store.size; }, key: i => [...store.keys()][i], getItem: k => store.has(k) ? store.get(k) : null,
    setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)};
  const window = {CB};
  const context = vm.createContext({window, URL, Intl, localStorage, Date, crypto, TextEncoder, BroadcastChannel: class {}});
  for (const file of ['session.js', 'business-model.js', 'question-drafts.js', 'audit-words.js', 'site-findings.js', 'host-name.js', 'setup-report-model.js', 'business-saver.js', 'setup-draft.js', 'setup-save.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  }
  const S = CB.setupModel, said = [], kept = [];
  return {CB, S, calls, saved, store, said, kept, names: () => calls.map(c => c.name),
    draft: S.withRead(S.knowing(S.start(ADDRESS), saved.map(p => ({...p}))), S.reading(null, audit)),
    on: {say: text => said.push(text), keep: draft => kept.push(draft)}};
}

test('one project save, then the business facts, in that order', async () => {
  const r = rig();
  const out = await r.CB.setupSave.run(r.draft, r.on);
  assert.deepEqual([out.project, out.error], ['maplelane-example', null]);
  assert.deepEqual(r.names(), ['directory', 'save_results', 'business_save', 'business_save']);
  assert.equal(r.calls[1].args.create_only, true);
  assert.equal(r.calls[1].args.audit.health_score, 72);
  assert.deepEqual([r.calls[2].args.expected_revision, r.calls[2].args.source], [0, 'site']);
  assert.deepEqual([r.calls[3].args.source, r.calls[3].args.business], ['person', {rivals: []}], 'no competitor is ticked, and that is said');
  assert.equal(r.kept[0].project, 'maplelane-example', 'the chosen name is kept before anything is sent');
});

test('what the site says is saved first, then what a person changed as theirs', async () => {
  const r = rig();
  await r.CB.setupSave.run(r.S.edit(r.draft, 'summary', 'Mine.'), r.on);
  assert.deepEqual(r.calls.slice(2).map(c => [c.args.source, c.args.expected_revision]), [['site', 0], ['person', 1]]);
});

test('a lost reply on the first save does not make a second project or trap anyone', async () => {
  const r = rig({fail: (call, when) => { if (call.args.create_only && when === 'after') throw new Error('Failed to fetch'); }});
  const out = await r.CB.setupSave.run(r.draft, r.on);
  assert.deepEqual([out.project, out.error], ['maplelane-example', null]);
  assert.deepEqual(r.names(), ['directory', 'save_results', 'directory', 'save_results', 'business_save', 'business_save']);
  assert.equal(r.saved.length, 1);
});

test('a site check that did not get in with the new project is sent once more, by itself', async () => {
  const first = call => !!call.args.create_only;
  for (const lost of [{losesCheck: first}, {losesCheck: first, fail: (call, when) => { if (first(call) && when === 'after') throw new Error('Failed to fetch'); }}]) {
    const r = rig(lost);
    const out = await r.CB.setupSave.run(r.draft, r.on);
    assert.deepEqual([out.error, r.saved[0].audit.health_score, r.saved[0].brand.name], [null, 72, 'Maple Lane Bakery']);
    const again = r.calls.filter(c => c.name === 'save_results')[1];
    assert.deepEqual([Object.keys(again.args), again.args.project], [['project', 'audit'], 'maplelane-example']);
  }
  const never = rig({losesCheck: () => true, fail: (call, when) => { if (call.name === 'save_results' && !first(call) && when === 'after') throw new Error('Failed to fetch'); }});
  const out = await never.CB.setupSave.run(never.draft, never.on);
  assert.deepEqual([out.project, out.error.message], ['maplelane-example', 'Failed to fetch'], 'the project counts as saved, and what is missing is said');
});

test('a save that never arrived says so, keeps the draft and works on the next try', async () => {
  let down = true;
  const r = rig({fail: (call, when) => { if (down && call.name === 'save_results' && when === 'before') throw new Error('Failed to fetch'); }});
  await assert.rejects(r.CB.setupSave.run(r.draft, r.on), /Failed to fetch/);
  assert.equal(r.saved.length, 0);
  down = false;
  const out = await r.CB.setupSave.run(r.kept.at(-1), r.on);
  assert.equal(out.project, 'maplelane-example');
  assert.equal(r.saved.length, 1);
});

test('after a reload the same draft finishes the project it already made', async () => {
  const r = rig({projects: [{project: 'maplelane-example', site: ADDRESS}]});
  const draft = {...r.draft, project: 'maplelane-example'};
  await r.CB.setupDraft.keep(draft);
  const out = await r.CB.setupSave.run(draft, r.on);
  assert.equal(out.project, 'maplelane-example');
  assert.deepEqual(r.names(), ['directory', 'save_results', 'onboarding_get', 'business_save', 'business_save']);
  assert.equal('create_only' in r.calls[1].args || 'panel' in r.calls[1].args, false);
});

test('adding the same website again gets its own name and never touches the first project', async () => {
  const r = rig({projects: [{project: 'maplelane-example', site: ADDRESS}]});
  const out = await r.CB.setupSave.run(r.draft, r.on);
  assert.equal(out.project, 'maplelane-example-2');
  assert.equal(r.calls[1].args.project, 'maplelane-example-2');
});

test('a lost reply on the business facts is sorted out with the saved revision', async () => {
  let once = true;
  const r = rig({fail: (call, when) => { if (once && call.name === 'business_save' && when === 'after') { once = false; throw new Error('Failed to fetch'); } }});
  const out = await r.CB.setupSave.run(r.draft, r.on);
  assert.equal(out.error, null);
  assert.deepEqual(r.calls.slice(2).map(c => [c.name, c.args.expected_revision]), [['business_save', 0], ['business_get', undefined], ['business_save', 1], ['business_save', 2]]);
});

test('when the facts cannot be saved the project still counts as saved', async () => {
  const r = rig({fail: call => { if (/^business/.test(call.name)) throw new Error('Failed to fetch'); }});
  const out = await r.CB.setupSave.run(r.draft, r.on);
  assert.equal(out.project, 'maplelane-example');
  assert.match(out.error.message, /Failed to fetch/);
});

test('an older service without project work or business facts still saves the project', async () => {
  const old = rig({work: false});
  assert.equal((await old.CB.setupSave.run(old.draft, old.on)).error, null);
  assert.deepEqual(old.names(), ['directory', 'save_results']);
  assert.equal('create_only' in old.calls[1].args, false);
  const bare = rig();
  const {business, ...before} = audit;
  await bare.CB.setupSave.run(bare.S.withRead(bare.S.start(ADDRESS), bare.S.reading(null, before)), bare.on);
  assert.deepEqual(bare.names(), ['directory', 'save_results']);
});

/* ---------- a lost reply, then more edits; two tabs on one setup ---------- */
test('questions changed after a lost reply reach the project before the draft is let go', async () => {
  let online = true;
  const r = rig({fail: (call, when) => {
    if (call.name === 'save_results' && call.nth === 2 && when === 'after') online = false;
    if (!online) throw new Error('Could not reach Citebase.');
  }});
  const first = r.S.addQuestions(r.draft, ['Where can I buy good bread?', 'Who bakes rye bread near me?']);
  await assert.rejects(r.CB.setupSave.run(first, r.on), /Could not reach/);
  online = true;
  const edited = r.S.setQuestion(r.S.addQuestions(r.kept.at(-1), ['Who bakes wedding cakes nearby?']), 0, {on: false});
  const out = await r.CB.setupSave.run(r.S.edit(edited, 'name', 'Maple Lane'), {...r.on, tried: r.kept.at(-1).project});
  assert.deepEqual([out.project, out.error, r.saved.length], ['maplelane-example', null, 1]);
  assert.deepEqual(r.saved[0].questions.map(q => q.prompt), ['Who bakes rye bread near me?', 'Who bakes wedding cakes nearby?']);
  assert.equal(r.saved[0].brand.name, 'Maple Lane');
});

test('changes made while the first save was still under way reach the project it made', async () => {
  // The reply is lost before the service is done, so the list does not show the project yet and the person hears that it did
  // not work. They change something and press Save again: that second save waits for the first and finds the name taken.
  let presses = 0, listed = false;
  const r = rig({fail: (call, when) => {
    if (!call.args.create_only) return;
    if (when === 'before') { presses++; listed = presses > 1; }
    else throw new Error('Failed to fetch');
  }});
  const list = r.CB.history;
  r.CB.history = async () => listed ? list() : {projects: []};
  const on = {...r.on, tried: ''};
  on.keep = draft => { on.tried = draft.project; };
  const first = r.S.addQuestions(r.draft, ['Where can I buy good bread?', 'Who bakes rye bread near me?']);
  await assert.rejects(r.CB.setupSave.run(first, on), /Failed to fetch/);
  let edited = r.S.setQuestion(r.S.addQuestions(first, ['Who bakes wedding cakes nearby?']), 0, {on: false});
  edited = r.S.edit(edited, 'name', 'Maple Lane');
  const out = await r.CB.setupSave.run(edited, on);
  assert.deepEqual([out.project, out.error, presses], ['maplelane-example', null, 2]);
  assert.deepEqual([r.saved.length, r.saved[0].brand.name], [1, 'Maple Lane']);
  assert.deepEqual(r.saved[0].questions.map(q => q.prompt), plain(r.S.picked(edited).map(q => q.prompt)));
});

test('more than 20 new questions go in parts, and the last ticked one cannot be taken away', async () => {
  const r = rig({projects: [{project: 'maplelane-example', site: ADDRESS, questions: [{prompt_id: 'q1', prompt: 'Where can I buy good bread?'}]}]});
  const named = {...r.draft, project: 'maplelane-example'}, on = {...r.on, tried: 'maplelane-example'};
  const many = r.S.addQuestions(named, Array.from({length: 45}, (_, i) => 'Which bakery is number ' + i + ' in town?'));
  assert.equal((await r.CB.setupSave.run(many, on)).error, null);
  assert.equal(r.saved[0].questions.length, 45);
  assert.equal(r.calls.filter(c => c.name === 'questions_update').length, 3);
  const none = await r.CB.setupSave.run(named, on);
  assert.match(none.error.message, /at least one question/);
  assert.equal(r.saved[0].questions.length, 45);
});

test('two tabs on one setup, both saved, make one project', async () => {
  const store = new Map(), a = rig({store}), b = rig({store});
  b.CB.history = a.CB.history; b.CB.tool = a.CB.tool; b.CB.work = a.CB.work;
  await a.CB.setupDraft.keep(a.draft);
  const other = await b.CB.setupDraft.read();
  assert.equal((await a.CB.setupSave.run(a.draft, a.on)).project, 'maplelane-example');
  await a.CB.setupDraft.drop();
  await assert.rejects(b.CB.setupSave.run(other, b.on), error => error.elsewhere === 'maplelane-example' && /saved in another tab/.test(error.message));
  assert.equal(a.saved.length, 1);
});

test('two tabs that save in the same moment make one project too', async () => {
  const store = new Map(), a = rig({store}), b = rig({store});
  b.CB.tool = a.CB.tool; b.CB.work = a.CB.work; // b read the list just before a was in it
  await a.CB.setupSave.run(a.draft, a.on);
  await assert.rejects(b.CB.setupSave.run(b.S.edit(b.draft, 'name', 'Other words'), b.on), error => error.elsewhere === 'maplelane-example');
  assert.equal(a.saved.length, 1);
});

test('a service that cannot keep business facts still gets the name, country and language, and the rest is named', async () => {
  const r = rig({keepsFacts: false});
  let draft = r.S.edit(r.S.start(ADDRESS), 'name', 'Maple Lane');
  draft = r.S.edit(r.S.edit(draft, 'country', {code: 'gb', name: 'United Kingdom', why: ''}), 'summary', 'Bread in Leeds.');
  const out = await r.CB.setupSave.run(draft, r.on);
  assert.deepEqual([out.error, plain(out.left)], [null, ['In one line']]);
  assert.deepEqual([r.saved[0].brand.name, r.saved[0].settings.country], ['Maple Lane', 'gb']);
  assert.deepEqual(plain((await rig().CB.setupSave.run(rig().draft, rig().on)).left), []);
});

/* ---------- the unfinished setup ---------- */
test('an unfinished setup belongs to one account and is gone once it is saved or discarded', async () => {
  let name = 'maple';
  const r = rig({account: async () => name}), D = r.CB.setupDraft;
  await D.keep(r.draft);
  assert.equal((await D.read()).address, ADDRESS);
  r.CB.sessionId = () => 'two'; name = 'other';
  assert.equal(await D.read(), null, 'another account on this computer does not see it');
  r.CB.sessionId = () => 'three'; name = 'maple';
  assert.equal((await D.read()).address, ADDRESS);
  await D.drop();
  assert.equal(await D.read(), null);
  assert.equal(r.store.size, 0);
});

test('when the account name cannot be read nothing is stored under a shared name', async () => {
  const r = rig({account: async () => null});
  await r.CB.setupDraft.keep(r.draft);
  assert.equal(r.store.size, 0);
  assert.equal(await r.CB.setupDraft.read(), null);
});

test('a slow account name never lets an old draft come back after it was dropped', async () => {
  let answer, asked = 0;
  const r = rig({account: () => { asked++; return asked === 1 ? new Promise(done => { answer = done; }) : Promise.resolve('maple'); }}), D = r.CB.setupDraft;
  const keeping = D.keep(r.draft), dropping = D.drop();
  await new Promise(done => setImmediate(done));
  answer('maple');
  await Promise.all([keeping, dropping]);
  assert.equal(r.store.size, 0);
  assert.equal(asked, 1);
});

test('a full or blocked browser store never breaks the setup', async () => {
  const r = rig();
  r.store.set = () => { throw new Error('QuotaExceededError'); };
  await r.CB.setupDraft.keep(r.draft);
  assert.equal(await r.CB.setupDraft.read(), null);
});

test('the sample never writes a draft', async () => {
  const r = rig();
  r.CB.demo = true;
  await r.CB.setupDraft.keep(r.draft);
  assert.equal(r.store.size, 0);
});

test('questions changed while the first save still ran reach the project too', async () => {
  // The reply of the first press is lost and its work goes on: the list shows the project only once a second save has waited
  // for it. The service refuses that one, and its reply can get lost as well.
  for (const lost of [[1], [1, 2]]) {
    const r = rig(), tool = r.CB.tool, list = r.CB.history;
    let presses = 0, checks = 0;
    r.CB.history = async () => presses === 1 ? {projects: []} : list();
    r.CB.tool = async (name, args) => {
      if (!args.create_only) { if (args.audit) checks++; return tool(name, args); }
      const press = ++presses, reply = await tool(name, args).catch(error => error);
      if (lost.includes(press)) throw new Error('Could not reach Citebase.');
      if (reply instanceof Error) throw reply;
      return reply;
    };
    await assert.rejects(r.CB.setupSave.run(r.S.addQuestions(r.draft, ['Where can I buy good bread?', 'Who bakes rye bread near me?']), r.on), /Could not reach/);
    const edited = r.S.setQuestion(r.S.addQuestions(r.kept.at(-1), ['Who bakes wedding cakes nearby?']), 0, {on: false});
    const out = await r.CB.setupSave.run(edited, {...r.on, tried: r.kept.at(-1).project});
    assert.equal(checks, 1, 'its site check is sent once');
    assert.deepEqual([out.project, out.error, r.saved.length, r.saved[0].audit.health_score], ['maplelane-example', null, 1, 72]);
    assert.deepEqual(r.saved[0].questions.map(q => q.prompt), ['Who bakes rye bread near me?', 'Who bakes wedding cakes nearby?'], `lost: ${lost}`);
  }
});
