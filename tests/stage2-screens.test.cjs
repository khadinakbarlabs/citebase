const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const {plainText} = require('./browser/_plain_words.cjs');
const {El, text, all, byText, byLabel, settle, h, clear, standInWindow} = require('./browser/_dom.cjs');

function load(work) {
  const document = {body: new El('body'), createElement: tag => new El(tag), createTextNode: text};
  const dialogs = [], copied = [], calls = [];
  const CB = {
    h, clear,
    sessionId: () => 1, plainText, demo: false, cfg: {}, ENGINES: [['chatgpt', 'ChatGPT', 'e1']],
    num: n => String(n), day: d => String(d), engine: e => e, safeUrl: u => u, nav: {href: (slug, tab) => '#/p/' + slug + '/' + tab},
    host: u => new URL(u).host, toast() {}, summaryBar: () => null,
    // verified: the caps that were checked right before a schedule was turned on.
    verified: [], usage: {async verify(cap) { CB.verified.push(cap); }, errorDetails: () => null},
    work: async (project, operation, data) => { calls.push([operation, JSON.parse(JSON.stringify(data || {}))]); return work(operation, data); },
    history: async () => ({questions: []}),
    flows: {
      dialog(title, body, buttons) {
        const dialog = standInWindow(title, body, buttons);
        dialogs.push(dialog); return dialog;
      },
      copy(value) { copied.push(value); }, aboutLink: () => CB.h('a', {text: 'About this check'})
    }
  };
  require('./browser/_retry.cjs').real(CB);
  const context = {window: {CB}, document, Intl, URL, URLSearchParams, location: {hash: ''}, requestAnimationFrame() {}};
  for (const file of ['loading.js', 'settings-models.js', 'record-save.js', 'days.js', 'parts.js', 'alerts.js', 'work.js']) runInNewContext(readFileSync(join(__dirname, '../site/app/' + file), 'utf8'), context);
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
  // The page that shows the reason and the button to put it right, not the list of all projects.
  assert.equal(all(rows[1]).find(n => n.tag === 'a').attrs.href, '#/p/acme/schedules');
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
  // Added by hand: the person says that the address is right before anything can be sent.
  await byText(panel.body, 'Yes, this address is right').fire('click');
  assert.deepEqual(calls.find(([op]) => op === 'contact_confirm'), ['contact_confirm', {prospectId: 'p1', email: 'editor@site.example', confirm: true}]);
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
  assert(sites.textContent.includes('Could not load your follow-ups'));
  assert(!extras.textContent.includes('Follow-ups due'));
  broken = false;
  await byText(sites, 'Try again').fire('click');
  await settle();
  assert(!sites.textContent.includes('Could not load'));
  assert(extras.textContent.includes('Follow-ups due'));
});

test('outreach never shows an empty list when the sites cannot be read', async () => {
  const work = outreachWork([]);
  const {UI} = load(op => { if (op === 'prospects_list') throw new Error('offline'); return work(op); });
  const body = new El('div');
  UI.outreach(body, {}, 'cafe');
  await settle();
  assert(body.children[1].textContent.includes('Could not load your sites to contact'));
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
  assert(byText(sites, 'Every email waits for your yes, unless you turn on autopilot.'));
  assert(!/autopilot/i.test(all(sites).filter(n => n.tag === 'button').map(n => n.textContent).join(' ')));
  assert.match(body.textContent, /So your approval is the last yes\./);
});

test('autopilot is explained with the current limit, and one press turns it off with the saved revision', async () => {
  const state = {limits: limits('autopilot', 4, 5), prospects: [{id: 'p1', email: 'editor@site.example', outcome: 'new', revision: 1, draft: APPROVED}]};
  state.save = () => { state.limits = limits('approval', 5, 5); return state.limits; };
  const {sites, body, saves, toasts} = await outreachPage(state);
  assert(byText(sites, 'Autopilot is on. Your assistant can approve and send emails without asking you, up to 5 today, rising to 25 a day.'));
  assert(!body.textContent.includes('Every email waits for your yes'));
  assert(!body.textContent.includes('your approval is the last yes'));
  await byText(sites, 'Turn autopilot off').fire('click');
  await settle();
  assert.deepEqual(saves(), [['outreach_settings', {mode: 'approval', expected_revision: 4}]]);
  assert.deepEqual(toasts, ['Autopilot is off']);
  assert(!byText(sites, 'Turn autopilot off'));
  // An email the assistant approved earlier is still ready to go out, so the page says that too.
  assert(byText(sites, 'Autopilot is off. Every new email waits for your yes. 1 approved email can still go out. To stop it, change its draft.'));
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
  assert(byText(sites, 'Autopilot is off. Every new email waits for your yes.'));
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
  // Only the rule that holds in both modes, once, in the explanation. No line about this project.
  assert.equal(body.textContent.split('Every email waits for your yes, unless you turn on autopilot.').length - 1, 1);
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

test('"No shared schedule" waits for the older schedules, and is not said when they could not be read', async () => {
  for (const [answer, says] of [[async () => ({items: [], total: 0}), true], [async () => { throw new Error('Apify did not answer.'); }, false]]) {
    const {CB} = load(op => op === 'schedule_list' ? {schedules: []} : {});
    CB.apify = answer;
    const page = new El('main'), seen = node => node.hidden ? '' : (node._text || '') + node.children.map(seen).join(' ');
    CB.workUI.schedules(page, [{project: 'acme'}]);
    await settle();
    assert.equal(/No shared schedule/.test(seen(page)), says, seen(page));
    assert.ok(byText(page, 'Plan a check'));
    if (!says) assert.match(seen(page), /your earlier schedules/);
  }
});

test('schedule form leaves tracking and limits out when unused', async () => {
  const {sent} = await planCheck(() => {});
  trackingKeys.forEach(key => assert(!(key in sent), key));
  // Everything a plain new schedule sends. The service sets the number of checks and the cap of each run itself.
  assert.deepEqual(sent, {frequency: 'monthly', local_time: '08:00', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', month_day: 1, max_pages: 15, include_ai: false});
});

// Every choice of the window, by the name a screen reader says.
const EVERY = {frequency: 'How often', weekday: 'Day of the week', time: 'Time', zone: 'Time zone', page: 'Starting page (defaults to the project website)',
  pages: 'Maximum pages per site check', ai: 'AI answers', google: 'Google positions', bing: 'Bing positions', links: 'Backlinks',
  rivals: 'Rivals once a month', most: 'Most checks a month (optional)', last: 'Last date for site and AI checks (optional)'};
test('schedule form with every choice made sends the same as before', async () => {
  const {sent} = await planCheck(async body => {
    const set = (label, value) => { byLabel(body, label).value = value; };
    set(EVERY.frequency, 'weekly'); await byLabel(body, EVERY.frequency).fire('change');
    set(EVERY.weekday, '4'); set(EVERY.time, '15:45'); set(EVERY.zone, 'Asia/Karachi');
    set(EVERY.page, 'https://acme.example/pricing'); set(EVERY.pages, '7');
    for (const name of ['ai', 'google', 'bing', 'links', 'rivals']) await tick(body, EVERY[name], true);
    set('AI tools', 'custom'); set('Questions', 'custom');
    all(body).filter(n => ['AI tools/chatgpt', 'Questions/q1'].includes(n.attrs['data-typed'])).forEach(box => { box.checked = true; });
    set('Repeats per assistant question', '3');
    set('Search terms to track (optional, up to 30, comma or one per line)', 'payroll, hr software');
    set('Number of linking sites to track (10–100)', '40');
    set('Rival websites (optional, up to 3, comma or one per line)', 'rival.com\nother.com');
    set('Top searches to keep per rival (5–25)', '15');
    set(EVERY.most, '12'); set(EVERY.last, '2099-12-31');
  }, null, {}, loaded => loaded.UI.scheduleTools.editor('acme', () => {}, null, [{prompt_id: 'q1', question: 'Who?'}, {prompt_id: 'q2', question: 'Why?'}]));
  assert.deepEqual(sent, {frequency: 'weekly', weekday: 4, local_time: '15:45', timezone: 'Asia/Karachi', url: 'https://acme.example/pricing', max_pages: 7,
    include_ai: true, monthly_allowance: 12, stop_date: '2099-12-31', track_ranks: true, track_bing: true, rank_terms: ['payroll', 'hr software'],
    track_backlinks: true, backlink_rows: 40, track_rivals: true, rival_rows: 15, rival_domains: ['rival.com', 'other.com'], repeats: 3,
    platforms: ['chatgpt'], prompt_ids: ['q1']});
});

// The window as it opens: editor(current, page, turnOn, website) without a save.
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const SAVED = {plan_id: 'p0', scope: 'site_only', frequency: 'monthly', timezone: HERE, max_pages: 15, site: 'https://acme.example/', checks_per_occurrence: 1, monthly_allowance: 1};
function opened(current, page, turnOn, website) {
  const loaded = load(() => ({schedules: []}));
  loaded.UI.scheduleTools.editor('acme', () => {}, current && {...SAVED, ...current}, [{prompt_id: 'q1', question: 'Who?'}], page, turnOn, website);
  const body = loaded.dialogs[0].body, more = all(body).find(n => n.tag === 'details');
  const within = (label, host) => { let at = byLabel(body, label); while (at && at !== host) at = at.parentNode; return at === host; };
  return {body, more, within, title: loaded.dialogs[0].title};
}
test('"Plan a check" opens with when and what only, the rest waits under "More options"', () => {
  const {body, more, within} = opened();
  assert.equal(more.children[0].textContent, 'More options');
  assert.ok(!more.open, 'closed until somebody needs it');
  for (const name of ['zone', 'page', 'pages', 'most', 'last']) assert.ok(within(EVERY[name], more), EVERY[name]);
  for (const name of ['frequency', 'weekday', 'time', 'ai', 'google', 'bing', 'links', 'rivals']) assert.ok(!within(EVERY[name], more), EVERY[name]);
  assert.ok(!within('Day of the month', more));
  assert.ok(byText(body, 'Your website is checked every time. Tick anything else you want checked.'));
  for (const old of ['When to run', 'Track over time', 'Limits']) assert.ok(!byText(body, old), old);
  // The checks are one named group, so "Backlinks" alone is clear to a screen reader.
  const group = all(body).find(n => n.attrs.role === 'group');
  assert.equal(all(body).find(n => n.attrs.id === group.attrs['aria-labelledby']).textContent, 'What to check');
  assert.ok(within(EVERY.links, group));
});

test('the line under the time names the time zone, also after it is changed', async () => {
  const {body} = opened();
  const line = () => all(body).find(n => n.tag === 'p' && n.textContent.startsWith('Times are in '));
  assert.equal(line().textContent, 'Times are in ' + HERE.replace(/_/g, ' ') + '.');
  const zone = byLabel(body, EVERY.zone);
  zone.value = 'America/New_York';
  await zone.fire('change');
  assert.equal(line().textContent, 'Times are in America/New York.');
  // A screen reader hears the zone with the time.
  assert.ok(line().attrs.id);
  assert.equal(byLabel(body, EVERY.time).attrs['aria-describedby'], line().attrs.id);
});

test('"More options" opens by itself when something in it matters', () => {
  const kept = {monthly_budget_usd: 5, scope: 'site_and_ai', engines: ['chatgpt']};
  for (const [why, current, page, open] of [
    ['a saved schedule with nothing special', {}, null, false],
    ['the same with a check turned on', {}, null, false, 'links'],
    ['a page to check again', null, 'https://acme.example/pricing', true],
    ['a last date', {stop_date: '2099-12-31'}, null, true],
    ['a last date that has passed is gone', {stop_date: '2001-01-01'}, null, false],
    ['a starting page of its own', {site: 'https://acme.example/shop/'}, null, true],
    ['a number of checks a month', {checks_per_occurrence: 2, monthly_allowance: 20}, null, true],
    ['another number of pages', {max_pages: 30}, null, true],
    ['another time zone', {timezone: HERE === 'Pacific/Kiritimati' ? 'UTC' : 'Pacific/Kiritimati'}, null, true],
    ['a saved monthly limit that stays', kept, null, false],
    ['a saved monthly limit that would be lost', {monthly_budget_usd: 5}, null, true]
  ]) assert.equal(!!opened(current, page, why.endsWith('turned on') ? 'links' : undefined).more.open, open, why);
});

test('a saved monthly limit that would be lost is said outside "More options"', () => {
  const {body, more} = opened({monthly_budget_usd: 5});
  const lost = all(body).find(n => n.attrs.class === 'banner');
  assert.equal(lost.hidden, false);
  assert.ok(!all(more).includes(lost), 'never folded away');
  assert.ok(!all(more).includes(byText(body, 'This schedule keeps the monthly limit you saved before.')));
});

test('a starting page on another address than the project website opens "More options"', () => {
  const site = 'https://acme.example';
  for (const [why, saved, website, open] of [
    ['the website itself', 'https://acme.example/', site, false],
    ['the same with capitals, http and no slash', 'http://ACME.example', site, false],
    ['a website saved as a bare name', 'https://acme.example/', 'acme.example', false],
    ['a website with a path of its own', 'https://acme.example/en/', 'https://acme.example/en', false],
    ['a shop on a subdomain', 'https://shop.acme.example/', site, true],
    ['another brand', 'https://other-brand.example', site, true],
    ['a page of the same website', 'https://acme.example/pricing', site, true],
    ['the home page, when the website has a path', 'https://acme.example/', 'https://acme.example/en', true],
    // The website is not known here: only a page that is no home page counts as picked by hand.
    ['website not known, another home page', 'https://shop.acme.example/', undefined, false],
    ['website not known, a page', 'https://acme.example/pricing', '', true]
  ]) assert.equal(!!opened({site: saved}, null, undefined, website).more.open, open, why);
});

test('"Revise schedule" tells the window the project website it read with the project', async () => {
  const entry = {...SAVED, project: 'acme', schedule_id: 's0', enabled: true, check_status: 'active', site: 'https://shop.acme.example/'};
  const fold = loaded => all(loaded.dialogs[loaded.dialogs.length - 1].body).find(n => n.tag === 'details');
  // The window with every schedule of the project.
  const list = load(op => op === 'schedule_list' ? {schedules: [entry]} : {});
  list.CB.history = async () => ({questions: [], brand: {site: 'https://acme.example'}});
  list.UI.schedule('acme');
  await settle();
  await byText(list.dialogs[0].body, 'Revise schedule').fire('click');
  assert.equal(fold(list).open, true, 'another host than the website');
  // The schedule details of a project page.
  for (const [website, open] of [['https://acme.example', true], ['https://shop.acme.example', false]]) {
    const page = load(op => op === 'schedule_list' ? {schedules: [entry]} : {}), host = new El('div');
    page.UI.overview(host, 'acme', [], () => {}, page.UI.scheduleTools.website({brand: {domain: website.slice(8)}}));
    await settle();
    await byText(host, 'Revise schedule').fire('click');
    assert.equal(!!fold(page).open, open, website);
  }
});

// Only the wiring can be seen here: this page has no capture phase and no browser check. That a refused box really opens
// the fold is walked through in Chrome, in tests/browser/project_work_journey.py.
test('"More options" listens for a refused box in the capture phase, where the event of a box inside passes', async () => {
  const listen = El.prototype.addEventListener, heard = [];
  El.prototype.addEventListener = function (type, fn, capture) { if (type === 'invalid') heard.push([this, capture]); return listen.call(this, type, fn, capture); };
  let more;
  try { ({more} = opened()); } finally { El.prototype.addEventListener = listen; }
  assert.equal(heard.length, 1);
  assert.ok(heard[0][0] === more && heard[0][1] === true, 'on the fold, capturing: "invalid" does not bubble');
  assert.ok(!more.open);
  await more.fire('invalid');
  assert.equal(more.open, true);
});

// typed.js keeps an unsaved plan under these names (data-typed). They are the labels the window had first.
const KEPT_AS = {'How often': 'Frequency', 'Day of the week': 'Day of the week', 'Day of the month': 'Day of the month (1–28)', Time: 'Local start time',
  'Time zone': 'Time zone', 'Starting page (defaults to the project website)': 'Starting page (defaults to the project website)',
  'Maximum pages per site check': 'Maximum pages per site check', 'AI answers': 'Ask the AI tools each time',
  'Most checks a month (optional)': 'Most checks a month (optional)', 'Last date for site and AI checks (optional)': 'Last date for site and AI checks (optional)',
  'Repeats per assistant question': 'Repeats per assistant question', 'AI tools': 'AI tools', Questions: 'Questions',
  'Google positions': 'Track Google positions', 'Bing positions': 'Track Bing positions',
  'Search terms to track (optional, up to 30, comma or one per line)': 'Search terms to track (optional, up to 30, comma or one per line)',
  Backlinks: 'Track backlinks', 'Number of linking sites to track (10–100)': 'Number of linking sites to track (10–100)',
  'Rivals once a month': 'Monthly rival snapshot (up to 3 rivals)',
  'Rival websites (optional, up to 3, comma or one per line)': 'Rival websites (optional, up to 3, comma or one per line)',
  'Top searches to keep per rival (5–25)': 'Top searches to keep per rival (5–25)'};
test('an unsaved schedule is kept under names that do not follow the wording', () => {
  const {body} = opened();
  const boxes = all(body).filter(n => ['input', 'select', 'textarea'].includes(n.tag));
  const named = Object.fromEntries(boxes.filter(n => n.attrs['aria-label']).map(n => [n.attrs['aria-label'], n.attrs['data-typed']]));
  assert.deepEqual(named, KEPT_AS);
  // The boxes of a list have no label of their own and were always named by hand. No box is left to the wording.
  assert.deepEqual(boxes.filter(n => !n.attrs['aria-label']).map(n => n.attrs['data-typed']), ['AI tools/chatgpt', 'Questions/q1']);
  assert.equal(new Set(boxes.map(n => n.attrs['data-typed'])).size, boxes.length, 'no two boxes share a name');
});

test('schedule form sends tracking choices, and the confirmation says what runs without a word about charges', async () => {
  const {sent, dialogs, form, CB, calls} = await planCheck(body => {
    byLabel(body, 'Google positions').checked = true;
    byLabel(body, 'Search terms to track (optional, up to 30, comma or one per line)').value = 'payroll, hr software\nleave tracker';
    byLabel(body, 'Backlinks').checked = true;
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
  const {dialogs, CB, calls} = await planCheck(body => { byLabel(body, 'Backlinks').checked = true; });
  CB.usage.verify = async () => { throw new Error('Apify did not start this check.'); };
  await save(dialogs[dialogs.length - 1]);
  assert(!calls.some(([op]) => op === 'schedule_apply'));
  assert(dialogs[dialogs.length - 1].body.textContent.includes('Apify did not start this check.'));
});

test('schedule form keeps the number of checks and omits blank search terms', async () => {
  const {sent} = await planCheck(body => {
    byLabel(body, 'Google positions').checked = true;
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
  const more = await planCheck(body => { byLabel(body, 'Google positions').checked = true; }, saved);
  assert.equal(more.sent.monthly_budget_usd, 5);
  const siteOnly = await planCheck(async body => { const box = byLabel(body, 'Backlinks'); box.checked = false; await box.fire('change'); }, saved);
  assert(!('monthly_budget_usd' in siteOnly.sent));
  assert.equal(byLabel(siteOnly.form.body, 'Most checks a month (optional)').parentNode.parentNode.hidden, false);
});

test('confirming a schedule again keeps its search terms, and a question removed since then does not block it', async () => {
  const saved = {plan_id: 'p0', scope: 'site_and_ai', frequency: 'weekly', timezone: 'UTC', max_pages: 15, prompt_ids: ['q1', 'q2'], repeats: 1,
    engines: ['chatgpt'], checks_per_occurrence: 6, monthly_allowance: 40, tracking: {search_engines: ['google'], linking_sites: 25,
      search_terms: ['large, healthy plants', 'pots'], rivals: ['hill.example'], rival_searches: 10}};
  const again = (chosen, change) => planCheck(change || (() => {}), saved, {}, loaded => loaded.UI.scheduleTools.editor('acme', () => {}, {...saved, chosen},
    [{prompt_id: 'q3', question: 'Who delivers plants?'}]));
  const picked = {prompt_ids: ['q1'], rank_terms: ['large, healthy plants', 'pots'], rival_domains: ['hill.example']};
  const {sent} = await again(picked);
  assert.deepEqual([[...sent.prompt_ids], [...sent.rank_terms], [...sent.rival_domains]], [['q1'], picked.rank_terms, ['hill.example']], 'a comma does not split a term');
  const edited = await again(picked, body => { byLabel(body, 'Search terms to track (optional, up to 30, comma or one per line)').value = 'ferns, moss'; });
  assert.deepEqual([...edited.sent.rank_terms], ['ferns', 'moss']);
  // Left blank on purpose: it goes on following the project, also after a new question, term or rival.
  const follows = await again({prompt_ids: null, rank_terms: null, rival_domains: null});
  assert(follows.sent.track_ranks && follows.sent.track_rivals && follows.sent.include_ai);
  for (const name of ['prompt_ids', 'rank_terms', 'rival_domains']) assert(!(name in follows.sent), name);
  // Every picked question is gone: all saved questions, not a list that is refused.
  assert(!('prompt_ids' in (await again({...picked, prompt_ids: []})).sent));
});

test('a number of checks that was left blank stays blank, so another check can be turned on', async () => {
  const saved = {plan_id: 'p0', checks_per_occurrence: 1, monthly_allowance: 1};
  for (const [which, box] of [['positions', 'track_ranks'], ['links', 'track_backlinks'], ['ai', 'include_ai']]) {
    const {sent, form} = await planCheck(() => {}, saved, {}, loaded => loaded.UI.scheduleTools.editor('acme', () => {}, {...saved, max_pages: 15}, [], null, which));
    assert.equal(byLabel(form.body, 'Most checks a month (optional)').value, '');
    assert(sent[box] === true && !('monthly_allowance' in sent), which);
  }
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
    await tick(body, 'AI answers', false);
    assert.equal(lostNote.hidden, true, 'the tracking check still keeps the limit');
    await tick(body, 'Backlinks', false);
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
    await tick(body, 'Backlinks', false);
    await tick(body, 'AI answers', false);
    byLabel(body, 'Most checks a month (optional)').value = '3';
    await tick(body, 'AI answers', true);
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
    byLabel(body, 'Bing positions').checked = true;
    byLabel(body, 'Search terms to track (optional, up to 30, comma or one per line)').value = 'payroll';
    byLabel(body, 'Rivals once a month').checked = true;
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
    byLabel(form.body, 'Google positions').checked = true;
    byLabel(form.body, 'Rivals once a month').checked = true;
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

test('why the last automatic check went wrong is in view on both pages, with the button that puts it right', async () => {
  const entry = last => ({project: 'acme', plan_id: 'p0', schedule_id: 's0', enabled: true, check_status: 'active', scope: 'site_and_ai', frequency: 'monthly', timezone: 'UTC',
    cadence: 'Day 1 of every month at 08:00', checks_per_occurrence: 4, monthly_allowance: 40, checks_remaining: 36, engines: ['chatgpt'], last_occurrence: last});
  const wrong = {status: 'blocked', plan_id: 'p0', scheduled_at: '2026-12-25T08:00:00Z', reason: 'The questions changed.', fix: 'confirm'};
  const on = (name, value) => Object.defineProperty(El.prototype, name, {value, configurable: true});
  on('isConnected', true);
  on('querySelector', function (tag) { return all(this).find(n => n !== this && n.tag === tag) || null; });
  try {
    for (const [last, shown] of [[wrong, true], [{...wrong, fix: undefined}, false], [{...wrong, plan_id: 'older'}, false], [{status: 'completed', plan_id: 'p0'}, false]]) {
      const {CB, dialogs} = load(op => op === 'schedule_list' ? {schedules: [entry(last)]} : {});
      Object.assign(CB, {hasProjectWork: true, late: {load: async () => {}}, icon: () => new El('svg'), short: d => String(d)});
      for (const file of ['schedule-health.js', 'settings-ui.js', 'pages.js']) runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), {window: {CB}, location: {hash: ''}, URLSearchParams, Intl});
      const settings = new El('div'), page = new El('main');
      CB.settingsUI.automatic(settings, {questions: []}, 'acme', () => {});
      CB.pages.schedules(page, [{project: 'acme'}]);
      await settle();
      const problem = last.plan_id === 'p0' && !!last.reason;
      assert.equal(all(settings).some(n => n.attrs.class === 'c6-problem'), problem);
      assert.equal(!!all(page).find(n => n.attrs.class === 'sched-more').open, problem, 'the reason is written inside the details');
      const again = byText(settings, 'Confirm the schedule again');
      assert.equal(!!again, shown);
      if (!again) continue;
      await again.fire('click');
      await settle();
      assert.equal(dialogs.length, 1);
      assert.ok(byLabel(dialogs[0].body, 'Questions'), 'the window of the schedule opens');
    }
  } finally { delete El.prototype.isConnected; delete El.prototype.querySelector; }
});

test('a month with a few checks left, but not a full set, says what one set needs', async () => {
  for (const [left, words] of [[5, '5 of 23 checks remaining. One set needs 23'], [0, '0 of 23 checks remaining']]) {
    const {CB} = load(op => op === 'schedule_list' ? {schedules: [{project: 'acme', plan_id: 'p0', schedule_id: 's0', enabled: true, scope: 'site_and_ai',
      check_status: 'allowance_reached', frequency: 'daily', timezone: 'UTC', cadence: 'Every day at 08:00', engines: ['chatgpt'],
      checks_per_occurrence: 23, monthly_allowance: 23, checks_remaining: left}]} : {});
    const page = new El('main');
    CB.workUI.schedules(page, [{project: 'acme'}]);
    await settle();
    const month = all(page).find(n => n.tag === 'dt' && n.textContent === 'This UTC month');
    assert.ok(page.textContent.includes('This UTC month' + words), page.textContent.slice(0, 900));
    assert.equal(!!month, true);
  }
});

test('Connections: replies that cannot be read say so with a retry, never "not used yet"', async () => {
  let down = true;
  const {CB, calls} = load(() => {
    if (down) throw new Error('Storage did not answer.');
    return {prospects: [{outcome: 'contacted', lastReply: {date: '2026-12-09', classification: 'interested', observedOn: '2026-12-10'}}]};
  });
  Object.assign(CB, {hasProjectWork: true, journey: {icon: () => new El('svg')}});
  ['parts.js', 'replies.js', 'connections.js'].forEach(file => runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'),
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
  // An unread card is not counted as "not set up": nobody knows yet, and the line says so.
  const others = all(body).filter(n => n.attrs['data-connection'] && n !== card && n.dataset.tone === 'off').length;
  assert.equal(total(), '1 ready \u00b7 ' + others + ' not set up \u00b7 1 not checked');

  down = false;
  await byText(card, 'Try again').fire('click');
  await settle();
  assert.equal(failed(), undefined);
  assert.equal(badge(), 'Working');
  assert.deepEqual(calls.map(c => c[0]), ['prospects_list', 'prospects_list']);
});

test('Connections sample: each app offers one outlined practice button, like the other card buttons', async () => {
  const {CB} = load(() => ({prospects: []}));
  const practised = [];
  Object.assign(CB, {demo: true, hasProjectWork: true, journey: {icon: () => new El('svg')}, connectSteps: {practice: opts => practised.push(opts)}});
  ['parts.js', 'replies.js', 'connections.js'].forEach(file => runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'),
    {window: {CB}, location: {hash: ''}, URLSearchParams, setTimeout}));
  const body = new El('div');
  CB.connectionsUI.render(body, {brand: {site: 'https://northwindcafe.example'}}, 'acme');
  await settle();
  const card = all(body).find(n => n.attrs['data-connection'] === 'bing');
  const buttons = all(card).filter(n => n.tag === 'button' && !n.hidden);
  assert.equal(buttons.length, 1, 'one button on the card');
  const [button] = buttons;
  // The same quiet outline as "Choose a file" two groups down, not a coloured text link.
  assert.equal(button.attrs.class, 'p-btn is-quiet is-small');
  assert.equal(button.textContent, 'Try connecting', 'the words say what the press does');
  assert.equal(button.attrs['aria-label'], 'Try connecting Bing Webmaster Tools. Practice only.');
  assert.equal(button.attrs.title, 'Practice only. Sign in to connect.');
  await button.fire('click');
  assert.equal(practised.length, 1);
  assert.equal(practised[0].name, 'Bing Webmaster Tools');
  const labels = all(body).filter(n => n.tag === 'button' && n.textContent === 'Try it');
  assert.equal(labels.length, 0, 'no vague "Try it" left');
});

test('Connections: a project store that cannot be opened is said once at the top, and no card guesses "Reconnect"', async () => {
  const SAYS = require('../site/api/actor.js').STORE_PROBLEM;
  const {CB} = load(() => ({prospects: []}));
  let store = 'refused', drawn = 0;
  Object.assign(CB, require('./browser/_plain_words.cjs'), {hasProjectWork: true, journey: {icon: () => new El('svg')}, logo: null,
    connectSteps: {here() {}, problem: () => null, trouble: () => null, over: () => false, whenEnded() {}},
    googleUI: {panel: (slug, opts) => { opts.onState({error: SAYS, store, unchecked: true}); return new El('div'); },
      gmail: {status: async () => { if (store) throw Object.assign(Error(SAYS), {store}); return {configured: true, connected: true, account: 'me@shop.example'}; }}}});
  Object.defineProperty(El.prototype, 'isConnected', {value: true, configurable: true});
  try {
    ['parts.js', 'replies.js', 'connections.js'].forEach(file => runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'),
      {window: {CB}, location: {hash: ''}, URLSearchParams, setTimeout}));
    const body = new El('div');
    CB.connectionsUI.render(body, {}, 'acme', () => { drawn++; });
    await settle();
    const banner = all(body).filter(n => n.attrs.role === 'alert' && !n.hidden);
    assert.equal(banner.length, 1, 'once');
    assert.equal(banner[0].textContent, SAYS + 'Try again');
    for (const key of ['gsc', 'ga4', 'gbp', 'gmail']) {
      const card = all(body).find(n => n.attrs['data-connection'] === key);
      assert.equal(card.dataset.tone, 'unread', key);
      assert.equal(all(card).find(n => n.attrs.class === 'cn-manage').hidden, true, key + ': its buttons are out of view');
      assert.equal(all(card).find(n => n.attrs.class === 'cn-more').hidden, true, key + ': the sentence is not repeated');
    }
    assert.notEqual(all(body).find(n => n.attrs.class === 'cn-summary').textContent, 'Nothing connected yet', 'nobody knows that');
    await byText(banner[0], 'Try again').fire('click');
    assert.equal(drawn, 1, 'the page is asked again');
  } finally { delete El.prototype.isConnected; }
});

test('content drafts: "New content draft" and "Edit" both open their window and save', async () => {
  const saved = {id: 'c1', type: 'refresh', label: 'Page refresh', title: 'Menu page', body: 'Old text', status: 'in_progress', revision: 4};
  const {CB, dialogs, calls} = load(op => op === 'content_drafts_list' ? {drafts: [saved]} : {});
  for (const file of ['parts.js', 'google-docs.js']) runInNewContext(readFileSync(join(__dirname, '../site/app', file), 'utf8'), {window: {CB}});
  const card = CB.googleDocs.contentCard('cafe');
  await settle();
  const field = (dialog, label) => byLabel({children: dialog.body.children, attrs: {}}, label);
  const press = name => all(card).find(n => n.tag === 'button' && n.textContent === name).fire('click');
  await press('New content draft');
  assert.equal(dialogs[0].title, 'New content draft');
  field(dialogs[0], 'Title').value = 'Best brunch near the station';
  field(dialogs[0], 'Draft text').value = 'Come early.';
  await save(dialogs[0]);
  await press('Edit');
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
