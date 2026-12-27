'use strict';
// The To-do page: one list of work, each job once, one count, and the next step with its proof.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const {all} = require('./browser/_dom.cjs');
const {todoPage, engine} = require('./browser/_todo_page.cjs');

const APP = path.join(__dirname, '../site/app'), read = f => fs.readFileSync(path.join(APP, f), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
function load() {
  const window = {CB: {h: () => ({}), parts: {}, flows: {}, num: String, day: String, workUI: {kit: {}}, safeUrl: u => /^https?:/.test(u || '') ? u : ''}};
  const box = vm.createContext({window, URL, console});
  for (const file of ['audit-words.js', 'site-findings.js', 'jobs.js', 'action-tags.js', 'page-models.js', 'todo-row.js', 'page-todo.js']) vm.runInContext(read(file), box, {filename: file});
  return window.CB;
}
const CB = load(), T = CB.todoPage;
const audit = {score_version: 2, problems: [{check: 'Unique title tags', level: 'fail', pages: 2, how_to_fix: 'Give each page its own title.', example_urls: ['https://example.com/a', 'https://example.com/b']}]};
const technical = n => ({id: 'site-' + n, channel: 'technical', title: 'Unique title tags', severity: 'fail', page: 'https://example.com/' + n, observed_on: '2026-12-20'});
const question = {id: 'find-q', channel: 'answers', prompt_id: 'q1', job: 'Answer: best payroll app', plan_id: 'plan-q', title: 'Review a buyer question', question: 'best payroll app', coverage: '0 of 10 answers', suggested_action: 'Write a page.', observations: 10, observed_on: '2026-12-21'};
const publisher = {id: 'find-p', channel: 'off_page', job: 'Get included on news.example', plan_id: 'plan-p', title: 'Review a site', site: 'news.example', evidence_url: 'https://news.example/list', observations: 3};
const plan = {sections: [
  {area: 'on_page', items: [{id: 'plan-q', finding_id: 'find-q', title: 'Answer: best payroll app', why: 'No assistant recommended you.', how: 'Point one page at it.', priority: 'medium'}]},
  {area: 'technical', items: [{id: CB.siteFindings.todoId('Unique title tags'), check: 'Unique title tags', title: 'Several pages share the same title', why: 'Found on 2 pages.', how: 'Give each page its own title.', priority: 'high'},
    {id: 'plan-only', title: 'Build a page for payroll for cafes', why: 'No page of yours shows.', how: 'Write one.', priority: 'medium'}]}]};
const found = [technical('a'), technical('b'), question, publisher];
const model = (saved, more) => T.model({saved, found, plan, audit, today: '2026-12-27', ...more});
const titles = m => plain(m.ideas.map(j => j.title));

test('a job that is a finding and a plan item is one idea, the worst first', () => {
  assert.deepEqual(titles(model([])), ['Several pages share the same title', 'Answer: best payroll app', 'Get included on news.example', 'Build a page for payroll for cafes']);
  assert.equal(model([]).ideas[0].check, 'Unique title tags');
  assert.equal(model([]).ideas[0].pages.length, 2);
});

test('a job on your list is no idea any more, whichever name it was saved under, also when it is done', () => {
  for (const saved of [{finding_id: 'find-q'}, {finding_id: 'plan-q'}, {finding_id: 'question/q1'}, {title: 'Answer: best payroll app'}])
    for (const status of ['open', 'done']) assert.ok(!titles(model([{id: 'a1', title: 'x', status, ...saved}])).includes('Answer: best payroll app'), JSON.stringify([saved, status]));
  assert.ok(!titles(model([{id: 'a1', title: 'x', finding_id: 'audit/unique-title-tags'}])).includes('Several pages share the same title'));
  assert.ok(!titles(model([{id: 'a1', title: 'x', finding_id: 'site-a'}])).includes('Several pages share the same title'), 'an older to-do of one of its pages');
});

test('the four numbers count what the list holds, and the count is the shared one', () => {
  const saved = [{id: '1', title: 'A', due_date: '2026-12-26'}, {id: '2', title: 'B', due_date: '2026-12-27'}, {id: '3', title: 'C', status: 'done'}, {id: '4', title: 'D', status: 'skipped'},
    {id: '5', title: 'E', status: 'approved', recheck: {status: 'verified'}}];
  const m = model(saved);
  assert.deepEqual(plain(m.counts), {open: 2, late: 1, ideas: 4, done: 2});
  assert.equal(m.counts.open, CB.jobs.openCount(saved));
  assert.equal(m.says, 'You have 2 open to-dos, 1 is late.');
  assert.deepEqual(plain(m.open.map(i => i.id)), ['1', '2']);
});

test('the next step: a problem that hides the site, then late, then new wording, then open work', () => {
  const late = {id: '1', title: 'Late one', due_date: '2026-12-01'}, open = {id: '2', title: 'Open one'}, yes = {id: '3', title: 'New wording', page_url: 'https://example.com/a', after_title: 'New'};
  const calm = {audit: null, found: [question], plan: null};
  assert.equal(model([open, yes, late], calm).next.title, 'Late one');
  assert.equal(model([open, yes], calm).next.title, 'New wording');
  assert.match(model([open, yes], calm).says, /^You have 2 open to-dos\. One has new wording that waits for your yes\.$/);
  assert.equal(model([open], calm).next.title, 'Open one');
  assert.equal(model([], calm).next.title, 'Answer: best payroll app');
  assert.match(model([], calm).says, /^You have no open to-dos\. Your checks found 1 idea to start with\.$/);
  const hidden = {score_version: 2, problems: [{...audit.problems[0], critical: true}]};
  assert.equal(model([late], {audit: hidden}).next.kind, 'idea');
  assert.equal(model([], {audit: null, found: [], plan: null}).next, null);
});

test('to-dos that could not be read are not called none, and no idea is offered as the next step', () => {
  const m = model(null);
  assert.equal(m.next, null);
  assert.match(m.says, /could not be loaded/);
  assert.equal(m.ideas.length, 4);
});

test('an idea becomes a to-do with the id of its finding, so the next check does not offer it again', () => {
  const [site, answer] = [model([]).ideas.find(j => j.check), model([]).ideas.find(j => j.record === 'find-q')];
  assert.equal(site.save.finding_id, 'audit/unique-title-tags');
  assert.equal(answer.save.finding_id, 'find-q');
  assert.equal(answer.save.question, 'best payroll app');
  assert.equal(model([]).ideas.find(j => j.finding === 'plan-only').save.finding_id, 'plan-only');
});

test('damaged and older answers do not break the page', () => {
  assert.equal(T.model({saved: [{}], found: [{id: 'x', channel: 'answers', title: 'Old finding'}], plan: {sections: null}, audit: undefined, today: '2026-12-27'}).ideas[0].title, 'Old finding');
  assert.deepEqual(plain(T.model({saved: [], found: null, plan: null, audit: null, today: '2026-12-27'}).ideas), []);
});

test('no page opens the old list of next steps any more', () => {
  for (const file of fs.readdirSync(APP).filter(f => f.endsWith('.js'))) assert.doesNotMatch(read(file), /flows\.nextSteps|F\.nextSteps|Get recommendations|'next_steps', \{ project/, file);
});

/* ---------- the drawn page ---------- */
const cls = (page, name) => page.all().filter(n => String(n.attrs.class || '').split(' ').includes(name));
test('one purple button on the page, and the numbers open their own list', async () => {
  const page = await todoPage(engine([{id: 'a', title: 'Fix the menu'}], {found: [question]}));
  assert.deepEqual(cls(page, 'is-main').map(n => n.textContent), ['Open this to-do']);
  assert.deepEqual(cls(page, 'p-tile').map(n => n.attrs.href), ['open', 'ideas', 'done'].map(k => '#/p/shop/todo?show=' + k));
  assert.deepEqual(cls(page, 'p-tile-value').map(n => n.textContent), ['1', '1', '0']);
});

test('the next step shows the proof the service sends, with a link where there is one', async () => {
  const proof = [{kind: 'question', label: 'The question you lose', text: '“best payroll app” 0 of 10 answers recommend you.'}, {kind: 'page', label: 'The page AI quotes', text: 'news.example/list', url: 'https://news.example/list'}, {label: '', text: 'half'}];
  const page = await todoPage(engine([], {found: [question], focus: [{record_id: 'find-q', kind: 'opportunity', proof}]}));
  assert.match(page.text(), /Do this firstAnswer: best payroll app.*The question you lose“best payroll app” 0 of 10.*The page AI quotesnews\.example\/list/);
  assert.doesNotMatch(page.text(), /half/);
  assert.ok(page.all().some(n => n.attrs.href === 'https://news.example/list'));
  assert.ok(page.all().some(n => n.attrs.href === '#/p/shop/answers?question=q1'), 'the question itself is one step away');
});

test('an address with a to-do opens that row, also a finished one, and says so when it is gone', async () => {
  const saved = [{id: 'a', title: 'Fix the menu'}, {id: 'b', title: 'Old work', status: 'done'}], at = id => todoPage(engine(saved), {hash: '#/p/shop/home/todo?record=' + id});
  const open = async id => { const page = await at(id), row = page.row(id); return row.children.at(-1).hidden === false && row.attrs['data-selected-record'] === ''; };
  assert.equal(await open('a'), true);
  assert.equal(await open('b'), true);
  assert.equal((await at('b')).all().find(n => n.tag === 'details' && /^Done and dismissed/.test(n.textContent)).open, true);
  assert.match((await at('gone')).text(), /This to-do is no longer in this project\./);
});

test('?show opens one list, and a search without a match says so with a way back', async () => {
  const saved = [{id: 'a', title: 'Fix the menu', due_date: '2026-12-01'}, {id: 'b', title: 'Later'}];
  const late = await todoPage(engine(saved, {found: [question]}), {hash: '#/p/shop/home/todo?show=late'});
  assert.ok(late.row('a') && !late.row('b'));
  assert.doesNotMatch(late.text(), /Ideas from your checks/);
  const search = late.all().find(n => n.attrs.type === 'search');
  search.value = 'nothing like it'; await search.fire('input');
  assert.match(late.text(), /No to-do matches your search or filters\./);
  await late.button('Clear filters').fire('click');
  assert.ok(late.row('a') && late.row('b'));
});

test('one press adds an idea, and it cannot be pressed twice meanwhile', async () => {
  const page = await todoPage(engine([{id: 'a', title: 'Fix the menu'}], {found: [question]})), add = page.button('Add to your To-do');
  const pressed = add.fire('click');
  assert.equal(add.disabled, true);
  await pressed;
  assert.equal(page.calls.find(c => c[0] === 'action_save')[1].finding_id, 'find-q');
});

test('the to-dos stand in the order of Home: due first, then taken by somebody, then the newest', () => {
  const saved = [{id: 'old', updated_at: '2026-12-01T10:00:00Z'}, {id: 'hers', owner: 'Ann'}, {id: 'new', updated_at: '2026-12-20T10:00:00Z'}, {id: 'later', due_date: '2027-02-01'}, {id: 'soon', due_date: '2027-01-01'}].map(t => ({title: t.id, status: 'open', ...t}));
  const m = CB.todoPage.model({saved, found: [], plan: null, audit: null, today: '2026-12-21'});
  assert.deepEqual(plain(m.open.map(t => t.id)), ['soon', 'later', 'hers', 'new', 'old']);
});

test('a short list keeps its search and filters behind one line, and an address that asks for one list opens it', async () => {
  const fold = page => page.all().find(n => n.tag === 'details' && /^Search and filter/.test(n.textContent));
  const rows = n => engine(Array.from({length: n}, (_, i) => ({id: 'n' + i, title: 'Job ' + i})));
  const short = await todoPage(rows(3)), long = await todoPage(rows(11));
  const asked = await todoPage(rows(3), {hash: '#/p/shop/todo?show=open'});
  assert.ok(fold(short)); assert.ok(!fold(short).open); assert.equal(fold(asked).open, true); assert.equal(fold(long), undefined);
});

test('the list keeps ten rows in view and says how many there are', async () => {
  const page = await todoPage(engine(Array.from({length: 23}, (_, i) => ({id: 'n' + i, title: 'Job ' + i}))));
  assert.ok(page.row('n9') && !page.row('n10'));
  await page.button('Show all 23').fire('click');
  assert.ok(page.row('n22'));
});

test('a card of a project whose to-dos could not be read shows no number', () => {
  const window = {CB: {h: () => ({}), s: () => ({})}};
  vm.runInNewContext(read('journey.js'), {window});
  const say = open => plain((({open, next}) => ({open, next}))(window.CB.journey.summary({rounds: 2, last_site_check: '2026-12-01', open_todos: open})));
  assert.deepEqual(say(null), {open: null, next: 'Open the project to see your to-dos'});
  assert.deepEqual(say(0), {open: 0, next: 'On track'});
  assert.deepEqual(say(3), {open: 3, next: '3 open to-dos to work on'});
});

test('when only the proof cannot be read, the list stays, the page says so and asks again', async () => {
  const answers = engine([{id: 'a', title: 'Fix the menu'}]), watched = [];
  const page = await todoPage((op, data) => { if (op === 'project_focus') throw Error('down'); return answers(op, data); }, {watched});
  assert.ok(page.row('a'));
  assert.match(page.text(), /The proof behind your next step could not be loaded just now\./);
  assert.equal(watched.length, 1, 'the page repairs itself');
});

test('what a page check saw is said on the row, and a row somebody opened stays open after a change', async () => {
  const saved = [{id: 'a', title: 'Fix the menu', page_url: 'https://shop.example/menu', after_title: 'Menu', status: 'approved', recheck: {status: 'mismatch', checked_at: '2026-12-26'}},
    {id: 'b', title: 'Hours', page_url: 'https://shop.example/hours', after_title: 'Hours', status: 'approved', recheck: {status: 'unavailable'}}];
  const page = await todoPage(engine(saved));
  assert.match(page.row('a').textContent, /Not on the page yet/);
  assert.match(page.row('b').textContent, /The page could not be read/);
  assert.doesNotMatch(page.text(), /mismatch|unavailable/);
  const toggle = () => all(page.row('a')).find(n => n.attrs['aria-expanded']);
  await toggle().fire('click');
  assert.equal(toggle().attrs['aria-expanded'], 'true');
  // The check runs again and sees the new wording: the to-do is finished work now, and its row is still open in front of the person.
  saved[0].recheck = {status: 'verified', checked_at: '2026-12-27'};
  const search = page.all().find(n => n.attrs.type === 'search');
  await page.refresh();
  assert.ok(search);
  assert.match(page.row('a').textContent, /Seen on the page/);
  assert.equal(toggle().attrs['aria-expanded'], 'true');
  assert.equal(page.all().find(n => n.tag === 'details' && /^Done and dismissed/.test(n.textContent)).open, true);
  assert.equal(page.row('a').attrs['data-selected-record'], undefined);
});

test('both samples: every next step has its proof, and the plan and the findings name a job the same way', () => {
  const window = {CB: {num: n => Number(n).toLocaleString('en-US'), safeUrl: u => u || ''}};
  window.window = window;
  const box = vm.createContext({window, URL, URLSearchParams, console, location: {search: '?demo=1', hash: ''}});
  for (const file of ['days.js', 'demo.js', 'nav-map.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'sample-plan.js', 'sample-work.js']) vm.runInContext(read(file), box, {filename: file});
  for (const project of ['acme-payroll', 'northwind-cafe']) {
    const ask = (op, data = {}) => plain(window.CB.demoWork(project, op, data));
    const steps = ask('project_focus', {limit: 20}).items, found = ask('opportunities_list').opportunities;
    const bare = steps.filter(s => !(s.proof || []).length).map(s => s.title);
    // A problem of the whole site has no page to show, and a to-do somebody wrote without a reason has none either.
    assert.deepEqual(bare.filter(title => !/Business Profile|no terms page/.test(title)), [], project + ': a step without proof');
    for (const line of steps.flatMap(s => s.proof || [])) assert.ok(line.label && line.text && !/undefined|null|NaN/.test(line.label + line.text), JSON.stringify(line));
    for (const item of ask('seo_plan').sections.flatMap(s => s.items).filter(p => p.finding_id)) {
      const twin = found.find(o => o.id === item.finding_id);
      if (twin && twin.job) assert.equal(item.title, twin.job, project);
    }
  }
});

test('the full words of a check stand once in the details, under a label that fits', async () => {
  const saved = [{id: 'a', title: 'Fix titles', finding_id: 'audit/unique-title-tags', evidence: '22 pages. https://shop.example/a Stoves'}];
  const page = await todoPage(engine(saved, {focus: [{record_id: 'a', kind: 'action', proof: [{kind: 'seen', label: 'What was seen', text: '22 pages. Stoves'}]}]}));
  assert.equal(page.row('a').textContent.split('What was seen').length, 2);
  assert.match(page.row('a').textContent, /22 pages\. https:\/\/shop\.example\/a Stoves/);
});
