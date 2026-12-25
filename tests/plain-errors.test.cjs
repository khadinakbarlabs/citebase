'use strict';
// The service words its refusals for AI assistants. The dashboard must never show those words to a person.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CB = require('./browser/_plain_words.cjs');
const CODE_WORD = /\b[a-z]+(?:_[a-z0-9]+)+\b/;

test('the AI check refusal for an unfinished project names the fix, not the tool', () => {
  const raw = "Project 'saaspedia-io' needs a saved question list and brand name first. Save them with save_results (panel and brand), then ask again.";
  const plain = CB.plainError(raw);
  assert.strictEqual(plain.kind, 'setup');
  assert.strictEqual(CB.plainMessage(raw), 'This project isn’t set up yet. Add your brand name and the questions buyers ask. Then you can run an AI check.');
});

test('a refusal that opens with a code name gets the general message, never half a sentence', () => {
  assert.strictEqual(CB.plainMessage("project works only with pack 'ai_check' or 'ai_check_pilot' (and no items). For other jobs leave project empty."),
    'Citebase could not do that. Try again. If it keeps happening, start it again from the project page.');
  assert.strictEqual(CB.plainMessage('Citebase only reads results from its own Actors. Pass dataset_ids from a Citebase run.'),
    'Citebase only reads results from its own Actors.');
});

test('a message with no code words is shown as written', () => {
  assert.strictEqual(CB.plainError('No saved project called acme.'), null);
  assert.strictEqual(CB.plainMessage('Today’s send limit (20) is reached. Send the rest tomorrow.'), 'Today’s send limit (20) is reached. Send the rest tomorrow.');
});

test('every refusal the service can send reaches a person without code words', () => {
  const messages = [];
  for (const file of fs.readdirSync(path.join(ROOT, 'connector')).filter(name => name.endsWith('.py'))) {
    const text = fs.readFileSync(path.join(ROOT, 'connector', file), 'utf8');
    for (const match of text.matchAll(/raise \w+\(\s*f?"([^"]{15,})"(?:\s*\n?\s*f?"([^"]*)")?/g)) messages.push(match[1] + (match[2] || ''));
  }
  assert.ok(messages.length > 50, 'found the service messages');
  const coded = messages.filter(message => CODE_WORD.test(message));
  assert.ok(coded.length > 20, 'some of them name tools or settings');
  for (const message of coded) {
    const shown = CB.plainMessage(message);
    assert.ok(!CODE_WORD.test(shown), 'still shows a code word: ' + shown + ' <= ' + message);
    assert.ok(shown.length > 10, 'something is shown for: ' + message);
  }
});

// What a check costs is explained in the Glossary. The dashboard never says it, not even in an error.
const CHARGE_WORD = /\b(?:charge[sd]?|charging|costs?|paid|spending|billing|credits?|prepaid|allowances?|budget)\b|\$/i;
test('every refusal the service can send reaches a person without a word about charges', () => {
  const messages = [];
  for (const file of fs.readdirSync(path.join(ROOT, 'connector')).filter(name => name.endsWith('.py'))) {
    const text = fs.readFileSync(path.join(ROOT, 'connector', file), 'utf8');
    for (const match of text.matchAll(/raise \w+\(\s*((?:f?"[^"]*"\s*)+)/g)) messages.push([...match[1].matchAll(/"([^"]*)"/g)].map(m => m[1]).join(''));
  }
  const about = messages.filter(message => CHARGE_WORD.test(message));
  assert.ok(about.length > 8, 'some of them speak about charges');
  for (const message of about) {
    const shown = CB.plainMessage(message);
    assert.ok(!CHARGE_WORD.test(shown), 'still speaks about charges: ' + shown + ' <= ' + message);
    assert.ok(shown.length > 10, 'something is shown for: ' + message);
  }
});

test('a schedule refusal says what to change, without amounts', () => {
  assert.strictEqual(CB.plainMessage("A spending limit of $1.00 a month is below one run's limit of $2.50. Raise it or track less."),
    'These checks are more than this schedule\u2019s saved monthly limit. Ask fewer questions, pick fewer AI tools or track less, then try again.');
  assert.strictEqual(CB.plainMessage("This project's monthly check allowance was reached. No further checks started."),
    'This schedule has used all its checks for this month. It starts again next month.');
});

test('words the person typed stay in a message, also when they are about a price', () => {
  const raw = "The question 'How much does payroll cost?' is already on the list.";
  assert.strictEqual(CB.plainMessage(raw), raw);
  for (const own of ["Question 'What's the best app that costs less?' is already saved.", 'Question "Which app\u2019s plan costs less?" is already saved.',
    'Question \u201cIs the \u2018free\u2019 plan really free?\u201d is already saved.', 'Search terms must be 80 characters or fewer: best credit union near me',
    "Questions 'who's cheap' and 'what does it cost' are the same.", 'Write a shorter question: What does a credit check cost?'])
    assert.strictEqual(CB.plainMessage(own), own);
});

test('quotes and colons do not let a sentence about our own charges through', () => {
  for (const raw of ["The project's check is a paid one and isn't started.", "'Acme' costs more this month.", 'This is a paid check: ask first',
    'Read this first: it is a paid check on your account.', "'One' and the paid 'two' are ready."])
    assert.doesNotMatch(CB.plainMessage(raw), /paid|costs/, raw);
  assert.strictEqual(CB.plainText("The question 'Is it free? What does it cost?' is saved. This is a paid check."), "The question 'Is it free? What does it cost?' is saved.");
});

test('a tip from the service keeps only the sentences a person can use', () => {
  assert.strictEqual(CB.plainText('Look at your answers first. This is a paid check: call quote_cost and wait for a yes.'), 'Look at your answers first.');
  assert.strictEqual(CB.plainText('Call quote_cost.'), '');
  assert.strictEqual(CB.plainText(null), '');
});

test('a connection that could not be checked stays calm and shows no service wording', () => {
  const tile = CB.connectionTrouble({ error: 'Could not confirm this Google operation. Check project history before retrying an import, or reconnect Google.', unchecked: true }, 'Reconnect');
  assert.strictEqual(tile.tone, 'unread');
  assert.strictEqual(tile.label, 'Couldn’t check');
  assert.strictEqual(tile.store, '', 'only a store problem goes above the tiles');
  assert.ok(!/Google operation|project history/.test(tile.detail));
});

test('a failed action on a connection keeps a short reason and one reconnect hint', () => {
  const google = CB.connectionTrouble({ error: 'Could not confirm this Google operation. Check project history before retrying an import, or reconnect Google.' }, 'Reconnect');
  assert.strictEqual(google.label, 'Needs action');
  assert.strictEqual(google.detail, 'Google didn’t finish that. Look at this project\u2019s history before importing again. If it keeps happening, reconnect Google.');
  const slack = CB.connectionTrouble({ error: 'Slack refused the channel.' }, 'Reconnect Slack');
  assert.strictEqual(slack.detail, 'Slack refused the channel. If it keeps happening, choose Reconnect Slack.');
});

test('every connection tile uses the shared rule', () => {
  const dir = path.join(ROOT, 'site/app');
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.js') && !name.startsWith('bundle.'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.ok(!/label: 'Needs action', detail: state\.error/.test(text), file + ' shows a raw error on its tile');
  }
});
