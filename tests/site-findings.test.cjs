'use strict';
// One model for what a site check found (site/app/site-findings.js), used by the setup report, Site fixes, Home and the plan.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = {CB: {}};
for (const file of ['audit-words.js', 'site-findings.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), {window, URL});
}
const F = window.CB.siteFindings;
const plain = value => JSON.parse(JSON.stringify(value));
const url = n => 'https://bakery.example/' + n;
const NEW = {score_version: 2, health_score: 40, problems: [
  {check: 'Site hidden from search engines', level: 'fail', critical: true, pages: null, how_to_fix: 'Remove the setting.', example_urls: []},
  {check: 'Image alt text', level: 'warn', pages: 22, example_urls: Array.from({length: 18}, (_, i) => url(i)),
    found: [{url: url(3), text: 'loaf.jpg <b>x</b>'}, {url: 'javascript:alert(1)', text: 'cake.jpg'}]},
  {check: 'Title tag present', level: 'fail', pages: 1, example_urls: [url('a')]}]};

test('the order of the service is kept', () => {
  assert.deepEqual(plain(F.list(NEW).map(f => f.check)), ['Site hidden from search engines', 'Image alt text', 'Title tag present']);
  assert.deepEqual(plain(F.list(NEW).map(f => f.critical)), [true, false, false]);
});

test('a check saved before the service gave an order shows the serious ones first, else as saved', () => {
  const old = {problems: [{check: 'Image alt text', level: 'warn'}, {check: 'Soft 404', level: 'fail'}, {check: 'Click depth over 3', level: 'warn'}]};
  assert.deepEqual(plain(F.list(old).map(f => f.check)), ['Soft 404', 'Image alt text', 'Click depth over 3']);
  assert.deepEqual(plain(F.list(null)), []);
  assert.deepEqual(plain(F.list({problems: 'odd'})), []);
});

test('a problem opens to at most 15 pages, each with what was seen there as plain text', () => {
  const f = F.list(NEW)[1];
  assert.equal(f.rows.length, 15);
  assert.equal(f.rows[0].url, url(3), 'pages with something to see come first');
  assert.equal(f.rows[0].text, 'loaf.jpg <b>x</b>');
  assert.equal(f.rows[1].text, 'cake.jpg');
  assert.equal(f.rows[1].url, '', 'only web addresses become links');
  assert.equal(new Set(f.rows.map(r => r.url)).size, 15, 'no page twice');
  assert.equal(f.where, '22 pages');
  assert.equal(f.more, 'Showing 15 of 22 pages.');
});

test('the whole site is said when no page is counted, and nothing when it is not known', () => {
  assert.equal(F.list(NEW)[0].where, 'Whole site');
  assert.equal(F.list(NEW)[2].where, '1 page');
  assert.equal(F.of({check: 'Exactly one H1', detail: '0 missing, 4 multiple', example_urls: [url(1), url(2), url(3)]}).where, '');
  assert.equal(F.of({check: 'XML sitemap reachable', example_urls: []}).where, '');
});

test('addresses with a name and password never become a link', () => {
  assert.equal(F.of({check: 'Soft 404', example_urls: ['https://me:secret@bakery.example/']}).rows.length, 0);
});

test('the notes under the score are the ones of the check, in its order and as text', () => {
  const notes = F.notes({notes: [{kind: 'few_pages', text: ' Only 2 pages were read. '}, {kind: 'other'}, null, {kind: 'forwarded', to: 'https://new.example/', text: 'It forwards.'}]});
  assert.deepEqual(plain(notes), [{kind: 'few_pages', text: 'Only 2 pages were read.', to: ''}, {kind: 'forwarded', text: 'It forwards.', to: 'https://new.example/'}]);
  assert.deepEqual(plain(F.notes({})), []);
});

test('a site that could not be read gets one plain title and one next step for each kind', () => {
  const kinds = ['empty_page', 'parked', 'sign_in', 'robot_check', 'maintenance', 'robots_file', 'shut_out', 'circle', 'refused', 'server_error', 'not_found', 'no_answer', 'no_website', 'certificate', 'not_a_page'];
  const said = kinds.map(kind => F.unreadable({status: 'unreadable', unreadable_kind: kind}));
  assert.equal(new Set(said.map(s => s.title)).size, kinds.length);
  for (const s of said) { assert.ok(s.title && s.next); assert.equal(/[!]|\b[45]\d\d\b|robots\.txt|HTTP/.test(s.title + s.next), false); }
  assert.equal(F.unreadable({status: 'ok', health_score: 80}), null);
  const old = F.unreadable({status: 'unreadable', headline: 'The site answered with an error (HTTP 503).'});
  assert.equal(old.title, 'Your site could not be read');
  assert.equal(old.next, 'The site answered with an error.');
  assert.equal(F.unreadable({status: 'unreadable', unreadable_kind: 'something_new', headline: ''}).title, 'Your site could not be read');
});

test('a to-do of a check is found under its number and under every title it was ever saved with', () => {
  const check = 'XML sitemap reachable', id = F.todoId(check);
  assert.equal(id, 'audit/xml-sitemap-reachable');
  const on = todo => F.todoFor(check, [todo]);
  for (const todo of [{finding_id: id, title: 'x'}, {title: 'Fix: XML sitemap reachable'}, {title: 'XML sitemap reachable'}, {title: 'Sitemap can’t be found'},
    {title: 'Your site has no sitemap search engines can open'}]) {
    assert.ok(on(todo), JSON.stringify(todo));
  }
  assert.equal(on({title: 'Write a page about bread'}), null);
  assert.equal(on({title: ''}), null);
  assert.ok(F.todoFor('Title length 30-60 chars', [{title: 'Fix: Title length 25-65 chars'}]), 'the limits in a name may change');
  assert.equal(F.todoFor('hreflang return links', [{title: 'Fix: hreflang language codes valid'}]), null);
});

test('an open to-do counts before a finished one', () => {
  const rows = [{title: 'Fix: XML sitemap reachable', status: 'done', id: 'a'}, {title: 'Sitemap can’t be found', status: 'open', id: 'b'}];
  assert.equal(F.todoFor('XML sitemap reachable', rows).id, 'b');
});

test('a new to-do carries the plain title, the advice and the first page', () => {
  assert.deepEqual(plain(F.todo(F.of({check: 'Title tag present', level: 'fail', pages: 1, how_to_fix: 'Write a title.', example_urls: [url('a')], found: [{url: url('a'), text: 'No title'}]}))),
    {title: 'Some pages have no title', finding_id: 'audit/title-tag-present', page_url: url('a'), evidence: '1 page. ' + url('a') + ': No title', rationale: 'Write a title.', status: 'open'});
});

test('the findings page shows a problem once, however many pages it was saved for', () => {
  const audit = { score_version: 2, problems: [
    { check: 'Unique title tags', level: 'fail', pages: 2, how_to_fix: 'Give each page its own title.', example_urls: ['https://harbor.example/a', 'https://harbor.example/b'], found: [] },
    { check: 'Image alt text', level: 'warn', pages: 1, how_to_fix: 'Describe each picture.', example_urls: ['https://harbor.example/c'], found: [] }] };
  const rows = [
    { id: 'n1', channel: 'answers', title: 'Not named' },
    { id: 's3', channel: 'technical', title: 'Image alt text', page: 'https://harbor.example/c' },
    { id: 's1', channel: 'technical', title: 'Unique title tags', page: 'https://harbor.example/a' },
    { id: 's2', channel: 'technical', title: 'Unique title tags', page: 'https://harbor.example/b' }];
  const todos = [{ id: 't', finding_id: 's1', title: 'My own words', status: 'open' }];
  const got = F.grouped(rows, audit, 's2', todos);
  assert.equal(got[1].todo.id, 't', 'a to-do made from one page belongs to the whole problem');
  assert.equal(got[2].todo, null);
  assert.deepEqual(Array.from(got, r => r.id), ['n1', 's2', 's3'], 'in the order of the check, and the row an address asks for keeps its id');
  assert.equal(got[1].finding.title, 'Several pages share the same title');
  assert.equal(got[1].finding.fix, 'Give each page its own title.');
  assert.equal(got[0].finding, undefined);
  // Without the saved check the findings still show, with the pages they were saved for.
  const alone = F.grouped(rows.concat({ id: 'c', channel: 'technical', title: 'constructor', page: '' }), null, null);
  assert.deepEqual(Array.from(alone.find(r => r.id === 's1').finding.rows, r => r.url), ['https://harbor.example/a', 'https://harbor.example/b']);
  assert.equal(alone.find(r => r.id === 'c').finding.title, 'constructor');
});
