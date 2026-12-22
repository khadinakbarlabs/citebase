const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

// A small DOM: enough for work.js forms, lists and dialogs.
class El {
  constructor(tag) {
    this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.dataset = {};
    this.parentNode = null; this.hidden = false; this.disabled = false; this.checked = false; this._value = '';
  }
  get firstChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  get childElementCount() { return this.children.length; }
  get textContent() { return (this._text || '') + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this.children = []; this._text = String(v); }
  get value() {
    if (this.tag !== 'select' || this._valueSet) return this._value;
    const options = this.children.filter(c => c.tag === 'option');
    const picked = options.find(o => o.selected) || options[0];
    return picked ? picked.attrs.value : '';
  }
  set value(v) { this._value = String(v); this._valueSet = true; }
  appendChild(node) { if (node.parentNode) node.parentNode.removeChild(node); node.parentNode = this; this.children.push(node); return node; }
  append(...nodes) { nodes.forEach(n => this.appendChild(typeof n === 'string' ? text(n) : n)); }
  removeChild(node) { this.children = this.children.filter(c => c !== node); node.parentNode = null; return node; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  replaceChildren(...nodes) { this.children.slice().forEach(c => this.removeChild(c)); this.append(...nodes); }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === 'checked') this.checked = true;
    if (k === 'selected') this.selected = true;
    if (k === 'readonly') this.readOnly = true;
    if (k === 'value') this._value = String(v);
  }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  async fire(type) {
    const event = {currentTarget: this, target: this, preventDefault() {}};
    for (const fn of [...(this.listeners[type] || []), ...(this['on' + type] ? [this['on' + type]] : [])]) await fn(event);
  }
  get classList() {
    const names = () => (this.attrs.class || '').split(' ').filter(Boolean);
    return {contains: name => names().includes(name), add: name => { this.classList.toggle(name, true); },
      toggle: (name, on) => { this.attrs.class = [...names().filter(n => n !== name), ...(on ? [name] : [])].join(' '); }};
  }
  reportValidity() { return true; }
  closest() { return null; }
  focus() {}
}
function text(value) { const node = new El('#text'); node._text = String(value); return node; }
const all = root => [root, ...root.children.flatMap(all)];
// Prefer the innermost match: a wrapper holding only one button has the same text.
const byText = (root, value) => all(root).filter(n => n.tag !== '#text' && n.textContent === value).pop();
const byLabel = (root, label) => all(root).find(n => n.attrs['aria-label'] === label);
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

function load(work) {
  const document = {body: new El('body'), createElement: tag => new El(tag), createTextNode: text};
  function setAttrs(el, attrs) {
    Object.keys(attrs || {}).forEach(k => {
      const v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
  }
  function add(el, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(k => add(el, k)); return; }
    el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? text(kid) : kid);
  }
  const dialogs = [], copied = [], calls = [];
  const CB = {
    h(tag, attrs, ...kids) { const el = new El(tag); setAttrs(el, attrs); kids.forEach(k => add(el, k)); return el; },
    clear(el) { el.children.slice().forEach(c => el.removeChild(c)); el._text = ''; return el; },
    sessionId: () => 1, demo: false, cfg: {}, ENGINES: [['chatgpt', 'ChatGPT', 'e1']],
    num: n => String(n), day: d => String(d), engine: e => e, safeUrl: u => u,
    host: u => new URL(u).host, toast() {}, summaryBar: () => null,
    usage: {guard: () => ({node: new El('div'), bind() {}, async verify() {}}), errorDetails: () => null},
    work: async (project, operation, data) => { calls.push([operation, JSON.parse(JSON.stringify(data || {}))]); return work(operation, data); },
    history: async () => ({questions: []}),
    flows: {
      dialog(title, body, buttons) {
        const dialog = {title, body, buttons: buttons || [], el: {open: true}, foot: new El('div'), close() { this.el.open = false; }};
        dialogs.push(dialog); return dialog;
      },
      copy(value) { copied.push(value); }
    }
  };
  const context = {window: {CB}, document, Intl, URL, URLSearchParams, location: {hash: ''}, requestAnimationFrame() {}};
  runInNewContext(readFileSync(join(__dirname, '../site/app/work.js'), 'utf8'), context);
  // The Outreach page is drawn by outreach-page.js from the forms work.js shares; its side panel is a small stand-in here.
  const panels = [];
  CB.sidePanel = {open(opts) {
    const panel = {title: opts.title, body: new El('div'), el: {isConnected: true}, open: true, close() { this.open = false; },
      setBody(...nodes) { this.body.replaceChildren(...nodes.filter(Boolean)); }};
    panels.push(panel); return panel;
  }};
  ['page-models.js', 'outreach-page.js'].forEach(file => runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), context));
  return {UI: CB.workUI, CB, dialogs, copied, calls, document, panels};
}
async function save(dialog) {
  const button = new El('button');
  await dialog.buttons[dialog.buttons.length - 1].onclick(() => dialog.close(), button);
}

test('alerts render worst first with up to five items, next step and severity labels', async () => {
  const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const {UI} = load(op => {
    assert.equal(op, 'alerts_list');
    return {alerts: [
      {kind: 'backlinks_new', severity: 'good', title: 'Two new linking sites', detail: 'Backlink index.', items: ['new: a.example'], next: 'Thank them.'},
      {kind: 'rank_drop', severity: 'high', title: '7 Google positions dropped', detail: 'Search positions.', items, next: 'Refresh the page.'},
      {kind: 'schedule_partial', severity: 'medium', title: 'The last scheduled check finished only in part.', items: [], next: 'Open Schedules.'}
    ], tracked: {ranks_saved_on: '2027-02-08'}};
  });
  const old = new El('aside'); old.textContent = 'Old AI notice';
  const box = UI.alerts('acme', old);
  assert.equal(box.textContent, 'Old AI notice');
  await settle();
  const rows = box.children.filter(n => n.tag === 'article');
  assert.deepEqual(rows.map(r => r.attrs['data-severity']), ['high', 'medium', 'good']);
  assert(!box.textContent.includes('Old AI notice'));
  const first = rows[0];
  assert.deepEqual(all(first).filter(n => n.tag === 'li').map(n => n.textContent), items.slice(0, 5));
  assert(first.textContent.includes('And 2 more.'));
  assert(first.textContent.includes('Needs attention'));
  assert(first.textContent.includes('Refresh the page.'));
  assert(rows[1].textContent.includes('Worth a look') && rows[1].textContent.includes('Open schedule'));
  assert(rows[2].textContent.includes('Good news'));
});

test('alerts show one quiet line when empty and keep the old notice when the list fails', async () => {
  let fail = false;
  const {UI} = load(() => { if (fail) throw new Error('offline'); return {alerts: [], tracked: {ranks_saved_on: null, backlinks_saved_on: null, ai_rounds: 0}}; });
  const quiet = UI.alerts('acme', null);
  await settle();
  assert.equal(quiet.children.length, 1);
  assert.match(quiet.textContent, /No alerts yet/);
  fail = true;
  const old = new El('aside'); old.textContent = 'AI notice';
  const kept = UI.alerts('acme', old);
  await settle();
  assert.equal(kept.textContent, 'AI notice');
});

const draft = {version: 'v1', revision: 3, approved: false, to: 'editor@site.example', subject: 'Menu for your guide', body: 'Hello, would our menu help your readers?'};
function outreachWork(toApprove) {
  return op => ({
    prospects_list: {prospects: [{id: 'p1', email: 'editor@site.example', outcome: 'new', revision: 1, draft}], recipientTypes: [], outcomes: [], guidance: {}},
    outreach_queue: {to_approve: toApprove, limits: {}},
    digest_get: {preview: {}},
    assistant_tasks: {task: 'Every Monday…', assistants: [{id: 'claude', name: 'Claude', how: 'Open a chat.', mail_app: 'Run it once.'}]}
  })[op];
}

test('outreach lists a waiting draft and its panel approves the exact version through the existing fields', async () => {
  const {UI, panels, calls} = load(outreachWork([{prospectId: 'p1', email: 'editor@site.example', sourceUrl: 'https://site.example/guide', outcome: 'new'}]));
  const body = new El('div');
  UI.outreach(body, {}, 'cafe');
  await settle();
  const strip = body.children[0], sites = body.children[1];
  assert.equal(all(strip).find(n => n.attrs['data-stage'] === 'waiting').textContent, 'Waiting for your yes1');
  assert.equal(all(strip).find(n => n.attrs['data-stage'] === 'sent').textContent, 'Sent0');
  assert(sites.textContent.includes('editor@site.example'));
  assert(sites.textContent.includes('Menu for your guide'));
  await byText(sites, 'Read and approve').fire('click');
  const panel = panels[panels.length - 1];
  assert.equal(panel.title, 'Email to editor@site.example');
  assert(panel.body.textContent.includes(draft.body));
  // Step 2 stays locked until step 1 is done.
  assert(panel.body.textContent.includes('Approve the draft first.'));
  assert.equal(calls.filter(([op]) => op === 'draft_approve').length, 0);
  const approve = byText(panel.body, 'Approve this exact draft');
  assert.equal(approve.tag, 'button');
  await approve.fire('click');
  await settle();
  assert.deepEqual(calls.find(([op]) => op === 'draft_approve'), ['draft_approve', {prospectId: 'p1', version: 'v1', expected_revision: 3}]);
  assert(panel.body.textContent.includes('Approved for this version'));
  // Added by hand (no verified citation): Citebase cannot send it, so step 2 offers a copy, never a send.
  assert(byText(panel.body, 'Copy the email'));
  assert(!calls.some(([op]) => /send/.test(op)));
});

test('outreach shows the empty steps and no approve button when nothing waits', async () => {
  const work = outreachWork([]);
  const {UI} = load(op => op === 'prospects_list' ? {prospects: [], recipientTypes: [], outcomes: [], guidance: {}} : work(op));
  const body = new El('div');
  UI.outreach(body, {}, 'cafe');
  await settle();
  assert(body.children[1].textContent.includes('No sites yet. Add one to draft your first pitch.'));
  assert.equal(all(body.children[0]).find(n => n.attrs['data-stage'] === 'waiting').textContent, 'Waiting for your yes0');
  assert(!byText(body, 'Read and approve'));
});

test('outreach says so when follow-ups cannot be read, keeps the sites, and tries again', async () => {
  let broken = true;
  const work = outreachWork([]);
  const {UI} = load(op => {
    if (op !== 'outreach_queue') return work(op);
    if (broken) throw new Error('offline');
    return {to_approve: [], limits: {}, follow_up_due: [{prospectId: 'p1', email: 'editor@site.example', nextFollowUp: '2027-01-04'}]};
  });
  const body = new El('div');
  UI.outreach(body, {}, 'cafe');
  await settle();
  const sites = body.children[1], extras = body.children[2];
  assert(sites.textContent.includes('editor@site.example'));
  assert(sites.textContent.includes('Couldn’t load your follow-ups.'));
  assert(!extras.textContent.includes('Follow-ups due'));
  broken = false;
  await byText(sites, 'Try again').fire('click');
  await settle();
  assert(!sites.textContent.includes('Couldn’t load'));
  assert(extras.textContent.includes('Follow-ups due'));
});

test('outreach never shows an empty list when the sites cannot be read', async () => {
  const work = outreachWork([]);
  const {UI} = load(op => { if (op === 'prospects_list') throw new Error('offline'); return work(op); });
  const body = new El('div');
  UI.outreach(body, {}, 'cafe');
  await settle();
  assert(body.children[1].textContent.includes('Couldn’t load your sites to contact.'));
  assert(byText(body.children[1], 'Try again'));
  assert(!body.children[1].textContent.includes('No sites yet'));
});

async function planCheck(fill) {
  const loaded = load(op => op === 'schedule_list' ? {schedules: []} :
    {project: 'acme', plan_id: 'p', scope: 'site_only', checks_per_occurrence: 2, monthly_allowance: 20, cap_per_occurrence_usd: 0.05,
      max_month_usd: 0.5, monthly_budget_usd: 1, tracking: {search_terms: ['payroll'], linking_sites: 25}, frequency: 'monthly', timezone: 'UTC', max_pages: 15});
  loaded.UI.schedule('acme');
  await settle();
  await byText(loaded.dialogs[0].body, 'Plan a check').fire('click');
  const form = loaded.dialogs[1];
  fill(form.body);
  await save(form);
  await settle();
  return {...loaded, sent: loaded.calls.find(([op]) => op === 'schedule_preview')[1]};
}
const trackingKeys = ['track_ranks', 'track_bing', 'rank_terms', 'track_backlinks', 'backlink_rows', 'track_rivals', 'rival_domains', 'rival_rows', 'monthly_budget_usd'];

test('schedule form leaves tracking and spending fields out when unused', async () => {
  const {sent} = await planCheck(() => {});
  trackingKeys.forEach(key => assert(!(key in sent), key));
});

test('schedule form sends tracking choices and never both a spending limit and an allowance', async () => {
  const {sent, dialogs} = await planCheck(body => {
    byLabel(body, 'Track Google positions').checked = true;
    byLabel(body, 'Search terms to track (optional, up to 30, comma or one per line)').value = 'payroll, hr software\nleave tracker';
    byLabel(body, 'Track backlinks').checked = true;
    byLabel(body, 'Number of linking sites to track (10–100)').value = '40';
    byLabel(body, 'Monthly allowance in checks').value = '12';
    byLabel(body, 'Monthly spending limit in $ (optional)').value = '5';
  });
  assert.equal(sent.track_ranks, true);
  assert.deepEqual(sent.rank_terms, ['payroll', 'hr software', 'leave tracker']);
  assert.equal(sent.track_backlinks, true);
  assert.equal(sent.backlink_rows, 40);
  assert.equal(sent.monthly_budget_usd, 5);
  assert(!('monthly_allowance' in sent));
  const confirm = dialogs[dialogs.length - 1].body.textContent;
  assert(confirm.includes('payroll') && confirm.includes('The strongest 25 linking sites'));
  assert(confirm.includes('Most this can spend in a month') && confirm.includes('$0.50'));
  assert(confirm.includes('Monthly spending limit') && confirm.includes('$1.00'));
});

test('schedule form keeps the allowance and omits blank search terms when no spending limit is set', async () => {
  const {sent} = await planCheck(body => {
    byLabel(body, 'Track Google positions').checked = true;
    byLabel(body, 'Monthly allowance in checks').value = '12';
  });
  assert.equal(sent.track_ranks, true);
  assert(!('rank_terms' in sent) && !('track_backlinks' in sent) && !('backlink_rows' in sent) && !('monthly_budget_usd' in sent));
  assert.equal(sent.monthly_allowance, 12);
});

test('schedule form sends Bing and the monthly rival snapshot only when ticked', async () => {
  const {sent} = await planCheck(body => {
    byLabel(body, 'Track Bing positions').checked = true;
    byLabel(body, 'Search terms to track (optional, up to 30, comma or one per line)').value = 'payroll';
    byLabel(body, 'Monthly rival snapshot (up to 3 rivals)').checked = true;
    byLabel(body, 'Rival websites (optional, up to 3, comma or one per line)').value = 'rival.com\nother.com';
    byLabel(body, 'Top searches to keep per rival (5–25)').value = '15';
  });
  assert.equal(sent.track_bing, true);
  assert(!('track_ranks' in sent));
  assert.deepEqual(sent.rank_terms, ['payroll']);
  assert.equal(sent.track_rivals, true);
  assert.deepEqual(sent.rival_domains, ['rival.com', 'other.com']);
  assert.equal(sent.rival_rows, 15);
});

test('schedule form refuses more than 3 rivals or 30 search terms', async () => {
  for (const [label, value, message] of [
    ['Rival websites (optional, up to 3, comma or one per line)', 'a.com, b.com, c.com, d.com', 'Use up to 3 rival websites.'],
    ['Search terms to track (optional, up to 30, comma or one per line)', Array.from({length: 31}, (_, i) => 't' + i).join(','), 'Use up to 30 search terms.']]) {
    const loaded = load(op => op === 'schedule_list' ? {schedules: []} : {});
    loaded.UI.schedule('acme');
    await settle();
    await byText(loaded.dialogs[0].body, 'Plan a check').fire('click');
    const form = loaded.dialogs[1];
    byLabel(form.body, 'Track Google positions').checked = true;
    byLabel(form.body, 'Monthly rival snapshot (up to 3 rivals)').checked = true;
    byLabel(form.body, label).value = value;
    await save(form).catch(() => {});
    await settle();
    assert(!loaded.calls.some(([op]) => op === 'schedule_preview'), message);
    assert(form.body.textContent.includes(message) || loaded.toasts.some(t => String(t).includes(message)), message);
  }
});

test('weekly assistant task shows the steps and the task text to copy', async () => {
  const task = 'Every Wednesday at 10:30, work through my Citebase project.\n1. Call outreach_queue.';
  const {UI, calls, copied} = load(op => ({task, assistants: [{id: 'chatgpt', name: 'ChatGPT', how: 'Ask ChatGPT to create a task.', mail_app: 'Run the task once while you watch.'}]}));
  const box = UI.weeklyTask('acme');
  byLabel(box, 'Assistant').value = 'chatgpt';
  byLabel(box, 'Day').value = '2';
  byLabel(box, 'Time').value = '10:30';
  await byLabel(box, 'Time').fire('change');
  await settle();
  assert.deepEqual(calls[calls.length - 1], ['assistant_tasks', {assistant: 'chatgpt', weekday: 2, time: '10:30'}]);
  const area = byLabel(box, 'Weekly task text');
  assert.equal(area.value, task);
  assert.equal(area.readOnly, true);
  assert(box.textContent.includes('Ask ChatGPT to create a task.') && box.textContent.includes('Run the task once while you watch.'));
  await byText(box, 'Copy task').fire('click');
  assert.deepEqual(copied, [task]);
});

test('sample project answers the new screens', () => {
  const CB = {num: n => String(n)};
  const context = {window: {CB}};
  context.window.window = context.window;
  for (const file of ['demo.js', 'sample-work.js']) runInNewContext(readFileSync(join(__dirname, '../site/app/' + file), 'utf8'), {...context, window: context.window});
  const alerts = CB.demoWork('acme-payroll', 'alerts_list', {});
  assert.deepEqual([...alerts.alerts.map(a => a.severity)], ['high', 'good']);
  const task = CB.demoWork('acme-payroll', 'assistant_tasks', {assistant: 'codex', weekday: 4, time: '07:15'});
  assert(task.task.startsWith('Every Friday at 07:15'));
  assert.deepEqual([...task.assistants.map(a => a.id)], ['codex']);
  assert.equal(CB.demoWork('acme-payroll', 'outreach_queue', {}).to_approve[0].prospectId, 'sample-editor');
  const plan = CB.demoWork('acme-payroll', 'schedule_preview', {frequency: 'weekly', track_ranks: true, rank_terms: ['payroll'], track_backlinks: true, monthly_budget_usd: 2});
  assert.deepEqual([...plan.tracking.search_terms], ['payroll']);
  assert.equal(plan.tracking.linking_sites, 25);
  assert.equal(plan.monthly_budget_usd, 2);
  assert(plan.max_month_usd <= 2 && plan.cap_per_occurrence_usd > 0);
  const packs = CB.demoWork('acme-payroll', 'schedule_preview', {frequency: 'weekly', track_bing: true, track_rivals: true, rank_terms: ['payroll']});
  assert.deepEqual([...packs.tracking.search_engines], ['bing']);
  assert.equal(packs.tracking.rivals.length, 2);
  assert(packs.tracking.rivals_cost_usd > 0 && packs.tracking.rivals_note.includes('first check of each month'));
  const plain = CB.demoWork('acme-payroll', 'schedule_preview', {frequency: 'weekly'});
  assert(!('tracking' in plain) && !('max_month_usd' in plain));
});

test('Connections: replies that cannot be read say so with a retry, never "not used yet"', async () => {
  let down = true;
  const {CB, calls} = load(() => {
    if (down) throw new Error('Storage did not answer.');
    return {prospects: [{outcome: 'contacted', lastReply: {date: '2026-12-09', classification: 'interested', observedOn: '2026-12-10'}}]};
  });
  Object.assign(CB, {hasProjectWork: true, journey: {icon: () => new El('svg')}});
  ['replies.js', 'connections.js'].forEach(file => runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'),
    {window: {CB}, location: {hash: ''}, URLSearchParams, setTimeout}));
  const body = new El('div');
  CB.connectionsUI.render(body, {ai_traffic: {date: '2026-12-01'}}, 'acme');
  await settle();
  const card = all(body).find(n => n.attrs['data-connection'] === 'replies');
  const badge = () => all(card).find(n => n.attrs.class === 'cn-badge').attrs['aria-label'];
  const failed = () => all(card).find(n => n.classList.contains('read-failed'));
  const total = () => all(body).find(n => n.attrs.class === 'cn-summary').textContent;
  assert.equal(badge(), 'Couldn\u2019t check');
  assert.equal(failed().attrs.role, 'alert');
  assert.match(failed().textContent, /^Couldn\u2019t load your replies\./);
  assert.equal(all(card).find(n => n.attrs.class === 'cn-more').hidden, false, 'the line shows without opening the card');
  // An unread card is not counted as "not set up": nobody knows yet.
  const others = all(body).filter(n => n.attrs['data-connection'] && n !== card && n.dataset.tone === 'off').length;
  assert.equal(total(), '1 ready \u00b7 ' + others + ' not set up');

  down = false;
  await byText(card, 'Try again').fire('click');
  await settle();
  assert.equal(failed(), undefined);
  assert.equal(badge(), 'Working');
  assert.deepEqual(calls.map(c => c[0]), ['prospects_list', 'prospects_list']);
});
