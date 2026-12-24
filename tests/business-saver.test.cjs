'use strict';
// Saving one changed business fact (site/app/business-saver.js, Settings › Project setup): quick changes, another tab
// and a service that does not keep business facts. The service here is made up; its rules are the real one's.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const plain = value => JSON.parse(JSON.stringify(value));
const offers = (...names) => names.map(name => ({name, type: 'product', detail: '', price: '', url: '', source: 'page'}));
const names = facts => plain(facts.offers.map(o => o.name));

function rig(facts, {fail = () => {}} = {}) {
  const server = {revision: 1, business: facts}, calls = [];
  const window = {CB: {hasProjectWork: true,
    work: async (slug, op, data) => {
      calls.push(plain([op, data]));
      await null;
      fail(op, data, server);
      if (op === 'business_save') {
        if (data.expected_revision !== server.revision) throw Object.assign(new Error('Somebody changed this.'), {raw: 'This revision has changed or was omitted. Reload the project and review the latest version.'});
        server.revision++; server.business = {...server.business, ...plain(data.business)};
      }
      return plain(server);
    },
    tool: async (name, args) => { calls.push(plain([name, args])); return {brand: args.brand, settings: args.settings}; }}};
  const context = vm.createContext({window, URL, Intl});
  for (const file of ['business-model.js', 'business-saver.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context, {filename: file});
  const CB = window.CB, read = reply => CB.businessModel.clean(reply.business);
  return {CB, server, calls, open: () => CB.businessSaver.open('maplelane-example', plain(server), read)};
}

test('two rows removed quickly both stay removed', async () => {
  const r = rig({offers: offers('A', 'B', 'C')}), saver = r.open(), seen = saver.facts().offers;
  await Promise.all([saver.change('offers', seen.slice(1)), saver.change('offers', [seen[0], seen[2]])]);
  assert.deepEqual(names(r.server.business), ['C']);
  assert.deepEqual(names(saver.facts()), ['C']);
});

test('a row another tab added is kept, and one it removed stays removed', async () => {
  const r = rig({offers: offers('A', 'B')}), saver = r.open(), seen = saver.facts().offers;
  Object.assign(r.server, {revision: 5, business: {offers: offers('B', 'From another tab')}});
  await saver.change('offers', seen.concat(offers('Mine')));
  assert.deepEqual(names(r.server.business), ['B', 'Mine', 'From another tab']);
  assert.deepEqual(r.calls.map(c => c[0]), ['business_save', 'business_get', 'business_save']);
});

test('adding a suggestion made earlier does not bring back what was removed since', async () => {
  const r = rig({offers: offers('A', 'B')}), saver = r.open(), then = saver.facts().offers;
  await saver.change('offers', then.slice(1));
  await saver.change('offers', then.concat(offers('Found on the site')), then);
  assert.deepEqual(names(r.server.business), ['B', 'Found on the site']);
});

test('one save sends only its own field, as the person’s own, and a refusal does not stop the next one', async () => {
  const r = rig({offers: offers('A'), summary: 'Bread.'}, {fail: (op, data) => { if (data.business && data.business.summary === 'x') throw new Error('The summary can have up to 240 characters.'); }}), saver = r.open();
  const [bad, good] = await Promise.allSettled([saver.change('summary', 'x'), saver.change('summary', 'Rye bread.')]);
  assert.match(bad.reason.message, /240/);
  assert.equal(good.status, 'fulfilled');
  assert.deepEqual(r.calls.at(-1), ['business_save', {expected_revision: 1, business: {summary: 'Rye bread.'}, source: 'person'}]);
  assert.equal(r.calls.length, 2, 'a refusal is told, not repeated');
});

test('it gives up when others keep changing the project, and says so once', async () => {
  const r = rig({offers: offers('A')}, {fail: (op, data, server) => { if (op === 'business_save') server.revision++; }}), saver = r.open();
  await assert.rejects(saver.change('summary', 'Bread.'), /Somebody changed this/);
  assert.equal(r.calls.filter(c => c[0] === 'business_save').length, 3);
});

test('a list that is full after another tab’s additions says so instead of dropping a row', async () => {
  const r = rig({offers: offers('A')}), saver = r.open();
  Object.assign(r.server, {revision: 2, business: {offers: offers(...'ABCDEFGHIJKL')}});
  await assert.rejects(saver.change('offers', offers('A', 'Mine')), /up to 12/);
  assert.equal(r.server.business.offers.length, 12);
});

test('without business facts in the service, name, other names, country and language still save', async () => {
  const r = rig({}), saver = r.CB.businessSaver.plain('maplelane-example', {name: 'Maple Lane', other_names: [], country: {code: 'gb'}, language: null});
  await saver.change('name', 'Maple Lane Bakery');
  await saver.change('other_names', ['Maple']);
  await saver.change('country', {code: 'ie', name: 'Ireland'});
  assert.deepEqual(r.calls, [['save_results', {project: 'maplelane-example', brand: {name: 'Maple Lane Bakery'}}], ['save_results', {project: 'maplelane-example', brand: {aliases: ['Maple']}}],
    ['save_results', {project: 'maplelane-example', settings: {country: 'ie'}}]]);
  assert.deepEqual([saver.facts().name, saver.facts().country.code], ['Maple Lane Bakery', 'ie']);
  await assert.rejects(saver.change('country', null), /Choose a country/);
  await assert.rejects(saver.change('offers', offers('A')), /cannot keep/i);
});

test('an unknown operation is told apart from every other trouble', () => {
  const {unsupported} = rig({}).CB.businessSaver;
  assert.equal(unsupported({message: 'Citebase could not do that.', raw: "Set 'operation' to one of: brief_get, brief_save."}), true);
  assert.equal(unsupported(new Error('Unknown project work operation.')), true);
  assert.equal(unsupported(new Error('Could not reach Citebase.')), false);
  assert.equal(unsupported(null), false);
});
