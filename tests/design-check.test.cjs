'use strict';
// The design check, the part that reads the files. The rebuilt pages take every size, colour and shape from parts.css:
// their own sheets (page-*.css) may only place parts. The old sheets may shrink, never grow. The part that measures the
// drawn pages is tests/browser/design_check_journey.py.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const sheets = fs.readdirSync(APP).filter(f => f.endsWith('.css'));
const pages = sheets.filter(f => f.startsWith('page-'));
const bare = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const PLACING = /^(display|position|inset|top|bottom|left|right|z-index|order|gap|row-gap|column-gap|grid(-[\w-]+)?|flex(-[\w-]+)?|align-[\w-]+|justify-[\w-]+|place-[\w-]+|(min-|max-)?(width|height)|margin(-[\w-]+)?|overflow(-[\w-]+)?|text-align|scroll-margin(-[\w-]+)?|white-space|text-overflow|content-visibility|contain-intrinsic-size)$/;
const SPACES = new Set([0, 4, 8, 12, 16, 24, 32, 48]);

test('the sheet of a rebuilt page only places parts', () => {
  for (const file of pages) {
    const css = bare(read(file));
    assert.doesNotMatch(css, /!important/, file);
    for (const [, prop, value] of css.matchAll(/[{;]\s*([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
      assert.match(prop, PLACING, `${file}: ${prop}: ${value}. Sizes, colours and shapes belong in parts.css`);
      if (/^(margin|gap|row-gap|column-gap)/.test(prop))
        for (const [, n] of value.matchAll(/(-?\d*\.?\d+)px/g)) assert.ok(SPACES.has(Math.abs(Number(n))), `${file}: ${prop}: ${value} is off the 4px grid`);
    }
  }
});

// Lines of the older sheets. Lower a number when a sheet shrinks; raising one needs a reason in the pull request.
const LIMITS = JSON.parse(fs.readFileSync(path.join(__dirname, 'design-limits.json'), 'utf8'));
test('the older style sheets only get smaller', () => {
  for (const file of sheets.filter(f => !pages.includes(f) && f !== 'parts.css')) {
    const lines = read(file).split('\n').length;
    assert.ok(file in LIMITS.lines, `${file} is a new sheet: a new page places parts in page-<name>.css`);
    assert.ok(lines <= LIMITS.lines[file], `${file} has ${lines} lines, the limit is ${LIMITS.lines[file]}`);
  }
});
