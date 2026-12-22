'use strict';
// Every project_work operation is sorted in the dashboard as a read or a write. A write clears the saved copies of the
// project, so a page never shows old data after a change. A new operation in no list fails here on purpose.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const names = text => [...text.matchAll(/["']([a-z]+(?:_[a-z]+)+)["']/g)].map(m => m[1]);

// Reads that are never sent a second time by themselves: some also create a record, pause an expired schedule or open
// a web page, the rest are simply not on the "safe to repeat" list. They change nothing another page has saved.
const READ_ONCE = ['seo_plan', 'actions_list', 'schedule_preview', 'schedule_list', 'digest_get', 'digest_handoff', 'page_inspect',
  'doc_draft_get', 'offers_list', 'sources_list', 'link_check', 'citation_contact', 'plays_plan', 'people_plan', 'people_list'];

const stages = names(/^STAGES[^=]*= \{([\s\S]*?)^\}/m.exec(read('connector/agent_front.py'))[1]).filter(n => !/^project_(setup|research|tracking|content|outreach)$/.test(n));
const core = read('site/app/core.js');
const reads = names(/var readWork = new Set\(\[([^\]]+)\]/.exec(core)[1]);
const writes = names(/var workWrites = new Set\(\[([^\]]+)\]/.exec(core)[1]);

test('each operation is in exactly one list', () => {
  assert.ok(stages.length > 60);
  for (const op of stages) {
    const homes = [reads, writes, READ_ONCE].filter(list => list.includes(op)).length;
    assert.equal(homes, 1, op + (homes ? ' is in more than one list' : ' is new: add it to readWork or workWrites in site/app/core.js'));
  }
});

test('the lists name no operation that does not exist', () => {
  assert.deepEqual([...reads, ...writes, ...READ_ONCE].filter(op => !stages.includes(op)), []);
});

test('nothing the service marks as read-only is treated as a write, and the other way round', () => {
  const readOnly = names(/^READ_ONLY = \{([\s\S]*?)\}/m.exec(read('connector/project_work.py'))[1]);
  assert.deepEqual(writes.filter(op => readOnly.includes(op)), []);
  assert.deepEqual(reads.filter(op => !readOnly.includes(op)), []);
});
