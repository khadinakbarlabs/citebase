/* The two boxes above a list: add one line, or paste several (questions-editor.js, keywords-editor.js). They stay the
   same boxes however often the list below them is drawn, and typed.js keeps their words over another page or a reload.
   A line leaves its box only when the saved list holds it. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB;
  var NO_WORDS = { changed: function () { return false; }, saved: function () {}, discard: function () {}, stop: function () {} };

  // Words that are typed in `root` and kept by typed.js. Some tests load a page without it.
  function guard(root, key, opts) { return CB.typed ? CB.typed.guard(root, key, opts) : NO_WORDS; }
  // The answer never arrived or could not be read: the change may be saved or not, and only the saved list can tell.
  function unsure(error) {
    return !!error && error.message !== 'signed out' && (!error.raw || error.status === 401 || error.status >= 500);
  }
  // A card locks every button while it saves; "Throw it away" is not drawn again with the rest, so it is freed here.
  function free(root) { root.querySelectorAll('.typed-back button').forEach(function (button) { button.disabled = false; }); }
  function blank(text) { return !String(text || '').trim(); }

  /* opts: key (for typed.js), maxlength, words {one, placeholder, add, several, perLine, known}, split (between pasted
     lines), error(text) -> message or null, known(text) -> on the list already, parse(text) -> {add, ...},
     summary(parsed), room() -> free places, add(lines, from), tell(text, bad). `from` is 'one' or 'several'. */
  function create(opts) {
    var h = CB.h, isOpen = false;
    var one = h('input', { type: 'text', class: 'qe-new', maxlength: String(opts.maxlength), 'aria-label': opts.words.one });
    var add = h('button', { type: 'button', class: 'btn small' + (opts.quiet ? ' ghost' : ''), text: 'Add', 'aria-label': opts.words.add, onclick: addOne });
    var several = h('button', { type: 'button', class: 'btn small ghost qe-several', text: 'Paste several', 'aria-expanded': 'false',
      onclick: function () { show(!isOpen); (isOpen ? area : several).focus(); } });
    var area = h('textarea', { rows: '4', 'aria-label': opts.words.several, placeholder: opts.words.perLine });
    var count = h('small', { class: 'qe-hint', 'aria-live': 'polite' });
    var addAll = h('button', { type: 'button', class: 'btn small', text: 'Add all', onclick: function () {
      var parsed = read();
      if (parsed.add.length) opts.add(parsed.add, 'several');
    } });
    var first = h('div', {}, h('div', { class: 'question-add qe-add' }, one, add, several));
    var more = h('div', { class: 'qe-bulk', hidden: true }, area, h('div', { class: 'qe-bulk-foot' }, count, addAll));
    function show(on) { isOpen = on; more.hidden = !on; several.setAttribute('aria-expanded', String(on)); }
    function full() { return opts.room() < 1; }
    function addOne() {
      var problem = opts.error(one.value) || (opts.known(one.value) ? opts.words.known : full() ? 'The list is full. Remove one first.' : '');
      if (problem) { opts.tell(problem, true); one.focus(); return; }
      opts.add([one.value], 'one');
    }
    function read() {
      var parsed = opts.parse(area.value);
      count.textContent = blank(area.value) ? 'Up to ' + opts.room() + ' more.' : opts.summary(parsed);
      addAll.disabled = !parsed.add.length; addAll.textContent = parsed.add.length ? 'Add ' + parsed.add.length : 'Add all';
      return parsed;
    }
    one.addEventListener('input', function () { one.disabled = false; });
    one.addEventListener('keydown', function (event) { if (event.key === 'Enter') { event.preventDefault(); addOne(); } });
    // Words that came back from an earlier visit open the box they were typed in.
    area.addEventListener('input', function () { if (!isOpen && !blank(area.value)) show(true); read(); });
    var words = { one: guard(first, opts.key + '/new'), several: guard(more, opts.key + '/several') };

    function put(box, text) { box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); }
    function draw() {
      var isFull = full();
      one.setAttribute('placeholder', isFull ? 'List is full' : opts.words.placeholder);
      // A full list locks an empty box only: words that wait there can still be read and copied.
      one.disabled = isFull && blank(one.value); add.disabled = isFull;
      free(first); free(more);
      area.disabled = false; several.disabled = isFull && blank(area.value);
      if (several.disabled) show(false);
      read();
    }
    return {
      els: [first, more], draw: draw,
      focus: function (from) { (from === 'several' ? area : one).focus(); },
      // After a save, or after the list was read again: takes out what the list holds. Gives the number of lines left.
      settle: function (from) {
        var box = from === 'several' ? area : one, held = box.value;
        var lines = (from === 'several' ? String(held).split(opts.split) : [held]).filter(function (text) { return !blank(text); });
        var left = lines.filter(function (text) { return !opts.known(text); });
        if (lines.length && left.length === lines.length) return left.length;
        box.value = ''; words[from].saved();
        if (left.length) put(box, left.join('\n')); else if (from === 'several') show(false);
        return left.length;
      },
      // Words that lost their own place, such as the new wording of a question somebody else removed.
      take: function (text) { if (blank(one.value)) put(one, text); else put(area, (blank(area.value) ? '' : area.value + '\n') + text); }
    };
  }

  CB.addBox = { create: create, guard: guard, unsure: unsure, free: free };
})();
