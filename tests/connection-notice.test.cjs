'use strict';
// The "No connection" strip (site/app/feedback.js): the browser's own word is not enough, our server must be silent twice.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '../site/app/feedback.js'), 'utf8');
const start = text.indexOf('  function watchConnection('), end = text.indexOf("  var strip = h('div', { class: 'net'");
assert.ok(start > 0 && end > start, 'watchConnection is where this test expects it');
const watchConnection = new Function('AbortController', text.slice(start, end) + '\nreturn watchConnection;')(AbortController);
const tick = () => new Promise(resolve => setImmediate(resolve));

function stage(answers) {
  const seen = {asked: [], shown: 0, hidden: 0, waits: []};
  const send = (address, init) => { seen.asked.push([address, init.method || 'GET', init.cache]); return answers.shift() ? Promise.resolve({ok: true}) : Promise.reject(new TypeError('Load failed')); };
  const net = watchConnection(send, () => seen.shown++, () => seen.hidden++, (run, ms) => { seen.waits.push({run, ms}); return 0; });
  const later = async ms => { const next = seen.waits.filter(w => w.ms === ms).pop(); assert.ok(next, 'a wait of ' + ms); next.run(); await tick(); };
  return {net, seen, later};
}

test('a wrong "offline" from the browser shows nothing while our server answers', async () => {
  const {net, seen} = stage([true]);
  net.look(); await tick();
  assert.deepEqual([seen.shown, seen.hidden], [0, 0]);
  assert.deepEqual(seen.asked, [['../favicon.svg', 'GET', 'no-store']], 'one tiny question to a static file, no sign-in');
});

test('the strip shows after two silent questions and hides on the first answer', async () => {
  const {net, seen, later} = stage([false, false, false, true]);
  net.look(); await tick();
  assert.equal(seen.shown, 0, 'one lost request is not enough');
  await later(1500);
  assert.equal(seen.shown, 1);
  await later(5000);
  assert.deepEqual([seen.shown, seen.hidden], [1, 0], 'shown once, however long it lasts');
  await later(5000);
  assert.deepEqual([seen.shown, seen.hidden], [1, 1]);
});

test('any answer of our server hides the strip at once, and only when it was there', async () => {
  const {net, seen, later} = stage([false, false]);
  net.reached();
  assert.equal(seen.hidden, 0);
  net.look(); await tick(); await later(1500);
  net.reached(); net.reached();
  assert.deepEqual([seen.shown, seen.hidden], [1, 1]);
});

test('two looks at the same moment ask once', async () => {
  const {net, seen} = stage([true, true]);
  net.look(); net.look(); await tick();
  assert.equal(seen.asked.length, 1);
});

test('nothing in the dashboard believes navigator.onLine', () => {
  const dir = path.join(__dirname, '../site/app');
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.js'))) assert.ok(!fs.readFileSync(path.join(dir, file), 'utf8').includes('navigator.onLine'), file);
});
