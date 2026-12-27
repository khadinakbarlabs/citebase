/* "Check what AI said": the saved words of the latest AI check, a few answers at a time. A person marks one sentence as
   true, false or not clear and says which page shows it. The engine (connector/fact_checks.py) keeps the marks. */
(function () {
  'use strict';
  var CB = window.CB, F = CB.flows, h = CB.h, P = CB.parts;
  var LONGEST = 600, SHORTEST = 12, SHOWN = 90;
  var VERDICTS = [['true', 'True'], ['false', 'False'], ['unverified', 'Not clear']];

  // The sentences of an answer, each word for word as saved: the engine refuses a quote that is not in the answer.
  function sentences(text) {
    var seen = {};
    return (String(text || '').match(/[^\n]+?(?:[.!?](?=\s)|(?=\n|$))/g) || []).map(function (part) { return part.replace(/^[\s>#*•-]+(?=\S)/, '').slice(0, LONGEST).trim(); })
      .filter(function (part) { if (part.length < SHORTEST || seen[part]) return false; seen[part] = true; return true; });
  }
  // '' when the engine will take this link, else what to change.
  function linkTrouble(value) {
    var url = null;
    try { url = new URL(value); } catch (_) { /* no address at all */ }
    if (!url || url.protocol !== 'https:' || url.hostname.indexOf('.') < 0) return 'Use the address of a public page. It starts with https://';
    if (url.search || url.hash) return 'Use the address without the part after “?” or “#”.';
    return url.username || url.port ? 'Use the plain address of a public page.' : '';
  }
  function claimOf(claim) {
    var word = (VERDICTS.find(function (v) { return v[0] === claim.verdict; }) || VERDICTS[2])[1], link = /^https:\/\//.test(claim.source_url || '');
    return [h('p', {}, h('strong', { text: word + ' · ' }), claim.quote), claim.evidence ? h('p', { text: claim.evidence }) : null,
      link ? h('p', {}, h('a', { href: claim.source_url, target: '_blank', rel: 'noopener noreferrer', text: 'Read the source' })) : null];
  }

  F.factChecks = function (project, snapshot, done) {
    var body = h('div', { class: 'fc-list' }), session = CB.sessionId(), changed = false;
    var win = F.dialog('Check what AI said', body, [{ label: 'Close', ghost: true }], { wide: true });
    win.el.addEventListener('close', function () { if (changed && done && session === CB.sessionId()) done(); });

    function field(label, input) { return h('label', { class: 'field' }, h('span', { text: label }), input); }
    // One sentence, a verdict, and for true or false the page that shows it.
    function form(answer, parts, saved) {
      var name = 'verdict-' + answer.answer_id.slice(0, 12), picked = '', err = h('p', { class: 'form-err', role: 'alert' });
      var quote = h('select', {}, parts.map(function (part) { return h('option', { value: part, text: part.length > SHOWN ? part.slice(0, SHOWN - 1) + '…' : part }); }));
      var source = h('input', { type: 'url', maxlength: '1000', placeholder: 'https://', autocomplete: 'off' }), evidence = h('textarea', { rows: '2', maxlength: String(LONGEST) });
      var proof = [field('Page that shows it', source), field('What that page says', evidence)];
      var verdict = h('fieldset', { class: 'ai-tools' }, h('legend', { text: 'This sentence is' }), VERDICTS.map(function (v) {
        return h('label', { class: 'ai-tool' }, h('input', { type: 'radio', name: name, value: v[0],
          onchange: function (event) { if (event.currentTarget.checked) { picked = v[0]; proof.forEach(function (el) { el.hidden = picked === 'unverified'; }); } } }), h('span', { text: v[1] }));
      }));
      var save = P.button('Save this check', send, { look: 'main', small: true });
      function send() {
        if (F.sampleOnly()) return;
        var needs = picked !== 'unverified', url = needs ? source.value.trim() : '', words = needs ? evidence.value.trim() : '';
        var wrong = !picked ? 'Say first whether this sentence is true.' : !needs ? '' : !url ? 'Add the page that shows it.' : linkTrouble(url) || (words ? '' : 'Write what that page says.');
        err.textContent = wrong;
        if (wrong) return;
        var claim = { answer_id: answer.answer_id, quote: quote.value, verdict: picked, source_url: url, evidence: words };
        win.hold(save, 'Saving…', function () { return CB.tool('save_results', { project: project, fact_checks: { snapshot: snapshot, claims: [claim] } }); }).then(function () {
          if (session !== CB.sessionId()) return;
          changed = true; if (win.typed) win.typed.saved();
          CB.refresh(); saved(claim);
        }, function (e) { err.textContent = CB.plainMessage(e.message); });
      }
      return h('div', { class: 'form' }, field('Sentence', quote), verdict, proof, err, h('div', { class: 'up-row' }, save));
    }
    function card(answer, claims) {
      var list = h('div', {}), slot = h('div', { class: 'fc-slot' }), parts = sentences(answer.text);
      function draw() {
        CB.clear(list);
        if (!claims.length) list.appendChild(h('p', { class: 'note', text: 'No sentence checked yet.' }));
        claims.forEach(function (claim) { claimOf(claim).filter(Boolean).forEach(function (el) { list.appendChild(el); }); });
      }
      function offer() {
        CB.clear(slot);
        if (parts.length) slot.appendChild(P.button('Check a sentence', function () {
          win.watch(project + '/fact-check/' + answer.answer_id, CB.clear(slot).appendChild(form(answer, parts, kept)));   // typed words survive a closed window
        }, { small: true }));
      }
      function kept(claim) { claims = claims.filter(function (c) { return c.quote !== claim.quote; }).concat(claim); draw(); offer(); }
      draw(); offer();
      return h('details', {}, h('summary', { text: CB.engine(answer.engine) + ' · ' + answer.question }), h('p', { class: 'saved-answer', text: answer.text }),
        answer.truncated ? h('p', { class: 'note', text: 'Only part of this answer was available.' }) : null, list, slot);
    }
    function load(offset) {
      CB.clear(body).appendChild(h('p', { class: 'muted', text: 'Reading saved answers…' }));
      CB.tool('get_history', { project: project, answer_review: { snapshot: snapshot, offset: offset } }).then(function (r) {
        var review = r.answer_review;
        CB.clear(body).appendChild(h('p', { class: 'note', text: CB.demo ? review.note : 'Choose a sentence AI said, mark whether it is true, and name the page that shows it.' }));
        if (review.missing_text) body.appendChild(h('p', { class: 'note', text: P.plural(review.missing_text, 'answer has', 'answers have') + ' no saved wording.' }));
        review.answers.forEach(function (answer) {
          body.appendChild(card(answer, review.claims.filter(function (claim) { return claim.answer_id === answer.answer_id; })));
        });
        if (!review.answers.length) body.appendChild(h('p', { class: 'note', text: 'No answer text is available in this AI check.' }));
        if (review.next_offset != null) body.appendChild(P.button('Next answers', function () { load(review.next_offset); }));
      }).catch(function (e) { F.errorIn(body, e); });
    }
    load(0);
  };
  F.factChecks.sentences = sentences;
})();
