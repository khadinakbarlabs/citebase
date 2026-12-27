'use strict';
// Draws the To-do page (site/app/page-todo.js) with the stand-in page of _dom.cjs. ask(operation): the answer of the engine.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {h, El, all, settle} = require('./_dom.cjs');

const FILES = ['audit-words.js', 'site-findings.js', 'jobs.js', 'parts.js', 'action-tags.js', 'page-models.js', 'todo-row.js', 'todo-extras.js', 'page-todo.js'];
const STATES = {open: 'Not started', in_progress: 'In progress', approved: 'Approved', done: 'Done', skipped: 'Dismissed'};
async function todoPage(ask, more = {}) {
  const calls = [], work = async (project, operation, data) => { calls.push([operation, data]); return ask(operation, data); };
  const kit = {get: work, write: work, note: text => h('p', {text}), source: url => url ? h('a', {text: url}) : null, words: v => v, details: () => h('dl', {}), actionEditor() {}, formDialog() {}};
  const CB = {h, s: h, num: String, day: String, hasProjectWork: true, flows: {}, safeUrl: u => /^https?:/.test(u || '') ? u : '', nav: {href: (p, s, q) => '#/p/' + p + '/' + s + (q ? '?' + q : '')},
    icon: () => h('i', {}), toast() {}, days: {today: () => '2026-12-27'}, workUI: {kit, actionState: s => STATES[s]}, siteCheckName: v => v, ...more.CB};
  const window = {CB}, body = new El('div');
  require('./_retry.cjs').small(CB);
  const load = CB.retry.load; let part;
  CB.retry.load = (host, o) => part = load.call(CB.retry, host, o);
  if (more.watched) CB.retry.watch = el => { more.watched.push(el); return el; };
  const box = vm.createContext({window, URL, URLSearchParams, console, setTimeout, location: {hash: more.hash || '#/p/shop/todo'}, document: {activeElement: null}, requestAnimationFrame() {}});
  for (const file of FILES) vm.runInContext(fs.readFileSync(path.join(__dirname, '../../site/app', file), 'utf8'), box, {filename: file});
  CB.todoPage.render(body, more.data || {}, 'shop');
  await settle();
  return {body, CB, calls, refresh: () => part.refresh(), all: () => all(body), text: () => body.textContent, button: name => all(body).find(n => n.textContent === name && (n.tag === 'button' || n.attrs.type === 'button')),
    row: id => all(body).find(n => n.attrs['data-record-id'] === id)};
}
// An engine that has these to-dos and findings and no plan.
const engine = (actions, more = {}) => operation => ({actions_list: {actions, ...more.list}, opportunities_list: {opportunities: more.found || []},
  seo_plan: more.plan || {sections: []}, project_focus: {items: more.focus || [], ...(more.left_out ? {left_out: more.left_out} : {})}})[operation] || {};
module.exports = {todoPage, engine, settle};
