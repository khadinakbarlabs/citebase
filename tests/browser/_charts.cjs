'use strict';
// site/app/charts.js for tests that build their own stand-in CB object.
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const source = readFileSync(join(__dirname, '../../site/app/charts.js'), 'utf8');

// The real chart set, as the pages get it. A chart a test stands in for itself (lineChart, table) stays the test's own.
function real(CB) {
  const set = Object.create(CB); // the set reads h, clear and tip from the test's CB, and keeps what it defines apart
  if (!CB.s) set.s = CB.h;
  new Function('window', 'document', source)({CB: set, innerWidth: 1280, addEventListener() {}}, {addEventListener() {}, removeEventListener() {}});
  for (const name of Object.keys(set)) if (!(name in CB)) CB[name] = set[name];
  return CB;
}

module.exports = {real};
