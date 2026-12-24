/* What a site check found, said in plain words. The service names its checks for technical readers ("XML sitemap
   reachable") and explains itself with codes; the setup report shows these sentences instead. Matched on the start of
   the check's name, the first match counts. tests/audit-words.test.cjs fails when the service learns a check that has
   no words here. No page needed: Node tests run this file as it is. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var WORDS = [
    ['robots.txt reachable', 'Your robots file does not load'],
    ['Search + AI crawler access', 'Your site tells some search or AI tools to stay away'],
    ['HTTP redirects to HTTPS', 'The old, not secure version of your site still opens'],
    ['Content present in server HTML', 'Some pages look empty to AI tools'],
    ['Broken internal pages', 'Some pages show an error'],
    ['Unreachable pages', 'Some pages could not be opened'],
    ['XML sitemap', 'Your site has no sitemap search engines can open'],
    ['Soft 404', 'Missing pages look like real pages'],
    ['Title tag present', 'Some pages have no title'],
    ['Title length', 'Some titles are too short or too long to be clear'],
    ['Unique title', 'Several pages share the same title'],
    ['Exactly one H1', 'Some pages have no main headline, or more than one'],
    ['Meta description present', 'Your home or selling pages have no summary for search results'],
    ['Mobile viewport', 'Some pages are not set up for phones'],
    ['Canonical tag', 'Some pages do not say which address is the main one'],
    ['Pages blocked for Google or AI search bots', 'Key pages are closed to Google or AI tools'],
    ['Canonical targets work', 'Some pages name a main address that does not open'],
    ['Sitemap lists only live', 'Your sitemap lists pages that are gone or hidden'],
    ['Pages linked from your own pages', 'No page on your site links to some of your pages'],
    ['Template placeholders', 'Unfinished template text is visible'],
    ['Links to staging or preview sites', 'Some links go to a test copy of your site'],
    ['Search and share pages left indexable', 'Search and share pages can show up in Google'],
    ['Tracking tags on internal links', 'Links inside your site carry tracking tags'],
    ['Search words at the start of buyer pages', 'Selling pages do not open with the words buyers search'],
    ['Call to action in the first screen', 'Selling pages have no clear next step near the top'],
    ['Answers hidden in collapsed sections', 'Answers to buyers are hidden in closed sections'],
    ["Titles that start with 'Home'", 'Some titles start with “Home”'],
    ['Stock photos instead of real screenshots', 'Selling pages use stock photos'],
    ['Prices shown as text', 'Your pricing page shows no price as text'],
    ['About, contact, privacy and terms', 'An about, contact, privacy or terms page is missing'],
    ['Folders of template pages', 'A group of pages is nearly the same'],
    ['Near-empty pages', 'Some pages have almost no text'],
    ['Thin content', 'Some pages say very little'],
    ['Pricing or comparison pages', 'No pricing or comparison page was found'],
    ['Money pages linked from', 'Few of your pages link to pricing or comparisons'],
    ['Published / updated date', 'Long pages do not say when they were updated'],
    ['Author byline', 'Long articles do not say who wrote them'],
    ['Click depth', 'Some pages take many clicks to reach'],
    ['Canonical points to another URL', 'Some pages name another page as the main one'],
    ['Image alt text', 'Some pictures have no description'],
    ['Entity schema', 'Your site does not tell search engines who you are'],
    ['JSON-LD structured data', 'Your home page has no business details for search engines'],
    ['Snippets allowed', 'Some pages do not let search and AI tools quote them'],
    ['Broken outbound links', 'Some links lead to dead pages on other sites'],
    ['Buyer pages with no links in', 'Nothing on your site links to some selling pages'],
    ['Canonical chains', 'Main addresses point to each other in a chain'],
    ['Comparison pages link to pricing', 'Comparison pages do not link to your prices'],
    ['HTML under', 'Some pages are very heavy'],
    ['Images under', 'Some pictures are very large files'],
    ['Internal links to broken pages', 'Some links on your site lead to missing pages'],
    ['Meta description', 'Some search summaries are too short or too long'],
    ['Mixed content', 'Some pictures or scripts load in a way that is not secure'],
    ['Mixed index signals', 'Some pages both ask for and refuse a place in search'],
    ['Near-duplicate pages', 'Some pages say nearly the same thing'],
    ['Open Graph title', 'Some pages look bare when someone shares them'],
    ['Paginated pages', 'Later pages of a list are hidden from search'],
    ['Parameter addresses', 'Filters make many copies of the same page'],
    ['Permanent redirects', 'Some moved pages use a temporary redirect'],
    ['Pricing one click from home', 'Your home page does not link to your prices'],
    ['Redirect chains', 'Some old addresses take several steps to open'],
    ['Redirect loops', 'Some addresses send visitors in a circle'],
    ['Server response under', 'Some pages answer slowly'],
    ['Time to first byte', 'Your server takes long to start answering'],
    ['Unique H1 headings', 'Several pages share the same main headline'],
    ['Unique meta descriptions', 'Several pages share the same search summary'],
    ['Valid JSON-LD', 'Some business details for search engines have a typing mistake'],
    ['hreflang', 'The links between your language versions are wrong'],
    ['nofollow on links to your own pages', 'Some links tell search engines not to trust your own pages'],
    ['noindex sent in', 'Your server hides some pages from search'],
    ['noindex pages', 'Some pages ask search engines to hide them'],
    ['www / non-www', 'Your site opens at two addresses, with and without www'],
    ['<html lang>', 'Some pages do not say which language they are in'],
    ['Site could not be read', 'Your site could not be read']
  ];
  var CODED = /->|https?:|<|=|\{|\b[2345]\d\d\b|JSON|schema|\bbot\b|robots|canonical|\bSSR\b|heuristic/i;

  function known(check) { return WORDS.filter(function (w) { return String(check || '').indexOf(w[0]) === 0; })[0] || null; }
  // How many pages it concerns: the examples when there are fewer than three, else the number the check gives.
  function pagesOf(problem) {
    var shown = (problem.example_urls || []).length, detail = String(problem.detail || '');
    if (shown < 3) return shown;
    var found = /(\d+) pages/.exec(detail) || /^(\d+)\b/.exec(detail), n = found ? Number(found[1]) : 0;
    return n >= shown ? n : 0;
  }
  // {title, detail, pages}. A check without words here keeps its own name, and its detail only when that is plain too.
  function say(problem) {
    var words = known(problem.check), detail = String(problem.detail || '');
    if (/ structured data has its required fields$/.test(problem.check || '')) return { title: 'Some business details for search engines are incomplete', detail: '', pages: pagesOf(problem) };
    return words ? { title: words[1], detail: '', pages: pagesOf(problem) } : { title: String(problem.check || ''), detail: CODED.test(detail) ? '' : detail, pages: pagesOf(problem) };
  }

  CB.auditWords = { say: say, known: known };
})();
