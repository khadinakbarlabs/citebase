'use strict';
// One motion language: three speeds and one curve, as tokens of theme.css. This scan reads every sheet of the dashboard
// and fails on a raw duration, on another curve, on a layout property that moves, and on a named animation nobody uses.
// The part that reads what the browser really runs is tests/browser/design_check_journey.py.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const bare = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const sheets = fs.readdirSync(APP).filter(f => f.endsWith('.css'));
const scripts = fs.readdirSync(APP).filter(f => f.endsWith('.js')).map(read).join('\n');

const SPEED = /^var\(--t-(quick|move|page)\)$/, CURVE = 'var(--ease)';
// A wait before a start is a part of one speed, so a row of things still follows the three speeds.
const WAIT = /^calc\(var\(--[\w-]+(, ?[\d.]+)?\) \* var\(--t-quick\) \/ \d+\)$|^calc\(var\(--t-(quick|move|page)\) (\*|\/) [\d.]+\)$|^var\(--t-(quick|move|page)\)$/;
// Endless loops keep a period of their own and run at a steady pace. Nothing else may.
const LOOPS = {sp: 'a spinner', 'bone-pulse': 'the blocks of a loading page', 'tour-pulse': 'the mark around the control a tour step asks for'};
// Not motion: a clock that brings the "did not load" words into sight after 15 seconds, also with less motion.
const TIMERS = ['load-lost 1ms 15s backwards !important'];
const LAYOUT = /^(all|width|height|min-width|max-width|min-height|max-height|top|left|right|bottom|inset(-[\w-]+)?|margin(-[\w-]+)?|padding(-[\w-]+)?|grid-template-(rows|columns)|flex-basis|font-size|border-width|gap)$/;
const TIME = /^-?(\d*\.)?\d+m?s$/;
const KEYWORD = /^(both|forwards|backwards|none|infinite|normal|reverse|alternate|alternate-reverse|running|paused|\d+)$/;

// Top-level parts of a value: "a .2s, b .3s" and "x cubic-bezier(.1, .2, .3, 1)" are not cut inside brackets.
function split(value, by) {
  const out = []; let depth = 0, part = '';
  for (const ch of value) {
    if (ch === '(') depth++; if (ch === ')') depth--;
    if (depth === 0 && (by === ' ' ? /\s/.test(ch) : ch === by)) { if (part.trim()) out.push(part.trim()); part = ''; } else part += ch;
  }
  if (part.trim()) out.push(part.trim());
  return out;
}
function declarations(css) {
  return [...bare(css).matchAll(/(?:^|[{;\s])((?:transition|animation)(?:-[a-z-]+)?)\s*:\s*([^;{}]+)/g)].map(m => [m[1], m[2].trim()]);
}
function keyframes(css) {
  const found = [];
  for (const m of bare(css).matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) found.push([m[1], m[2]]);
  return found;
}
const TOKENS = (() => { const line = read('theme.css').split('\n').find(l => /--ease:/.test(l)) || ''; return line; })();

test('three speeds and one curve stand on the token line of the theme', () => {
  const found = Object.fromEntries([...TOKENS.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
  assert.deepEqual(Object.keys(found).sort(), ['--ease', '--t-move', '--t-page', '--t-quick']);
  const ms = name => Number(/^(\d+)ms$/.exec(found[name])[1]);
  assert.ok(ms('--t-quick') >= 100 && ms('--t-quick') <= 150, 'a press or hover');
  assert.ok(ms('--t-move') >= 180 && ms('--t-move') <= 260, 'a row, panel or window');
  assert.ok(ms('--t-page') >= 300 && ms('--t-page') <= 400, 'a page change, a chart drawing in');
  assert.match(found['--ease'], /^cubic-bezier\(/);
  assert.doesNotMatch(read('theme.css'), /--fast\b/, 'the old name is gone, so nothing can use a fourth speed');
});

test('every transition names what moves, at one of the three speeds, on the one curve', () => {
  const wrong = [];
  for (const file of sheets) for (const [prop, value] of declarations(read(file))) {
    if (!prop.startsWith('transition') || /^none(\s*!important)?$/.test(value)) continue;
    if (prop !== 'transition') { wrong.push(`${file}: ${prop}: ${value} (write the whole transition in one line)`); continue; }
    for (const part of split(value, ',')) {
      const words = split(part, ' ');
      if (words.length !== 3 || !SPEED.test(words[1]) || words[2] !== CURVE) wrong.push(`${file}: transition: ${part}`);
      else if (LAYOUT.test(words[0])) wrong.push(`${file}: transition of ${words[0]}: only transform, opacity and colours move`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('every animation runs at one of the three speeds on the one curve; only endless loops are steady', () => {
  const wrong = [], used = new Set();
  for (const file of sheets) for (const [prop, value] of declarations(read(file))) {
    if (!prop.startsWith('animation') || /^none(\s*!important)?$/.test(value) || TIMERS.includes(value)) continue;
    if (prop === 'animation-delay') { if (!WAIT.test(value)) wrong.push(`${file}: ${prop}: ${value}`); continue; }
    if (prop === 'animation-name') { used.add(value); continue; }
    if (prop !== 'animation') { wrong.push(`${file}: ${prop}: ${value} (write the whole animation in one line)`); continue; }
    for (const part of split(value, ',')) {
      const words = split(part, ' '), name = words[0], rest = words.slice(1).filter(w => !KEYWORD.test(w));
      used.add(name);
      if (words.includes('infinite')) {
        if (!LOOPS[name] || !words.includes('linear') || rest.filter(w => TIME.test(w)).length !== 1) wrong.push(`${file}: the loop ${part}`);
        continue;
      }
      const [speed, ...more] = rest, curve = more.pop(), wait = more;
      if (!SPEED.test(speed || '') || curve !== CURVE || wait.length > 1 || (wait[0] && !WAIT.test(wait[0]))) wrong.push(`${file}: animation: ${part}`);
    }
  }
  assert.deepEqual(wrong, []);
  // Each loop of the short list is really there, so the list cannot grow stale.
  for (const name of Object.keys(LOOPS)) assert.ok(used.has(name), name + ' is on the list of loops and nothing runs it');
});

test('no sheet holds a raw duration or another curve outside the token line', () => {
  const wrong = [];
  for (const file of sheets) {
    const css = file === 'theme.css' ? bare(read(file)).replace(TOKENS, '') : bare(read(file));
    for (const m of css.matchAll(/cubic-bezier\([^)]*\)|steps\([^)]*\)|(?<![-\w])(?:ease-in-out|ease-in|ease-out|ease)(?![-\w])/g)) wrong.push(`${file}: ${m[0]}`);
    for (const [prop, value] of declarations(read(file))) {
      if (TIMERS.includes(value) || (prop === 'animation' && / infinite\b/.test(value))) continue;
      for (const word of split(value.replace(/,/g, ' '), ' ')) if (TIME.test(word)) wrong.push(`${file}: ${prop}: ${value}`);
    }
  }
  assert.deepEqual([...new Set(wrong)], []);
});

test('named animations: fourteen at most, each one used, none that moves the layout, no confetti', () => {
  const all = sheets.flatMap(file => keyframes(read(file)).map(([name, body]) => ({file, name, body})));
  const names = all.map(k => k.name);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], 'named twice');
  assert.ok(names.length <= 14, names.length + ' named animations: ' + names.join(', '));
  const css = sheets.map(f => bare(read(f))).join('\n');
  for (const {file, name, body} of all) {
    const run = new RegExp('animation(-name)?\\s*:[^;{}]*\\b' + name + '\\b');
    assert.ok(run.test(css) || new RegExp("['\"]" + name + "['\"]").test(scripts), `${file}: nothing runs @keyframes ${name}`);
    for (const [, prop] of body.matchAll(/[{;]\s*([a-z-]+)\s*:/g)) assert.doesNotMatch(prop, LAYOUT, `${file}: @keyframes ${name} moves ${prop}`);
  }
  for (const gone of ['fr-fall', 'mo-grow', 'shimmer', 'bone']) assert.ok(!names.includes(gone), gone);
  assert.doesNotMatch(css, /\.fr-confetti|\.fr-piece/, 'the confetti is gone from the sheets');
  assert.doesNotMatch(read('first-result.js'), /confetti|fr-piece|fr-fall/i, 'and from the first result');
});

test('less motion still stops everything, in one place, and no page sheet moves anything', () => {
  assert.match(bare(read('app.css')), /@media \(prefers-reduced-motion:reduce\)\{\*\{animation:none!important;transition:none!important\}\}/);
  assert.match(bare(read('system.css')), /@media \(prefers-reduced-motion: reduce\) \{ \*, \*::before, \*::after \{ animation: none !important; transition: none !important;/);
  for (const file of sheets.filter(f => f.startsWith('page-'))) assert.deepEqual(declarations(read(file)), [], file);
});
