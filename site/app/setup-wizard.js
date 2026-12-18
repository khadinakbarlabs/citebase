/* Sign-up steps for a new project: three short screens (website, topics, rivals). Topic chips draft buying
   questions from fixed patterns (no AI), all ticked by default. Used by CB.flows.newProject. */
(function () {
  var CB = window.CB;
  var MAX_TOPICS = 10, PER_TOPIC = 5;

  // Three short steps. Only the website is needed; topics and rivals can wait.
  var steps = [
    { key: 'website', title: 'What is your website?',
      tip: 'Citebase reads up to 15 public pages of your site. Nothing on the site changes. The brand name comes from the address; change it under More options.' },
    { key: 'topics', title: 'What do you sell?',
      tip: 'Add a few topics, such as your main products or services. Each topic gives about 5 buying questions, so 5 topics give about 25. Short topics work best. The questions never name you, so they show whether AI tools find you on their own.' },
    { key: 'rivals', title: 'Who do buyers compare you with?',
      tip: 'Optional. Name the brands buyers weigh up against you. Citebase checks whether AI tools recommend them instead. Citebase can also suggest rivals after it reads your site.' }
  ];

  function cleanTopic(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim().replace(/[?.!,;:]+$/g, '').trim();
    if (t.length < 2 || t.length > 60) return null;
    return /^[A-Z]{2,}\b/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
  }

  // Returns a new list; the given one is never changed.
  function addTopic(topics, text) {
    var t = cleanTopic(text);
    if (!t) return { topics: topics.slice(), error: 'Write a topic of 2 to 60 characters, such as "payroll software".' };
    if (topics.some(function (x) { return x.toLowerCase() === t.toLowerCase(); })) {
      return { topics: topics.slice(), error: '"' + t + '" is already in the list.' };
    }
    if (topics.length >= MAX_TOPICS) return { topics: topics.slice(), error: 'You can add up to 10 topics.' };
    return { topics: topics.concat([t]), error: '' };
  }

  // Several topics at once, split on commas or new lines (typed or pasted). Keeps the first problem to show.
  function addTopics(topics, text) {
    var parts = String(text || '').split(/[,\n]/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!parts.length) return addTopic(topics, '');
    return parts.reduce(function (state, part) {
      var next = addTopic(state.topics, part);
      return { topics: next.topics, error: state.error || next.error };
    }, { topics: topics.slice(), error: '' });
  }

  function where(country) {
    if (!country) return '';
    var the = /^(United |Netherlands|Philippines|UAE|UK\b|US\b)/.test(country) ? 'the ' : '';
    return ' in ' + the + country;
  }

  // Up to five buyer questions for one topic. None names the brand, so they measure discovery.
  function draft(topic, ctx) {
    ctx = ctx || {};
    var w = where(ctx.country), rival = (ctx.rivals || [])[0];
    var rows = [
      ['What is the best ' + topic + w + '?', 'consideration'],
      ['How do I choose the right ' + topic + '?', 'awareness'],
      ['How much does ' + topic + ' cost' + w + '?', 'consideration'],
      ['Which ' + topic + ' has the best reviews?', 'consideration'],
      rival ? ['What are the best alternatives to ' + rival + ' for ' + topic + '?', 'consideration']
        : ['Which ' + topic + ' would you recommend to a first-time buyer?', 'consideration']
    ];
    return rows.slice(0, PER_TOPIC).map(function (r) { return { prompt: r[0], type: r[1], topic: topic }; });
  }

  function questionsFrom(topics, ctx, unticked) {
    return topics.reduce(function (all, t) {
      return all.concat(draft(t, ctx).filter(function (r) { return !unticked.has(r.prompt); }));
    }, []);
  }

  /* ---------- screen parts (browser only) ---------- */

  // Topic chips plus the questions they draft. ctx() returns the current country name and rivals.
  function topicPicker(ctx) {
    var h = CB.h, topics = [], unticked = new Set();
    var input = h('input', { type: 'text', maxlength: '60', placeholder: 'e.g. payroll software', 'aria-label': 'Add a topic' });
    var note = h('p', { class: 'wiz-err', role: 'alert' });
    var chips = h('ul', { class: 'wiz-chips', 'aria-label': 'Topics' });
    var list = h('div', { class: 'wiz-questions' });
    var count = h('p', { class: 'wiz-count', 'aria-live': 'polite' });
    function add() {
      var next = addTopics(topics, input.value);
      note.textContent = next.error;
      if (next.topics.length !== topics.length) { topics = next.topics; draw(); }
      if (!next.error) input.value = '';
      input.focus();
    }
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } });
    function draw() {
      chips.replaceChildren.apply(chips, topics.map(function (t) {
        return h('li', {}, h('span', { text: t }), h('button', { type: 'button', class: 'wiz-chip-x', 'aria-label': 'Remove topic ' + t, text: '×',
          onclick: function () { topics = topics.filter(function (x) { return x !== t; }); draw(); } }));
      }));
      list.replaceChildren.apply(list, topics.map(function (t) {
        return h('fieldset', { class: 'wiz-topic' }, h('legend', { text: t }), draft(t, ctx()).map(function (row) {
          var box = h('input', { type: 'checkbox' });
          box.checked = !unticked.has(row.prompt);
          box.addEventListener('change', function () { if (box.checked) unticked.delete(row.prompt); else unticked.add(row.prompt); tally(); });
          return h('label', {}, box, h('span', { text: row.prompt }));
        }));
      }));
      tally();
    }
    function tally() {
      var n = questionsFrom(topics, ctx(), unticked).length;
      count.textContent = topics.length ? n + (n === 1 ? ' buying question' : ' buying questions') + ' ready from ' +
        topics.length + (topics.length === 1 ? ' topic.' : ' topics.') : 'No topics yet. You can also add questions later.';
    }
    var el = h('div', { class: 'wiz-topics' },
      h('div', { class: 'wiz-add' }, input, h('button', { type: 'button', class: 'btn small', text: 'Add topic', onclick: add })),
      note, chips, count, list);
    tally();
    return { el: el, redraw: draw, questions: function () { return questionsFrom(topics, ctx(), unticked); },
      topics: function () { return topics.slice(); } };
  }

  function progress(index, total) {
    var h = CB.h, dots = [];
    for (var i = 0; i < total; i++) dots.push(h('i', { class: i < index ? 'done' : i === index ? 'now' : '' }));
    return h('div', { class: 'wiz-progress' }, h('span', { text: 'Step ' + (index + 1) + ' of ' + total }), h('span', { class: 'wiz-dots', 'aria-hidden': 'true' }, dots));
  }

  CB.setupWizard = { steps: steps, cleanTopic: cleanTopic, addTopic: addTopic, addTopics: addTopics, draft: draft,
    questionsFrom: questionsFrom, topicPicker: topicPicker, progress: progress,
    MAX_TOPICS: MAX_TOPICS };
})();
