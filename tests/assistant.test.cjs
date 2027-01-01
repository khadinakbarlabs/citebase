'use strict';
// Work with an AI assistant (site/app/assistant.js): who did it, the line that asks a person to check what an assistant
// set up, the part that hands a new project over, the ways in on the sign-in page and who started a check in Activity.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {h, clear, all, byText, byLabel, settle} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
const read = file => fs.readFileSync(path.join(APP, file), 'utf8');
const CLAUDE = {kind: 'assistant', name: 'Claude'}, UNNAMED = {kind: 'assistant', name: null};
const plain = value => JSON.parse(JSON.stringify(value));
const cls = (root, name) => all(root).filter(n => n.tag !== '#text' && n.classList.contains(name));

// The real names, steps and first question of the Connect page; a stand-in for windows, toasts and saving.
function page(over = {}) {
  const seen = {dialogs: [], toasts: [], work: [], refreshed: 0};
  const CB = {h, clear, hasProjectWork: true, demo: false,
    icon: name => h('svg', {'data-icon': name}), logoTile: id => h('span', {class: 'lt sm', 'data-logo': id}),
    toast: text => seen.toasts.push(text), refresh: () => { seen.refreshed++; },
    plainMessage: raw => 'No connection to Citebase. Check your internet connection, then try again.',
    flows: {setupAddress: 'https://citebase.dev/mcp',
      dialog: (title, body, buttons) => { seen.dialogs.push({title, body, buttons}); return {close() {}, el: h('dialog', {})}; },
      copyBox: (text, label) => h('div', {class: 'copybox'}, h('code', {text}), h('button', {type: 'button', text: label}))},
    copyForAI: {copy: (text, title, btn) => { seen.copied = {text, title}; return Promise.resolve(true); }},
    work: (project, operation, data) => { seen.work.push([project, operation, data]); return over.work ? over.work() : Promise.resolve({ok: true}); },
    ...over.CB};
  const window = {CB};
  const document = {getElementById: () => null, querySelector: () => null, addEventListener() {}, ...over.document};
  const context = vm.createContext({window, document, setTimeout, clearTimeout, URLSearchParams, location: {hash: '', search: ''}});
  for (const file of ['days.js', 'nav-map.js', 'settings-models.js', 'guide.js', 'assistant.js']) vm.runInContext(read(file), context, {filename: file});
  return {A: CB.assistant, CB, seen, window};
}

test('an assistant is called by the name its app gave, or by plain words', () => {
  const {A} = page();
  assert.equal(A.who(CLAUDE), 'Claude');
  assert.equal(A.who(UNNAMED), 'Your AI assistant');
  assert.equal(A.who({kind: 'dashboard'}), '');
  assert.equal(A.who({kind: 'schedule'}), '');
  assert.equal(A.who(null), '');
});

test('the line that asks for a check names who set the project up and when', () => {
  const {A} = page();
  assert.equal(A.reviewText({by: CLAUDE, at: '2026-12-28'}), 'Claude set this up on Dec 28, 2026. Check what it found.');
  assert.equal(A.reviewText({by: UNNAMED, at: '2026-12-28'}), 'Your AI assistant set this up on Dec 28, 2026. Check what it found.');
  for (const none of [null, undefined, {}, {by: {kind: 'dashboard'}, at: '2026-12-28'}, {by: CLAUDE}]) assert.equal(A.reviewText(none), '');
});

test('one truthful line says whether an assistant worked on the project, from the saved records only', () => {
  const {A} = page();
  const never = {by: {kind: 'dashboard'}, snapshots: [{saved_on: '2026-12-02', by: {kind: 'schedule'}}], audits: [{date: '2026-12-01', by: {kind: 'dashboard'}}]};
  assert.equal(A.workedLine(never), 'No AI assistant has worked on this project yet.');
  assert.equal(A.workedLine({}), 'No AI assistant has worked on this project yet.', 'an older engine says nothing about who');
  assert.equal(A.workedLine(null), 'No AI assistant has worked on this project yet.');
  const worked = {by: CLAUDE, snapshots: [{saved_on: '2026-12-02', by: CLAUDE}, {saved_on: '2026-12-20', by: {kind: 'schedule'}}],
    audits: [{date: '2026-12-01', by: CLAUDE}], latest_audit: {date: '2026-12-09', by: UNNAMED}, experiments: [{date: '2026-12-05', by: CLAUDE}, {date: '2026-12-30'}]};
  assert.equal(A.workedLine(worked), 'Your AI assistant last worked on it on Dec 9, 2026.', 'the newest record of an assistant, not of a schedule');
  assert.equal(A.workedLine({review: {by: CLAUDE, at: '2026-12-28'}}), 'Claude last worked on it on Dec 28, 2026.');
  assert.equal(A.workedLine({by: CLAUDE}), 'Claude set up this project.', 'no day is known, so none is said');
});

test('a project with a note shows one quiet line with two ways on; without a note there is no line', () => {
  const {A} = page();
  for (const none of [null, undefined, {by: {kind: 'dashboard'}, at: '2026-12-28'}]) assert.equal(A.reviewLine('acme', none), null);
  const line = A.reviewLine('acme', {by: CLAUDE, at: '2026-12-28'});
  assert.ok(byText(line, 'Claude set this up on Dec 28, 2026. Check what it found.'));
  const check = byText(line, 'Check it');
  assert.equal(check.tag, 'a');
  assert.equal(check.attrs.href, '#/p/acme/settings', 'the place where what you sell, competitors and questions are corrected');
  assert.equal(byText(line, 'Looks right').tag, 'button');
  assert.equal(all(line).filter(n => n.tag === 'button' || n.tag === 'a').length, 2, 'nothing else to press');
  assert.equal(all(line).filter(n => /is-main/.test(n.attrs.class || '')).length, 0, 'no second main button on the page');
});

test('on a phone the line is short: the day and "Check what it found" stay for a screen reader, the eye gets the two ways on', () => {
  const {A} = page();
  const words = cls(A.reviewLine('acme', {by: CLAUDE, at: '2026-12-28'}), 'as-note-text')[0], more = cls(words, 'as-note-more');
  assert.equal(words.textContent, 'Claude set this up on Dec 28, 2026. Check what it found.', 'one sentence, whole, on every screen');
  assert.equal(more.length, 1);
  assert.equal(more[0].textContent, ' on Dec 28, 2026. Check what it found');
  assert.equal(words.textContent.replace(more[0].textContent, ''), 'Claude set this up.', 'what a phone shows is still a true sentence');
  const looks = read('parts.css'), places = read('page-assistant.css');
  assert.match(looks, /@media \(max-width: 700px\) \{[^@]*\.as-note:not\(\.is-card\) \.as-note-more \{[^}]*clip-path: inset\(50%\)/, 'out of sight on a phone, never display: none');
  assert.doesNotMatch(looks + places, /\.as-note-more[^{]*\{[^}]*display:\s*none/);
  assert.match(places, /\.as-head\[hidden\] \{ display: none; \}/);
});

test('"Looks right" saves review_done, says that it saves, and then the line goes', async () => {
  let answer;
  const {A, seen} = page({work: () => new Promise(resolve => { answer = resolve; })});
  const heading = h('h1', {}, 'Acme'), steps = [];
  heading.focus = () => steps.push(host.children.length ? 'focus while the line stands' : 'focus after the line went');
  const host = h('div', {}), line = host.appendChild(A.reviewLine('acme', {by: CLAUDE, at: '2026-12-28'}, {done: () => { seen.done = true; }, focus: heading}));
  const ok = byText(line, 'Looks right');
  ok.fire('click');
  await settle();
  assert.deepEqual(plain(seen.work), [['acme', 'review_done', {}]]);
  assert.equal(ok.textContent, 'Saving…');
  assert.equal(ok.disabled, true);
  assert.equal(line.attrs['aria-busy'], 'true');
  await ok.fire('click');
  assert.equal(seen.work.length, 1, 'a second press sends nothing');
  answer({ok: true});
  await settle();
  assert.equal(host.children.length, 0, 'the line is gone');
  assert.equal(seen.refreshed, 1, 'the pages read the project again');
  assert.equal(seen.done, true);
  assert.deepEqual(steps, ['focus while the line stands'], 'the keyboard goes to the heading before its button is taken away');
  assert.equal(heading.attrs.tabindex, '-1', 'a heading takes the keyboard only when it is sent there');
  assert.deepEqual(seen.toasts, ['Saved'], 'said in the polite corner, for a screen reader too');
});

test('without a place named, the keyboard goes to the heading of the page; a link or button is left as it is', async () => {
  const title = h('h1', {}, 'Your projects'), link = h('a', {href: '#/p/acme/home'}, 'Acme');
  let focused = 0;
  title.focus = link.focus = () => { focused++; };
  const {A} = page({document: {querySelector: query => query === '#main h1' ? title : null}});
  await byText(h('div', {}).appendChild(A.reviewLine('acme', {by: CLAUDE, at: '2026-12-28'})), 'Looks right').fire('click');
  await settle();
  assert.equal(title.attrs.tabindex, '-1');
  await byText(h('div', {}).appendChild(A.reviewLine('acme', {by: CLAUDE, at: '2026-12-28'}, {focus: link})), 'Looks right').fire('click');
  await settle();
  assert.equal(link.attrs.tabindex, undefined, 'a link takes the keyboard by itself');
  assert.equal(focused, 2);
});

test('a save that fails says so in plain words and offers Try again', async () => {
  let fail = true;
  const {A, seen} = page({work: () => fail ? Promise.reject(new Error('Failed to fetch')) : Promise.resolve({ok: true})});
  const host = h('div', {}), line = host.appendChild(A.reviewLine('acme', {by: UNNAMED, at: '2026-12-28'}));
  await byText(line, 'Looks right').fire('click');
  await settle();
  const said = cls(line, 'as-note-err')[0];
  assert.equal(said.hidden, false);
  assert.equal(said.attrs.role, 'alert');
  assert.equal(said.textContent, 'That did not save. No connection to Citebase. Check your internet connection, then try again.');
  assert.doesNotMatch(said.textContent, /fetch/i);
  const again = byText(line, 'Try again');
  assert.equal(again.disabled, false);
  assert.equal(line.attrs['aria-busy'], undefined);
  assert.equal(host.children.length, 1, 'the line stays');
  fail = false;
  await again.fire('click');
  await settle();
  assert.equal(seen.work.length, 2);
  assert.equal(host.children.length, 0);
});

test('in the sample the note goes without a save', async () => {
  const cleared = [];
  const {A, seen, window} = page({CB: {demo: true}});
  window.CB_DEMO = {reviewDone: project => { cleared.push(project); }};
  const host = h('div', {}), line = host.appendChild(A.reviewLine('acme-payroll', {by: CLAUDE, at: '2026-12-28'}));
  await byText(line, 'Looks right').fire('click');
  await settle();
  assert.deepEqual(cleared, ['acme-payroll']);
  assert.equal(seen.work.length, 0);
  assert.equal(host.children.length, 0);
});

test('after setup the project can be handed to an assistant: one Copy with a question that names it, a link, one true line', async () => {
  const {A, seen, CB} = page();
  assert.equal(A.handoff('desk', {}), null, 'only for the project that was just saved');
  A.saved('desk');
  assert.equal(A.handoff('other', {}), null);
  const part = A.handoff('desk', {by: {kind: 'dashboard'}});
  assert.ok(byText(part, 'Hand it to your assistant'));
  assert.ok(byText(part, 'No AI assistant has worked on this project yet.'));
  const copies = all(part).filter(n => n.tag === 'button' && /^Copy/.test(n.textContent));
  assert.equal(copies.length, 1, 'one Copy button');
  await copies[0].fire('click');
  assert.equal(seen.copied.text, CB.guide.firstQuestion('desk'));
  assert.match(seen.copied.text, /^Open Citebase project desk in my Apify account\./);
  assert.ok(byText(part, seen.copied.text), 'the question is in sight, so nobody copies blind');
  const link = byText(part, 'Connect an AI assistant');
  assert.equal(link.tag, 'a');
  assert.equal(link.attrs.href, CB.guide.assistantRoute('desk'));
  assert.equal(all(part).filter(n => /is-main/.test(n.attrs.class || '')).length, 0, 'it adds no main button');
  // It can be put away, and then it stays away.
  const host = h('div', {}, part);
  await byLabel(part, 'Hide “Hand it to your assistant”').fire('click');
  assert.equal(host.children.length, 0);
  assert.equal(A.handoff('desk', {}), null);
});

test('the Connect page and the hand-over use one first question', () => {
  const {CB} = page();
  assert.match(read('guide.js'), /F\.copyBox\(firstQuestion\(slug\),'Copy first question'\)/);
  assert.match(CB.guide.firstQuestion(''), /^List my saved Citebase projects in this Apify account\./);
});

test('the sign-in page offers the first three assistants and then the rest, each with a quiet Connect', async () => {
  const {A, seen} = page();
  const part = A.signInWays();
  assert.equal(part.tag, 'section');
  const title = byText(part, 'Or use it in your AI assistant');
  assert.equal(title.tag, 'h2');
  assert.equal(part.attrs['aria-labelledby'], title.attrs.id);
  const rows = cls(part, 'as-row');
  assert.deepEqual(rows.map(r => cls(r, 'as-row-name')[0].textContent), ['ChatGPT', 'Claude', 'Claude Code', 'More assistants']);
  const buttons = rows.map(r => all(r).find(n => n.tag === 'button'));
  assert.deepEqual(buttons.map(b => b.textContent), ['Connect', 'Connect', 'Connect', 'Connect']);
  assert.deepEqual(buttons.map(b => b.attrs['aria-label']), ['Connect ChatGPT', 'Connect Claude', 'Connect Claude Code', 'Connect another AI assistant']);
  assert.equal(all(part).filter(n => /is-main|(?:^| )btn(?: |$)/.test(n.attrs.class || '')).length, 0, 'the only main button of the page is Sign in with Apify');

  // One assistant: its own steps of the Connect page, the address to paste and the guide. No sign-in is needed to read them.
  await buttons[1].fire('click');
  const one = seen.dialogs[0];
  assert.equal(one.title, 'Connect Claude');
  assert.equal(all(one.body).filter(n => n.tag === 'select').length, 0);
  assert.equal(all(one.body).filter(n => n.tag === 'li').length, 4);
  assert.ok(byText(one.body, 'https://citebase.dev/mcp'));
  assert.ok(all(one.body).some(n => n.tag === 'a' && /^https:\/\/support\.claude\.com\//.test(n.attrs.href) && n.attrs.rel === 'noopener noreferrer'));

  // The rest: a choice with a name, and the steps follow it.
  await buttons[3].fire('click');
  const more = seen.dialogs[1], pick = all(more.body).find(n => n.tag === 'select');
  assert.equal(more.title, 'Connect an AI assistant');
  assert.equal(pick.attrs['aria-label'], 'Your assistant');
  assert.deepEqual(pick.children.map(o => o.textContent), ['Cursor', 'Codex', 'Gemini CLI', 'VS Code', 'Windsurf', 'Hermes', 'Other']);
  assert.ok(byText(more.body, 'Open Cursor settings and find Tools & MCP.'));
  pick.value = 'Codex';
  await pick.fire('change');
  assert.ok(byText(more.body, 'codex mcp add citebase --url "https://citebase.dev/mcp"'));
  assert.equal(byText(more.body, 'Open Cursor settings and find Tools & MCP.'), undefined);
});

test('Activity says who started a check, as far as the record of the run says', () => {
  const {A} = page();
  const projects = [{project: 'acme', by: CLAUDE, imported_dataset_ids: ['d1'], attributed_runs: {parent1: 'managed'}},
    {project: 'desk', by: {kind: 'dashboard'}, imported_dataset_ids: ['d2'], attributed_runs: {}}];
  const who = run => plain(A.starter(run, projects));
  assert.deepEqual(who({meta: {origin: 'SCHEDULER'}}), {group: 'auto', label: 'Automatic check'});
  assert.deepEqual(who({meta: {origin: 'ACTOR', actorRunId: 'parent1'}}), {group: 'auto', label: 'Automatic check'}, 'started by an automatic check');
  // A script, a command line or an assistant that uses the account's key looks the same as the dashboard in the record.
  for (const origin of ['API', 'WEB', 'CLI', 'DEVELOPMENT', 'TEST'])
    assert.deepEqual(who({meta: {origin}}), {group: 'account', label: 'Your account'}, origin + ' does not prove that the person pressed it');
  assert.deepEqual(who({meta: {origin: 'MCP'}}), {group: 'assistant', label: 'Your AI assistant'});
  // Claude set the project up; who started this later run is in no record, so no name is said.
  assert.deepEqual(who({meta: {origin: 'MCP'}, defaultDatasetId: 'd1'}), {group: 'assistant', label: 'Your AI assistant'}, 'never the name of whoever made the project');
  assert.deepEqual(who({meta: {origin: 'MCP'}, defaultDatasetId: 'd2'}), {group: 'assistant', label: 'Your AI assistant'});
  assert.doesNotMatch(read('assistant.js'), /label: 'You'|imported_dataset_ids/, 'no "You" without proof, and no name taken from the project');
  for (const unknown of [{}, {meta: {}}, {meta: {origin: 'ACTOR'}}, {meta: {origin: 'ACTOR', actorRunId: 'stranger'}}, null])
    assert.deepEqual(who(unknown), {group: '', label: ''}, 'nothing is claimed that the record does not say');
});

test('four chips filter Activity by who started the check', async () => {
  const {A} = page();
  const picked = [], chips = A.chips(group => picked.push(group));
  assert.equal(chips.attrs.role, 'group');
  assert.equal(chips.attrs['aria-label'], 'Show checks started by');
  const buttons = all(chips).filter(n => n.tag === 'button');
  assert.deepEqual(buttons.map(b => b.textContent), ['All', 'Your account', 'AI assistant', 'Automatic']);
  assert.deepEqual(buttons.map(b => b.attrs['aria-pressed']), ['true', 'false', 'false', 'false']);
  await buttons[2].fire('click');
  assert.deepEqual(picked, ['assistant']);
  assert.deepEqual(buttons.map(b => b.attrs['aria-pressed']), ['false', 'false', 'true', 'false']);
  const runs = [{id: 1, meta: {origin: 'API'}}, {id: 2, meta: {origin: 'MCP'}}, {id: 3, meta: {origin: 'SCHEDULER'}}, {id: 4}];
  assert.deepEqual(plain(A.startedBy(runs, [], 'assistant')).map(r => r.id), [2]);
  assert.deepEqual(plain(A.startedBy(runs, [], 'account')).map(r => r.id), [1]);
  assert.deepEqual(plain(A.startedBy(runs, [], 'auto')).map(r => r.id), [3]);
  assert.deepEqual(plain(A.startedBy(runs, [], '')).map(r => r.id), [1, 2, 3, 4], 'All keeps the checks nobody is named for');
});

test('one line on top of Activity links to the projects that wait for a check', () => {
  const {A} = page();
  assert.equal(A.waitingLine([{project: 'desk', review: null}, {project: 'old'}]), null);
  assert.equal(A.waitingLine([]), null);
  const row = (project, brand) => ({project, brand, review: {by: CLAUDE, at: '2026-12-28'}});
  const one = A.waitingLine([row('acme', 'Acme Payroll'), {project: 'desk', review: null}]);
  assert.equal(one.textContent, 'Set up by an AI assistant and waiting for your check: Acme Payroll');
  const link = all(one).find(n => n.tag === 'a');
  assert.equal(link.attrs.href, '#/p/acme/home');
  const many = A.waitingLine([row('a', 'A'), row('b', 'B'), {project: 'c', label: 'Cee', brand: 'C', review: {by: UNNAMED, at: '2026-12-28'}}, row('d', 'D'), row('e', 'E')]);
  assert.equal(many.textContent, 'Set up by an AI assistant and waiting for your check: A, B, Cee and 2 more');
  assert.deepEqual(all(many).filter(n => n.tag === 'a').map(a => a.attrs.href), ['#/p/a/home', '#/p/b/home', '#/p/c/home', '#/']);
});

test('the words say AI assistant, and no price', () => {
  for (const file of ['assistant.js', 'copy-for-ai.js']) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\bagents?\b|\bMCP\b(?!')|innerHTML|console\./, file);
  }
});

/* ---------- where the parts stand: sign-in, the project header, the project card, Activity, setup, the sample ---------- */
const styled = (...args) => { const el = h(...args); el.style = {setProperty() {}}; return el; };

test('the sign-in page: one sentence, one main button, the assistants, then the example', () => {
  const app = read('app.js'), view = app.slice(app.indexOf('function signedOut('), app.indexOf('function signinExample('));
  assert.doesNotMatch(view, /signin-points|signin-tick|signin-twin/, 'the three ticked lines and the second big door are gone');
  assert.equal((view.match(/class: 'lead'/g) || []).length, 1);
  const lead = /class: 'lead', text: '([^']+)'/.exec(view)[1];
  assert.equal(lead.split(/[.!?](?:\s|$)/).filter(Boolean).length, 1, 'one sentence: ' + lead);
  assert.match(view, /class: 'btn big apify'[\s\S]*'Sign in with Apify'/);
  assert.match(view, /h\('a', \{ class: 'btn big ghost', href: '\.\/\?demo=1', text: 'Try sample data' \}\)/, 'quiet, and still a link to the sample');
  assert.match(view, /What does signing in allow\?/);
  assert.match(view, /CB\.assistant\.signInWays\(\), signinExample\(\)\)\);/, 'the example comes after the two ways in');
  assert.equal((view.match(/class: 'btn(?: big)?(?: apify)?'/g) || []).length, 1, 'one main button');
});

test('the project header shows the line and the hand-over above the pages, and offers Copy for AI in its tools', () => {
  const app = read('app.js');
  assert.match(app, /var withAssistant = main\.appendChild\(h\('div', \{ class: 'as-head' \}, CB\.assistant\.reviewLine\(slug, d\.review\), CB\.assistant\.handoff\(slug, d\)\)\);\s*main\.appendChild\(h\('div', \{ class: 'project-layout' \}/);
  // Only on Home and on the page that "Check it" opens (Settings opens its `home` section, Project setup). Every other page stays as it was.
  const frame = app.slice(app.indexOf('function sectionFrame('), app.indexOf('function askSide('));
  assert.match(frame, /shell\.withAssistant\.hidden = !\(tab === 'home' \|\| tab === page\.home\);/);
  assert.match(read('nav-map.js'), /key: 'settings',[^}]*home: projectWork \? 'setup' : 'connections'/);
  assert.match(app, /action\('Copy for AI', function \(\) \{ if \(mountedProject && mountedProject\.slug === slug\) CB\.copyForAI\.run\(mountedProject\); \}\);/);
  assert.match(read('setup-flow.js'), /if \(CB\.assistant && !how\.existing\) CB\.assistant\.saved\(project\);\s*done\(project,/, 'only a project that setup just made is handed over');
  const html = read('index.html');
  for (const line of ['<link rel="stylesheet" href="page-assistant.css">', '<script src="assistant.js"></script>', '<script src="copy-for-ai.js"></script>'])
    assert.ok(html.includes(line), line);
  assert.ok(html.indexOf('<script src="assistant.js">') < html.indexOf('<script src="app.js">'));
});

test('a project card carries the same line, over the link that covers the card', async () => {
  const {A, CB} = page();
  CB.h = styled; CB.s = () => h('i', {}); CB.host = url => url; CB.pagesRead = n => n + ' pages';
  vm.runInNewContext(read('journey.js'), {window: {CB}});
  const url = (slug, tab) => '#/p/' + slug + '/' + tab;
  const cards = CB.journey.cards([{project: 'acme', brand: 'Acme', rounds: 1, review: {by: CLAUDE, at: '2026-12-28'}}, {project: 'desk', brand: 'Desk', review: null}, {project: 'old', brand: 'Old'}], url);
  const [acme, desk, old] = cards.children;
  const line = cls(acme, 'as-note')[0];
  assert.ok(line.classList.contains('is-card'));
  assert.equal(acme.children[acme.children.length - 1], line, 'the last line of the card');
  assert.ok(byText(line, 'Claude set this up on Dec 28, 2026. Check what it found.'));
  assert.equal(byText(line, 'Check it').attrs.href, '#/p/acme/settings');
  let kept = 0;
  acme.children[0].focus = () => { kept++; };
  await byText(line, 'Looks right').fire('click');
  await settle();
  assert.equal(acme.children[0].attrs.class, 'pc-link');
  assert.equal(kept, 1, 'the keyboard stays on the card, on its link');
  assert.equal(cls(desk, 'as-note').length, 0, 'checked already');
  assert.equal(cls(old, 'as-note').length, 0, 'an older engine says nothing about it');
  assert.equal(typeof A.reviewLine, 'function');
});

// Activity as pages.js draws it, with a stand-in for the list of runs and for the table.
async function activity(runs, projects) {
  const {CB} = page();
  const table = {};
  Object.assign(CB, {flows: {}, short: d => d, days: {last: () => [], local: () => ''}, journey: {emptyState: o => h('p', {text: o.title})},
    retry: {load: (box, o) => o.ask().then(o.draw)},
    apify: async (method, url) => url.startsWith('actor-runs?') ? {items: runs} : {username: 'khadinakbar', name: 'ai-search-brand-monitor', title: 'AI Search Brand Monitor'},
    table: (cols, rows, opts) => {
      const draw = list => h('div', {class: 'scroll'}, list.length ? list.map(r => h('div', {class: 'row', 'data-id': r.id}, cols.map(c => h('span', {class: 'cell'}, c.render(r))))) : h('p', {text: opts.empty}));
      const box = h('div', {}, draw(rows));
      box.redraw = list => { table.rows = list; clear(box).appendChild(draw(list)); };
      return box;
    }});
  vm.runInNewContext(read('pages.js'), {window: {CB, __CB: {dataTools: ['ai-search-brand-monitor', 'citebase']}}});
  const main = h('main', {});
  CB.pages.activity(main, projects);
  await settle();
  return {main, table};
}
const RUNS = [{id: 'mine', actId: 'bm', status: 'SUCCEEDED', startedAt: '2026-12-30T09:00:00Z', finishedAt: '2026-12-30T09:05:00Z', meta: {origin: 'API'}},
  {id: 'hers', actId: 'bm', status: 'SUCCEEDED', startedAt: '2026-12-29T09:00:00Z', finishedAt: '2026-12-29T09:05:00Z', defaultDatasetId: 'd1', meta: {origin: 'MCP'}},
  {id: 'auto', actId: 'bm', status: 'SUCCEEDED', startedAt: '2026-12-28T09:00:00Z', finishedAt: '2026-12-28T09:05:00Z', meta: {origin: 'ACTOR', actorRunId: 'parent1'}},
  {id: 'unknown', actId: 'bm', status: 'SUCCEEDED', startedAt: '2026-12-27T09:00:00Z', finishedAt: '2026-12-27T09:05:00Z'}];
const ROWS = [{project: 'acme', brand: 'Acme Payroll', by: CLAUDE, review: {by: CLAUDE, at: '2026-12-28'}, imported_dataset_ids: ['d1'], attributed_runs: {parent1: 'managed'}}];

test('Activity names who started each check, filters by it, and says on top which projects wait', async () => {
  const {main, table} = await activity(RUNS, ROWS);
  const said = id => { const row = all(main).find(n => n.attrs['data-id'] === id), by = row && cls(row, 'as-by')[0]; return by ? by.textContent : ''; };
  assert.deepEqual(['mine', 'hers', 'auto', 'unknown'].map(said), ['Your account', 'Your AI assistant', 'Automatic check', '']);
  const top = cls(main, 'as-wait')[0];
  assert.equal(top.textContent, 'Set up by an AI assistant and waiting for your check: Acme Payroll');
  assert.ok(main.children.indexOf(top) < main.children.length - 1 && main.children.indexOf(top) > 0, 'under the title, above the checks');
  const chip = name => all(main).find(n => n.tag === 'button' && n.classList.contains('chip-btn') && n.textContent === name);
  await chip('AI assistant').fire('click');
  assert.deepEqual(table.rows.map(r => r.id), ['hers']);
  await chip('Automatic').fire('click');
  assert.deepEqual(table.rows.map(r => r.id), ['auto']);
  await chip('Your account').fire('click');
  assert.deepEqual(table.rows.map(r => r.id), ['mine']);
  await chip('All').fire('click');
  assert.equal(table.rows.length, 4);
});

test('Activity of an account where no assistant worked has no line on top, and an empty filter says so', async () => {
  const {main, table} = await activity([RUNS[0]], [{project: 'desk', brand: 'Desk'}]);
  assert.equal(cls(main, 'as-wait').length, 0);
  await all(main).find(n => n.tag === 'button' && n.textContent === 'Automatic').fire('click');
  assert.deepEqual(table.rows, []);
  assert.ok(byText(main, 'No checks were started this way.'));
});

test('the sample: an assistant set up one project, a person the other, and the note can be put away', () => {
  const sample = vm.createContext({});
  sample.window = sample;
  vm.runInContext(read('demo.js'), sample, {filename: 'demo.js'});
  const call = (tool, args) => plain(sample.CB_DEMO.call(tool, args));
  const rows = call('get_history', {}).projects;
  assert.deepEqual(rows.map(r => [r.project, r.by.kind, !!r.review]), [['acme-payroll', 'assistant', true], ['northwind-cafe', 'dashboard', false]], 'one project waits for a check');
  for (const row of rows) assert.match(row.dashboard_url, new RegExp('^https://citebase\\.dev/app/\\?demo=1#/p/' + row.project + '/home$'));
  const acme = call('get_history', {project: 'acme-payroll'}), cafe = call('get_history', {project: 'northwind-cafe'});
  assert.deepEqual(acme.review.by, {kind: 'assistant', name: 'Claude'});
  assert.equal(acme.review.at, acme.audits[0].date, 'the day follows the other sample days');
  assert.deepEqual(acme.snapshots.map(s => s.by.kind), ['assistant', 'schedule', 'schedule', 'schedule']);
  assert.equal(cafe.review, null);
  assert.ok([...cafe.snapshots, ...cafe.audits, ...cafe.experiments, cafe.latest_audit].every(r => ['dashboard', 'schedule'].includes(r.by.kind)));
  const {A} = page();
  assert.match(A.workedLine(acme), /^Claude last worked on it on \w{3} \d{1,2}, \d{4}\.$/);
  assert.equal(A.workedLine(cafe), 'No AI assistant has worked on this project yet.');
  const runs = plain(sample.CB_DEMO.apify('GET', 'actor-runs?desc=1')).items;
  assert.deepEqual(runs.slice(0, 4).map(r => A.starter(r, rows).label), ['Your account', 'Your AI assistant', 'Your account', 'Automatic check']);
  sample.CB_DEMO.reviewDone('acme-payroll');
  assert.equal(call('get_history', {project: 'acme-payroll'}).review, null);
  assert.equal(call('get_history', {}).projects[0].review, null);
});
