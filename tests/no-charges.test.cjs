'use strict';
// The dashboard never talks about what a check costs: the separate Glossary page explains that. This test reads every
// text in site/app and fails when one speaks about our own charges. The customer's own prices, and the prices in the
// sample customers' content, are fine: those are in the short list below.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.join(__dirname, '../site/app');
const CHARGES = new RegExp('\\b(?:charge[sd]?|charging|costs?|costing|prices?|priced|pricing|fees?|paid|pays?|paying|payments?|spend(?:s|ing)?|spent|' +
  'billing|billed|bills?|credits?|prepaid|usage|allowances?|overages?|budgets?|cents?|dollars?|money|free|compute)\\b|\\$(?=\\s|\\d|$)|\\bon your (?:own )?Apify account\\b', 'i');

// [file, the texts that may stay, why]. Every line must still match something, so the list cannot go stale.
const ALLOWED = [
  ['demo.js', /payroll|gusto|pricing|^price$|can quote prices/i, 'the made-up customers, their pages, their searches and AI answers about them'],
  ['setup-sample.js', /wedding cake|^Prices are only in pictures$|^Write the prices as normal text/, 'the made-up bakery of the practice setup, with its own prices'],
  ['sample-work.js', /payroll|for a link/i, 'the made-up customer\'s emails, and the rule never to pay for a link'],
  ['question-drafts.js', /^How much |^ cost$/, 'questions buyers ask about the customer\'s own prices'],
  ['business-card.js', /^(?:Price, if you show one|From £20)$/, 'the customer\'s own price, as their website shows it'],
  ['setup-screens.js', /^What you sell, with prices$/, 'the customer\'s own prices, read from their website'],
  ['audit-words.js', /pric(?:e|ing)|^Money pages linked/i, 'what the website check says about the customer\'s own prices page'],
  ['work.js', /^(?:No pricing or comparison page found|Asked for payment)$/, 'the customer\'s prices page, and a website that asks the customer for payment'],
  ['replies.js', /^(?:Asked for money: you decide| for money \(you decide\))$/, 'a website that asks the customer for payment'],
  ['outreach-page.js', /^ for money$/, 'a website that asks the customer for payment'],
  ['sample-plan.js', /with prices, |payroll app pricing|Never pay for links/, 'the customer\'s own page, a sample search, and the rule never to pay for a link'],
  ['search-sample.js', /^(?:free ?| pricing)$/, 'made-up searches in the sample chart'],
  ['site-health.js', /^Real loading speed of your home, pricing and comparison pages\.$/, 'the customer\'s own prices page'],
  ['traffic-sources.js', /^Stripe billing$/, 'the name of a page the customer\'s own visitors come back from'],
  ['onboarding.js', /your own visitors coming back after paying/, 'the customer\'s own visitors who paid the customer']
];

// Every quoted text in a script, with the line it is on and the code just before it. Comments and patterns are left out.
function texts(code) {
  const found = [];
  let i = 0, before = '';
  const lineOf = at => code.slice(0, at).split('\n').length;
  while (i < code.length) {
    const two = code.slice(i, i + 2), char = code[i];
    if (two === '//') { i = code.indexOf('\n', i); if (i < 0) break; continue; }
    if (two === '/*') { i = code.indexOf('*/', i) + 2; continue; }
    if (char === "'" || char === '"' || char === '`') {
      const start = i++;
      let text = '';
      while (i < code.length && code[i] !== char) {
        if (code[i] === '\\') { text += code[i + 1] === 'n' ? ' ' : code[i + 1]; i += 2; }
        else if (char === '`' && code.slice(i, i + 2) === '${') { let depth = 1; i += 2; while (depth) { if (code[i] === '{') depth++; if (code[i] === '}') depth--; i++; } text += '\u2026'; }
        else text += code[i++];
      }
      i++;
      found.push({text, before, line: lineOf(start)});
      before = '""';
      continue;
    }
    if (char === '/' && /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\breturn|\btypeof|\bcase)\s*$/.test(before)) {
      let set = false;
      for (i++; i < code.length && (set || code[i] !== '/'); i++) { if (code[i] === '\\') i++; else if (code[i] === '[') set = true; else if (code[i] === ']') set = false; }
      i++;
      before = '""';
      continue;
    }
    before = (before + char).slice(-40);
    i++;
  }
  return found;
}
// A code or an address ('missing-billing-info', '/pricing') is a name, unless it is put on the page as text. So is a word
// that is only compared with. Every other single word counts: el.textContent = 'paid', h('b', {}, 'free'), return 'fees'.
const SHOWN = /(?:\b(?:text|title|label|placeholder|hint|note|help|sub|lede)|'aria-label'|"")\s*:\s*$|\bnote\($/;
const isStyle = before => /\bclass(?:Name)?\s*[:=]\s*$/.test(before);
const isName = item => /(?:[=!]==?|\bcase)\s*$/.test(item.before) ||
  (!/[\sA-Z\u2026$]/.test(item.text) && /\w[-_./]\w|^[/#.]/.test(item.text) && !SHOWN.test(item.before));
const withoutAddresses = text => text.replace(/\bhttps?:\/\/[^\s]+/g, '');

function problems(file) {
  const allowed = ALLOWED.filter(([name]) => name === file).map(([, pattern]) => pattern);
  return texts(fs.readFileSync(path.join(APP, file), 'utf8'))
    .filter(item => !isStyle(item.before) && !isName(item) && CHARGES.test(withoutAddresses(item.text)))
    .filter(item => !allowed.some(pattern => pattern.test(item.text)))
    .map(item => file + ':' + item.line + '  ' + item.text.slice(0, 160));
}

const scripts = fs.readdirSync(APP).filter(name => name.endsWith('.js') && !/^(?:bundle\.|config\.js$)/.test(name)).sort();

test('the reader finds texts and leaves out comments, patterns, styles, names and addresses', () => {
  const read = code => texts(code).filter(item => !isStyle(item.before) && !isName(item) && CHARGES.test(withoutAddresses(item.text))).map(item => item.text);
  assert.deepEqual(read("// a fee\n/* paid */ h('p', {text:'A paid check'})"), ['A paid check']);
  assert.deepEqual(read("x = /paid|fee's/.test(y); h('b', {class:'card billing', text:'Hi'})"), []);
  assert.deepEqual(read("a = {code:'missing-billing-info', page:'/pricing', href:'https://console.apify.com/billing', text:'billing'}; if (a.status === 'paid') b()"), ['billing']);
  assert.deepEqual(read("el.textContent = 'paid'; h('b', {}, 'free'); function f() { return 'fees'; } h('i', {title:'pre-paid'})"), ['paid', 'free', 'fees', 'pre-paid']);
  assert.deepEqual(read("h('p', {text:`It costs ${a}`, 'aria-label':'price'})"), ['It costs \u2026', 'price']);
  assert.deepEqual(read("'Up to ' + '$' + n; 'Runs on your Apify account'"), ['$', 'Runs on your Apify account']);
});

for (const file of scripts) {
  test(file + ' says nothing about our charges', () => assert.deepEqual(problems(file), []));
}

test('the dashboard page itself says nothing about our charges', () => {
  const page = fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const read = [...page.matchAll(/\b(?:aria-label|title|alt|placeholder|content)="([^"]*)"/g)].map(m => m[1])
    .concat(page.replace(/<[^>]*>/g, '\n').split('\n').map(line => line.trim())).filter(Boolean);
  assert.ok(read.includes('Citebase dashboard'));
  assert.deepEqual(read.filter(text => CHARGES.test(text)), []);
});

test('no style sheet writes a word about our charges on the page', () => {
  const styles = fs.readdirSync(APP).filter(name => name.endsWith('.css') && !name.startsWith('bundle.'));
  const written = css => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\bcontent\s*:\s*([^;}]*)/g)].flatMap(m => [...m[1].matchAll(/"([^"]*)"|'([^']*)'/g)].map(t => t[1] ?? t[2]));
  assert.deepEqual(written(".a::after{content:' (paid)'} .b{align-content:center}").filter(text => CHARGES.test(text)), [' (paid)']);
  for (const file of styles) assert.deepEqual(written(fs.readFileSync(path.join(APP, file), 'utf8')).filter(text => CHARGES.test(text)), [], file);
});

test('no script writes a dollar sign in front of a number', () => {
  for (const file of scripts) assert.doesNotMatch(fs.readFileSync(path.join(APP, file), 'utf8'), /\$\d/, file);
});

test('every line of the allowed list is still needed', () => {
  for (const [file, pattern] of ALLOWED) {
    const words = texts(fs.readFileSync(path.join(APP, file), 'utf8')).map(item => item.text);
    assert.ok(words.some(text => pattern.test(text) && CHARGES.test(text)), file + ' ' + pattern);
  }
});
