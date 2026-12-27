/* The reader's own day. Citebase saves a moment in London time ("2026-12-24T23:30:00+00:00") and a day as "2026-12-24".
   A moment is shown on the day it was where the reader is; a day stays the day it is. Nothing is saved here. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {}, DAY_MS = 86400000;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function two(n) { return String(n).padStart(2, '0'); }
  // zone: a schedule runs by its own clock, so its days are shown in its own time zone.
  function dayOf(date, zone) {
    if (zone) {
      try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date); } catch (_) { /* An unknown zone: the reader's own. */ }
    }
    return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate());
  }
  // "2026-12-24" from a saved moment, or the text as it is when it has no time. A moment without a zone is London time.
  function local(value, zone) {
    var text = String(value || '');
    if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text)) return text;
    var date = new Date(text.replace(' ', 'T') + (/(Z|[+-]\d{2}:?\d{2})$/i.test(text) ? '' : 'Z'));
    return isNaN(date) ? text.slice(0, 10) : dayOf(date, zone);
  }
  function today(now) { return dayOf(now == null ? new Date() : new Date(now)); }
  function shift(day, n) { return new Date(Date.parse(day + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10); }
  // A day on which something was saved. West of London it may already be tomorrow there: nothing was saved tomorrow.
  function saved(value, now) { var day = local(value), here = today(now); return day === shift(here, 1) ? here : day; }
  // The last `count` days, oldest first.
  function last(count, now) { var here = today(now); return Array.from({ length: count }, function (_, i) { return shift(here, i + 1 - count); }); }
  // "4 months ago" for a day more than a week back, '' for a newer one.
  function ago(day, now) {
    var n = Math.round((Date.parse(today(now) + 'T00:00:00Z') - Date.parse(String(day).slice(0, 10) + 'T00:00:00Z')) / DAY_MS);
    if (!(n > 7)) return '';
    if (n < 14) return n + ' days ago';
    if (n < 60) return Math.round(n / 7) + ' weeks ago';
    return n < 700 ? Math.round(n / 30.44) + ' months ago' : Math.round(n / 365.25) + ' years ago';
  }

  CB.day = function (d, zone) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(local(d, zone)); return m ? MONTHS[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1] : (d || '–'); };
  CB.short = function (d, zone) { var m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(local(d, zone)); return m ? MONTHS[+m[2] - 1] + (m[3] ? ' ' + (+m[3]) : " '" + m[1].slice(2)) : (d || ''); };
  // Sentences of the engine hold days as "2026-12-24". People read "Dec 24".
  function spoken(text) { return String(text == null ? '' : text).replace(/\b\d{4}-\d{2}-\d{2}\b/g, function (day) { return CB.short(day); }); }
  CB.days = { local: local, today: today, saved: saved, last: last, ago: ago, spoken: spoken };
})();
