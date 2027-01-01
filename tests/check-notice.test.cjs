'use strict';
// The notice of a running AI check (site/app/waiting.js): real progress, "Stop this check" with one question first, and one
// useful thing to do meanwhile.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dom = require('./browser/_dom.cjs');
const {settle} = dom;
dom.h('i').constructor.prototype.style = {};   // the bar's length goes through the style object

const file = name => fs.readFileSync(path.join(__dirname, '../site/app', name), 'utf8');
// Presses a button of a window as flows.js does: its action gets close() and the button.
const choose = (win, label) => { const b = win.buttons.find(x => x.label === label), node = dom.h('button', {text: label}); return b.onclick ? b.onclick(() => win.close(), node) : win.close(); };
const press = (root, label) => dom.all(root).find(n => ['button', 'a'].includes(n.tag) && n.textContent === label);
function open({hash = '#/p/acme/home', canStop = true, stop = async () => {}} = {}) {
  const windows = [], stopped = [];
  const CB = {h: dom.h, clear: dom.clear, icon: () => dom.h('svg'), plainMessage: String, roundName: r => r.snapshot,
    checkJob: {canStop: () => canStop, stop: job => { stopped.push(job); return stop(job); }},
    flows: {dialog: (...a) => { const d = dom.standInWindow(...a); windows.push(d); return d; }}};
  const context = {window: {CB}, location: {hash}, document: {activeElement: null}, setInterval: () => 1, clearInterval() {}, decodeURIComponent, encodeURIComponent};
  for (const name of ['parts.js', 'loading.js', 'waiting.js']) vm.runInNewContext(file(name), context);
  const live = dom.h('div', {}); let looks = 0;
  live.contains = () => false;
  const job = {project: 'acme', round: '2026-12-27', runs: ['one']};
  return {live, windows, stopped, job, get looks() { return looks; },
    draw(st, d) { CB.waiting.running(live, {job, done: 1, total: 3, runs: [{}], ...st}, d, () => { looks++; }); return live.textContent; },
    end(st) { CB.waiting.ended(live, {job, ...st}); return live.textContent; }};
}

test('stopping asks once, says what is kept, and looks at the check again', async () => {
  const page = open();
  assert.match(page.draw(), /Checking AI tools… 1 of 3/);
  await press(page.live, 'Stop this check').fire('click');
  assert.deepEqual(page.stopped, [], 'the first press only asks');
  const window = page.windows[0];
  assert.match(window.body.textContent, /Answers that already came back are kept and saved\. Questions that were not asked yet are left out\./);
  choose(window, 'Stop this check'); await settle();
  assert.equal(window.closed, true);
  assert.deepEqual(page.stopped, [page.job]);
  assert.equal(page.looks, 1);
});

test('letting it run stops nothing, and a stop that failed stays open and says why', async () => {
  const page = open({stop: async () => { throw new Error('Apify did not stop this check, so it goes on. Try again.'); }});
  page.draw();
  await press(page.live, 'Stop this check').fire('click');
  choose(page.windows[0], 'Let it run'); await settle();
  assert.deepEqual(page.stopped, []);
  await press(page.live, 'Stop this check').fire('click');
  choose(page.windows[1], 'Stop this check'); await settle();
  assert.equal(page.windows[1].closed, undefined);
  assert.match(page.windows[1].body.textContent, /it goes on\. Try again\./);
});

test('no stop button while the check starts, is saved or is stopping already', () => {
  const page = open({canStop: false});
  page.draw();
  assert.equal(press(page.live, 'Stop this check'), undefined);
  assert.match(page.draw({stopping: true}), /Stopping the AI check….*The answers that came back are saved in a moment\./);
});

test('the notice names the three steps of a check, marks the one that runs, and says the time so far', () => {
  const page = open(), rows = () => dom.all(page.live).filter(n => n.tag === 'li').map(n => n.attrs.class + ' ' + n.textContent);
  page.draw({done: 0, total: 3, runs: []});
  assert.deepEqual(rows(), ['is-now Start the check. Working on it', 'is-todo Ask the AI tools. Next', 'is-todo Save the answers. Next']);
  assert.doesNotMatch(page.live.textContent, /so far/, 'no clock without a start time');
  page.draw();
  assert.deepEqual(rows(), ['is-done Start the check. Done', 'is-now Ask the AI tools. Working on it1 of 3', 'is-todo Save the answers. Next']);
  page.draw({done: 3});
  assert.deepEqual(rows(), ['is-done Start the check. Done', 'is-done Ask the AI tools. Done3 of 3', 'is-now Save the answers. Working on it']);
  assert.match(page.draw({job: {...page.job, at: new Date(Date.now() - 65_000).toISOString()}}), /1 min \d+ s so far\./);
  assert.equal(dom.all(page.live).filter(n => /\b(spin|track)\b/.test(n.attrs.class || '')).length, 0, 'the steps say that it runs');
  assert.equal(dom.all(page.live).filter(n => n.attrs.class === 'livebox').length, 1);
});

test('one useful thing to do meanwhile: what is missing first, never the page that is open', () => {
  const full = {audits: [{}], brand: {competitors: ['Beta']}};
  assert.match(open().draw({}, {}), /While you wait, check your own website\./);
  assert.match(open({hash: '#/p/acme/site'}).draw({}, {}), /While you wait, add your rivals\./);
  assert.match(open().draw({}, full), /While you wait, do one task from your to-do list\./);
  assert.match(open({hash: '#/p/acme/todo?x=1'}).draw({}, full), /While you wait, read through your questions\./);
  const page = open(); page.draw({}, full);
  assert.equal(press(page.live, 'do one task from your to-do list').attrs.href, '#/p/acme/todo');
});

test('the end says what happened: finished, stopped with answers, stopped without, or a problem', () => {
  const page = open();
  assert.equal(page.end({imported: {}}), 'AI check finishedSaved as AI check "2026-12-27".');
  assert.equal(page.end({imported: {}, stopped: true}), 'AI check stoppedThe answers that came back are saved as AI check "2026-12-27".');
  assert.equal(page.end({nothing: true, stopped: true}), 'AI check stoppedIt was stopped before an answer came back, so nothing was saved.');
  assert.equal(page.end({error: 'Could not confirm.', stopped: true}), 'AI check finished with a problemCould not confirm.');
});
