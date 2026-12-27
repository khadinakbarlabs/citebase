'use strict';
// A visits file or an access log is chosen on the page (site/app/file-upload.js): read here, checked by the engine without
// saving, shown to the person, and saved after a second press. Odd files get a clear sentence and never leave the page.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dom = require('./browser/_dom.cjs');
const {settle} = dom;

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const SCRIPTS = ['site/app/parts.js', 'site/app/file-upload.js'].map(read);
const plain = value => JSON.parse(JSON.stringify(value));
const LOG = agent => `203.0.113.7 - - [20/Dec/2026:10:00:00 +0000] "GET /pricing HTTP/1.1" 200 512 "-" "${agent}"`;
const CSV = 'Session source,Sessions\nchatgpt.com,12\ngoogle,90\n';
const VISITS = {ai_visits: 12, all_visits: 102, assistants: [{assistant: 'ChatGPT', visits: 12}], by_month: [],
  read_as: {note: '2 of 2 rows read.', first_rows: [{source: 'chatgpt.com', visits: 12, month: null}, {source: '=HYPERLINK("http://x")', visits: 90, month: '2026-11'}]}};
const BOTS = {lines_read: 3, period: {from: '2026-12-18', to: '2026-12-20'}, bots: [{bot: 'GPTBot', owner: 'OpenAI', kind: 'training', requests: 4, blocked: 4},
  {bot: 'OAI-SearchBot', owner: 'OpenAI', kind: 'answer', requests: 3, blocked: 0}], findings: []};
const SAVE = 'Save these visits', SAVE_LOG = 'Save these counts';

function open(kind, over = {}) {
  const calls = [], toasts = [], windows = [], told = {done: 0, refreshed: 0};
  let session = 1;
  const CB = {h: dom.h, clear: dom.clear, icon: () => dom.h('i'), sessionId: () => session, day: String, short: String, num: String, refresh: () => { told.refreshed++; },
    toast: text => toasts.push(text), plainMessage: String, plainText: String,
    tool: async (tool, args) => { calls.push(plain({tool, args})); return over.answer ? over.answer(args) : {ai_traffic: VISITS, ai_bot_visits: BOTS, warnings: []}; }};
  CB.flows = {dialog: (...a) => { const d = dom.standInWindow(...a); windows.push(d); return d; }, sampleOnly: () => !!over.demo};
  const context = {window: {CB}, TextDecoder, TextEncoder, Uint8Array};
  SCRIPTS.forEach(code => vm.runInNewContext(code, context));
  CB.fileUpload.open('acme-payroll', kind, () => { told.done++; });
  const win = windows[0], button = label => dom.all(win.body).find(n => n.tag === 'button' && n.textContent === label);
  return {CB, calls, toasts, win, windows, told, leave: () => { session = 2; }, text: () => win.body.textContent, has: label => !!button(label),
    press: label => { const b = button(label); assert.ok(b, `no button "${label}" in: ${win.body.textContent}`); return b.disabled ? null : b.fire('click'); },
    async choose(name, content) {
      const bytes = typeof content === 'string' ? new Uint8Array(Buffer.from(content)) : content;
      const input = dom.all(win.body).find(n => n.tag === 'input' && n.attrs.type === 'file');
      input.files = [{name, size: over.size || bytes.length, arrayBuffer: async () => {
        if (over.unreadable) throw new Error('NotReadableError');
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length); }}];
      input.fire('change'); await settle();
    }};
}

test('a visits file is checked first, shown, and saved only after a press', async () => {
  const page = open('traffic');
  assert.match(page.text(), /The file itself is not kept/);
  await page.choose('visits.csv', CSV);
  assert.deepEqual(page.calls, [{tool: 'save_results', args: {project: 'acme-payroll', traffic_csv: CSV, check_only: true}}]);
  assert.match(page.text(), /AI assistants sent 12 of the 102 visits in this file\./);
  assert.match(page.text(), /2 of 2 rows read\./);
  assert.equal(page.told.done, 0);
  await page.press(SAVE); await settle();
  assert.deepEqual(page.calls[1].args, {project: 'acme-payroll', traffic_csv: CSV});
  assert.equal(page.win.closed, true);
  assert.deepEqual(page.told, {done: 1, refreshed: 1});
});

test('an access log shows which bots came and how often they were refused', async () => {
  const page = open('bots');
  await page.choose('access.log', LOG('GPTBot/1.1') + '\n');
  assert.equal(page.calls[0].args.server_log, LOG('GPTBot/1.1') + '\n');
  assert.match(page.text(), /2 AI and search bots asked for your pages 7 times, from 2026-12-18 to 2026-12-20\./);
  assert.match(page.text(), /GPTBot.*4 requests, 4 refused/);
  await page.press(SAVE_LOG); await settle();
  assert.equal(page.calls.length, 2);
});

test('nothing found is said plainly, and is not an error', async () => {
  const none = open('bots', {answer: () => ({ai_bot_visits: {...BOTS, bots: []}, warnings: []})});
  await none.choose('access.log', LOG('Mozilla'));
  assert.match(none.text(), /No AI or search bots in this log\./);
  const visits = open('traffic', {answer: () => ({ai_traffic: {...VISITS, ai_visits: 0, assistants: []}, warnings: []})});
  await visits.choose('visits.csv', CSV);
  assert.match(visits.text(), /No visits from AI assistants in this file\./);
});

test('files that cannot be read stay on the page and get a clear sentence', async () => {
  const zip = new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]);
  const cases = [
    ['empty.csv', '', /This file is empty/], ['blank.csv', ' \n\n', /This file is empty/],
    ['visits.xlsx', zip, /This is an Excel file\. Save it as CSV/],
    ['old.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), /This is an Excel file\. Save it as CSV/],
    ['logs.zip', zip, /This file is packed\. Unpack it/], ['access.log.gz', new Uint8Array([0x1f, 0x8b, 8, 0]), /This file is packed\. Unpack it/],
    ['report.pdf', '%PDF-1.7 abc', /cannot read this kind of file/],
    ['photo.csv', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 0, 0]), /cannot read this kind of file/]];
  for (const [name, content, words] of cases) {
    const page = open('traffic');
    await page.choose(name, content);
    assert.match(page.text(), words, name);
    assert.equal(page.calls.length, 0, name + ' was sent');
    assert.ok(page.has('Choose another file'), name);
  }
  const gone = open('traffic', {unreadable: true});
  await gone.choose('visits.csv', CSV);
  assert.match(gone.text(), /could not open this file/);
});

test('a visits file that is too large is refused whole: a part of it would give wrong numbers', async () => {
  const huge = open('traffic', {size: 60 * 1024 * 1024}), long = open('traffic');
  await huge.choose('visits.csv', CSV);
  await long.choose('visits.csv', CSV + 'google,1\n'.repeat(170000));
  for (const page of [huge, long]) {
    assert.match(page.text(), /This file is too large\. Export one line for each month/);
    assert.equal(page.calls.length, 0);
  }
});

test('of a large log only the bot lines go, and when those are too many the last ones', async () => {
  const quiet = open('bots'), people = (LOG('Mozilla/5.0 Safari') + '\n').repeat(20000);
  await quiet.choose('access.log', LOG('GPTBot/1.1') + '\n' + people);
  assert.equal(quiet.calls[0].args.server_log, LOG('GPTBot/1.1'));
  assert.doesNotMatch(quiet.text(), /last part/);
  const busy = open('bots');
  await busy.choose('access.log', (LOG('GPTBot/1.1') + '\n').repeat(20000) + LOG('ClaudeBot/1.0'));
  const sent = busy.calls[0].args.server_log;
  assert.ok(Buffer.byteLength(JSON.stringify(sent)) < 1.95 * 1024 * 1024 && sent.length <= 1500000);
  assert.match(sent, /ClaudeBot\/1\.0"$/);
  assert.match(busy.text(), /only its last part was counted/);
  const nobody = open('bots');
  await nobody.choose('access.log', people);
  assert.ok(nobody.calls[0].args.server_log.length > 1000);
});

test('every bot the engine counts survives the shortening of a large log', () => {
  const names = [...read('connector/signals.py').match(/AI_BOTS = \[([\s\S]*?)\n\]/)[1].matchAll(/\("([^"]+)", "/g)].map(m => m[1]);
  assert.ok(names.length > 20);
  const {CB} = open('bots');
  for (const name of names) assert.ok(CB.fileUpload.isBotLine(LOG(name)), name);
});

test('the limits are the ones of the engine', () => {
  const {CB} = open('bots');
  assert.match(read('connector/signals.py'), new RegExp('MAX_LOG_CHARS = ' + String(CB.fileUpload.MAX_CHARS).replace(/\B(?=(\d{3})+$)/g, '_')));
  assert.match(read('connector/customer_files.py'), new RegExp('MAX_CHARS = ' + String(CB.fileUpload.MAX_CHARS).replace(/\B(?=(\d{3})+$)/g, '_')));
});

test('other ways of writing text are read right', async () => {
  const text = 'Quelle,Besuche\nmünchen.example,5\n', le = Buffer.from(text, 'utf16le');
  const files = {utf16: [0xff, 0xfe, ...le], utf16be: [0xfe, 0xff, ...Buffer.from(le).swap16()], bom: [0xef, 0xbb, 0xbf, ...Buffer.from(text)], latin: [...Buffer.from(text, 'latin1')]};
  for (const [name, bytes] of Object.entries(files)) {
    const page = open('traffic');
    await page.choose(name + '.csv', new Uint8Array(bytes));
    assert.equal(page.calls[0]?.args.traffic_csv, text, name);
  }
});

test('a formula in a cell is shown as text and sent as it is', async () => {
  const page = open('traffic'), csv = 'Session source,Sessions\n"=HYPERLINK(""http://x"")",90\nchatgpt.com,12\n';
  await page.choose('visits.csv', csv);
  assert.match(page.text(), /=HYPERLINK\("http:\/\/x"\)/);
  assert.equal(dom.all(page.win.body).filter(n => n.tag === 'a').length, 0);
  assert.equal(page.calls[0].args.traffic_csv, csv);
});

const DATE_QUESTION = 'The column "Date" can be read in two ways: "03/04/2026" is 3 April 2026 or 4 March 2026. Ask the user which one is right, then send the same file again with file_style {"dates": "day first"} for 3 April or {"dates": "month first"} for 4 March. Nothing was saved.';
const NUMBER_QUESTION = 'The column "Revenue" can be read in two ways: "1,234" is 1.234 or 1234. Ask the user which one is right, then send the same file again with file_style {"decimal": "comma"} for 1.234 or {"decimal": "point"} for 1234. Nothing was saved.';
const refuse = raw => { throw Object.assign(new Error('Citebase could not do that.'), {raw}); };

test('a date or number with two readings is asked with two buttons, one after the other', async () => {
  const page = open('traffic', {answer: ({file_style: style = {}}) => {
    if (!style.dates) refuse(DATE_QUESTION);
    if (!style.decimal) refuse(NUMBER_QUESTION);
    return {ai_traffic: VISITS, warnings: []}; }});
  await page.choose('visits.csv', CSV);
  assert.match(page.text(), /What does “03\/04\/2026” mean in your file\?/);
  assert.doesNotMatch(page.text(), /file_style|Ask the user/);
  await page.press('4 March 2026'); await settle();
  assert.match(page.text(), /What does “1,234” mean in your file\?/);
  await page.press('1234'); await settle();
  await page.press(SAVE); await settle();
  assert.deepEqual(page.calls.at(-1).args, {project: 'acme-payroll', traffic_csv: CSV, file_style: {dates: 'month first', decimal: 'point'}});
});

test('the two questions are really worded like that by the engine', () => {
  const engine = read('connector/customer_files.py');
  assert.match(engine, /can be read in two ways: "/);
  assert.match(engine, /Ask the user which/);
  assert.match(engine, /"dates": "day first"[\s\S]*"month first"/);
  assert.match(engine, /"decimal": "comma"[\s\S]*"decimal": "point"/);
});

test('a file with other columns says which columns are needed', async () => {
  const said = [['traffic', "No row had both a source and a visit count. The export needs a column such as 'Session source'", /needs two columns: where each visit came from and how many visits/],
    ['traffic', 'The export needs a header row and at least one row of data.', /has no table/],
    ['bots', 'None of those lines look like a web server access log. Each line should start with an address', /does not look like an access log/],
    ['bots', 'This log has no user-agent column, so bots cannot be told apart.', /does not say who the visitors were/]];
  for (const [kind, raw, words] of said) {
    const page = open(kind, {answer: () => refuse(raw)});
    await page.choose('file.txt', 'name,price\nfoo,3\n');
    assert.match(page.text(), words);
    assert.match(read(kind === 'bots' ? 'connector/signals.py' : 'connector/customer_files.py') + read('connector/signals.py'), new RegExp(raw.slice(0, 40)));
  }
});

test('a save that fails keeps the file in the window, and pressing twice saves once', async () => {
  let fail = true;
  const page = open('traffic', {answer: args => { if (!args.check_only && fail) { fail = false; throw new Error('Citebase is not reachable.'); } return {ai_traffic: VISITS, warnings: []}; }});
  await page.choose('visits.csv', CSV);
  const save = dom.all(page.win.body).find(n => n.tag === 'button' && n.textContent === SAVE);
  await save.fire('click'); await settle();
  assert.match(page.text(), /Citebase is not reachable\./);
  assert.ok(!page.win.closed && page.told.done === 0);
  for (let i = 0; i < 2; i++) if (!save.disabled) save.fire('click');   // a browser does not press a button that is off
  await settle();
  assert.equal(page.calls.filter(c => !c.args.check_only).length, 2);
  assert.equal(page.told.done, 1);
});

test('the sample opens no window, and an answer for somebody else is dropped', async () => {
  const context = {window: {CB: {h: dom.h, clear: dom.clear, icon: () => null, flows: {sampleOnly: () => true, dialog: () => assert.fail('a window in the sample')}}}, TextDecoder, TextEncoder, Uint8Array};
  SCRIPTS.forEach(code => vm.runInNewContext(code, context));
  context.window.CB.fileUpload.open('acme-payroll', 'bots');
  let answer; const page = open('traffic', {answer: () => new Promise(resolve => { answer = resolve; })});
  await page.choose('visits.csv', CSV);
  page.leave(); answer({ai_traffic: VISITS, warnings: []}); await settle();
  assert.equal(page.has(SAVE), false);
});
