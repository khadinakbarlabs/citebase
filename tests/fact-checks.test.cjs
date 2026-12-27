'use strict';
// "Check what AI said": a person marks one sentence of a saved answer as true, false or not clear, on the page.
// site/app/fact-checks.js. The engine keeps the marks (connector/fact_checks.py) and refuses one without a source.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dom = require('./browser/_dom.cjs');
const {settle, all} = dom;

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const TEXT = 'Acme Payroll costs less than its rivals. It was founded in 2015!\n- **Free plan**: up to 5 people.\nYes. ' + 'Long words '.repeat(80) + 'end.';
const ANSWER = {answer_id: 'a'.repeat(64), engine: 'chatgpt', question: 'Which payroll app is cheap?', text: TEXT, truncated: false};

function open(over = {}) {
  const calls = [], windows = [], told = {done: 0, refreshed: 0};
  let session = 1;
  const review = {snapshot: 'r1', note: 'These verdicts come from your review.', missing_text: 0, answers: [ANSWER], claims: [], next_offset: null, ...over.review};
  const CB = {h: dom.h, clear: dom.clear, icon: () => dom.h('i'), engine: String, sessionId: () => session, refresh: () => { told.refreshed++; }, toast() {}, plainMessage: String,
    tool: async (tool, args) => { calls.push(plain({tool, args})); if (tool === 'get_history') return {answer_review: plain(review)}; if (over.save) return over.save(args); return {fact_checks_saved: 1}; }};
  CB.flows = {dialog: (...a) => { const d = dom.standInWindow(...a); windows.push(d); return d; }, sampleOnly: () => !!over.demo, errorIn: (host, e) => { host.textContent = e.message; }};
  const context = {window: {CB}, URL};
  for (const file of ['site/app/parts.js', 'site/app/fact-checks.js']) vm.runInNewContext(read(file), context);
  CB.flows.factChecks('acme-payroll', 'r1', () => { told.done++; });
  const win = windows[0], find = test => all(win.body).find(test);
  return {CB, calls, win, told, leave: () => { session = 2; }, text: () => win.body.textContent, button: label => find(n => n.tag === 'button' && n.textContent === label),
    saves: () => calls.filter(c => c.tool === 'save_results'),
    fill(verdict, source = '', evidence = '', quote) {
      const radio = find(n => n.attrs.type === 'radio' && n.attrs.value === verdict);
      all(win.body).filter(n => n.attrs.type === 'radio').forEach(r => { r.checked = r === radio; });
      radio.fire('change');
      find(n => n.tag === 'select').value = quote || find(n => n.tag === 'option').attrs.value;
      find(n => n.attrs.type === 'url').value = source;
      find(n => n.tag === 'textarea').value = evidence;
    },
    options: () => all(win.body).filter(n => n.tag === 'option').map(n => n.attrs.value)};
}

test('every sentence on offer is word for word in the answer and short enough to save', () => {
  const {CB} = open();
  const parts = CB.flows.factChecks.sentences(TEXT);
  assert.ok(parts.includes('Acme Payroll costs less than its rivals.') && parts.includes('It was founded in 2015!'));
  assert.ok(parts.some(p => p.startsWith('Free plan') || p.startsWith('**Free plan**')));
  assert.ok(!parts.includes('Yes.'), 'one word is no claim');
  for (const p of parts) assert.ok(TEXT.includes(p) && p.length <= 600, p);
  assert.equal(new Set(parts).size, parts.length);
  assert.deepEqual(plain(CB.flows.factChecks.sentences('')), []);
});

test('a marked sentence is saved with its source, and shown with the answer', async () => {
  const page = open(); await settle();
  await page.button('Check a sentence').fire('click');
  page.fill('false', 'https://acme.example/pricing', 'Plans start at 9 a month.');
  await page.button('Save this check').fire('click'); await settle();
  assert.deepEqual(page.saves()[0].args, {project: 'acme-payroll', fact_checks: {snapshot: 'r1', claims: [
    {answer_id: ANSWER.answer_id, quote: 'Acme Payroll costs less than its rivals.', verdict: 'false', source_url: 'https://acme.example/pricing', evidence: 'Plans start at 9 a month.'}]}});
  assert.match(page.text(), /False · Acme Payroll costs less than its rivals\./);
  assert.equal(page.told.refreshed, 1);
});

test('true and false need a page and its words; not clear does not', async () => {
  const page = open(); await settle();
  await page.button('Check a sentence').fire('click');
  const save = page.button('Save this check');
  assert.equal(all(page.win.body).some(n => n.attrs.type === 'radio' && n.checked), false, 'nothing is chosen for the person');
  await save.fire('click'); await settle();
  assert.match(page.text(), /Say first whether this sentence is true/);
  const wrong = [['true', '', 'Words', /page that shows it/], ['true', 'http://acme.example/', 'Words', /starts with https/], ['false', 'https://acme.example/?id=3', 'Words', /without the part after/],
    ['false', 'acme', 'Words', /starts with https/], ['true', 'https://acme.example/', ' ', /what that page says/]];
  for (const [verdict, source, evidence, words] of wrong) {
    page.fill(verdict, source, evidence);
    await save.fire('click'); await settle();
    assert.match(page.text(), words, source);
  }
  assert.equal(page.saves().length, 0);
  page.fill('unverified');
  await save.fire('click'); await settle();
  assert.deepEqual(page.saves()[0].args.fact_checks.claims[0], {answer_id: ANSWER.answer_id, quote: 'Acme Payroll costs less than its rivals.', verdict: 'unverified', source_url: '', evidence: ''});
});

test('a save that fails keeps what was typed', async () => {
  const page = open({save: () => { throw new Error('Citebase is not reachable.'); }}); await settle();
  await page.button('Check a sentence').fire('click');
  page.fill('true', 'https://acme.example/about', 'Founded in 2015.');
  await page.button('Save this check').fire('click'); await settle();
  assert.match(page.text(), /Citebase is not reachable\./);
  assert.equal(all(page.win.body).find(n => n.tag === 'textarea').value, 'Founded in 2015.');
});

test('checks that were saved before show their source, and nothing sends a person to a chat', async () => {
  const page = open({review: {claims: [{answer_id: ANSWER.answer_id, quote: 'It was founded in 2015!', verdict: 'true', evidence: 'Since 2015.', source_url: 'https://acme.example/about'},
    {answer_id: ANSWER.answer_id, quote: 'Free plan', verdict: 'unverified', evidence: '', source_url: 'javascript:alert(1)'}]}}); await settle();
  assert.match(page.text(), /True · It was founded in 2015!/);
  assert.match(page.text(), /Not clear · Free plan/);
  assert.deepEqual(all(page.win.body).filter(n => n.tag === 'a').map(n => n.attrs.href), ['https://acme.example/about']);
  assert.doesNotMatch(read('site/app/fact-checks.js') + read('site/app/app.js').match(/function factChecksCard[\s\S]*?\n  }/)[0], /Ask your assistant|in a chat/i);
});

test('the sample shows the answers and saves nothing', async () => {
  const page = open({demo: true}); await settle();
  await page.button('Check a sentence').fire('click');
  page.fill('unverified');
  await page.button('Save this check').fire('click'); await settle();
  assert.equal(page.saves().length, 0);
});
