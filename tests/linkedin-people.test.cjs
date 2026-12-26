const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const vm = require('node:vm');
const {test} = require('node:test');

class Node {
  constructor(tag, attrs, children) {
    Object.assign(this, attrs);
    this.tag = tag;
    this.children = children.flat(Infinity).filter(Boolean);
    this.isConnected = true;
    this.textContent = attrs.text || '';
    if (!('value' in attrs)) this.value = '';
  }
  appendChild(node) { this.children.push(node); return node; }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  get firstChild() { return this.children[0] || null; }
  insertBefore(node, next) { const at = this.children.indexOf(next); this.children.splice(at < 0 ? this.children.length : at, 0, node); return node; }
  addEventListener() {}
}
const all = (node, keep) => [node, ...node.children.filter(c => c instanceof Node).flatMap(c => all(c, () => true))]
  .filter(keep);
const find = (node, text) => all(node, n => n.textContent === text)[0];
const starts = (node, text) => all(node, n => (n.textContent || '').startsWith(text))[0];
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };

const person = {name:'Jane Doe', role:'Editor', headline:'Editor at List Media', location:'London',
  profileUrl:'https://www.linkedin.com/in/jane-doe/', message:'Hi Jane, I read list.com and think it could help. Open to a quick look?'};
const job = {actor:'khadinakbar/linkedin-profile-search-scraper', domain:'list.com', company:'List Media',
  purpose:'Find editors at List Media (list.com)', maxTotalChargeUsd:0.05, platform_usage_separate:false,
  input:{keywords:'(editor)', currentCompany:'List Media', maxResults:5, enrich:false}};

const MONEY = /charge|cost|price|paid|spend|bill|credit|usage|\$/i;
const texts = node => all(node, n => n.textContent).map(n => n.textContent).join(' | ');

function fixture({sites = [], jobs = [job], badUrl = false, used = 0, next = ''} = {}) {
  const calls = [], posts = [], copies = [], values = new Map();
  let dialog;
  const CB = {
    h:(tag, attrs, ...children) => new Node(tag, attrs || {}, children),
    clear:node => { node.children = []; return node; },
    sessionId:() => 1, toast() {},
    apify:async (method, path, input) => {
      if (path === 'users/me') return {id:'account'};
      if (path === 'users/me/limits') return {limits:{maxMonthlyUsageUsd:10}, current:{monthlyUsageUsd:used}};
      if (method === 'POST') { posts.push({path, input:JSON.parse(JSON.stringify(input))}); return {id:'abcdefghijklmnopq', status:'READY'}; }
      return {id:'abcdefghijklmnopq', status:'SUCCEEDED'};
    },
    work:async (_, op, args) => {
      calls.push([op, JSON.parse(JSON.stringify(args))]);
      if (op === 'people_list') return {sites:sites.map(s => ({...s, people:s.people.map(p => badUrl ? {...p, profileUrl:'javascript:alert(1)'} : p)})), not_searched:['blog.com']};
      if (op === 'people_plan') return {jobs, next};
      return {};
    },
    plainText:require('./browser/_plain_words.cjs').plainText,
    flows:{copy:(text) => copies.push(text), aboutLink:text => new Node('a', {text}, []),
      dialog:(_, body) => dialog = {body, el:{open:true}, foot:new Node('div', {}, []), close() { this.el.open = false; }}}
  };
  const reader = (section, load, render) => {
    const content = new Node('div', {}, []); section.appendChild(content);
    const refresh = async () => { CB.clear(content); render(content, await load(), refresh); };
    refresh();
  };
  CB.workUI = {kit:{card:(title, ...content) => new Node('section', {}, [new Node('h3', {text:title}, []), ...content]), reader}};
  const context = {window:{CB, addEventListener() {}}, TextEncoder, setTimeout:() => 0, clearTimeout() {},
    crypto:{subtle:{digest:async (_, data) => createHash('sha256').update(data).digest()}},
    localStorage:{getItem:k => values.get(k), setItem:(k, v) => values.set(k, v), removeItem:k => values.delete(k)},
    navigator:{locks:{request:(_, fn) => fn()}}};
  vm.runInNewContext(fs.readFileSync('site/app/session.js', 'utf8'), context);
  vm.runInNewContext(fs.readFileSync('site/app/usage.js', 'utf8'), context);
  vm.runInNewContext(fs.readFileSync('site/app/linkedin-people.js', 'utf8'), context);
  return {card:CB.linkedinPeople.card('alpha'), calls, posts, copies, get dialog() { return dialog; }};
}

test('saved people show the message, copy, save and a safe LinkedIn link', async () => {
  const f = fixture({sites:[{domain:'list.com', company:'List Media', people:[person]}]});
  await settle();
  assert.ok(find(f.card, 'Jane Doe · Editor'));
  const link = find(f.card, 'Open in LinkedIn');
  assert.equal(link.href, person.profileUrl);
  assert.equal(link.target, '_blank');
  assert.equal(link.rel, 'noopener noreferrer');
  find(f.card, 'Copy message').onclick();
  assert.deepEqual(f.copies, [person.message]);
  await find(f.card, 'Save message').onclick();
  assert.deepEqual(f.calls.at(-1), ['people_message', {profileUrl:person.profileUrl, domain:'list.com', message:person.message}]);
  assert.ok(find(f.card, '1 site not searched yet'));
  assert.ok(find(f.card, 'blog.com'));
  assert.ok(all(f.card, n => /never sends LinkedIn messages/.test(n.textContent || '')).length);
});

test('an unsafe profile link is not shown', async () => {
  const f = fixture({sites:[{domain:'list.com', company:'List Media', people:[person]}], badUrl:true});
  await settle();
  assert.equal(find(f.card, 'Open in LinkedIn'), undefined);
});

test('a search starts only after review, then imports the finished run once', async () => {
  const f = fixture();
  await settle();
  await find(f.card, 'Plan searches for target sites').onclick();
  await settle();
  assert.equal(f.posts.length, 0);
  await find(f.card, 'Find people').onclick();
  assert.equal(f.posts.length, 0);
  assert.ok(find(f.dialog.foot, 'About this search'));
  assert.doesNotMatch(texts(f.card) + texts(f.dialog.body) + texts(f.dialog.foot), MONEY);
  const approve = find(f.dialog.foot, 'Start the search');
  await Promise.all([approve.onclick(), approve.onclick()]);
  assert.equal(f.posts.length, 1);
  assert.match(f.posts[0].path, /^acts\/khadinakbar~linkedin-profile-search-scraper\/runs\?maxTotalChargeUsd=0\.05$/);
  assert.deepEqual(f.posts[0].input, job.input);
  await find(f.card, 'Check now').onclick();
  await settle();
  assert.deepEqual(f.calls.filter(c => c[0] === 'plays_import'), [['plays_import', {run_id:'abcdefghijklmnopq'}]]);
});

test('a job that is not a planned people search cannot start', async () => {
  const f = fixture({jobs:[{...job, input:{...job.input, enrich:true}}]});
  await settle();
  await find(f.card, 'Plan searches for target sites').onclick();
  await settle();
  assert.equal(starts(f.card, 'Find people'), undefined);
  assert.ok(find(f.card, 'This search is not one Citebase planned. Ask for a new plan.'));
});

test('a search larger than what is left in the Apify account never starts, and says so plainly', async () => {
  const f = fixture({used:9.99});
  await settle();
  await find(f.card, 'Plan searches for target sites').onclick();
  await settle();
  await find(f.card, 'Find people').onclick();
  await find(f.dialog.foot, 'Start the search').onclick();
  assert.equal(f.posts.length, 0);
  assert.ok(find(f.dialog.body, 'This check is larger than what your Apify account has left this month.'));
  assert.ok(find(f.dialog.body, 'Nothing was started.'));
  assert.equal(find(f.dialog.body, 'Open Apify').href, 'https://console.apify.com/billing');
});

test('a plan with nothing new keeps only the sentence a person can use', async () => {
  const f = fixture({jobs:[], next:'Nothing new to search: every target site already has saved people or ran recently. Read people_list.'});
  await settle();
  await find(f.card, 'Plan searches for target sites').onclick();
  await settle();
  assert.ok(find(f.card, 'Nothing new to search: every target site already has saved people or ran recently.'));
});
