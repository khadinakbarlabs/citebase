'use strict';
// Sentences that must stay true: who approves an email in both outreach modes, what the rivals number counts,
// one same set of steps to connect ChatGPT and Claude, and a privacy page that names every connection.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync, readdirSync} = require('node:fs');
const {join} = require('node:path');

const read = file => readFileSync(join(__dirname, '..', file), 'utf8');
const words = html => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/[`*]/g, '').replace(/\s+/g, ' ');
const landing = words(read('site/landing.html')), readme = words(read('README.md')), store = words(read('.actor/ACTOR_README.md'));
const guide = words(read('site/app/guide.js')), privacy = words(read('site/privacy.html')), terms = words(read('site/terms.html'));
const PLACES = {landing, readme, store, guide};

test('nothing promises that only a person approves emails: autopilot is named beside the promise', () => {
  const page = read('site/app/settings-ui.js');
  assert.doesNotMatch(page, /only emails you approved/i);
  assert.doesNotMatch(page, /outreach email needs your yes/);
  assert.match(terms, /By default, every outreach email needs your approval.*If you turn on autopilot/);
  assert.doesNotMatch(terms, /must be ones you have checked and approved/);
  assert.match(readme, /autopilot/i);
  assert.match(store, /autopilot/i);
  assert.doesNotMatch(landing, /Drafts wait for your yes\./);
});

test('the dashboard promises a yes for emails only where autopilot is named', () => {
  assert.doesNotMatch(read('site/app/waiting.js'), /Nothing is sent or published without your yes/);
  assert.doesNotMatch(read('site/app/waiting.js'), /pick instead of you/);
  assert.doesNotMatch(read('site/app/app.js'), /Nothing changes or sends without your yes/);
});

// The service saves "approval" as the mode of a new project, and turns autopilot on only with the person's yes
// (connector/work_offpage.py; tests/test_work_offpage.py). So one sentence is true everywhere.
test('the rule about emails is one sentence, the same on every page that names it', () => {
  const RULE = 'Every email waits for your yes, unless you turn on autopilot.';
  for (const file of ['outreach-page.js', 'settings-ui.js', 'waiting.js', 'connections.js', 'outlook.js', 'home-data.js', 'page-home.js', 'home.js'])
    assert.ok(read('site/app/' + file).includes(RULE), file);
  // The sign-in page is short now: its three ticked lines went, and with them its copy of this rule.
  assert.doesNotMatch(read('site/app/app.js'), /signin-points|waits for your yes/, 'the sign-in page');
  assert.equal(landing.split(RULE).length - 1, 2, 'the outreach card and the answer about Google');
  assert.ok(privacy.includes(RULE));
  assert.match(read('connector/work_offpage.py'), /"mode": "approval"/);
  for (const file of readdirSync(join(__dirname, '../site/app')).filter(f => f.endsWith('.js')))
    assert.doesNotMatch(read('site/app/' + file), /(?:emails? (?:needs?|waits?) (?:for )?your yes, unless you turned on|emails you approve\. Nothing is sent without your OK|Nothing is sent or published until you)/, file);
});

test('the landing page names as many AI tools as a check can ask', () => {
  const names = [...read('site/app/core.js').match(/CB\.ENGINES = \[([\s\S]*?)\]\];/)[0].matchAll(/\['[\w-]+', '([^']+)', 'e\d'/g)].map(m => m[1]);
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  assert.ok(names.length > 3, String(names));
  assert.match(landing, new RegExp('asked in up to ' + words[names.length] + ' AI tools'));
  const card = landing.match(/How often each AI tool recommends you: ([^.]+)\./)[1];
  assert.deepEqual(card.split(/, | and /).sort(), names.slice().sort());
  const list = read('site/landing.html').match(/<ul class="engines"[\s\S]*?<\/ul>/)[0], shown = names.filter(n => list.includes('</svg>' + n + '<')).length;
  assert.match(list, new RegExp('>and ' + (names.length - shown) + ' more<'));
});

test('sending fixes to GitHub is said in the words of a shop owner', () => {
  const texts = [...read('site/app/github.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(m => m[1]).filter(t => / /.test(t));
  assert.deepEqual(texts.filter(t => /\b(?:merg|branch|commit|pull request)/i.test(t)), [' waits on GitHub. GitHub calls it a pull request. It goes live after you or your developer accept it there.']);
  assert.doesNotMatch(read('site/app/connections.js') + read('site/app/connect-steps.js'), /pull request|is merged/i);
});

test('a check that does not fit talks about room, not about what is left of the month', () => {
  const usage = read('site/app/usage.js');
  assert.match(usage, /Your Apify account has room for a smaller check only\./);
  assert.doesNotMatch(usage, /has left this month|nothing left for/);
});

test('the rivals number counts how often a brand is named, so no page calls it picked or recommended', () => {
  assert.match(landing, /ranked by how often AI names them/);
  assert.doesNotMatch(landing, /how often AI recommends them|questions you lose\.|AI picks instead|picked instead/);
  const rivals = read('site/app/page-competitors.js');
  assert.match(rivals, /How often each brand is named in answers/);
  assert.doesNotMatch(rivals, /AI picks|AI recommends/);
});

test('the steps to connect ChatGPT and Claude are the same in all four places', () => {
  for (const [name, text] of Object.entries(PLACES)) {
    assert.doesNotMatch(text, /Developer mode/i, name);
    for (const step of ['Add custom MCP server', 'Create as a plugin', 'I understand and want to continue', 'OAuth']) assert(text.includes(step), name + ': ' + step);
    assert.match(text, /Business, Enterprise and Edu/, name);
    assert.match(text, /on the web/, name);
    assert.match(text, /Customize → Connectors/, name);
    assert.match(text, /Add custom connector/, name);
    assert.doesNotMatch(text, /Settings → Connectors/, name);
  }
  // The same card on the landing page must not promise the desktop app for ChatGPT.
  assert.doesNotMatch(landing, /ChatGPT\s*web and desktop/);
});

test('the privacy page names every app the dashboard can connect, with what stays after Disconnect', () => {
  const named = {bing: 'Bing Webmaster Tools', github: 'GitHub', google: 'Google', microsoft: 'Outlook (Microsoft)', shopify: 'Shopify',
    slack: 'Slack', webflow: 'Webflow', wordpress: 'WordPress'};
  const service = ['actor', 'mcp', 'problem', 'session'];
  const connected = readdirSync(join(__dirname, '../site/api')).filter(f => f.endsWith('.js')).map(f => f.slice(0, -3)).filter(f => !service.includes(f)).sort();
  assert.deepEqual(connected, Object.keys(named));
  for (const name of [...Object.values(named), 'IndexNow']) assert(privacy.includes(name), name);
  assert.match(privacy, /Last updated: 27 December 2026/);
  assert.match(privacy, /Limited Use requirements/);
  assert.match(privacy, /when a page shows an error, we count its kind and the page name\. We keep the count for at most 90 days\. The count holds no name, address, project or IP\./);
});

test('the privacy page says what each permission allows, as the code asks for it', () => {
  // [the file, the permission it must still ask for, what the page says about it]
  const facts = [
    ['site/api/microsoft.js', "scope:'offline_access Mail.Send Mail.ReadWrite User.Read'", 'Microsoft’s permission covers reading all your mail and changing it'],
    ['site/api/_lib/bing-webmaster.js', "SCOPE = 'webmaster.read'", 'Bing Webmaster Tools (read only)'],
    ['site/api/_lib/shopify-auth.js', "SCOPES = 'write_products,write_content'", 'does not ask for customers or orders'],
    ['site/api/webflow.js', "SCOPES='sites:read pages:read pages:write cms:read cms:write'", 'saved as a draft'],
    ['connector/work_indexnow.py', 'https://api.indexnow.org/indexnow', 'api.indexnow.org']];
  for (const [file, permission, said] of facts) {
    assert(read(file).includes(permission), file + ' asks for something else now: read the privacy page again');
    assert(privacy.includes(said), said);
  }
});
