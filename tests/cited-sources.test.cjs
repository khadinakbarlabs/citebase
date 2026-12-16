// Sources to outreach (site/app/cited-sources.js): site type tags, the type breakdown and the latest-answers checks.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');

function h(tag, attrs, ...kids) {
  const el = {tag, attrs: attrs || {}, kids: [], style: {}};
  kids.flat().forEach(k => { if (k != null && k !== false) el.kids.push(k); });
  return el;
}
function text(el) {
  if (el == null) return '';
  if (typeof el === 'string') return el;
  return (el.attrs.text || '') + el.kids.map(text).join('');
}
function find(el, cls, out = []) {
  if (el && typeof el === 'object') {
    if (String(el.attrs.class || '').split(' ').includes(cls)) out.push(el);
    el.kids.forEach(k => find(k, cls, out));
  }
  return out;
}
const plain = value => JSON.parse(JSON.stringify(value));

const window = {CB: {h, engine: k => ({chatgpt: 'ChatGPT', perplexity: 'Perplexity'})[k] || k, ecls: () => 'e1',
  safeUrl: u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch (e) { return null; } }}};
vm.runInNewContext(fs.readFileSync('site/app/cited-sources.js', 'utf8'), {window, URL, Set, Map, Math, Object, String, Number, RegExp});
const S = window.CB.sources;

test('site types come from a fixed list, rivals from their names, everything else is other', () => {
  const rivals = ['Gusto', 'ADP'];
  assert.equal(S.siteType('capterra.com', rivals).key, 'review');
  assert.equal(S.siteType('www.g2.com', rivals).key, 'review');
  assert.equal(S.siteType('reddit.com', rivals).key, 'community');
  assert.equal(S.siteType('m.youtube.com', rivals).key, 'community');
  assert.equal(S.siteType('nerdwallet.com', rivals).key, 'media');
  assert.equal(S.siteType('en.wikipedia.org', rivals).key, 'reference');
  assert.equal(S.siteType('irs.gov', rivals).key, 'reference');
  assert.equal(S.siteType('gusto.com', rivals).key, 'rival');
  assert.equal(S.siteType('blog.gusto.com', rivals).key, 'rival');
  // Short names never match by accident: "ADP" is too short to tag adpexample.com as a rival.
  assert.equal(S.siteType('adpexample.com', rivals).key, 'other');
  assert.equal(S.siteType('payrollhelp.net', rivals).key, 'other');
  // A look-alike host is not the listed site.
  assert.equal(S.siteType('notreddit.com', rivals).key, 'other');
});

test('breakdown counts answers per type, biggest first', () => {
  const sites = [
    {site: 'capterra.com', answers_for_rivals_without_you: 7},
    {site: 'g2.com', answers_for_rivals_without_you: 2},
    {site: 'reddit.com', answers_for_rivals_without_you: 4},
    {site: 'gusto.com', answers_for_rivals_without_you: 3}];
  assert.deepEqual(plain(S.breakdown(sites, ['Gusto']).map(b => [b.key, b.sites, b.answers])),
    [['review', 2, 9], ['community', 1, 4], ['rival', 1, 3]]);
});

test('the card lists every site with its tag, how to get in and an outreach button', () => {
  const gap = {round: '2027-02', note: 'Earn it.', sites: [
    {site: 'capterra.com', answers_for_rivals_without_you: 7, answers_that_recommend_you: 2, engines: ['perplexity'], rivals_named: ['Gusto'], example_questions: ['best payroll']},
    {site: 'gusto.com', answers_for_rivals_without_you: 3, answers_that_recommend_you: 0, engines: ['chatgpt'], rivals_named: ['Gusto'], example_questions: []}]};
  const el = S.gapBody(gap, {project: 'acme', rivals: ['Gusto'], demo: true});
  const rows = find(el, 'src-row');
  assert.equal(rows.length, 2);
  assert.match(text(rows[0]), /capterra\.com/);
  assert.match(text(rows[0]), /Review site/);
  assert.match(text(rows[0]), /7 answers named a rival, not you/);
  assert.match(text(rows[0]), /Ask happy customers/);
  assert.match(text(rows[1]), /Rival/);
  assert.equal(find(el, 'src-add').length, 2);
  assert.equal(find(el, 'src-seg').length, 2);
});

test('answer checks: names you, rivals named and links, from the saved wording only', () => {
  const t = 'For a small team, Gusto and ACME payroll are good picks. See https://www.capterra.com/payroll/ and (https://nerdwallet.com/x).';
  const c = S.checkAnswer(t, {brand: 'Acme Payroll', domain: 'acmepayroll.example', rivals: ['Gusto', 'Rippling']});
  assert.equal(c.namesYou, true);
  assert.deepEqual(plain(c.rivals), ['Gusto']);
  assert.deepEqual(plain(c.links.map(l => l.host)), ['capterra.com', 'nerdwallet.com']);
  const none = S.checkAnswer('Try Rippling or Gusto.', {brand: 'Acme Payroll', domain: 'acmepayroll.example', rivals: ['Gusto', 'Rippling']});
  assert.equal(none.namesYou, false);
  assert.deepEqual(plain(none.rivals), ['Gusto', 'Rippling']);
  // The domain counts as naming you too.
  assert.equal(S.checkAnswer('Visit acmepayroll.example today.', {brand: 'Acme Payroll', domain: 'acmepayroll.example', rivals: []}).namesYou, true);
  // A brand name inside another word does not count.
  assert.equal(S.checkAnswer('The grindstone is old.', {brand: 'Grind', rivals: []}).namesYou, false);
});

test('answer card shows engine, question, the quote, the named badge and rival chips', () => {
  const card = S.answerCard({engine: 'chatgpt', question: 'best payroll for 10 people', text: 'Gusto is popular. Acme Payroll is cheaper.', truncated: false},
    {brand: 'Acme Payroll', rivals: ['Gusto']});
  const t = text(card);
  assert.match(t, /ChatGPT/);
  assert.match(t, /best payroll for 10 people/);
  assert.match(t, /Names you/);
  assert.match(t, /Gusto/);
  assert.equal(find(card, 'ans-quote').length, 1);
  const out = S.answerCard({engine: 'perplexity', question: 'q', text: 'Gusto only.'}, {brand: 'Acme Payroll', rivals: ['Gusto']});
  assert.match(text(out), /Leaves you out/);
});

test('long answers are cut at a word with a read-more toggle', () => {
  const long = ('word '.repeat(120)).trim();
  const card = S.answerCard({engine: 'chatgpt', question: 'q', text: long}, {brand: 'X', rivals: []});
  const quote = find(card, 'ans-quote')[0];
  assert.ok(text(quote).length < long.length);
  assert.ok(text(quote).endsWith('…'));
  assert.equal(find(card, 'ans-more').length, 1);
});
