const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {plainText} = require('./browser/_plain_words.cjs');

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
  insertBefore(node, next) { const at = this.children.indexOf(next); node.parentNode = this; this.children.splice(at < 0 ? this.children.length : at, 0, node); return node; }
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
    sessionId: () => 1, plainText, demo: false, cfg: {}, ENGINES: [['chatgpt', 'ChatGPT', 'e1']],
    num: n => String(n), day: d => String(d), engine: e => e, safeUrl: u => u, nav: {href: (slug, tab) => '#/p/' + slug + '/' + tab},
    host: u => new URL(u).host, toast() {}, summaryBar: () => null,
    // verified: the caps that were checked right before a schedule was turned on.
    verified: [], usage: {async verify(cap) { CB.verified.push(cap); }, errorDetails: () => null},
    work: async (project, operation, data) => { calls.push([operation, JSON.parse(JSON.stringify(data || {}))]); return work(operation, data); },
    history: async () => ({questions: []}),
    flows: {
      dialog(title, body, buttons) {
        const dialog = {title, body, buttons: buttons || [], el: {open: true}, foot: new El('div'), close() { this.el.open = false; }};
        dialogs.push(dialog); return dialog;
      },
      copy(value) { copied.push(value); }, aboutLink: () => CB.h('a', {text: 'About this check'})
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

// Who says yes to an email: the person (approval), or their assistant inside the daily limit (autopilot).
const APPROVED = {...draft, version: 'v2', approved: true};
function modeWork(state) {
  return (op, data) => {
    if (op === 'outreach_settings') return state.save(data);
    if (op === 'prospects_list') return {prospects: state.prospects || [{id: 'p1', email: 'editor@site.example', outcome: 'new', revision: 1, draft}], recipientTypes: [], outcomes: [], guidance: {}};
    if (op === 'outreach_queue') { if (state.offline) throw new Error('offline'); return {to_approve: [], limits: state.limits}; }
    return outreachWork([])(op);
  };
}
const limits = (mode, revision, today = 25, cap = 25) => ({settings: {mode, dailyCap: cap, revision}, cap_today: today});
async function outreachPage(state) {
  const loaded = load(modeWork(state)), body = new El('div'), toasts = [];
  loaded.CB.toast = message => toasts.push(message);
  loaded.UI.outreach(body, {}, 'cafe');
  await settle();
  return {...loaded, body, sites: body.children[1], toasts, saves: () => loaded.calls.filter(([op]) => op === 'outreach_settings')};
}

test('with approval on, outreach says every email needs your yes and offers no autopilot button', async () => {
  const {sites, body} = await outreachPage({limits: limits('approval', 0)});
  assert(byText(sites, 'Every email needs your yes.'));
  assert(!/autopilot/i.test(all(sites).filter(n => n.tag === 'button').map(n => n.textContent).join(' ')));
  assert.match(body.textContent, /So your approval is the last yes\./);
});

test('autopilot is explained with the current limit, and one press turns it off with the saved revision', async () => {
  const state = {limits: limits('autopilot', 4, 5), prospects: [{id: 'p1', email: 'editor@site.example', outcome: 'new', revision: 1, draft: APPROVED}]};
  state.save = () => { state.limits = limits('approval', 5, 5); return state.limits; };
  const {sites, body, saves, toasts} = await outreachPage(state);
  assert(byText(sites, 'Autopilot is on. Your assistant can approve and send emails without asking you, up to 5 today, rising to 25 a day.'));
  assert(!body.textContent.includes('Every email needs your yes'));
  assert(!body.textContent.includes('your approval is the last yes'));
  await byText(sites, 'Turn autopilot off').fire('click');
  await settle();
  assert.deepEqual(saves(), [['outreach_settings', {mode: 'approval', expected_revision: 4}]]);
  assert.deepEqual(toasts, ['Autopilot is off']);
  assert(!byText(sites, 'Turn autopilot off'));
  // An email the assistant approved earlier is still ready to go out, so the page says that too.
  assert(byText(sites, 'Autopilot is off. Every new email needs your yes. 1 approved email can still go out. To stop it, change its draft.'));
});

test('the limit is one number once the first week is over', async () => {
  const {sites} = await outreachPage({limits: limits('autopilot', 1, 10, 10)});
  assert(byText(sites, 'Autopilot is on. Your assistant can approve and send emails without asking you, up to 10 a day.'));
});

test('settings changed somewhere else: the latest are shown and nothing is saved over them', async () => {
  const state = {limits: limits('autopilot', 1)};
  state.save = () => {
    state.limits = limits('autopilot', 2, 10, 10);
    throw Object.assign(new Error('Something changed.'), {raw: 'This revision has changed or was omitted. Reload the project and review the latest version.'});
  };
  const {sites, saves, toasts} = await outreachPage(state);
  await byText(sites, 'Turn autopilot off').fire('click');
  await settle();
  assert(sites.textContent.includes('up to 10 a day'));
  assert(sites.textContent.includes('Your sending settings changed somewhere else, so autopilot is still on. Press Turn autopilot off again.'));
  assert.deepEqual(toasts, []);
  state.save = () => { state.limits = limits('approval', 3); return state.limits; };
  await byText(sites, 'Turn autopilot off').fire('click');
  await settle();
  assert.equal(saves()[1][1].expected_revision, 2);
  assert(byText(sites, 'Autopilot is off. Every new email needs your yes.'));
});

test('a change that cannot be confirmed says autopilot may still be on and can be pressed again', async () => {
  const state = {limits: limits('autopilot', 1), save: () => { throw new Error('Could not reach Citebase.'); }};
  const {sites, saves} = await outreachPage(state);
  const button = byText(sites, 'Turn autopilot off');
  await button.fire('click');
  await settle();
  assert(byText(sites, 'Autopilot may still be on. Check your connection, then press Turn autopilot off again.'));
  assert.equal(button.disabled, false);
  assert(sites.textContent.includes('editor@site.example'), 'the list of sites stays');
  await button.fire('click');
  assert.equal(saves().length, 2);
});

test('when the setting cannot be read, outreach claims neither mode', async () => {
  const {sites, body} = await outreachPage({offline: true});
  assert(sites.textContent.includes('editor@site.example'));
  assert(!body.textContent.includes('Every email needs your yes'));
  assert(!byText(sites, 'Turn autopilot off'));
  assert(!body.textContent.includes('Autopilot is on.'));
});

// What the service suggests after a page was fixed. Its first words once spoke about cost.
const OFFER = {id: 'o1', title: 'Monitor this verified page', page: 'https://acme.example/pricing',
  detail: 'Preview a recurring recheck for this page. Review scope and cost before enabling it.', manual_alternative: 'Reopen the saved action and inspect the page yourself.'};
async function planCheck(fill, saved, answer = {}, start) {
  const entry = saved && {project: 'acme', plan_id: 'p0', schedule_id: 's0', enabled: true, check_status: 'active', scope: 'site_only', frequency: 'monthly', timezone: 'UTC',
    max_pages: 15, checks_per_occurrence: 2, monthly_allowance: 20, ...saved};
  const loaded = load(op => op === 'schedule_list' ? {schedules: entry ? [entry] : []} : op === 'offers_list' ? {offer: OFFER} :
    {project: 'acme', plan_id: 'p', scope: 'site_only', checks_per_occurrence: 2, monthly_allowance: 20, cap_per_occurrence_usd: 0.05,
      max_month_usd: 0.5, monthly_budget_usd: 1, platform_usage: 'Apify bills platform usage separately.', stop_policy: 'Apify can charge for scheduled starts.',
      tracking: {search_terms: ['payroll'], linking_sites: 25, rivals: ['rival.com'], rivals_cost_usd: 0.4, rivals_note: 'later checks spend nothing on it'},
      frequency: 'monthly', timezone: 'UTC', max_pages: 15, ...answer});
  if (start) await start(loaded);
  else {
    loaded.UI.schedule('acme');
    await settle();
    await byText(loaded.dialogs[0].body, entry ? 'Revise schedule' : 'Plan a check').fire('click');
  }
  const form = loaded.dialogs[loaded.dialogs.length - 1];
  await fill(form.body);
  await save(form);
  await settle();
  return {...loaded, form, sent: loaded.calls.find(([op]) => op === 'schedule_preview')[1]};
}
// What a dialog says, without the long list of time zones (Costa Rica is a place).
const said = node => node.tag === 'option' ? '' : (node._text || '') + ' ' + node.children.map(said).join(' ') + ' ' + (node.attrs['aria-label'] || '');
const MONEY = /charge|cost|price|\bfee|paid|spend|bill|credit|usage|budget|allowance|\$/i;
const trackingKeys = ['track_ranks', 'track_bing', 'rank_terms', 'track_backlinks', 'backlink_rows', 'track_rivals', 'rival_domains', 'rival_rows', 'monthly_budget_usd'];

test('schedule form leaves tracking and limits out when unused', async () => {
  const {sent} = await planCheck(() => {});
  trackingKeys.forEach(key => assert(!(key in sent), key));
  // Everything a plain new schedule sends. The service sets the number of checks and the cap of each run itself.
  assert.deepEqual(sent, {frequency: 'monthly', local_time: '08:00', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', month_day: 1, max_pages: 15, include_ai: false});
});

test('schedule form sends tracking choices, and the confirmation says what runs without a word about charges', async () => {
  const {sent, dialogs, form, CB, calls} = await planCheck(body => {
    byLabel(body, 'Track Google positions').checked = true;
    byLabel(body, 'Search terms to track (optional, up to 30, comma or one per line)').value = 'payroll, hr software\nleave tracker';
    byLabel(body, 'Track backlinks').checked = true;
    byLabel(body, 'Number of linking sites to track (10–100)').value = '40';
  });
  assert.equal(sent.track_ranks, true);
  assert.deepEqual(sent.rank_terms, ['payroll', 'hr software', 'leave tracker']);
  assert.equal(sent.track_backlinks, true);
  assert.equal(sent.backlink_rows, 40);
  assert(!('monthly_budget_usd' in sent) && !('monthly_allowance' in sent));
  const confirm = dialogs[dialogs.length - 1];
  assert(confirm.body.textContent.includes('payroll') && confirm.body.textContent.includes('The strongest 25 linking sites'));
  assert(confirm.body.textContent.includes('Checks a month') && confirm.body.textContent.includes('20 checks'));
  for (const dialog of [form, confirm]) {
    assert.doesNotMatch(said(dialog.body), MONEY);
    assert(byText(dialog.foot, 'About this check'), 'the quiet link to the glossary');
  }
  // The cap of one run is still checked against the account right before the schedule is turned on.
  assert.deepEqual(CB.verified, []);
  await save(confirm);
  assert.deepEqual(CB.verified, [0.05]);
  assert.deepEqual(calls.filter(([op]) => op === 'schedule_apply'), [['schedule_apply', {plan_id: 'p', confirmed: true}]]);
});

test('a schedule whose cap does not fit in the account is not turned on', async () => {
  const {dialogs, CB, calls} = await planCheck(body => { byLabel(body, 'Track backlinks').checked = true; });
  CB.usage.verify = async () => { throw new Error('Apify did not start this check.'); };
  await save(dialogs[dialogs.length - 1]);
  assert(!calls.some(([op]) => op === 'schedule_apply'));
  assert(dialogs[dialogs.length - 1].body.textContent.includes('Apify did not start this check.'));
});

test('schedule form keeps the number of checks and omits blank search terms', async () => {
  const {sent} = await planCheck(body => {
    byLabel(body, 'Track Google positions').checked = true;
    byLabel(body, 'Most checks a month (optional)').value = '12';
  });
  assert.equal(sent.track_ranks, true);
  assert(!('rank_terms' in sent) && !('track_backlinks' in sent) && !('backlink_rows' in sent) && !('monthly_budget_usd' in sent));
  assert.equal(sent.monthly_allowance, 12);
});

test('saving a schedule again keeps the monthly limit that was saved before', async () => {
  const saved = {monthly_budget_usd: 5, cap_per_occurrence_usd: 0.05, tracking: {linking_sites: 25}};
  const kept = await planCheck(() => {}, saved);
  assert.equal(kept.sent.monthly_budget_usd, 5);
  assert(!('monthly_allowance' in kept.sent), 'the service takes one of the two');
  assert.equal(byLabel(kept.form.body, 'Most checks a month (optional)').parentNode.parentNode.hidden, true);
  assert(byText(kept.form.body, 'This schedule keeps the monthly limit you saved before.').hidden === false);
  assert.doesNotMatch(said(kept.form.body), MONEY);
  // Also when the checks change. Only a schedule that reads nothing but the website has no use for it: the service refuses it there.
  const more = await planCheck(body => { byLabel(body, 'Track Google positions').checked = true; }, saved);
  assert.equal(more.sent.monthly_budget_usd, 5);
  const siteOnly = await planCheck(async body => { const box = byLabel(body, 'Track backlinks'); box.checked = false; await box.fire('change'); }, saved);
  assert(!('monthly_budget_usd' in siteOnly.sent));
  assert.equal(byLabel(siteOnly.form.body, 'Most checks a month (optional)').parentNode.parentNode.hidden, false);
});

const LOST = 'This removes the monthly limit you saved for this schedule.';
const lostLine = body => all(body).filter(n => n.tag !== '#text' && n.textContent.startsWith(LOST)).pop();
const tick = async (body, label, on) => { const box = byLabel(body, label); box.checked = on; await box.fire('change'); };
test('a saved monthly limit that cannot be kept is said in the editor and in the confirmation', async () => {
  const saved = {monthly_budget_usd: 5, cap_per_occurrence_usd: 0.05, scope: 'site_and_ai', engines: ['chatgpt'], tracking: {linking_sites: 25}};
  const siteOnly = {scope: 'site_only', monthly_budget_usd: undefined, cap_per_occurrence_usd: 0, tracking: undefined};
  let lostNote;
  const gone = await planCheck(async body => {
    lostNote = lostLine(body);
    assert(lostNote && lostNote.hidden === true, 'nothing is lost yet');
    await tick(body, 'Ask the AI tools each time', false);
    assert.equal(lostNote.hidden, true, 'the tracking check still keeps the limit');
    await tick(body, 'Track backlinks', false);
    assert.equal(lostNote.hidden, false);
    assert(byText(body, 'This schedule keeps the monthly limit you saved before.').hidden === true);
  }, saved, siteOnly);
  assert(!('monthly_budget_usd' in gone.sent));
  const confirm = gone.dialogs[gone.dialogs.length - 1];
  assert.equal(confirm.title, 'Confirm schedule');
  assert(said(confirm.body).includes(LOST));
  for (const dialog of [gone.form, confirm]) assert.doesNotMatch(said(dialog.body), MONEY);
  // Ticked again before saving: the saved limit is back.
  const back = await planCheck(async body => {
    await tick(body, 'Track backlinks', false);
    await tick(body, 'Ask the AI tools each time', false);
    byLabel(body, 'Most checks a month (optional)').value = '3';
    await tick(body, 'Ask the AI tools each time', true);
  }, saved, {monthly_budget_usd: 5});
  assert.equal(back.sent.monthly_budget_usd, 5);
  assert(!('monthly_allowance' in back.sent));
  assert(!said(back.dialogs[back.dialogs.length - 1].body).includes(LOST));
});

test('"Preview page recheck" says so too when the saved schedule has a monthly limit', async () => {
  const saved = {monthly_budget_usd: 5, cap_per_occurrence_usd: 0.05, scope: 'site_and_ai', engines: ['chatgpt']};
  const recheck = async loaded => {
    const page = new El('div');
    loaded.UI.overview(page, 'acme', [], () => {});
    await settle();
    assert.doesNotMatch(said(page), MONEY, 'the suggestion itself');
    assert(said(page).includes('Preview a recurring recheck for this page.'));
    await byText(page, 'Preview page recheck').fire('click', {currentTarget: new El('button')});
    await settle();
  };
  const {form, sent, dialogs} = await planCheck(body => {
    assert.equal(lostLine(body).hidden, false);
  }, saved, {monthly_budget_usd: undefined, cap_per_occurrence_usd: 0, tracking: undefined}, recheck);
  assert.equal(sent.url, OFFER.page);
  assert(!('monthly_budget_usd' in sent));
  assert(said(dialogs[dialogs.length - 1].body).includes(LOST));
  assert.doesNotMatch(said(form.body), MONEY);
});

test('pausing and resuming name the saved schedule only, so its monthly limit cannot get lost', async () => {
  for (const [enabled, label, operation] of [[true, 'Pause schedule', 'schedule_pause'], [false, 'Resume schedule', 'schedule_resume']]) {
    const entry = {project: 'acme', plan_id: 'p0', schedule_id: 's0', enabled, check_status: enabled ? 'active' : 'paused', scope: 'site_and_ai', engines: ['chatgpt'],
      frequency: 'monthly', timezone: 'UTC', max_pages: 15, checks_per_occurrence: 2, monthly_allowance: 20, monthly_budget_usd: 5, cap_per_occurrence_usd: 0.05};
    const loaded = load(op => op === 'schedule_list' ? {schedules: [entry]} : {});
    loaded.UI.schedule('acme');
    await settle();
    await byText(loaded.dialogs[0].body, label).fire('click');
    const confirm = loaded.dialogs[loaded.dialogs.length - 1];
    assert(!said(confirm.body).includes(LOST));
    await save(confirm);
    assert.deepEqual(loaded.calls.filter(([op]) => op === operation), [[operation, {plan_id: 'p0', schedule_id: 's0', confirmed: true}]]);
  }
});

test('a service sentence about cost is left out of an alert, the rest stays', async () => {
  const {UI} = load(() => ({alerts: [{kind: 'rank_drop', severity: 'high', title: 'Positions dropped', items: [],
    detail: 'Search positions fell. This is a paid check.', next: 'Refresh the page. Then call quote_cost.'}]}));
  const box = UI.alerts('acme', null);
  await settle();
  assert(said(box).includes('Search positions fell.') && said(box).includes('Refresh the page.'));
  assert.doesNotMatch(said(box), /paid|quote_cost/);
});

test('a number of checks saved before is sent again', async () => {
  const {sent} = await planCheck(() => {}, {tracking: {linking_sites: 25}, cap_per_occurrence_usd: 0.05});
  assert.equal(sent.monthly_allowance, 20);
  assert(!('monthly_budget_usd' in sent));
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
  assert(packs.tracking.rivals_cost_usd > 0);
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

test('content drafts: "New content draft" and "Edit" both open their window and save', async () => {
  const saved = {id: 'c1', type: 'refresh', label: 'Page refresh', title: 'Menu page', body: 'Old text', status: 'in_progress', revision: 4};
  const {CB, dialogs, calls} = load(op => op === 'content_drafts_list' ? {drafts: [saved]} : {});
  runInNewContext(readFileSync(join(__dirname, '../site/app/google-docs.js'), 'utf8'), {window: {CB}});
  const card = CB.googleDocs.contentCard('cafe');
  await settle();
  const field = (dialog, label) => byLabel({children: dialog.body.children, attrs: {}}, label);
  await byText(card, 'New content draft').fire('click');
  assert.equal(dialogs[0].title, 'New content draft');
  field(dialogs[0], 'Title').value = 'Best brunch near the station';
  field(dialogs[0], 'Draft text').value = 'Come early.';
  await save(dialogs[0]);
  await byText(card, 'Edit').fire('click');
  assert.equal(dialogs[1].title, 'Edit content draft');
  assert.equal(field(dialogs[1], 'Draft text').value, 'Old text');
  await save(dialogs[1]);
  const writes = calls.filter(c => c[0] === 'content_draft_save').map(c => c[1]);
  assert.equal(writes.length, 2);
  assert.equal(writes[0].title, 'Best brunch near the station');
  assert.deepEqual([writes[1].id, writes[1].expected_revision], ['c1', 4]);
});

test('every helper another file takes from the shared kit is there, and nothing can replace the kit', () => {
  const {UI} = load(() => ({}));
  const app = file => readFileSync(join(__dirname, '../site/app', file), 'utf8');
  for (const [file, name] of [['google-docs.js', 'kit'], ['linkedin-people.js', 'kit'], ['outreach-page.js', 'K']]) {
    const used = [...new Set([...app(file).matchAll(new RegExp('\\b' + name + '\\.([a-zA-Z]+)', 'g'))].map(m => m[1]))];
    assert.ok(used.length > 0, file);
    assert.deepEqual(used.filter(key => typeof UI.kit[key] !== 'function'), [], file + ' needs helpers the kit does not have');
  }
  // Strict files (all of site/app) stop with an error here instead of wiping the kit.
  assert.throws(() => { 'use strict'; UI.kit = {}; }, /read only/);
  assert.equal(typeof UI.kit.fields, 'function');
});

test('the quiet alerts line does not deny a big fall that leads Home', async () => {
  const quiet = {alerts: [], tracked: {ranks_saved_on: '2027-02-08', ai_rounds: 2}}, {UI, CB} = load(() => quiet);
  const line = async falls => { CB.homeUI = {falls}; const box = UI.alerts('acme', null); await settle(); return box.textContent; };
  assert.equal(await line(async () => []), 'No alerts.');
  assert.equal(await line(async () => [{key: 'ai'}]), 'No other alerts.');
  assert.equal(await line(async () => { throw new Error('offline'); }), 'No alerts.');
});
