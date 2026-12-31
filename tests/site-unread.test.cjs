'use strict';
// Site fixes after a check that could not read the site: it says why, and what is older says how old it is.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {h, El} = require('./browser/_dom.cjs');
// A real element always has a style; the ring hands it the length it draws in from (as in tests/charts.test.cjs).
Object.defineProperty(El.prototype, 'style', {get() { return this._style = this._style || {setProperty(name, value) { this[name] = value; }}; }, configurable: true});

const APP = path.join(__dirname, '../site/app');
const CB = {h, icon: () => h('i', {}), safeUrl: x => x, day: String, short: String, num: String, table: () => h('table', {}), lineChart: () => h('div', {}), hasProjectWork: false, flows: {}, nav: {href: () => '#'}};
require('./browser/_charts.cjs').real(CB); // the ring of charts.js; the table and the line chart stay the stand-ins above
const window = {CB, location: {hash: ''}};
const context = vm.createContext({window, location: window.location, URL, URLSearchParams, Intl, console, document: {}});
for (const file of ['days.js', 'compare.js', 'audit-words.js', 'site-findings.js', 'jobs.js', 'site-report.js']) vm.runInContext(fs.readFileSync(path.join(APP, file), 'utf8'), context, {filename: file});
const ui = {arrow: () => h('i', {}), stackedBar: () => h('div', {}), card: (title, sub, body) => h('section', {}, h('h3', {text: title}), body)};
const page = d => { const body = h('div', {}); CB.siteReport.tab(body, d, 'shop', ui); return body.textContent; };
const blocked = {date: '2026-12-26', unreadable_kind: 'robot_check', headline: 'x'};
const old = {date: '2026-12-01', health_score: 80, score_version: 2, pages_checked: 5, problems: []};

test('a first check that was stopped is not called "no site audit yet"', () => {
  const text = page({site_unread: blocked, audits: []});
  assert.doesNotMatch(text, /No site audit yet/);
  assert.ok(text.includes(CB.siteFindings.unread({site_unread: blocked}).title));
  assert.match(text, /Last checked .*2026/);
  assert.match(page({audits: []}), /No site audit yet/);
});
test('an older result under a stopped check says from which day it is', () => {
  const text = page({site_unread: blocked, audits: [old], latest_audit: old});
  assert.match(text, /the last check that could read your site/);
  assert.doesNotMatch(page({audits: [old], latest_audit: old}), /could read your site/);
});
