'use strict';
// site/app/retry.js for tests that build their own stand-in CB object.
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');
const words = require('./_plain_words.cjs');
const source = readFileSync(join(__dirname, '../../site/app/retry.js'), 'utf8');

const needs = CB => { // what feedback.js, usage.js and redraw.js give it on the page
  for (const [name, value] of Object.entries({readTrouble: words.readTrouble, explainError: words.explainError, plainText: words.plainText,
    bones: () => CB.h('div', {}), signInButton: () => CB.h('button', {text: 'Sign in again'})})) if (!CB[name]) CB[name] = value;
  if (!CB.clear) CB.clear = el => { el.replaceChildren(); return el; };
  CB.redraw = {free: () => true, typedIn: () => false, keepPlace: () => () => {}, ...CB.redraw};
  CB.usage = {refusal: () => null, openLink: () => CB.h('a', {text: 'Open Apify'}), ...CB.usage};
};
// The real one, for the page of _dom.cjs. Its clock never keeps a test waiting.
function real(CB) {
  needs(CB);
  const later = (run, ms) => { const timer = setTimeout(run, ms); timer.unref(); return timer; };
  runInNewContext(source, {window: {CB, addEventListener() {}}, document: {hidden: false, addEventListener() {}}, setTimeout: later, clearTimeout});
  return CB;
}
// For tests with an even smaller page: reads once, draws, and shows the same failed card. It repeats nothing by itself.
function small(CB) {
  needs(CB);
  const button = again => CB.h('button', {type: 'button', text: 'Try again', onclick: () => again()});
  const note = (error, what, again) => CB.h('div', {role: 'alert'}, CB.h('p', {text: CB.readTrouble(error, what).text}), button(again));
  CB.retry = {button, note, watched: [], watch(el, again) { this.watched.push([el, again]); return el; }, forget() {}, lineBack() {},
    slowly: () => ({stop() {}}),
    load(host, o) {
      const refresh = async () => {
        let answer;
        try { answer = await o.ask(); } catch (error) { host.replaceChildren(note(error, o.what, refresh)); return; }
        host.replaceChildren(); o.draw(answer);
      };
      refresh(); return {refresh};
    }};
  return CB;
}
module.exports = {real, small};
