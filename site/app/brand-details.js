/* The brand name in AI answers: what a corrected name did to the answers already saved, and the one-tap suggestion when
   the website writes the name another way. The name itself is edited in about-website.js. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB;

  /* ---------- plain rules, no page needed ---------- */
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function says(n, verb) { return n + ' ' + verb + (n === 1 ? 's' : '') + ' you'; }
  // What the corrected names did to the answers already saved, or '' when none were read again.
  function rescoreText(r) {
    if (!r || !r.answers) return '';
    var same = r.recommended_before === r.recommended_after && r.named_before === r.named_after;
    return 'Read ' + plural(r.answers, 'saved answer', 'saved answers') + ' again. ' + (same ? 'Nothing changed.'
      : says(r.recommended_after, 'recommend') + ' (was ' + r.recommended_before + ') and ' + says(r.named_after, 'name') + ' (was ' + r.named_before + ').') +
      (r.unread ? ' ' + r.unread + (r.unread === 1 ? ' was saved only in part and keeps its old result.' : ' were saved only in part and keep their old results.') : '');
  }
  // Answers counted again under newer rules: the person's score moved without a new check, so this says which way.
  function recountText(r) {
    var way = r.recommended_after - r.recommended_before, named = r.named_after - r.named_before;
    return 'Citebase now counts answers more exactly' + (way ? ', and your score went ' + (way > 0 ? 'up' : 'down') + '. ' : '. ') +
      (!way && named ? 'AI names you in ' + (named > 0 ? 'more' : 'fewer') + ' answers than before. ' : '') + rescoreText(r);
  }
  function previewText(r) {
    if (!r || !r.answers) return 'There are no saved answers to try these names on yet.';
    return 'With these names, ' + r.recommended_after + ' of ' + plural(r.answers, 'saved answer', 'saved answers') + ' recommend' + (r.recommended_after === 1 ? 's' : '') + ' you (now ' + r.recommended_before +
      ') and ' + says(r.named_after, 'name') + ' (now ' + r.named_before + ').';
  }
  // The one warning a name change can cause that nobody would see before it spoils a check.
  function scheduleWarning(result) {
    return ((result && result.warnings) || []).filter(function (w) { return /^Automatic checks/.test(w); })[0] || '';
  }
  // "Your site writes it as Mail Otter": one tap makes that the brand name. Null when there is nothing to suggest.
  function suggestion(slug, d, idea, reload) {
    var h = CB.h, current = ((d && d.brand) || {}).name || '';
    if (!idea || CB.demo || idea === current) return null;
    var note = h('p', { class: 'bd-note', role: 'status' });
    var use = h('button', { type: 'button', class: 'btn small ghost', text: 'Use “' + idea + '”', onclick: async function () {
      use.disabled = true; note.classList.remove('bad'); note.textContent = 'Saving…';
      try {
        var result = await CB.tool('save_results', { project: slug, brand: { name: idea } });
        box.remove();
        CB.toast(['Brand name saved.', rescoreText(result.rescored), scheduleWarning(result)].filter(Boolean).join(' '));
        if (reload) reload();
      } catch (error) { use.disabled = false; note.classList.add('bad'); note.textContent = error.message || 'Could not save. Try again.'; }
    } });
    var box = h('section', { class: 'card bd-idea', 'aria-label': 'Brand name suggestion' },
      h('p', { text: 'Your site writes the brand as “' + idea + '”. Citebase looks for “' + (current || slug) + '” in AI answers.' }), use, note);
    return box;
  }

  CB.brandDetails = { suggestion: suggestion, rescoreText: rescoreText, recountText: recountText, previewText: previewText, scheduleWarning: scheduleWarning };
})();
