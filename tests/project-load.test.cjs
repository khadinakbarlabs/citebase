'use strict';
// "Load a backup": what the page reads in a file, how it cuts it into parts, and what it does when a part gets lost.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {webcrypto} = require('node:crypto');
const plain = value => JSON.parse(JSON.stringify(value));
const window = {CB: {h() {}, day: d => 'day ' + d, explainError: () => ({kind: 'offline', title: 'No connection to Citebase', hint: 'Try again.'})}};
const context = {window, document: {}, Set, Blob, TextEncoder, Uint8Array, crypto: webcrypto, setTimeout};
for (const file of ['project-file.js', 'project-load.js']) runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), context);
const L = window.CB.projectLoad.model, F = window.CB.projectFile.model;

const META = {project: 'shop', brand: {name: 'Shop', competitors: ['Old rival']}, updated: '2026-12-10'};
const RECORDS = {meta: META, panel: [{}, {}], 'runs.first': [], 'runs.second': [], 'answers.first.x': {}, ['prospect.' + 'a'.repeat(64)]: {}};
const file = (more = {}, records = {}) => JSON.stringify({backup_version: 2, saved_on: '2026-12-12', saved_records: {...RECORDS, ...records}, ...more});

test('a project whose own record cannot be read still gives its file; no answer from the service does not', async () => {
  const said = message => { window.CB.history = async () => { throw new Error(message); }; };
  said("The saved details of the project 'shop' cannot be read, so it cannot be opened. Nothing was deleted.");
  assert.equal((await F.overview('shop')).project, 'shop');
  said('Apify did not answer.');
  await assert.rejects(F.overview('shop'), /did not answer/);
});
test('the file of such a project can be loaded again', () => {
  for (const meta of ['x', {}, [1], undefined]) {
    const made = F.build({project: 'shop'}, {records: {...RECORDS, meta}, tooLarge: []});
    assert.equal(L.read(JSON.stringify(made)).name, 'shop');
  }
});
test('the preview says what is in the file', () => {
  const found = L.read(file());
  assert.equal(found.name, 'Shop');
  assert.equal(L.facts(found), '2 questions, 2 AI checks, saved on day 2026-12-12');
  assert.equal(found.oldFile, false);
  assert.equal(L.read(file({left_out_too_large: ['a', 'b']})).missing, 2);
});
test('a file from before the version number still loads, with the rivals it shows at its top', () => {
  const found = L.read(file({backup_version: undefined, saved_on: undefined, brand: {name: 'Shop', competitors: ['New rival']}}));
  assert.deepEqual(plain(found.about.brand.competitors), ['New rival']);
  assert.equal(L.facts(found), '2 questions, 2 AI checks, last changed on day 2026-12-10');
  assert.equal(found.oldFile, true);
});
test('a wrong, damaged or newer file is refused in plain words', () => {
  for (const text of ['', '{', '[]', 'null', '5', '{}', '{"saved_records":[]}', '{"saved_records":{"meta":5}}', '{"saved_records":{"meta":{}}}', file({backup_version: 'x'}), file().slice(0, -9)])
    assert.throws(() => L.read(text), /not a Citebase project file, or it is damaged/, text.slice(0, 30));
  assert.throws(() => L.read(file({backup_version: 3})), /newer version/);
});
test('strange names and dates in a file never break the preview', () => {
  const found = L.read(file({saved_on: {}, left_out_too_large: 'x'}, {meta: {project: '../x', label: '  a\n b ', brand: 'x', updated: 5}, panel: 'x'}));
  assert.deepEqual([found.name, L.facts(found), found.missing], ['a b', '0 questions, 2 AI checks', 0]);
  assert.equal(L.place(found, []), 'project');
});
test('the project gets its own address back, or the next one', () => {
  assert.equal(L.place({slug: 'shop'}, []), 'shop');
  assert.equal(L.place({slug: 'shop'}, ['shop', 'shop-2']), 'shop-3');
  const long = 'a'.repeat(38) + '-b';
  assert.equal(L.place({slug: long}, [long]), 'a'.repeat(38) + '-2');
});
test('every record goes in exactly one part and every request stays under 2 MB', () => {
  const records = {meta: META, big: {t: '"\\\n😀é'.repeat(600000)}, huge: {t: 'x'.repeat(17e6)}};
  for (let n = 0; n < 200; n++) records['r' + n] = {t: 'é'.repeat(n * 100)};
  const cut = L.plan(records), back = {}, text = {};
  assert.equal(cut.over, 1);
  for (const part of cut.parts) {
    const sent = L.content(part, records);
    assert.ok(new Blob([JSON.stringify({tool: 'project_work', arguments: {data: {...sent, id: 'a'.repeat(32), step: 'part'}}})]).size < 2e6);
    if (sent.records) { assert.ok(Object.keys(sent.records).length <= 64); for (const [name, value] of Object.entries(sent.records)) { assert.ok(!(name in back)); back[name] = value; } }
    else { assert.ok(sent.piece.text.isWellFormed()); (text[sent.piece.name] ||= [])[sent.piece.number - 1] = sent.piece.text; }
  }
  for (const [name, all] of Object.entries(text)) back[name] = JSON.parse(all.join(''));
  const {meta, huge, ...rest} = records;
  assert.deepEqual(plain(back), rest);
  assert.equal(L.plan({meta: META}).parts.length, 1, 'a file with only the project itself still has a part to send');
});
test('the limits of the page are the limits of the service', () => {
  const js = readFileSync(join(__dirname, '../site/app/project-load.js'), 'utf8'), py = readFileSync(join(__dirname, '../connector/work_restore.py'), 'utf8');
  const [, parts, records, pieces, piece] = /MAX_PARTS, MAX_PART_RECORDS, MAX_PIECES, MAX_PIECE = (\d+), (\d+), (\d+), ([\d_]+)/.exec(py);
  assert.match(js, new RegExp(`PART_RECORDS = ${records}, PIECE = \\d+, MAX_PIECES = ${pieces}, MAX_PARTS = ${parts};`));
  assert.ok(+/PIECE = (\d+)/.exec(js)[1] <= +piece.replaceAll('_', ''));
});

function sending(answers, more = {}) {
  const found = L.read(file({}, Object.fromEntries(Array.from({length: 150}, (_, n) => ['x' + n, {n}])))), asked = [];
  const options = {slug: 'shop', id: 'i', name: 'Shop', file: found, plan: L.plan(found.records), stopped: () => false, progress() {}, wait: async () => {},
    work: async (slug, operation, data) => { assert.equal(operation, 'project_restore'); asked.push(data.step + (data.number || '')); return answers(data, asked.length); }, ...more};
  return {run: () => L.send(options), asked};
}
const fine = data => ({begin: {done: false, received: []}, part: {done: false}, finish: {done: true}})[data.step];
test('all parts go, then the finish', async () => {
  const s = sending(fine);
  assert.deepEqual(plain(await s.run()), {done: true});
  assert.deepEqual(s.asked, ['begin', 'part1', 'part2', 'part3', 'finish']);
});
test('a load that stopped goes on with what is missing', async () => {
  const s = sending(data => data.step === 'begin' ? {done: false, received: [1, 3]} : fine(data));
  await s.run();
  assert.deepEqual(s.asked, ['begin', 'part2', 'finish']);
  let first = true;
  const t = sending(data => data.step === 'finish' && first ? (first = false, {done: false, missing: [2]}) : fine(data));
  await t.run();
  assert.deepEqual(t.asked.slice(-3), ['finish', 'part2', 'finish']);
  const never = sending(data => data.step === 'finish' ? {done: false, missing: [2]} : fine(data));
  await assert.rejects(never.run(), /did not get the whole file/);
  const already = sending(() => ({done: true}));
  await already.run();
  assert.deepEqual(already.asked, ['begin', 'finish']);
});
test('a lost answer is asked again, a refusal is not', async () => {
  const fail = (more, message = 'x') => { throw Object.assign(Error(message), more); };
  let n = 0;
  const lost = sending(data => data.number === 2 && n++ < 3 ? fail({}, 'Could not reach Citebase.') : fine(data));
  await lost.run();
  assert.equal(lost.asked.filter(a => a === 'part2').length, 4);
  await assert.rejects(sending(data => data.number === 2 ? fail({status: 502}) : fine(data)).run());
  const refused = sending(data => data.number === 2 ? fail({status: 400, raw: 'No.'}, 'No.') : fine(data));
  await assert.rejects(refused.run(), /No\./);
  assert.equal(refused.asked.filter(a => a === 'part2').length, 1);
});
test('Stop loading stops before the next part', async () => {
  let stop = false;
  const s = sending(data => { stop = data.number === 2; return fine(data); }, {stopped: () => stop});
  await assert.rejects(s.run(), /stopped/);
  assert.deepEqual(s.asked, ['begin', 'part1', 'part2']);
});
test('an older service, a refusal and a lost line are said in plain words', () => {
  assert.match(L.why({raw: "Set 'operation' to one of: project_focus, …", message: 'x', status: 400}), /not ready on your account yet/);
  assert.equal(L.why({raw: 'You already have 100.', message: 'You already have 100.', status: 400}), 'You already have 100.');
  assert.equal(L.why(Error('Could not reach Citebase.')), 'No connection to Citebase. Try again.');
  assert.equal(L.leftOut({contacts: 2, 'to-dos': 1}, 1), 'contacts (2), to-dos (1), very large records (1)');
  assert.equal(L.leftOut({}, 0), '');
});
test('the same file into the same place has the same number, and no other has it', async () => {
  const one = await L.idOf('shop', 'x');
  assert.match(one, /^[a-f0-9]{32}$/);
  assert.equal(await L.idOf('shop', 'x'), one);
  assert.notEqual(await L.idOf('shop-2', 'x'), one);
  assert.notEqual(await L.idOf('shop', 'y'), one);
});

test('a record too large for one answer is put together again', async () => {
  const pages = {start: {records: {meta: META}, next: 'a#0'}, 'a#0': {records: {}, piece: {name: 'answers', number: 1, of: 2, text: '{"a":"b'}, next: 'a#1'},
    'a#1': {records: {'do-not-contact': []}, piece: {name: 'answers', number: 2, of: 2, text: 'c"}'}, next: null}};
  const all = await F.readAll('shop', async (_s, _o, data) => { assert.equal(data.pieces, true); return pages[data.cursor || 'start']; });
  assert.deepEqual(plain(all.records), {meta: META, answers: {a: 'bc'}, 'do-not-contact': []});
  assert.equal(F.build({project: 'shop'}, all).backup_version, 2);
  await assert.rejects(F.readAll('shop', async (_s, _o, data) => ({...pages[data.cursor || 'start'], ...(data.cursor ? pages['a#1'] : {})})), /changed while it was read/);
});
test('an older service that does not know pieces still gives its file', async () => {
  const asked = [];
  const all = await F.readAll('shop', async (_s, _o, data) => {
    asked.push(plain(data));
    if (data.pieces) throw Object.assign(Error('Plain.'), {raw: 'Use only the supported fields for this project operation.'});
    return data.cursor ? {records: {b: 1}, next: null} : {records: {a: 1}, too_large: ['big'], next: 'n'};
  });
  assert.deepEqual(plain(all), {records: {a: 1, b: 1}, tooLarge: ['big']});
  assert.deepEqual(asked, [{pieces: true}, {}, {cursor: 'n'}]);
});
