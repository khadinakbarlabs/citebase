'use strict';
// Settings › AI assistants (site/app/settings-ui.js): one quiet list, a row for each assistant (the line that opens its
// steps, its copy button, then the steps, in that order on the page as on the screen), and the things to ask said once.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {h, clear, all} = require('./browser/_dom.cjs');

const APP = path.join(__dirname, '../site/app');
const read = file => fs.readFileSync(path.join(APP, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const bare = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const cls = (root, name) => all(root).filter(n => n.tag !== '#text' && n.classList.contains(name));
const tags = (root, tag) => all(root).filter(n => n.tag === tag);
const within = (node, tag) => { for (let up = node.parentNode; up; up = up.parentNode) if (up.tag === tag) return true; return false; };
// The three parts of a row, as the page holds them: the line to press, the holder of the copy button, the steps.
const parts = row => ({line: row.children[0], act: row.children[1], steps: row.children[2], copy: tags(row.children[1], 'button')[0]});
const RULE = 'Every email waits for your yes, unless you turn on autopilot.';
const NAMES = ['ChatGPT', 'Claude', 'Claude Code', 'Cursor', 'Codex', 'Gemini CLI', 'VS Code', 'Windsurf', 'Hermes', 'Other'];

// The real assistants, steps and questions; a stand-in for the clipboard.
function page(over) {
  const copied = [];
  const CB = {h, clear, hasProjectWork: true, demo: false, cfg: {}, icon: name => h('svg', {'data-icon': name}),
    logoTile: id => h('span', {class: 'lt', 'data-logo': id, 'aria-hidden': 'true'}),
    flows: {setupAddress: 'https://citebase.dev/mcp', copy: (text, btn, said) => copied.push({text, btn, said})}};
  const context = vm.createContext({window: {CB}, document: {getElementById: () => null, querySelector: () => null, addEventListener() {}}, URLSearchParams, location: {hash: '', search: ''}});
  for (const file of ['settings-models.js', 'guide.js', 'settings-ui.js']) vm.runInContext(read(file), context, {filename: file});
  if (over) CB.guide = {...CB.guide, ...over};
  const body = h('div', {});
  CB.settingsUI.assistants(body, {brand: {domain: 'acme.example'}}, 'acme');
  const cards = CB.settingsModels.assistantCards(CB.guide.clients, CB.guide.address);
  return {CB, body, copied, cards, rows: all(body).filter(n => n.attrs && 'data-assistant' in n.attrs)};
}

test('every assistant is one row of one list: the line that opens its steps, its copy button, then the steps', () => {
  const {rows, cards, body} = page();
  assert.deepEqual(rows.map(r => r.attrs['data-assistant']), NAMES);
  assert.equal(new Set(rows.map(r => r.parentNode)).size, 1, 'one list');
  assert.equal(rows[0].parentNode.tag, 'ul');
  assert.deepEqual(cls(body, 'c6-card'), [], 'no grid of cards');
  assert.deepEqual(tags(body, 'details'), [], 'a fold of the browser would put the copy button after the steps');
  rows.forEach((row, i) => {
    const card = cards[i], {line, act, steps, copy} = parts(row);
    assert.equal(row.tag, 'li');
    assert.ok(!('aria-label' in row.attrs), 'the line to press says the name; the row does not say it a second time');
    // Page order is seen order: the Tab key and a screen reader meet the line, the copy button, then the steps.
    assert.deepEqual(row.children.map(n => n.tag), ['button', 'span', 'div']);
    assert.ok(act.classList.contains('c6-as-act') && steps.classList.contains('c6-as-body'));
    assert.deepEqual([line.attrs.type, line.attrs['aria-expanded'], line.attrs['aria-controls']], ['button', 'false', steps.attrs.id]);
    assert.ok(steps.attrs.id && steps.hidden, 'the steps start closed');
    for (const word of [card.name, card.kind, 'Steps']) assert.ok(line.textContent.includes(word), card.name + ': the line says ' + word);
    assert.ok(!('aria-label' in line.attrs), 'so its name for a screen reader is the words in sight');
    assert.equal(tags(line, 'svg').filter(n => n.attrs['data-icon'] === 'chev').length, 1, 'one arrow');
    assert.deepEqual(tags(steps, 'li').map(li => li.textContent), Array.from(card.steps), 'the numbered steps');
    assert.equal(tags(steps, 'ol').length, 1);
    assert.equal(tags(cls(steps, 'copybox')[0], 'code')[0].textContent, card.copy, 'what gets copied, in sight');
    assert.deepEqual(tags(row, 'button'), [line, copy], 'two buttons: the line and the copy button, neither inside the other');
    assert.equal(copy.textContent, card.copyLabel);
    assert.equal(copy.attrs['aria-label'], card.copyLabel + ' for ' + card.name);
    assert.equal(copy.attrs.type, 'button');
  });
  const ids = rows.map(row => parts(row).steps.attrs.id);
  assert.equal(new Set(ids).size, ids.length, 'every row points at its own steps');
});

test('pressing the line opens its steps and pressing it again closes them; the other rows stay as they are', async () => {
  const {rows} = page();
  const first = parts(rows[0]), second = parts(rows[1]);
  await first.line.fire('click');
  assert.deepEqual([first.line.attrs['aria-expanded'], first.steps.hidden], ['true', false]);
  assert.deepEqual([second.line.attrs['aria-expanded'], second.steps.hidden], ['false', true]);
  await second.line.fire('click');
  assert.deepEqual([first.steps.hidden, second.steps.hidden], [false, false], 'two rows can be open together');
  await first.line.fire('click');
  assert.deepEqual([first.line.attrs['aria-expanded'], first.steps.hidden], ['false', true]);
});

test('the copy button of a row copies what it copied before: the address, the command or the setup', async () => {
  const {rows, cards, copied} = page();
  for (const row of rows) await parts(row).copy.fire('click');
  assert.deepEqual(copied.map(c => c.text), plain(cards.map(c => c.copy)));
  assert.ok(copied.every((c, i) => c.btn === parts(rows[i]).copy && c.said === undefined), 'the pressed button says Copied, with the usual words');
  assert.equal(copied[0].text, 'https://citebase.dev/mcp');
  assert.match(copied[2].text, /^claude mcp add /);
  assert.match(copied[3].text, /"mcpServers"/);
});

test('the guide of an assistant opens in a new tab, and says whose guide it is', () => {
  const {rows} = page();
  const links = rows.map(row => tags(row, 'a')[0]);
  assert.deepEqual(links.map(a => a.textContent.replace(/\s*↗$/, '')), ['ChatGPT guide', 'Claude guide', 'Claude Code guide', 'Cursor guide', 'Codex guide',
    'Apify guide', 'Apify guide', 'Apify guide', 'Hermes guide', 'Apify guide']);
  for (const a of links) assert.deepEqual([a.attrs.target, a.attrs.rel, /^https:\/\//.test(a.attrs.href)], ['_blank', 'noopener noreferrer', true]);
});

test('the things to ask stand once, under the list, and each copies its own question', async () => {
  const {body, rows, copied, CB} = page();
  const titles = all(body).filter(n => /^h[1-6]$/.test(n.tag) && n.textContent === 'Things to ask');
  assert.equal(titles.length, 1);
  assert.equal(titles[0].tag, 'h3');
  assert.equal(body.textContent.split('Things to ask').length - 1, 1, 'said once on the page');
  assert.ok(rows.every(row => !row.textContent.includes('How healthy is my site?')), 'no row repeats them');
  const part = titles[0].parentNode, asks = CB.settingsModels.asks('acme', 'acme.example');
  assert.equal(part.tag, 'section');
  assert.equal(part.attrs['aria-labelledby'], titles[0].attrs.id);
  assert.ok(all(body).indexOf(part) > all(body).indexOf(rows[rows.length - 1]), 'after the assistants');
  const buttons = tags(part, 'button');
  assert.deepEqual(tags(part, 'li').map(li => tags(li, 'b')[0].textContent), plain(asks.map(a => a.title)));
  assert.deepEqual(buttons.map(b => [b.textContent, b.attrs['aria-label']]), plain(asks.map(a => ['Copy', 'Copy: ' + a.title])));
  for (const b of buttons) await b.fire('click');
  assert.deepEqual(copied.map(c => [c.text, c.said]), plain(asks.map(a => [a.text, 'Copied. Paste it into your assistant.'])));
});

test('the page opens with one short paragraph on the left: the same Apify account, and the rule about emails', () => {
  const {body} = page();
  const head = cls(body, 'head')[0], title = tags(head, 'h2')[0], words = tags(head, 'p');
  assert.equal(title.textContent, 'AI assistants');
  assert.equal(words.length, 1);
  assert.equal(words[0].parentNode, title.parentNode, 'under the title, not beside it');
  assert.notEqual(title.parentNode, head, 'the title and its paragraph are one block of the heading row');
  assert.match(words[0].textContent, /same Apify account as this dashboard/);
  assert.ok(words[0].textContent.endsWith(RULE));
  assert.ok(!('hidden' in words[0].attrs) && !words[0].classList.contains('sr-only'), 'in sight');
  assert.deepEqual(cls(body, 'c6-same'), [], 'no second grey line');
  assert.equal(tags(body, 'p').length, 1, 'one paragraph on the whole page');
});

test('with no assistants to list there is one calm line, not an empty box', () => {
  const {body, rows} = page({clients: {}});
  assert.equal(rows.length, 0);
  assert.ok(tags(body, 'ul').every(ul => ul.children.length > 0), 'no empty list');
  const lines = tags(body, 'p').filter(p => p.parentNode === body);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].textContent, 'The list of assistants did not load. Reload the page to try again.');
  assert.equal(all(body).filter(n => n.textContent === 'Things to ask' && n.tag === 'h3').length, 1, 'the questions still stand');
});

test('every button on the page is a quiet one, and no text shouts', () => {
  const {body} = page();
  const buttons = tags(body, 'button');
  assert.equal(buttons.length, NAMES.length * 2 + 4);
  // A line that opens steps is drawn as a row, not as a button; every drawn button is the quiet outline.
  for (const b of buttons) assert.ok(b.classList.contains('c6-as-line') || (b.classList.contains('btn') && b.classList.contains('ghost')), b.textContent);
  assert.doesNotMatch(body.textContent, /!|seamless|unlock|supercharge|elevate/i);
});

test('the sheet holds the list, wraps long commands and drops the rules of the old cards', () => {
  const css = bare(read('settings.css'));
  for (const gone of ['.c6-assist', '.c6-ask-t', '.c6-same', '.c6-asks li']) assert.ok(!css.includes(gone), gone + ' is gone');
  assert.match(css, /\.c6-list>li\+li\{border-top:1px solid var\(--line\)\}/, 'hairlines between rows only, not between the steps inside one');
  // A long command or a block of setup wraps inside its box: the rows use the fold of the assistant's door.
  const {rows} = page();
  for (const row of rows) assert.ok(cls(row, 'copybox')[0].parentNode.classList.contains('as-steps'));
  assert.match(bare(read('parts.css')), /\.as-steps \.copybox code \{ white-space: pre-wrap; overflow-wrap: anywhere;/);
  assert.match(css, /\.c6-as-body\{[^}]*max-width:64ch[^}]*overflow-wrap:anywhere/);
  assert.match(css, /@media \(max-width:600px\)\{[^\n]*\.c6-as\{grid-template-columns:minmax\(0,1fr\)\}/, 'a phone stacks the name, the button and the steps');
  assert.match(css, /\.c6-as-body\{grid-column:1\/-1;/, 'on a wide screen the steps take the whole row, under the line and the button');
  assert.doesNotMatch(css, /\.c6-as[^{]*summary/, 'nothing is left of the browser fold');
  assert.match(css, /\.c6-as-line\[aria-expanded="true"\] \.c6-chev\{transform:rotate\(90deg\)\}/, 'the arrow turns, nothing else moves');
});
