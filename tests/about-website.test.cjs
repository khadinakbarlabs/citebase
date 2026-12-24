'use strict';
// About this website (site/app/about-website.js, Settings › Project setup): what a saved project shows when only part of
// it is known. How a change is saved: business-saver.test.cjs.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const plain = value => JSON.parse(JSON.stringify(value));
function load() {
  const window = {CB: {h: () => ({}), icon: () => null}}, context = vm.createContext({window, URL, Intl, console});
  for (const file of ['business-model.js', 'business-saver.js', 'business-card.js', 'about-website.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/app', file), 'utf8'), context);
  return window.CB;
}
const project = {brand: {name: 'Maple Lane Bakery', aliases: ['Maple Lane'], site: 'https://maplelane.example/'}, settings: {country: 'gb', language: 'en'}};

test('a project saved before business facts existed shows what its brand and settings already say', () => {
  const facts = plain(load().aboutWebsite.factsOf({business: null, revision: 0}, project));
  assert.deepEqual([facts.name, facts.other_names, facts.country.name, facts.language.name, facts.offers], ['Maple Lane Bakery', ['Maple Lane'], 'United Kingdom', 'English', []]);
});

test('saved facts win, and only an empty one falls back to the project', () => {
  const facts = plain(load().aboutWebsite.factsOf({business: {name: 'Maple', country: {code: 'ie'}, summary: 'Bread in Leeds.'}, revision: 2}, project));
  assert.deepEqual([facts.name, facts.country.code, facts.language.code, facts.summary], ['Maple', 'ie', 'en', 'Bread in Leeds.']);
});

test('an earlier reading of the site fills gaps and never replaces a saved fact', () => {
  const A = load().aboutWebsite, saved = A.factsOf({business: {summary: 'My own words.'}, revision: 1}, project);
  const next = plain(A.withProfile(saved, {summary: 'Old words.', audiences: [{name: 'Families'}], markets: [{name: 'United Kingdom', source: 'project'}, {name: 'York', source: 'website'}]}));
  assert.equal(next.summary, 'My own words.');
  assert.deepEqual(next.audiences.map(a => a.name), ['Families']);
  assert.deepEqual(next.places.map(p => p.name), ['York'], 'the country from the settings is not a place');
  assert.deepEqual(plain(saved.audiences), [], 'the saved facts are not changed in place');
});

test('a field a person emptied stays empty, whatever an earlier reading said', () => {
  const A = load().aboutWebsite, saved = A.factsOf({business: {name: 'Maple'}, revision: 3}, project);
  const next = plain(A.withProfile(saved, {summary: 'Old words.', audiences: [{name: 'Families'}]}, ['audiences']));
  assert.deepEqual([next.summary, next.audiences], ['Old words.', []]);
});
