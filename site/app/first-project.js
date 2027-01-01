/* The Projects page of an account without projects: one card, one field, one button. The press opens the setup
   (setup-flow.js) and starts reading that address at once.
   start(address, ai) - ai: the choice about the AI reading, or null when this page could not ask it: the setup asks it then.
   other: the button for somebody who has a backup; it stands under the form as a line of words. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  CB.firstProject = function (start, other) {
    var P = CB.parts, ai = null, choice = h('div', {}), err = h('p', { class: 'p-text', role: 'alert', id: 'first-address-err' });
    var input = h('input', { type: 'text', inputmode: 'url', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'url', placeholder: 'yourbrand.com', 'aria-describedby': 'first-address-err' });
    var go = P.button('Audit my website', null, { look: 'main', attrs: { type: 'submit' } });
    input.addEventListener('input', function () { err.textContent = ''; });
    var form = h('form', { class: 'first-project', novalidate: true }, P.field('Website address', input), err, h('div', { class: 'first-project-go' }, go), choice);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      try { CB.flows.projectWebsite(input.value); } catch (error) { err.textContent = error.message; input.focus(); return; }
      start(input.value.trim(), ai ? ai.choice() === true : null); // null from the line: this service cannot let AI read along
    });
    // One main button on this page: the backup button keeps its name and its press, and looks like a link.
    if (other) [['btn', false], ['ghost', false], ['p-btn', true], ['is-text', true]].forEach(function (c) { other.classList.toggle(c[0], c[1]); });
    // The line about AI comes with the setup. Without it the setup shows its own first screen.
    CB.late.load(['setup']).then(function () { ai = CB.setupScreens.aiChoice(true, CB.aiReading.offered()); choice.appendChild(ai.el); }, function () { /* the setup asks */ });
    return h('div', { class: 'p-page' }, P.card({ title: 'Add your first website', sub: 'Citebase reads your site and shows what you sell, what to fix and which questions to track.' }, form,
      other ? h('p', { class: 'first-project-more' }, other) : null));
  };
})();
