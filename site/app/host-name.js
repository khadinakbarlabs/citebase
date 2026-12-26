/* A website name the way people typed it. Browsers and the service keep a name in another alphabet as code
   ("xn--mller-kva.de"), which nobody recognises as their own. Only for showing: addresses are compared, sent and saved
   as code. No page needed: Node tests run this file as it is. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  // The numbers of RFC 3492, "Punycode".
  var BASE = 36, T_MIN = 1, T_MAX = 26, SKEW = 38, DAMP = 700, FIRST_BIAS = 72, FIRST_CODE = 128, LAST_CODE = 0x10FFFF;

  function adapt(delta, count, first) {
    var k = 0, d = Math.floor(delta / (first ? DAMP : 2));
    d += Math.floor(d / count);
    for (; d > ((BASE - T_MIN) * T_MAX) >> 1; k += BASE) d = Math.floor(d / (BASE - T_MIN));
    return k + Math.floor((BASE - T_MIN + 1) * d / (d + SKEW));
  }
  function digitOf(letter) {
    var at = 'abcdefghijklmnopqrstuvwxyz0123456789'.indexOf(letter);
    if (at < 0) throw new RangeError('Not a coded name.');
    return at;
  }
  function decode(code) {
    var cut = code.lastIndexOf('-'), out = cut > 0 ? code.slice(0, cut).split('') : [], at = cut > 0 ? cut + 1 : 0;
    var n = FIRST_CODE, i = 0, bias = FIRST_BIAS;
    if (at >= code.length) throw new RangeError('Not a coded name.');
    while (at < code.length) {
      var before = i;
      for (var weight = 1, k = BASE; ; k += BASE) {
        var digit = digitOf(code.charAt(at++)), t = Math.min(T_MAX, Math.max(T_MIN, k - bias));
        i += digit * weight;
        if (digit < t) break;
        weight *= BASE - t;
      }
      bias = adapt(i - before, out.length + 1, before === 0);
      n += Math.floor(i / (out.length + 1)); i %= out.length + 1;
      if (n > LAST_CODE) throw new RangeError('Not a coded name.');
      out.splice(i++, 0, String.fromCodePoint(n));
    }
    return out.join('');
  }
  function shown(host) {
    return String(host == null ? '' : host).split('.').map(function (part) {
      if (!/^xn--/i.test(part)) return part;
      try { return decode(part.slice(4).toLowerCase()); } catch (_) { return part; /* Not a name after all: shown as it came. */ }
    }).join('.');
  }
  CB.hostName = { shown: shown };
})();
