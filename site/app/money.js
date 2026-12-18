/* One money line for every paid action in the dashboard: Citebase charges no fee of its own, and Apify charges
   for the run. Show the price when the code knows it. Never call something "free" when Apify charges for it.
   No DOM here, so Node tests can load it. Load after core.js (core.js creates window.CB). */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  function money(usd) {
    if (CB.usage && CB.usage.usd) return CB.usage.usd(usd);
    return '$' + (usd < 0.1 ? usd.toFixed(3) : usd.toFixed(2));
  }
  CB.money = {
    fmt: money,
    NO_FEE: 'Citebase charges no fee of its own.',
    USAGE: 'Apify charges a small usage fee for this run.',
    // The full sentence for a dialog or button note. usd: the most it can cost when the code knows it, else leave it out.
    // usageIncluded: true when that price already covers Apify platform usage; otherwise a small usage fee is added.
    line: function (usd, usageIncluded) {
      var known = typeof usd === 'number' && Number.isFinite(usd) && usd > 0;
      var price = known ? 'Apify charges up to ' + money(usd) + ' for this run' + (usageIncluded ? '.' : ', plus a small usage fee.') : CB.money.USAGE;
      return price + ' ' + CB.money.NO_FEE;
    },
    // Short chips for step lists. PRICED: Apify shows the price before it runs. USAGE_CHIP: a small Apify usage fee.
    // NONE: the step starts no Apify run of its own.
    PRICED: 'Apify fee · price shown first',
    USAGE_CHIP: 'Small Apify fee',
    NONE: 'No extra charge',
    isPaid: function (chip) { return chip === CB.money.PRICED || chip === CB.money.USAGE_CHIP; }
  };
})();
