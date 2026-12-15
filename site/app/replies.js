/* Email replies: the user's own AI assistant checks their Gmail or Outlook and hands replies to Citebase.
   Citebase never reads the inbox. Pure helpers here (covered by tests/replies.test.cjs); work.js and
   connections.js show them. Uses window.CB from core.js. */
(function () {
  'use strict';
  var CB = window.CB;
  var LABELS = {
    interested: 'Replied: interested', not_interested: 'Replied: not interested', asked_price: 'Asked for money: you decide',
    later: 'Replied: maybe later', unsubscribe: 'Asked to stop', bounced: 'Email bounced', auto_reply: 'Auto-reply only',
    other: 'Replied'
  };
  var WAITING = { contacted: true, later: true };
  var HOW = 'Ask your AI assistant to check replies to your outreach emails. It uses its own Gmail or Outlook connection, ' +
    'so Citebase never reads your inbox.';

  function human(p) { var r = p && p.lastReply; return Boolean(r && r.classification && r.classification !== 'auto_reply'); }

  // One line per prospect, or null when nothing was sent yet.
  function label(p) {
    if (!p || !p.outcome || p.outcome === 'new') return null;
    var r = p.lastReply;
    if (r && LABELS[r.classification]) return LABELS[r.classification] + (r.date ? ' · ' + CB.day(r.date) : '');
    if (p.outcome === 'paid_offer') return LABELS.asked_price;
    if (p.outcome === 'replied') return LABELS.other;
    return WAITING[p.outcome] ? 'No reply yet' : null;
  }

  function counts(prospects) {
    var list = prospects || [];
    return {
      replies: list.filter(human).length,
      waiting: list.filter(function (p) { return WAITING[p.outcome] && !p.suppressed && !human(p); }).length,
      paidOffers: list.filter(function (p) { return p.outcome === 'paid_offer'; }).length
    };
  }

  // Connections card status, from the saved prospects (null while loading).
  function status(prospects) {
    if (!prospects) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    var saved = prospects.filter(function (p) { return p.lastReply && p.lastReply.observedOn; });
    var sent = prospects.filter(function (p) { return p.outcome && p.outcome !== 'new'; });
    if (!saved.length) return { tone: 'off', label: sent.length ? 'Not checked yet' : 'Not used yet', detail: HOW };
    var last = saved.map(function (p) { return p.lastReply.observedOn; }).sort().pop();
    var c = counts(prospects);
    return { tone: 'good', label: 'Working',
      sync: 'Last reply saved ' + CB.day(last) + ' · ' + c.replies + (c.replies === 1 ? ' reply' : ' replies'),
      detail: 'Your assistant checks your own mail and saves replies here. Citebase never reads your inbox.' };
  }

  // Outreach page: a small "Replies" count above the prospect list.
  function summary(prospects) {
    var h = CB.h, c = counts(prospects);
    var parts = [c.replies + (c.replies === 1 ? ' reply' : ' replies'), c.waiting + ' waiting for a reply'];
    if (c.paidOffers) parts.push(c.paidOffers + (c.paidOffers === 1 ? ' asks' : ' ask') + ' for money (you decide)');
    return h('div', { class: 'replies-summary', 'data-replies': String(c.replies) },
      h('p', {}, h('strong', { text: 'Replies: ' }), h('span', { text: parts.join(' · ') })),
      h('p', { class: 'muted', text: 'Your AI assistant checks your Gmail or Outlook for replies and saves them here.' }));
  }

  CB.replies = { label: label, counts: counts, status: status, summary: summary, how: HOW };
})();
