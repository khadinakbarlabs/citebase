/* Buying questions drafted from one topic with fixed patterns (no AI), and a first guess at a brand name from a web
   address. Used by the setup report (setup-report.js) and the sample project (sample-work.js).
   No page needed: Node tests run this file as it is. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var PER_TOPIC = 5;

  // What the address alone tells us: the host and a first guess at the brand name (its main word).
  function brandFrom(host) {
    var clean = String(host || '').trim().toLowerCase().replace(/^www\./, '');
    if (!clean || clean.indexOf('.') < 0) return null;
    var words = clean.split('.')[0].split('-').filter(Boolean);
    return { host: clean, name: words.map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ') };
  }

  function cleanTopic(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim().replace(/[?.!,;:]+$/g, '').trim();
    if (t.length < 2 || t.length > 60) return null;
    return /^[A-Z]{2,}\b/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
  }
  // Why a typed topic cannot be used, or ''. "What is the best What is the best CRM?" helps nobody.
  function topicError(text) {
    var raw = String(text || '').trim();
    if (/^(?:what|which|who|how|why|when|where|is|are|can|do|does|should)\b.*\s/i.test(raw) || /\?$/.test(raw)) {
      return 'That is a full question. Add it as your own question, or type just the topic, such as “payroll software”.';
    }
    return cleanTopic(raw) ? '' : 'Write a topic of 2 to 60 characters, such as “payroll software”.';
  }

  function where(country) {
    if (!country) return '';
    var the = /^(United |Netherlands|Philippines|UAE|UK\b|US\b)/.test(country) ? 'the ' : '';
    return ' in ' + the + country;
  }

  // The wording rule for one topic. A leading or stray "best" is dropped (the questions add their own). Three kinds of
  // topic read differently:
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

  CB.questionDrafts = { brandFrom: brandFrom, cleanTopic: cleanTopic, topicError: topicError, topicParts: topicParts, draft: draft, PER_TOPIC: PER_TOPIC };
})();
