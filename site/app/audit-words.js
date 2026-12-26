/* What a site check found, said in plain words. The service names its checks for technical readers ("XML sitemap
   reachable") and explains itself with codes; every page shows these sentences instead. Matched on the start of
   the check's name, the first match counts. tests/audit-words.test.cjs fails when the service learns a check that has
   no words here. No page needed: Node tests run this file as it is. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  // [start of the check's name, the problem, the same thing when it is fine, the title older to-dos were saved under]
  var WORDS = [
    ['Site hidden from search engines', 'Your site asks search engines and AI tools to leave it out', 'Your site lets search engines show it'],
    ['Site names another website as the original', 'Your site says another website is the original', 'Your site names itself as the original'],
    ['Most pages do not open', 'Most of your pages do not open', 'Most of your pages open'],
    ['robots.txt reachable', 'Your robots file does not load', 'Your robots file loads', 'Robots file can’t be found'],
    ['Search + AI crawler access', 'Your site tells some search or AI tools to stay away', 'Search and AI tools may read your site', 'Search or AI robots are blocked'],
    ['No secure version', 'Your site has no secure version, so browsers warn visitors', 'Your site has a secure version'],
    ['HTTP redirects to HTTPS', 'The old, not secure version of your site still opens', 'Visitors always land on the secure version of your site', 'Site doesn’t force the secure address'],
    ['Content present in server HTML', 'Some pages look empty to AI tools', 'AI tools can see the text on your pages'],
    ['Broken internal pages', 'Some pages show an error', 'None of the pages read shows an error', 'Some of your pages are broken'],
    ['Unreachable pages', 'Some pages could not be opened', 'Every page could be opened', 'Some pages can’t be reached'],
    ['XML sitemap', 'Your site has no sitemap search engines can open', 'Your site has a sitemap', 'Sitemap can’t be found'],
    ['Soft 404', 'Missing pages look like real pages', 'Missing pages say that they are missing', 'Missing pages don’t say they are missing'],
    ['Title tag present', 'Some pages have no title', 'Every page has a title', 'Page title is missing'],
    ['Title length', 'Some titles are too short or too long to be clear', 'Titles have a clear length', 'Page title is too short or too long'],
    ['Unique title', 'Several pages share the same title', 'Every page has its own title', 'Pages share the same title'],
    ['Exactly one H1', 'Some pages have no main headline, or more than one', 'Every page has one main headline', 'Page needs one main heading'],
    ['Meta description present', 'Your home or selling pages have no summary for search results', 'Your home and selling pages have a summary for search results', 'Search description is missing'],
    ['Mobile viewport', 'Some pages are not set up for phones', 'Pages are set up for phones', 'Page isn’t set up for phones'],
    ['Canonical tag', 'Some pages do not say which address is the main one', 'Pages say which address is the main one', 'Preferred page address is missing'],
    ['Pages blocked for Google or AI search bots', 'Key pages are closed to Google or AI tools', 'Key pages are open to Google and AI tools'],
    ['Canonical targets work', 'Some pages name a main address that does not open', 'The main addresses your pages name all open', 'Preferred page address redirects'],
    ['Sitemap lists only live', 'Your sitemap lists pages that are gone or hidden', 'Your sitemap lists only working pages'],
    ['Pages linked from your own pages', 'No page on your site links to some of your pages', 'Your pages link to each other'],
    ['Template placeholders', 'Unfinished template text is visible', 'No unfinished template text was seen'],
    ['Links to staging or preview sites', 'Some links go to a test copy of your site', 'No links go to a test copy of your site'],
    ['Search and share pages left indexable', 'Search and share pages can show up in Google', 'Search and share pages stay out of Google'],
    ['Tracking tags on internal links', 'Links inside your site carry tracking tags', 'Links inside your site are clean'],
    ['Search words at the start of buyer pages', 'Selling pages do not open with the words buyers search', 'Selling pages open with the words buyers search'],
    ['Call to action in the first screen', 'Selling pages have no clear next step near the top', 'Selling pages have a clear next step near the top'],
    ['Answers hidden in collapsed sections', 'Answers to buyers are hidden in closed sections', 'Answers to buyers are easy to see'],
    ["Titles that start with 'Home'", 'Some titles start with “Home”', 'Titles start with what the page is about'],
    ['Stock photos instead of real screenshots', 'Selling pages use stock photos', 'Selling pages use your own pictures'],
    ['Prices shown as text', 'No prices were found as text', 'Prices can be read as text'],
    ['About, contact, privacy and terms', 'An about, contact, privacy or terms page is missing', 'Your about, contact, privacy and terms pages were found', 'About, contact, privacy or terms page isn’t linked'],
    ['Folders of template pages', 'A group of pages is nearly the same', 'Groups of pages each have their own facts'],
    ['Near-empty pages', 'Some pages have almost no text', 'Every page has enough text', 'Some pages have almost no text'],
    ['Thin content', 'Some pages say very little', 'Pages say enough'],
    ['Pricing or comparison pages', 'No pricing or comparison page was found', 'A pricing or comparison page was found', 'No pricing or comparison page found'],
    ['Money pages linked from', 'Few of your pages link to pricing or comparisons', 'Your pages link to pricing and comparisons', 'Few links point to your buyer pages'],
    ['Published / updated date', 'Long pages do not say when they were updated', 'Articles say when they were updated', 'Long articles show no date'],
    ['Author byline', 'Long articles do not say who wrote them', 'Articles say who wrote them', 'Long articles show no author'],
    ['Click depth', 'Some pages take many clicks to reach', 'Pages are easy to reach', 'Some pages are buried too deep'],
    ['Canonical points to another URL', 'Some pages name another page as the main one', 'Pages name themselves as the main page', 'Page points search engines to another address'],
    ['Image alt text', 'Some pictures have no description', 'Pictures have descriptions', 'Images have no description'],
    ['Entity schema', 'Your site does not tell search engines who you are', 'Your site tells search engines who you are', 'Search engines can’t tell who runs the site'],
    ['JSON-LD structured data', 'Your home page has no business details for search engines', 'Your home page has business details for search engines', 'No machine-readable business details'],
    ['Snippets allowed', 'Some pages do not let search and AI tools quote them', 'Search and AI tools may quote your pages', 'Search previews are blocked'],
    ['Broken outbound links', 'Some links lead to dead pages on other sites', 'Links to other sites work', 'Links to other sites are broken'],
    ['Buyer pages with no links in', 'Nothing on your site links to some selling pages', 'Your site links to every selling page'],
    ['Canonical chains', 'Main addresses point to each other in a chain', 'Main addresses point straight at one page'],
    ['Comparison pages link to pricing', 'Comparison pages do not link to your prices', 'Comparison pages link to your prices'],
    ['HTML under', 'Some pages are very heavy', 'Pages are light enough', 'Pages are too heavy'],
    ['Images under', 'Some pictures are very large files', 'Picture files are small enough', 'Images are too heavy'],
    ['Internal links to broken pages', 'Some links on your site lead to missing pages', 'Links inside your site work'],
    ['Meta description', 'Some search summaries are too short or too long', 'Search summaries have a clear length', 'Search description is too short or too long'],
    ['Mixed content', 'Some pictures or scripts load in a way that is not secure', 'Everything loads in a secure way'],
    ['Mixed index signals', 'Some pages both ask for and refuse a place in search', 'Pages give search engines one clear answer'],
    ['Near-duplicate pages', 'Some pages say nearly the same thing', 'Pages each say something different'],
    ['Open Graph title', 'Some pages look bare when someone shares them', 'Pages have a title and picture for sharing', 'No preview when the page is shared'],
    ['Paginated pages', 'Later pages of a list are hidden from search', 'Later pages of lists can be found'],
    ['Parameter addresses', 'Filters make many copies of the same page', 'Filters do not make copies of pages'],
    ['Permanent redirects', 'Some moved pages use a temporary redirect', 'Moved pages use a permanent redirect'],
    ['Pricing one click from home', 'Your home page does not link to your prices', 'Your home page links to your prices'],
    ['Redirect chains', 'Some old addresses take several steps to open', 'Old addresses open in one step', 'Links hop through several redirects'],
    ['Redirect loops', 'Some addresses send visitors in a circle', 'No address sends visitors in a circle'],
    ['Server response under', 'Some pages answer slowly', 'Pages answer quickly', 'Pages respond slowly'],
    ['Time to first byte', 'Your server takes long to start answering', 'Your server starts answering quickly'],
    ['Unique H1 headings', 'Several pages share the same main headline', 'Every page has its own main headline'],
    ['Unique meta descriptions', 'Several pages share the same search summary', 'Every page has its own search summary', 'Pages share the same search description'],
    ['Valid JSON-LD', 'Some business details for search engines have a typing mistake', 'Business details for search engines have no typing mistakes', 'Machine-readable details have errors'],
    ['hreflang x-default', 'Visitors in other languages have no page of their own to land on (optional)', 'Visitors in other languages have a page to land on'],
    ['hreflang', 'The links between your language versions are wrong', 'The links between your language versions work'],
    ['nofollow on links to your own pages', 'Some links tell search engines not to trust your own pages', 'Links tell search engines to trust your own pages'],
    ['noindex sent in', 'Your server hides some pages from search', 'Your server hides no pages from search'],
    ['noindex pages', 'Some pages ask search engines to hide them', 'No page asks search engines to hide it', 'Some pages are hidden from search'],
    ['www / non-www', 'Your site opens at two addresses, with and without www', 'Your site opens at one address', 'Both www and non-www addresses open'],
    ['<html lang>', 'Some pages do not say which language they are in', 'Pages say which language they are in', 'Page language isn’t declared'],
    ['Page language mark fits the text', 'Some pages are marked as another language than they are written in', 'Pages are marked with the language they are written in'],
    ['Words left by the website builder', 'Words from the website builder were never replaced', 'No leftover words from the website builder were seen'],
    ['Site could not be read', 'Your site could not be read', 'Your site could be read']
  ];
  var CODED = /->|https?:|<|=|\{|\b[2345]\d\d\b|JSON|schema|\bbot\b|robots|canonical|\bSSR\b|heuristic/i;
  var FIELDS = / structured data has its required fields$/, LEGAL = ['about', 'contact', 'privacy', 'terms'];

  function known(check) { return WORDS.filter(function (w) { return String(check || '').indexOf(w[0]) === 0; })[0] || null; }
  // How many pages it concerns: what the check says. Checks saved before it said so: the examples when there are fewer
  // than three, else the number in its sentence. 0: the whole site, or not known.
  function pagesOf(problem) {
    if ('pages' in problem && (problem.pages === null || Number.isInteger(problem.pages))) return problem.pages > 0 ? problem.pages : 0;
    var shown = (problem.example_urls || []).length, detail = String(problem.detail || '');
    if (shown < 3) return shown;
    var found = /(\d+) pages/.exec(detail) || /^(\d+)\b/.exec(detail), n = found ? Number(found[1]) : 0;
    return n >= shown ? n : 0;
  }
  // "Your site has no contact or privacy page": the check names the missing ones.
  function missing(names) {
    var list = LEGAL.filter(function (n) { return Array.isArray(names) && names.indexOf(n) >= 0; });
    if (!list.length) return '';
    var last = list[list.length - 1], rest = list.slice(0, -1);
    return 'Your site has no ' + (rest.length ? rest.join(', ') + ' or ' : '') + last + ' page';
  }
  function titleOf(problem, words) {
    if (words[0] === 'About, contact, privacy and terms') return missing(problem.names) || words[1];
    if (words[0] === 'Prices shown as text' && (problem.example_urls || []).length) return 'Your pricing page shows no price as text';
    return words[1];
  }
  // {title, detail, pages}. A check without words here keeps its own name, and its detail only when that is plain too.
  function say(problem) {
    var words = known(problem.check), detail = String(problem.detail || '');
    if (FIELDS.test(problem.check || '')) return { title: 'Some business details for search engines are incomplete', detail: '', pages: pagesOf(problem) };
    return words ? { title: titleOf(problem, words), detail: '', pages: pagesOf(problem) } : { title: String(problem.check || ''), detail: CODED.test(detail) ? '' : detail, pages: pagesOf(problem) };
  }
  function passed(check) {
    var words = known(check);
    return FIELDS.test(check || '') ? 'Business details for search engines are complete' : words ? words[2] : String(check || '');
  }
  function older(check) { var words = known(check); return (words && words[3]) || ''; }

  CB.auditWords = { say: say, known: known, passed: passed, older: older, all: WORDS };
  // One name for a check that is shown on its own, without what was found.
  CB.siteCheckName = function (title) { var words = known(title); return words ? words[1] : FIELDS.test(title || '') ? say({ check: title }).title : title; };
})();
