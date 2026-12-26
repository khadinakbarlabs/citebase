'use strict';
// Project menu (nav-map.js) and Home numbers (home-data.js): old links redirect, Home reads real saved data.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(projectWork) {
  const window = {CB: {hasProjectWork: projectWork}};
  const context = vm.createContext({window});
  for (const file of ['demo.js', 'nav-map.js', 'days.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'home-data.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  }
  return window;
}
const full = load(true), basic = load(false);
// Values made inside the vm context have other Array prototypes; compare plain copies.
const plain = value => JSON.parse(JSON.stringify(value));
const sample = name => full.CB_DEMO.call('get_history', {project: name});

test('the project menu has 7 pages in the agreed order', () => {
  assert.deepEqual(plain(full.CB.nav.pages.map(p => p.label)), ['Home', 'AI answers', 'Google', 'Site fixes', 'Outreach', 'Reports', 'Settings']);
  // Without project work there is no Outreach page, but every other page stays.
  assert.deepEqual(plain(basic.CB.nav.pages.map(p => p.key)), ['home', 'answers', 'google', 'site', 'reports', 'settings']);
});

test('every older section is reachable from a page', () => {
  const sections = full.CB.nav.pages.flatMap(p => p.sections.map(s => s[0]));
  for (const old of ['answers', 'questions', 'competitors', 'evidence', 'search', 'traffic', 'site', 'outreach', 'setup', 'connections', 'todo']) {
    assert.ok(sections.includes(old), old + ' is missing from the menu');
  }
});

test('old addresses redirect to the new page and section and keep their details', () => {
  const r = full.CB.nav.redirect;
  assert.equal(r('#/p/acme-payroll/overview'), '#/p/acme-payroll/home');
  assert.equal(r('#/p/northwind-cafe/todo?record=sample-0'), '#/p/northwind-cafe/home/todo?record=sample-0');
  assert.equal(r('#/p/acme-payroll/questions'), '#/p/acme-payroll/answers/questions');
  assert.equal(r('#/p/acme-payroll/evidence?view=changes'), '#/p/acme-payroll/answers/evidence?view=changes');
  assert.equal(r('#/p/acme-payroll/setup'), '#/p/acme-payroll/settings');
  assert.equal(r('#/p/acme-payroll/connections'), '#/p/acme-payroll/settings/connections');
  assert.equal(r('#/p/acme-payroll/search'), '#/p/acme-payroll/google');
  assert.equal(r('#/p/acme-payroll/traffic'), '#/p/acme-payroll/google/traffic');
  assert.equal(r('#/p/acme-payroll'), '#/p/acme-payroll/home');
  // New addresses and non-project pages are left alone.
  for (const hash of ['#/p/acme-payroll/home', '#/p/acme-payroll/answers', '#/p/acme-payroll/site', '#/p/acme-payroll/outreach',
    '#/p/acme-payroll/answers/questions', '#/schedules', '#/', '']) assert.equal(r(hash), null, hash);
  // A section this workspace lacks falls back to a page it has.
  assert.equal(basic.CB.nav.redirect('#/p/x/outreach'), '#/p/x/home');
  assert.equal(basic.CB.nav.redirect('#/p/x/setup'), '#/p/x/settings');
});

test('links built from old section names point at the new address', () => {
  const {href} = full.CB.nav;
  assert.equal(href('acme payroll', 'todo', 'record=a%2Fb'), '#/p/acme%20payroll/home/todo?record=a%2Fb');
  assert.equal(href('acme', 'evidence?view=runs'), '#/p/acme/answers/evidence?view=runs');
  assert.equal(href('acme', 'overview'), '#/p/acme/home');
  assert.equal(href('acme', 'schedules'), '#/p/acme/settings/schedules');
});

test('the landing page demo links all open a real page', () => {
  const landing = fs.readFileSync(path.join(__dirname, '../site/landing.html'), 'utf8');
  const links = [...landing.matchAll(/app\/\?demo=1[^"]*?(#\/p\/[^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'));
  assert.ok(links.length >= 1);
  for (const link of links) {
    const target = full.CB.nav.redirect(link) || link;
    const [, , first, second] = /^#\/p\/([^/?]+)\/(\w+)(?:\/(\w+))?/.exec(target);
    const where = full.CB.nav.resolve(first, second);
    assert.equal(where.moved, false, link + ' -> ' + target);
  }
});

test('Home scores read the saved checks of the sample project', () => {
  const H = full.CB.homeData, d = sample('acme-payroll');
  const [ai, google, site] = H.scores(d);
  const last = d.snapshots[d.snapshots.length - 1], before = d.snapshots[d.snapshots.length - 2];
  assert.equal(ai.value, Math.round(last.recommendation_share * 100));
  assert.equal(ai.change, Math.round((last.recommendation_share - before.recommendation_share) * 100));
  assert.equal(ai.word, Math.abs(ai.change) < 15 ? 'No clear change' : ai.change > 0 ? 'Growing' : 'Dropping');
  const rows = d.ranks.positions.filter(p => p.engine === 'google');
  assert.equal(google.value, rows.filter(p => p.now != null && p.now <= 10).length);
  assert.equal(google.total, rows.length);
  assert.equal(site.value, d.audits[d.audits.length - 1].health_score);
  assert.equal(site.word, site.value >= 80 ? 'Good' : site.value >= 60 ? 'Fair' : 'Poor');
  assert.match(H.weekSentence(d), new RegExp('recommend you in ' + ai.value + '%'));
});

test('Home says when data will arrive instead of showing zeros', () => {
  const H = full.CB.homeData, empty = {project: 'new', brand: {name: 'New'}, snapshots: [], audits: []};
  const scores = H.scores(empty);
  assert.ok(scores.every(s => s.has === false && /Shows up after/.test(s.empty)));
  assert.match(H.weekSentence(empty), /not in yet/);
  const next = H.nextSteps(empty, {projectWork: true});
  assert.deepEqual(plain(next.top.map(x => x.id)), ['setup-questions', 'setup-site', 'setup-ai']);
  assert.equal(H.pipeline(null, null), null);
});

test('Do this next merges every source into one ranked list of three', () => {
  const H = full.CB.homeData, d = sample('acme-payroll');
  const next = H.nextSteps(d, {projectWork: true,
    queue: {to_approve: [{}, {}]},
    alerts: {alerts: [{kind: 'rank_drop', severity: 'high', title: 'Two searches fell', items: ['a']}, {severity: 'good', title: 'Ignored'}]},
    focus: {items: [{kind: 'action', priority: 'overdue', record_id: 'r1', title: 'Fix pricing page', next_step: 'Rewrite it'},
      {kind: 'opportunity', priority: 'opportunity', record_id: 'o1', title: 'Answer a question'}]}});
  assert.equal(next.top.length, 3);
  assert.deepEqual(plain(next.top.map(x => x.id)), ['approve', 'alert-0', 'focus-r1']);
  assert.ok(next.total > 3);
  for (const item of next.top) {
    assert.ok(item.title && item.help && item.action.label);
  }
  assert.equal(next.top[0].action.section, 'outreach');
});

test('Home never talks about what a check costs', () => {
  const H = full.CB.homeData, empty = {project: 'new', brand: {name: 'New'}, snapshots: [], audits: []};
  const MONEY = /\$\d|\b(charg\w*|costs?|pric\w*|fees?|paid|pay|spend\w*|billing|credits?|usage|budget|cents?|free)\b/i;
  assert.equal(H.scores(empty)[0].empty, 'Shows up after your first AI check: how often AI tools recommend you.');
  const due = {...empty, questions: [{}], snapshots: [{snapshot: 'baseline'}], audits: [{date: '2026-01-01', health_score: 70}], due: ['AI recommendation check is due (last round saved 2026-01-01).']};
  const again = {...due, due: []};
  const items = [empty, due, again].flatMap(d => H.nextSteps(d, {projectWork: true, queue: {to_approve: [{}]}}).top);
  assert.deepEqual([...new Set(items.map(x => x.id))].sort(), ['approve', 'due', 'setup-ai', 'setup-questions', 'setup-site']);
  items.push(...H.nextSteps(again, {projectWork: true}).top);
  assert.equal(items.at(-1).id, 'again');
  for (const item of items) {
    assert.equal('cost' in item, false, item.id);
    assert.doesNotMatch([item.title, item.text, item.help, item.time, item.action.label].join(' '), MONEY, item.id);
  }
  for (const score of H.scores(empty)) assert.doesNotMatch(score.help + ' ' + score.empty, MONEY);
});

test('outreach pipeline counts each stage from the prospects', () => {
  const H = full.CB.homeData;
  const pipe = H.pipeline([{outcome: 'new'}, {outcome: 'contacted'}, {outcome: 'replied'}, {outcome: 'placement_verified'}], {to_approve: [1]});
  assert.deepEqual(plain(pipe.map(s => [s.label, s.value])), [['Found', 4], ['Need your OK', 1], ['Sent', 3], ['Replied', 2], ['Link won', 1]]);
});

test('rival bars keep the user brand even when it is not in the top four', () => {
  const H = full.CB.homeData;
  const d = {rivals: {round: '2027-02', brands: [{name: 'A', share: .9}, {name: 'B', share: .8}, {name: 'C', share: .7}, {name: 'D', share: .6},
    {name: 'Me', share: .1, you: true}]}};
  const rows = H.rivals(d).rows;
  assert.equal(rows.length, 4);
  assert.equal(rows[rows.length - 1].name, 'Me');
  assert.equal(rows[rows.length - 1].you, true);
});

test('the update for an assistant is plain text built from the same numbers', () => {
  const H = full.CB.homeData, d = sample('northwind-cafe'), scores = H.scores(d);
  const text = H.copyText('Northwind Café', d, scores, H.nextSteps(d, {projectWork: false}));
  assert.match(text, /^Citebase update for Northwind Café/);
  assert.match(text, /- Site health: \d+ out of 100/);
  assert.match(text, /Suggested next:\n1\. /);
});
