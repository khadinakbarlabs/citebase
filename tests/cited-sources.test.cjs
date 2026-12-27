// Sources to outreach (site/app/cited-sources.js): site type tags, the list of sites and what one answer says.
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
const h0 = h;
window.CB.h = (tag, attrs, ...kids) => { const el = h0(tag, attrs, ...kids); el.appendChild = kid => { el.kids.push(kid); return kid; }; return el; };
vm.runInNewContext(fs.readFileSync('site/app/parts.js', 'utf8'), {window, Object, Math, Array, Number});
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

test('every site is listed, most answers first, with its kind, how to get in and a button for the to-do list', () => {
  const gap = {round: '2027-02', note: 'Earn it.', sites: [
    {site: 'gusto.com', answers_for_rivals_without_you: 1, answers_that_recommend_you: 0, engines: ['chatgpt'], rivals_named: ['Gusto'], example_questions: []},
    {site: 'capterra.com', answers_for_rivals_without_you: 7, answers_that_recommend_you: 2, engines: ['perplexity'], rivals_named: ['Gusto'], example_questions: ['best payroll']}]};
  const el = S.gapRows(gap, {project: 'acme', rivals: ['Gusto'], demo: true}), rows = find(el, 'cp-site');
  assert.equal(rows.length, 2);
  assert.match(text(rows[0]), /capterra\.com/);
  assert.match(text(rows[0]), /Review site/);
  assert.match(text(rows[0]), /7 answers name a rival, not you: Gusto · Perplexity/);
  assert.match(text(rows[0]), /Ask happy customers/);
  assert.match(text(rows[1]), /Rival/);
  assert.match(text(rows[1]), /1 answer names a rival, not you/);
  assert.deepEqual(rows.map(r => find(r, 'p-btn')[0].attrs['aria-label']), ['Add capterra.com to your To-do', 'Add gusto.com to your To-do']);
  const many = {sites: Array.from({length: 14}, (_, i) => ({site: 'site' + i + '.example', answers_for_rivals_without_you: 14 - i}))};
  const long = S.gapRows(many, {project: 'acme', rivals: []});
  assert.equal(find(long, 'cp-site').length, 10);
  assert.match(text(long), /Show all 14/);
});

test('a site whose to-do is open already links to it, a finished one can be added again', async () => {
  const seen = [], at = site => ({site, answers_for_rivals_without_you: 1});
  Object.assign(window.CB, {jobs: {isOpen: t => t.status !== 'done'}, nav: {href: (p, page, q) => p + '/' + page + '?' + q},
    work: async (project, op) => op === 'actions_list' ? {actions: [{id: 't1', finding_id: 'f1', status: 'open'}, {id: 't2', finding_id: 'cited-source/b.example', status: 'done'}, {id: 't3', finding_id: 'cited-source/c.example', status: 'open'}]}
      : {opportunities: [{id: 'f1', plan_id: 'p1', title: 'Review coverage on a.example'}]}});
  const el = S.gapRows({sites: ['a', 'b', 'c', 'd'].map(n => at(n + '.example'))}, {project: 'todo-links', rivals: [], canSave: true});
  find(el, 'cp-site').forEach(row => { const btn = find(row, 'p-btn')[0]; btn.replaceWith = link => seen.push([text(row).slice(0, 9), link.attrs.href]); });
  await new Promise(setImmediate);
  assert.deepEqual(seen, [['a.example', 'todo-links/todo?record=t1'], ['c.example', 'todo-links/todo?record=t3']]);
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
