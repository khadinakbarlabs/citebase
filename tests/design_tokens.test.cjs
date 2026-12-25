// Keeps the dashboard on one design system: text sizes and corner radii come from the tokens in theme.css,
// so a new page cannot quietly bring its own sizes back.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'site', 'app');
const files = fs.readdirSync(dir).filter((name) => name.endsWith('.css') && name !== 'theme.css');
const MAX_FREE_TEXT_PX = 30; // bigger numbers are one-off display figures (scores, counters)

function declarations(css, property) {
  const found = [];
  const pattern = new RegExp(`${property}:\\s*([^;}]+)`, 'g');
  let match;
  while ((match = pattern.exec(css))) found.push(match[1].trim());
  return found;
}

function toPx(value) {
  const match = /^(\d*\.?\d+)(px|rem)$/.exec(value.replace(/\s*!important$/, ''));
  if (!match) return null;
  return Number(match[1]) * (match[2] === 'rem' ? 16 : 1);
}

test('text sizes use the shared type scale', () => {
  const offenders = [];
  for (const name of files) {
    const css = fs.readFileSync(path.join(dir, name), 'utf8');
    for (const value of declarations(css, 'font-size')) {
      const px = toPx(value);
      if (px !== null && px >= 9 && px <= MAX_FREE_TEXT_PX) offenders.push(`${name}: font-size:${value}`);
    }
  }
  assert.deepStrictEqual(offenders, [], 'use var(--fs-*) from theme.css');
});

test('corner radii use the shared radius tokens', () => {
  const offenders = [];
  for (const name of files) {
    const css = fs.readFileSync(path.join(dir, name), 'utf8');
    for (const value of declarations(css, 'border-radius')) {
      const px = toPx(value);
      if (px !== null && px >= 5) offenders.push(`${name}: border-radius:${value}`);
    }
  }
  assert.deepStrictEqual(offenders, [], 'use var(--r), --r-md, --r-sm, --r-xs or --r-pill from theme.css');
});

test('the consistency layer is the last stylesheet the dashboard loads', () => {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((match) => match[1]);
  assert.strictEqual(sheets[sheets.length - 1], 'consistency.css');
});

// Only a real iPhone draws these fields wider than their window, so no browser on a computer can catch a missing rule.
test('date and time fields stay inside their window on a phone', () => {
  const css = fs.readFileSync(path.join(dir, 'consistency.css'), 'utf8');
  const phone = /@media \(max-width: 768px\), \(pointer: coarse\) \{([\s\S]*?)\n\}/.exec(css);
  const rule = phone && /input:is\(\[type="date"\], \[type="time"\]\) \{([^}]*)\}/.exec(phone[1]);
  assert.ok(rule, 'the phone part of consistency.css has a rule for date and time fields');
  for (const needed of [/(?<!-)appearance: none/, /-webkit-appearance: none/, /min-width: 0/, /max-width: 100%/]) assert.match(rule[1], needed);
  const types = fs.readdirSync(dir).filter((name) => name.endsWith('.js'))
    .flatMap((name) => [...fs.readFileSync(path.join(dir, name), 'utf8').matchAll(/type: ?'(datetime-local|month|week)'/g)].map((m) => `${name}: ${m[1]}`));
  assert.deepStrictEqual(types, [], 'a new kind of date field needs the same rule');
});
