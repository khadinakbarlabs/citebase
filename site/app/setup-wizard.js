/* Sign-up steps for a new project: a calm full-screen flow with five short screens (website, what buyers ask,
   rivals, an optional Google step and a review). Topic chips draft buying questions from fixed patterns (no AI),
   all ticked by default. Used by CB.flows.newProject. stepLabel(), percent(), brandFrom() and reviewRows() have
   no DOM, so Node tests can run them. */
(function () {
  var CB = window.CB;
  var MAX_TOPICS = 10, PER_TOPIC = 5;

  // Five short steps. Only the website is needed; everything else can wait. rail: the short name in the step list.
  var steps = [
    { key: 'website', rail: 'Website', title: 'What is your website?',
      lead: 'Citebase reads it to learn what you sell.',
      tip: 'Citebase reads up to 15 public pages of your site. Check the brand name: Citebase looks for it in AI answers.' },
    { key: 'topics', rail: 'What buyers ask', title: 'What do you sell?',
      lead: 'Each topic becomes real buying questions for AI tools.',
      tip: 'Add a few topics, such as your main products or services. Each topic gives about 5 buying questions, so 5 topics give about 25. Short topics work best. The questions never name you, so they show whether AI tools find you on their own.' },
    { key: 'rivals', rail: 'Rivals', optional: true, title: 'Who do buyers compare you with?',
      lead: 'You see where you stand next to the brands you name.',
      tip: 'Optional. Name the brands buyers weigh up against you. Citebase checks whether AI tools recommend them instead. Citebase can also suggest rivals after it reads your site.' },
    { key: 'google', rail: 'Google', optional: true, title: 'Add your Google numbers?',
      lead: 'Search Console shows real Google clicks next to your AI results.',
      tip: 'Optional. You connect on the Connections page once the project is saved, because Google needs a saved project to connect to. You can also do it any time later.' },
    { key: 'review', rail: 'Review', title: 'Ready to create your project',
      lead: 'Check the details, then choose how to start.',
      tip: 'You can change any of this later in your project settings.' }
  ];
  // "Step 2 of 4" for the question screens; the review is the last screen, not a numbered question.
  function stepLabel(i) {
    var asked = steps.length - 1;
    return i >= asked ? 'Last step' : 'Step ' + (i + 1) + ' of ' + asked + (steps[i].optional ? ' · Optional' : '');
  }
  function percent(i) { return Math.round((Math.max(0, Math.min(steps.length - 1, i)) + 1) / steps.length * 100); }
  // What the address alone tells us: the host, a first guess at the brand name (its main word) and a letter for the badge.
  function brandFrom(host) {
    var clean = String(host || '').trim().toLowerCase().replace(/^www\./, '');
    if (!clean || clean.indexOf('.') < 0) return null;
    var words = clean.split('.')[0].split('-').filter(Boolean);
    return { host: clean, name: words.map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' '), letter: clean.charAt(0).toUpperCase() };
  }
  // The review list. info: {host, name, topics: [], questions: n, rivals: [], google: 'after' | 'skip'}.
  function reviewRows(info) {
    var topics = info.topics || [], rivals = info.rivals || [], n = info.questions || 0;
    var named = info.name && info.name !== info.host ? info.name + ' · ' + info.host : info.host;
    return [
      { key: 'website', label: 'Website', icon: 'globe', value: named || 'Not added yet' },
      { key: 'topics', label: 'What buyers ask', icon: 'chat',
        value: n ? n + (n === 1 ? ' buying question' : ' buying questions') + (topics.length ? ' from ' + topics.length + (topics.length === 1 ? ' topic: ' : ' topics: ') +
          topics.slice(0, 2).join(', ') + (topics.length > 2 ? ' and ' + (topics.length - 2) + ' more' : '') : '')
          : 'None yet. You can add them later.' },
      { key: 'rivals', label: 'Rivals', icon: 'users', value: rivals.length ? rivals.join(', ') : 'None yet. Citebase can suggest some after it reads your site.' },
      { key: 'google', label: 'Google', icon: 'search',
        value: info.google === 'after' ? 'Connect Search Console right after setup' : 'Not now. You can connect it later.' }
    ];
  }

  function cleanTopic(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim().replace(/[?.!,;:]+$/g, '').trim();
    if (t.length < 2 || t.length > 60) return null;
    return /^[A-Z]{2,}\b/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
  }

  // Returns a new list; the given one is never changed.
  function addTopic(topics, text) {
    var t = cleanTopic(text), raw = String(text || '').trim();
    // "What is the best What is the best CRM?" helps nobody, so a whole question goes to the questions box instead.
    if (/^(?:what|which|who|how|why|when|where|is|are|can|do|does|should)\b.*\s/i.test(raw) || /\?$/.test(raw)) {
      return { topics: topics.slice(), error: 'That is a full question. Add it under "Write your own questions", or type just the topic, such as "payroll software".' };
    }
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

  // The wording rule for one topic, with no DOM so tests can run it. A leading or stray "best" is dropped (the
  // questions add their own). Three kinds of topic read differently:
  //   place    "coffee shop in Leeds": already says where, so no country is added and no price question is asked
  //   activity "invoicing", "bookkeeping": a job to get done, so the questions ask for a way, tool or service
  //   thing    "payroll software", "running shoes": a product, singular or plural ("is/are", "does/do")
  var NOT_ACTIVITY = /^(?:clothing|bedding|flooring|lighting|ring|earring|wedding|building|painting|hosting)$/i;
  function topicParts(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/^(?:the\s+)?best\s+/i, '').replace(/\s+best(?=\s|$)/gi, '').trim() || t;
    var last = t.split(' ').pop();
    var place = /\b(?:in|near|around|nearby)\s+\S/i.test(t) || /\bnear me$/i.test(t);
    var activity = !place && /ing$/i.test(last) && last.length > 4 && t.split(' ').length <= 3 && !NOT_ACTIVITY.test(last);
    var plural = !place && !activity && /s$/i.test(last) && !/(?:ss|us|is|ics)$/i.test(last);
    return { topic: t, kind: place ? 'place' : activity ? 'activity' : 'thing', plural: plural };
  }

  // Up to five buyer questions for one topic. None names the brand, so they measure discovery.
  function draft(topic, ctx) {
    ctx = ctx || {};
    var p = topicParts(topic), t = p.topic, rival = (ctx.rivals || [])[0];
    var w = p.kind === 'place' ? '' : where(ctx.country);
    var rows;
    if (p.kind === 'place') {
      rows = [['What is the best ' + t + '?', 'consideration'],
        ['How do I choose a good ' + t + '?', 'awareness'],
        ['Which ' + t + ' has the best reviews?', 'consideration'],
        ['Which ' + t + ' would you recommend to a first-time visitor?', 'consideration']];
    } else if (p.kind === 'activity') {
      rows = [['What is the best way to handle ' + t + w + '?', 'consideration'],
        ['How do I choose the right tool or service for ' + t + '?', 'awareness'],
        ['How much does it cost to get help with ' + t + w + '?', 'consideration'],
        ['Which tools or services for ' + t + ' have the best reviews?', 'consideration'],
        rival ? ['What are the best alternatives to ' + rival + ' for ' + t + '?', 'consideration']
          : ['What would you recommend for ' + t + ' to a first-time buyer?', 'consideration']];
    } else {
      var be = p.plural ? 'are' : 'is', does = p.plural ? 'do' : 'does', has = p.plural ? 'have' : 'has';
      rows = [['What ' + be + ' the best ' + t + w + '?', 'consideration'],
        ['How do I choose the right ' + t + '?', 'awareness'],
        ['How much ' + does + ' ' + t + ' cost' + w + '?', 'consideration'],
        ['Which ' + t + ' ' + has + ' the best reviews?', 'consideration'],
        rival ? ['What are the best alternatives to ' + rival + ' for ' + t + '?', 'consideration']
          : ['Which ' + t + ' would you recommend to a first-time buyer?', 'consideration']];
    }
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
    // Enter or a comma adds what is typed. Enter in the empty field moves on to the next step instead.
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !input.value.trim()) return;
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); }
    });
    function draw() {
      chips.replaceChildren.apply(chips, topics.map(function (t) {
        return h('li', {}, h('span', { text: t }), h('button', { type: 'button', class: 'wiz-chip-x', 'aria-label': 'Remove topic ' + t, text: '×',
          onclick: function () { topics = topics.filter(function (x) { return x !== t; }); draw(); input.focus(); } }));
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

  // Phone: back arrow, a thin bar and "Step 2 of 4". Wide screens show the step list (rail) instead.
  function progress(index) {
    var h = CB.h, fill = h('i', {});
    fill.style.setProperty('--wiz-done', String(percent(index) / 100));
    return h('div', { class: 'wiz-progress' },
      h('span', { class: 'wiz-bar', role: 'progressbar', 'aria-label': 'Setup progress', 'aria-valuemin': '0', 'aria-valuemax': '100',
        'aria-valuenow': String(percent(index)) }, fill),
      h('span', { class: 'wiz-step-label', text: stepLabel(index) }));
  }
  // The step list on wide screens. A finished step is a button that goes back to it; later steps wait.
  function rail(index, go) {
    var h = CB.h;
    return h('ol', { class: 'wiz-rail-steps' }, steps.map(function (st, i) {
      var done = i < index, now = i === index;
      var body = [h('span', { class: 'wiz-num', 'aria-hidden': 'true' }, done ? CB.icon('check') : st.key === 'review' ? CB.icon('flag') : String(i + 1)),
        h('span', { class: 'wiz-rail-name' }, st.rail, st.optional ? h('small', { text: 'Optional' }) : null,
          h('span', { class: 'sr-only', text: done ? ' (done)' : now ? ' (this step)' : '' }))];
      var row = done && go ? h('button', { type: 'button', class: 'wiz-rail-step is-done', onclick: function () { go(i); } }, body)
        : done ? h('span', { class: 'wiz-rail-step is-done' }, body)
        : h('span', { class: 'wiz-rail-step' + (now ? ' is-now' : ''), 'aria-current': now ? 'step' : null }, body);
      return h('li', {}, row);
    }));
  }

  CB.setupWizard = { steps: steps, cleanTopic: cleanTopic, addTopic: addTopic, addTopics: addTopics, draft: draft, topicParts: topicParts,
    questionsFrom: questionsFrom, topicPicker: topicPicker, progress: progress, rail: rail,
    stepLabel: stepLabel, percent: percent, brandFrom: brandFrom, reviewRows: reviewRows,
    MAX_TOPICS: MAX_TOPICS };
})();
