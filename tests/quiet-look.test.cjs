'use strict';
// A quieter look: the main button is ink, not the accent. The accent stays for links, the focus ring and "you" in charts.
// The colours are read from theme.css and their contrast is worked out here with the WCAG formula, in both themes.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.join(__dirname, '../site/app');
const read = name => fs.readFileSync(path.join(APP, name), 'utf8');
const bare = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const sheets = fs.readdirSync(APP).filter(f => f.endsWith('.css'));

// The tokens of one theme: the light ones, with the dark ones laid over them.
function tokens(dark) {
  const css = bare(read('theme.css')), found = {};
  const light = /:root \{([\s\S]*?)\n\}/.exec(css)[1], night = /:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/.exec(css)[1];
  for (const part of dark ? [light, night] : [light]) for (const [, name, value] of part.matchAll(/(--[\w-]+):\s*([^;]+);/g)) found[name] = value.trim();
  return found;
}
const rgb = hex => { const full = hex.length === 4 ? '#' + [...hex.slice(1)].map(c => c + c).join('') : hex; return [1, 3, 5].map(i => parseInt(full.slice(i, i + 2), 16)); };
const linear = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
const light = c => { const [r, g, b] = c.map(linear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const over = (top, under, alpha) => top.map((v, i) => Math.round(v * alpha + under[i] * (1 - alpha)));
// The declarations of the first rule whose selector is exactly this one.
function rule(css, selector) {
  const at = bare(css).split('}').map(part => part.split('{')).find(([sel]) => sel && sel.trim().split(/\s*,\s*/).includes(selector));
  assert.ok(at, 'no rule for ' + selector);
  return at[1];
}

test('the main button has its own ink colours in both themes', () => {
  for (const dark of [false, true]) {
    const t = tokens(dark), name = dark ? 'dark' : 'light';
    for (const token of ['--main', '--main-hover', '--on-main']) assert.match(t[token] || '', /^#[0-9a-f]{6}$/i, name + ' ' + token);
    const [main, hover, on, paper, card] = ['--main', '--main-hover', '--on-main', '--paper', '--card'].map(k => rgb(t[k]));
    assert.ok(contrast(on, main) >= 4.5, name + ': words on the main button ' + contrast(on, main).toFixed(2));
    assert.ok(contrast(on, hover) >= 4.5, name + ': words on the main button under the pointer ' + contrast(on, hover).toFixed(2));
    for (const under of [paper, card]) {
      assert.ok(contrast(main, under) >= 3, name + ': the button against its page');
      // A switched-off button is drawn at the opacity of .btn:disabled.
      const faded = Number(/opacity:\s*([.\d]+)/.exec(rule(read('app.css'), '.btn:disabled'))[1]);
      assert.ok(contrast(over(on, under, faded), over(main, under, faded)) >= 4.5, name + ': words on a switched-off main button');
    }
    // The accent is another colour than the button: it stays for links and the focus ring.
    assert.notEqual(t['--main'], t['--solid'], name); assert.notEqual(t['--main'], t['--brand'], name);
    assert.ok(contrast(rgb(t['--solid']), paper) >= 3, name + ': the focus ring against the page');
  }
});

test('main buttons are drawn with the ink colours, never with the accent', () => {
  const app = read('app.css'), parts = read('parts.css');
  for (const [css, selector] of [[app, '.btn'], [parts, '.p-btn.is-main']]) {
    const body = rule(css, selector);
    assert.match(body, /background:\s*var\(--main\)/, selector); assert.match(body, /color:\s*var\(--on-main\)/, selector);
    assert.doesNotMatch(body, /--solid|--brand/, selector);
  }
  for (const [css, selector] of [[app, '.btn:hover'], [parts, '.p-btn.is-main:hover'], [read('classic-home.css'), '.btn.start-check:hover']]) {
    const body = rule(css, selector);
    assert.match(body, /background:\s*var\(--main-hover\)/, selector); assert.match(body, /color:\s*var\(--on-main\)/, selector);
  }
  assert.match(rule(app, ':focus-visible'), /outline:\s*2px solid var\(--solid\)/, 'the focus ring keeps the accent');
  assert.match(rule(app, '.btn.link'), /color:\s*var\(--brand\)/, 'a link keeps the accent');
});

test('no coloured shadow under a main button', () => {
  for (const file of sheets) {
    for (const [, selector, body] of bare(read(file)).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/\.btn\b|\.p-btn\b|\.start-check\b/.test(selector) || /\.pc\b/.test(selector)) continue;
      assert.doesNotMatch(body, /box-shadow:[^;]*var\(--(brand|solid)/, file + ': ' + selector.trim());
    }
  }
  assert.doesNotMatch(read('motion.css'), /\.btn\.(primary|solid)/, 'no page draws .btn.primary or .btn.solid');
});
