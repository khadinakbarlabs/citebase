'use strict';
// Website names in other alphabets (site/app/host-name.js): browsers keep them as code ("xn--..."), people typed letters.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = {CB: {}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../site/app/host-name.js'), 'utf8'), {window});
const {shown} = window.CB.hostName;

test('a name in another alphabet is shown the way it was typed', () => {
  for (const name of ['müller.example', '日本語.example', 'пекарня.example', 'παράδειγμα.example', 'مخبز.example', 'shop.bäckerei.example', '빵집.example', 'नान.example', '面包😀.example']) {
    const code = new URL('https://' + name).hostname;
    assert.match(code, /xn--/, name);
    assert.equal(shown(code), name.normalize('NFC'));
  }
});

test('plain names stay as they are, and broken code is shown as it came', () => {
  for (const name of ['bakery.example', 'shop.bakery.example', '', 'xn--', 'xn--!!!.example', 'xn--99999999999.example']) assert.equal(shown(name), name);
  assert.equal(shown(null), '');
});
