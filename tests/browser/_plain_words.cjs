'use strict';
// The dashboard's plain-words rules (site/app/feedback.js), for tests that build their own stand-in CB object.
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../../site/app/feedback.js'), 'utf8');
const start = source.indexOf('  var PLAIN = [');
const end = source.indexOf('  CB.errorView = function');
if (start < 0 || end < start) throw new Error('The plain-words block is missing from feedback.js.');
const rules = {};
new Function('CB', 'navigator', source.slice(start, end))(rules, { onLine: true });
module.exports = rules;
