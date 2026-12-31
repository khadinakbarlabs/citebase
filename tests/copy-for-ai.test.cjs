'use strict';
// "Copy for AI" (site/app/copy-for-ai.js): the page that is shown, as plain text for an AI assistant. Built from what is
// on the page already: no call is made, no price is said.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {h, clear, all, settle} = require('./browser/_dom.cjs');

const code = fs.readFileSync(path.join(__dirname, '../site/app/copy-for-ai.js'), 'utf8');

function page(over = {}) {
  const seen = {toasts: [], dialogs: [], written: []};
  const CB = {h, clear, demo: false, day: d => 'day ' + String(d).slice(0, 10), host: url => url.replace(/^https?:\/\//, '').replace(/\/$/, ''),
    toast: text => seen.toasts.push(text), done: (btn, text) => { btn.textContent = text; },
    flows: {dialog: (title, body, buttons) => { seen.dialogs.push({title, body, buttons}); return {close() {}}; }}, ...over.CB};
  const navigator = 'clipboard' in over ? {clipboard: over.clipboard} : {clipboard: {writeText: text => { seen.written.push(text); return Promise.resolve(); }}};
  const window = {CB};
  const document = {title: over.title || 'AI answers · Acme Payroll · Citebase'};
  const location = {origin: 'https://citebase.dev', pathname: '/app/', hash: over.hash || '#/p/acme-payroll/answers?dates=90', search: ''};
  vm.runInNewContext(code, {window, document, location, navigator, Promise});
  return {C: CB.copyForAI, seen, CB};
}
const DATA = {brand: {name: 'Acme Payroll', site: 'https://acmepayroll.example'}, dashboard_url: 'https://citebase.dev/app/#/p/acme-payroll/home',
  snapshots: [{snapshot: 'baseline', saved_on: '2026-11-14'}, {snapshot: '2026-12', saved_on: '2026-12-14'}]};
const shell = (body, data = DATA) => ({slug: 'acme-payroll', name: 'Acme Payroll', data, body});

test('the text opens with the project, the page, the last AI check and the link to this page', () => {
  const {C} = page();
  const text = C.text(shell(h('div', {}, h('h2', {}, 'Recommended in 15% of answers'))));
  assert.deepEqual(text.split('\n').slice(0, 5), ['Acme Payroll: AI answers', 'Website: acmepayroll.example', 'Last AI check: day 2026-12-14',
    'Dashboard: https://citebase.dev/app/#/p/acme-payroll/answers?dates=90', '']);
  assert.match(text, /\nRecommended in 15% of answers$/);
});

test('a project without an AI check says so, and an older engine still gets a link', () => {
  const {C} = page({hash: '#/p/desk/home'});
  const text = C.text({slug: 'desk', name: 'Desk', data: {brand: {}}, body: h('div', {})});
  assert.match(text, /^Desk: AI answers\nLast AI check: none yet\nDashboard: https:\/\/citebase\.dev\/app\/#\/p\/desk\/home$/);
  const sample = page({CB: {demo: true}, hash: '#/p/acme-payroll/home'}).C.text({slug: 'acme-payroll', name: 'Acme', data: {}, body: h('div', {})});
  assert.match(sample, /Dashboard: https:\/\/citebase\.dev\/app\/\?demo=1#\/p\/acme-payroll\/home$/);
});

test('numbers and names come out as they stand on the page: headings, lists, table rows, picture labels', () => {
  const {C} = page();
  const body = h('div', {},
    h('h2', {}, 'Who AI tools name'),
    h('p', {}, 'Named in ', h('b', {}, '12'), ' of 80 answers'),
    h('ul', {}, h('li', {}, 'PayFlow 41%'), h('li', {}, h('a', {href: '#/x'}, 'Gusto'), ' 22%')),
    h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Question'), h('th', {}, 'ChatGPT'))),
      h('tbody', {}, h('tr', {}, h('td', {}, 'Best payroll for small teams?'), h('td', {}, 'Named')))),
    h('div', {role: 'img', 'aria-label': 'Site health 71 of 100'}, h('span', {}, '71')),
    h('svg', {'aria-label': 'Trend: 12%, 15%, 19%'}, h('text', {}, '12')),
    h('svg', {}, h('text', {}, 'axis')));
  const lines = C.text(shell(body)).split('\n').slice(5);
  assert.deepEqual(lines, ['Who AI tools name', 'Named in 12 of 80 answers', '- PayFlow 41%', '- Gusto 22%', 'Question | ChatGPT',
    'Best payroll for small teams? | Named', 'Site health 71 of 100', 'Trend: 12%, 15%, 19%']);
});

test('what is not on screen, and what can only be pressed, is left out', () => {
  const {C} = page();
  const hidden = h('p', {}, 'hidden part');
  hidden.hidden = true;
  const body = h('div', {}, h('p', {}, 'Shown'), hidden, h('p', {'aria-hidden': 'true'}, 'decoration'),
    h('button', {type: 'button'}, 'Run AI check'), h('a', {class: 'btn ghost', href: '#'}, 'Open'), h('a', {class: 'p-btn is-text', href: '#'}, 'See all'),
    h('select', {}, h('option', {}, 'Last 90 days')), h('input', {value: 'typed'}), h('nav', {}, h('a', {href: '#'}, 'Questions')),
    h('details', {}, h('summary', {}, 'How this is counted'), h('p', {}, 'closed words')),
    h('details', {open: true}, h('summary', {}, 'Open fold'), h('p', {}, 'open words')),
    h('details', {}, h('summary', {'aria-label': 'What this number means'}, 'i'), h('p', {}, 'help words')),
    h('p', {}, 'Shown'), h('p', {}, '   '));
  assert.deepEqual(C.text(shell(body)).split('\n').slice(5), ['Shown', 'How this is counted', 'Open fold', 'open words', 'Shown']);
});

test('a very long page is cut at a whole line and says so', () => {
  const {C} = page();
  const body = h('div', {}, Array.from({length: 4000}, (_, i) => h('p', {}, 'Row ' + i + ' of a very long list of findings')));
  const text = C.text(shell(body));
  assert.ok(text.length < 21000, String(text.length));
  assert.match(text, /\nRow \d+ of a very long list of findings\n\(The rest of this page is left out\. Open the dashboard link to read it\.\)$/);
});

test('Copy for AI copies the page and says "Copied", without a call', async () => {
  const {C, seen} = page();
  const done = await C.run(shell(h('div', {}, h('p', {}, 'Recommended in 15% of answers'))));
  assert.equal(done, true);
  assert.equal(seen.written.length, 1);
  assert.match(seen.written[0], /^Acme Payroll: AI answers\n/);
  assert.deepEqual(seen.toasts, ['Copied']);
  assert.equal(seen.dialogs.length, 0);
  assert.doesNotMatch(code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), /CB\.(?:tool|work|apify|history)\(|fetch\(|XMLHttpRequest/);
  assert.doesNotMatch(seen.written[0], /\$|\bcost|\bprice/i);
});

test('when the browser refuses to copy, the text is shown in a window to copy by hand', async () => {
  for (const clipboard of [{writeText: () => Promise.reject(new Error('NotAllowedError'))}, {writeText: () => { throw new Error('blocked'); }}, undefined]) {
    const {C, seen} = page({clipboard});
    const done = await C.copy('Acme Payroll: Home', 'Copy for AI');
    await settle();
    assert.equal(done, false);
    assert.deepEqual(seen.toasts, []);
    const win = seen.dialogs[0], box = all(win.body).find(n => n.tag === 'textarea');
    assert.equal(win.title, 'Copy for AI');
    assert.equal(box.value, 'Acme Payroll: Home');
    assert.equal(box.readOnly, true);
    assert.equal(box.attrs['aria-label'], 'Text to copy');
    assert.ok(all(win.body).some(n => n.textContent === 'Your browser did not let Citebase copy this. Select the text below and copy it by hand.'));
    assert.deepEqual(Array.from(win.buttons, b => b.label), ['Close']);
  }
});

test('a button that copied says so for a moment', async () => {
  const {C} = page();
  const btn = h('button', {type: 'button'}, 'Copy');
  await C.copy('words', 'Copy the first question', btn);
  assert.equal(btn.textContent, 'Copied');
});

/* ---------- buttons that hold results: a number that swaps a chart, a share that filters, an answer that opens ---------- */
const APP = path.join(__dirname, '../site/app');
const source = file => fs.readFileSync(path.join(APP, file), 'utf8');
// The page's own h() writes words with textContent, which in a browser is a text node. The small test page keeps them aside.
function asInBrowser(root) {
  for (const node of all(root)) {
    if (node.tag === '#text' || !node._text) continue;
    const words = h('i', {}, node._text).children[0];
    node._text = '';
    node.insertBefore(words, node.children[0]);
  }
  return root;
}
const lines = (C, body) => C.text(shell(asInBrowser(body))).split('\n').slice(5);

test('Google with daily data: all four numbers are copied with their names, though each one is a button', () => {
  const {C} = page();
  // The real tile of the Google page (search.js): a button when its measure has daily data.
  const code = source('search.js'), from = code.indexOf('  function tile('), to = code.indexOf('  function dayCtr(');
  assert.ok(from > 0 && to > from, 'search.js still draws its numbers with tile()');
  const tile = vm.runInNewContext('(function (h, CB) {' + code.slice(from, to) + ' return tile; })')(h, {spark: () => h('svg', {'aria-hidden': 'true'})});
  const state = {metric: 'clicks', onmetric() {}}, change = text => h('span', {class: 'sr-delta delta up', text});
  const body = h('div', {}, h('div', {class: 'sr-kpis'},
    tile('Clicks', '1,204', change('▲ 12%'), null, [1, 2, 3], 'clicks', state),
    tile('Impressions', '30,112', change('▼ 3%'), 'Times Google showed your site', [1, 2, 3], 'impressions', state),
    tile('Click rate', '4.0%', null, null, [1, 2, 3], 'ctr', state),
    tile('Average position', '7.2', change('▲ 0.4'), '1 is the top result', [1, 2, 3], 'position', state)),
    h('button', {type: 'button', class: 'btn'}, 'Run AI check'), h('button', {type: 'button'}, 'Add'));
  assert.deepEqual(all(body).filter(n => n.tag === 'button' && n.classList.contains('sr-kpi')).length, 4, 'with daily data every number is a button');
  assert.deepEqual(lines(C, body), ['Clicks 1,204 ▲ 12%', 'Impressions 30,112 ▼ 3%', 'Click rate 4.0%', 'Average position 7.2 ▲ 0.4']);
});

test('AI answers: the share of each AI tool and the answers that are shown are copied; what only acts is not', () => {
  const {C} = page();
  const mark = () => h('span', {class: 'lt sm', 'aria-hidden': 'true'});
  // As answers-page.js draws them: a bar per AI tool that filters the page, and a row per answer that opens it.
  const bar = (name, share, moved) => h('button', {type: 'button', class: 'c4-bar', 'aria-pressed': 'false', 'aria-label': name + ': recommends you in ' + share + ' of answers. Show only ' + name},
    h('span', {class: 'c4-bar-name'}, mark(), h('span', {text: name})), h('span', {class: 'c4-bar-track', 'aria-hidden': 'true'}, h('span', {class: 'c4-bar-fill'})),
    h('span', {class: 'c4-bar-val'}, h('b', {text: share}), moved ? h('span', {class: 'delta up', text: moved}) : null));
  const answer = (tool, question, tag) => h('li', {class: 'p-row'}, h('button', {type: 'button', class: 'p-row-btn pa-answer', 'aria-haspopup': 'dialog'},
    mark(), h('span', {class: 'pa-answer-words'}, h('span', {class: 'p-row-name', text: question}), h('span', {class: 'p-note', text: tool})), h('span', {class: 'p-tag', text: tag})));
  const older = (tool, question, pill) => h('li', {}, h('button', {type: 'button', class: 'c4-ans-row ans-row', 'aria-haspopup': 'dialog'},
    mark(), h('span', {class: 'c4-ans-text'}, h('span', {class: 'c4-ans-q', text: question}), h('span', {class: 'sr-only', text: tool + ' · names you'})),
    h('span', {class: 'c4-pill ok', text: pill}), h('svg', {class: 'ic c4-chev'})));
  // A question with the mark of each AI tool: all its words sit in one part of the button, and its answers open under it.
  const grouped = (question, marks) => h('li', {class: 'ag-item'}, h('button', {type: 'button', class: 'c4-ans-row ag-row', 'aria-expanded': 'false'},
    h('span', {class: 'c4-ans-text ag-text'}, h('span', {class: 'c4-ans-q ag-q', text: question}), h('span', {class: 'ag-marks'}, marks.map(([pill, said]) =>
      h('span', {class: 'ag-mark'}, mark(), h('span', {class: 'c4-pill', text: pill}), h('span', {class: 'sr-only', text: said}))))), h('svg', {class: 'ic c4-chev'})),
    h('div', {class: 'ag-panel', hidden: ''}, h('p', {}, 'The whole answer')));
  const menu = h('details', {class: 'project-tools'}, h('summary', {class: 'project-tool-trigger'}, h('span', {}, h('span', {text: 'Project '}), h('span', {text: 'tools'}))),
    h('div', {class: 'project-tool-list'}, h('button', {type: 'button'}, 'Rename')));
  const body = h('div', {}, menu, h('button', {type: 'button', class: 'btn'}, CB_ICON(), h('span', {text: 'Run AI check'})),
    h('div', {class: 'c4-bars', role: 'group'}, bar('ChatGPT', '39%', '▲ 3 pts'), bar('Gemini', '22%')),
    h('div', {role: 'tablist'}, h('button', {type: 'button', role: 'tab'}, h('span', {text: 'All'}), h('span', {text: '12'}))),
    h('ul', {}, answer('ChatGPT', 'best payroll tool', 'Recommended'), answer('Gemini', 'cheap payroll tool', 'Not named'), older('Perplexity', 'payroll for a small team', 'Named'),
      grouped('easiest payroll app', [['Recommended', 'ChatGPT: recommends you in 3 of 3 answers'], ['Not named', 'Gemini: leaves you out']]),
      h('li', {}, h('span', {text: 'Deskly'}), h('button', {type: 'button'}, h('span', {text: 'Edit'}), h('span', {class: 'sr-only', text: 'Deskly'})), h('button', {type: 'button', 'aria-label': 'Remove Deskly'}, h('svg', {}))),
      h('li', {}, h('button', {type: 'button'}, 'Show older answers'))),
    h('button', {type: 'button'}, 'Show more'), h('button', {type: 'button'}, h('span', {text: 'Add'}), h('span', {class: 'sr-only', text: 'a question'})));
  assert.deepEqual(lines(C, body), ['ChatGPT 39% ▲ 3 pts', 'Gemini 22%', '- best payroll tool ChatGPT Recommended', '- cheap payroll tool Gemini Not named',
    '- payroll for a small team Perplexity · names you Named',
    '- easiest payroll app Recommended ChatGPT: recommends you in 3 of 3 answers Not named Gemini: leaves you out', '- Deskly']);
  // The page still draws them in these shapes; a new shape must be added to the test above.
  const drawn = source('answers-page.js');
  for (const part of ["class: 'c4-bar'", "class: 'c4-bar-name'", "class: 'c4-bar-val'", "class: 'p-row-btn pa-answer'", "class: 'pa-answer-words'", "class: 'c4-ans-row ans-row'", "class: 'c4-ans-text'"])
    assert.ok(drawn.includes(part), part);
  assert.match(source('answers-grouped.js'), /c4-ans-row ag-row/);
});
const CB_ICON = () => h('svg', {'data-icon': 'spark'});

test('a button that only acts is never read as a result, whatever it says', () => {
  const {C} = page();
  const body = h('div', {}, h('p', {}, 'Shown'),
    h('button', {type: 'button'}, 'Show 20 more'), h('button', {type: 'button', class: 'p-btn is-quiet'}, h('span', {text: 'Copy'}), h('span', {text: 'the first question'})),
    h('button', {type: 'button', role: 'tab'}, h('span', {text: 'To-do'}), h('span', {text: '5'})), h('button', {type: 'button', class: 'chip-btn'}, h('span', {text: 'ChatGPT'}), h('span', {text: '12'})),
    h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, h('button', {type: 'button', class: 'sorter'}, 'Search')), h('th', {}, 'Clicks'))),
      h('tbody', {}, h('tr', {}, h('td', {}, 'payroll'), h('td', {}, '40'), h('td', {}, h('button', {type: 'button'}, 'Add'))),
        // A cell whose words are its button (it opens the page's details) is read; the same button beside words is a way on.
        h('tr', {}, h('td', {}, h('button', {type: 'button'}, h('span', {text: '/pricing'}), h('span', {text: 'Pricing page'}))), h('td', {}, '12'),
          h('td', {}, h('span', {text: 'Thin'}), h('button', {type: 'button'}, h('span', {text: 'Fix'}), h('span', {text: 'this page'})))))));
  assert.deepEqual(lines(C, body), ['Shown', 'Search | Clicks', 'payroll | 40', '/pricing Pricing page | 12 | Thin']);
});
