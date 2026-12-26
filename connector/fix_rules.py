"""What to do about each site-check finding: the steps of the to-do list. The longer advice is in fix_advice.py."""
from __future__ import annotations

from fix_advice import ADVICE

# (match on check-name prefix, what to do, why it matters, who does it, how long it takes). The first match counts.
STEP_RULES = [
    ("robots.txt reachable", "Make sure your site's robots file loads", "If it can't load, search engines and AI "
                                                                        "tools may skip you.",
     "your site builder or host", "30 minutes"),
    ("Search + AI crawler access", "Let search engines and AI answer tools read your site",
     "Your robots file blocks a search or answer bot, so it can't read or recommend you. (Blocking training-only bots "
     "is fine.)", "your site builder or host", "30 minutes"),
    ("Site hidden from search engines", "Let search engines show your site", "Your site asks them to stay away, so nobody "
     "finds it there. This comes before everything else.", "you or your site builder", "30 minutes"),
    ("Site names another website as the original", "Make every page name its own address as the main one",
     "Search engines show the other website instead of yours.", "your site builder or host", "1 hour"),
    ("Most pages do not open", "Get your pages to open again", "Nobody can read or recommend a page that does not open.",
     "your site builder or host", "a few hours"),
    ("No secure version", "Give your site a secure address (https)", "Browsers warn visitors before they open a site without "
     "one.", "your site builder or host", "1 hour"),
    ("Page language mark fits the text", "Correct the language each page says it is in", "A wrong mark can show your page to "
     "people who do not read its language.", "your site builder or host", "30 minutes"),
    ("Words left by the website builder", "Replace the sample words your website builder put there", "They tell visitors and "
     "search engines that the site is not finished.", "you", "15 minutes per page"),
    ("HTTP redirects to HTTPS", "Make the secure version (https) the only version", "Visitors and search engines "
                                                                                    "should always land on the secure "
                                                                                    "address.", "your site builder or host", "1 hour"),
    ("Content present in server HTML", "Make your page text visible without JavaScript", "Many AI tools only read the "
                                                                                         "text the server sends. If it's empty to them, they can't recommend you.", "your site builder or host", "1 to 3 days"),
    ("Broken internal pages", "Fix pages that show errors", "Broken pages waste visitors' time and search engines' "
                                                            "trust.", "you or your site builder", "1 to 2 hours"),
    ("Unreachable pages", "Find out why some pages can't be reached", "Pages that don't load can't be found or "
                                                                      "recommended.", "your site builder or host",
     "1 hour"),
    ("XML sitemap", "Add a sitemap", "A sitemap is a list of your pages that helps search engines find them all.",
     "you or your site builder", "1 hour"),
    ("Soft 404", "Make missing pages say 'not found' properly", "Right now missing pages look like real pages to "
                                                                "search engines.", "your site builder or host",
     "1 hour"),
    ("Title tag present", "Give every page a clear title", "The title is the first thing search results and AI tools "
                                                           "read.", "you", "2 hours"),
    ("Title length", "Make sure each title says what the page is about", "A title that is just a few words, or a huge "
                                                                         "pile of words, tells nobody what the page "
                                                                         "is for.", "you", "1 hour"),
    ("Unique title", "Make each page title different", "Repeated titles make pages look like copies of each other.",
     "you", "1 hour"),
    ("Exactly one H1", "Give every page one main headline", "One clear headline tells readers and search engines what "
                                                            "the page is about.", "you", "1 hour"),
    ("Meta description present", "Write a short summary for your home page and pages that sell",
     "It's the line shown under your link in search results. Other pages don't need one. Low priority.", "you",
     "1 hour"),
    ("Mobile viewport", "Make the site work properly on phones", "Most visitors use phones; search engines judge the "
                                                                 "phone version.", "your site builder or host",
     "1 hour"),
    ("Canonical tag", "Tell search engines which address is the main one for each page", "It stops duplicate versions "
                                                                                         "from competing with each "
                                                                                         "other.", "your site builder or host", "1 hour"),
    ("Pages blocked for Google or AI search bots", "Let Google and AI search bots read your key pages",
     "A page your robots file blocks cannot rank or be quoted. Check each Disallow line hides only what you mean to "
     "hide.", "your site builder or host", "30 minutes"),
    ("Canonical targets work", "Point each canonical tag at a live page", "When it points to a missing or redirecting "
                                                                          "address, Google may index neither page.",
     "your site builder or host", "1 hour"),
    ("Sitemap lists only live", "Keep only live, indexable pages in your sitemap", "Redirects, errors and noindex "
                                                                                   "pages in the sitemap waste "
                                                                                   "Google's visits and hide real "
                                                                                   "problems.", "your site builder or host", "1 hour"),
    ("Pages linked from your own pages", "Link to pages that nothing links to", "Google finds and values pages "
                                                                                "through your own links. Link from "
                                                                                "pages that get visits, or remove the "
                                                                                "page.", "you", "1 hour"),
    ("Template placeholders", "Fill in the unfinished template text", "Text like {{name}} or 'undefined' in a title "
                                                                      "looks broken to people and to Google.",
     "your site builder or host", "1 hour"),
    ("Links to staging or preview sites", "Remove links to test copies of your site", "Test copies can get indexed "
                                                                                      "and compete with the real "
                                                                                      "site. Make them noindex too.",
     "your site builder or host", "30 minutes"),
    ("Search and share pages left indexable", "Hide site-search and share pages from Google",
     "Add noindex so thousands of thin pages do not crowd out the real ones.", "your site builder or host",
     "30 minutes"),
    ("Tracking tags on internal links", "Use plain links inside your own site", "utm_ tags on internal links create "
                                                                                "duplicate addresses and break your "
                                                                                "traffic reports.", "you",
     "30 minutes"),
    # Not checked any more. Checks saved before 26 December 2026 can still show it.
    ("Search words at the start of buyer pages", "Use the same main words in the title, H1, address and first lines",
     "Google and buyers match a page to a search by these four places first.", "you", "30 minutes per page"),
    ("Call to action in the first screen", "Put a clear next step near the top of buyer pages",
     "Visitors from search decide in seconds. Add one under the H1 and another near the end.", "you",
     "30 minutes per page"),
    ("Answers hidden in collapsed sections", "Show buyer questions and answers in full", "Answers in closed sections "
                                                                                         "are easy to miss for "
                                                                                         "readers and get less "
                                                                                         "weight.", "you", "30 minutes per page"),
    ("Titles that start with 'Home'", "Start every title with what the page is about", "The first words of a title "
                                                                                       "carry the most weight in "
                                                                                       "search.", "you", "15 minutes per page"),
    ("Stock photos instead of real screenshots", "Swap stock photos for real screenshots and photos",
     "Real product images are first-hand proof; stock photos are not.", "you", "a few hours"),
    ("Prices shown as text", "Show your prices as text", "Buyers and AI assistants quote prices they "
                                                                        "can read. If pricing is custom, say what it "
                                                                        "starts from.", "you", "1 hour"),
    ("About, contact, privacy and terms", "Add and link about, contact, privacy and terms pages",
     "They show a real business stands behind the site.", "you", "a few hours"),
    ("Folders of template pages", "Give each template page its own facts, and grow them slowly",
     "Many near-identical pages can get the whole folder ignored. Publish in small batches; keep pages that get "
     "visits and improve or merge the rest.", "you", "ongoing"),
    ("Near-empty pages", "Check near-empty pages still answer the question", "A page should answer what a visitor "
                                                                             "came for. Length does not matter; "
                                                                             "missing answers do. Merge or remove "
                                                                             "pages with nothing to say.", "you",
     "a few hours"),
    ("Thin content", "Make sure short pages fully answer the question", "A page should answer what a visitor came "
                                                                        "for. Length does not matter; missing answers "
                                                                        "do.", "you", "a few hours per page"),
    ("Pricing or comparison pages", "Add a clear pricing page and a comparison page", "These are the pages buyers and "
                                                                                      "AI assistants look for when "
                                                                                      "deciding what to choose.", "you",
     "a few hours"),
    ("Money pages linked from", "Link to your pricing and comparison pages from more pages",
     "Pages that few of your own pages link to look unimportant.", "you", "1 hour"),
    ("Published / updated date", "Show when long pages were last updated", "Fresh, dated pages are easier for people "
                                                                           "and assistants to trust.", "you", "1 hour"),
    ("Author byline", "Add a real author name to long articles", "It shows who stands behind the advice.", "you",
     "1 hour"),
    ("Click depth", "Make important pages easier to reach", "Pages buried many clicks deep are hard to find.", "you",
     "1 hour"),
    ("Canonical points to another URL", "Check pages that point to a different main address",
     "Make sure each one is meant to.", "your site builder or host", "1 hour"),
    ("Image alt text", "Describe your images in words", "It helps search engines and people using screen readers.",
     "you", "1 to 2 hours"),
    ("Entity schema", "Add your business details as hidden page data", "Tells machines who you are. Helps rich search "
                                                                       "results; no proof yet that it helps AI "
                                                                       "recommend you.", "your site builder or host",
     "1 hour"),
    ("JSON-LD structured data", "Add your business details to the home page's hidden page data (low priority)",
     "Name, logo and profile links. Other pages are fine with your site builder's defaults. A controlled test found "
     "no AI-recommendation boost from adding more.", "your site builder or host", "1 hour"),
    ("Snippets allowed", "Let search and AI quote your pages", "Some pages tell Google not to show text from them, so "
                                                               "they cannot be quoted. Remove the nosnippet or "
                                                               "max-snippet:0 setting from pages you want cited.",
     "you", "about 30 minutes"),
    ("Broken outbound links", "Fix or remove links that lead to dead pages on other sites",
     "Dead links waste a reader's click and make the page look uncared for.", "you", "30 minutes"),
    ("Buyer pages with no links in", "Link to every page that sells from at least one other page",
     "A page nothing links to is hard to find for buyers and for Google.", "you", "30 minutes"),
    ("Canonical chains", "Point each canonical tag straight at the final page", "When one main address points to "
                                                                                "another, search engines may ignore "
                                                                                "both.", "your site builder or host",
     "1 hour"),
    ("Comparison pages link to pricing", "Add a link to your prices on every comparison page",
     "A reader who is comparing is one step from buying.", "you", "15 minutes per page"),
    ("HTML under", "Make your heaviest pages lighter", "Very large pages load slowly and may be read only in part.",
     "your site builder or host", "a few hours"),
    ("Images under", "Shrink large images", "Big image files are the most common reason a page feels slow.",
     "you or your site builder", "1 to 2 hours"),
    ("Internal links to broken pages", "Fix links on your site that lead to missing pages",
     "Visitors and search engines hit a dead end.", "you", "1 hour"),
    ("Meta description", "Keep each page summary between about 70 and 160 characters, and different on every page",
     "It is the line people read under your link in search results. Low priority.", "you", "1 hour"),
    ("Mixed content", "Load every image and script over the secure address (https)", "Browsers block insecure files, "
                                                                                     "so parts of the page can go "
                                                                                     "missing.", "your site builder or host", "1 hour"),
    ("Mixed index signals", "Make each page's settings agree on whether it should be in search",
     "Settings that contradict each other can drop a page from search.", "your site builder or host", "1 hour"),
    ("Near-duplicate pages", "Merge pages that say nearly the same thing, or give each its own facts",
     "Copies compete with each other and none of them ranks well.", "you", "a few hours"),
    ("Open Graph title", "Add a share title and picture to each page", "They decide how your link looks when someone "
                                                                       "shares it.", "you or your site builder",
     "1 hour"),
    ("Paginated pages", "Let each page of a long list count as its own page", "Pointing them all at page 1 hides "
                                                                              "everything listed further down.",
     "your site builder or host", "1 hour"),
    ("Parameter addresses", "Give filtered and sorted lists one main address", "Every filter makes another copy of "
                                                                               "the same page.", "your site builder or host", "1 to 2 hours"),
    ("Permanent redirects", "Use a permanent redirect (301) for pages that moved for good",
     "It passes the old page's standing on to the new one.", "your site builder or host", "1 hour"),
    ("Pricing one click from home", "Link to your prices from the home page", "It is the page buyers and AI "
                                                                              "assistants look for first.", "you",
     "15 minutes"),
    ("Redirect chains", "Send old addresses straight to the final page in one step", "Each extra step is slower and "
                                                                                     "can lose search engines on the "
                                                                                     "way.", "your site builder or host", "1 hour"),
    ("Redirect loops", "Fix addresses that redirect in a circle", "Nobody can open these pages.",
     "your site builder or host", "1 hour"),
    ("Server response under", "Ask your host to speed up the slow pages", "Slow pages lose visitors and are read less "
                                                                          "often.", "your site builder or host",
     "a few hours"),
    ("Time to first byte", "Ask your host why the server takes long to start answering", "Everything else on the page "
                                                                                         "waits for it.", "your site builder or host", "a few hours"),
    ("Unique H1 headings", "Give each page its own main headline", "The same headline on several pages makes them "
                                                                   "look like copies.", "you", "1 hour"),
    ("Unique meta descriptions", "Write a different short summary for each key page", "Repeated summaries tell a "
                                                                                      "searcher nothing. Low priority.",
     "you", "1 hour"),
    ("Valid JSON-LD", "Repair the hidden page data that has a typing mistake", "Search engines throw away the whole "
                                                                               "block when it cannot be read.",
     "your site builder or host", "30 minutes"),
    ("hreflang x-default", "Name a page for visitors in other languages, if you want one", "Optional: they then land on a page "
     "you chose.", "your site builder or host", "30 minutes"),
    ("hreflang", "Correct the tags that link the language versions of your pages", "Wrong tags show visitors the "
                                                                                   "wrong language version.",
     "your site builder or host", "1 to 2 hours"),
    ("nofollow on links to your own pages", "Remove the nofollow setting from links to your own pages",
     "It tells search engines not to trust your own page.", "your site builder or host", "30 minutes"),
    ("noindex sent in", "Remove the hidden 'noindex' setting from pages you want found", "The server tells search "
                                                                                         "engines to leave these "
                                                                                         "pages out.", "your site builder or host", "30 minutes"),
    ("noindex pages", "Check that each page marked 'noindex' is one you want hidden", "Marked pages never show in "
                                                                                      "search.", "you or your site builder", "30 minutes"),
    ("www / non-www", "Choose one address, with or without www, and redirect the other to it",
     "Two working addresses split your site in two for search engines.", "your site builder or host", "30 minutes"),
    ("<html lang>", "Tell browsers which language each page is in", "It helps translation, screen readers and search "
                                                                    "in other countries.", "your site builder or host",
     "30 minutes"),
    ("Site could not be read", "Check the address, or let crawlers in, then run the check again",
     "Nothing could be read, so nothing could be checked.", "you or your site builder", "30 minutes"),
]
REQUIRED_FIELDS = " structured data has its required fields"


def rule_for(check: str) -> tuple | None:
    return next((r for r in STEP_RULES if check.startswith(r[0])), None)


# Step texts that were reworded, as saved in the finished steps of older projects.
OLDER_STEPS = {"Prices shown as text": ("show prices as text on the pricing page",)}


def how_to_fix(check: str) -> str:
    """What to do about a finding, where, and what it gets the user. '' when none is known."""
    if check.endswith(REQUIRED_FIELDS):
        return (f"Add the missing details to the hidden {check[:-len(REQUIRED_FIELDS)][:40]} data on the pages listed here. "
                "Search engines skip data that is not complete.")
    rule = rule_for(check)
    return ADVICE.get(rule[0], "") if rule else ""


def is_finished(check: str, done: set[str]) -> bool:
    """Whether the step for this check was finished or skipped, under whatever wording it had at the time."""
    rule = rule_for(check)
    names = {rule[1].lower(), *OLDER_STEPS.get(rule[0], ())} if rule else set()
    return bool({f"look into: {check}".lower(), how_to_fix(check).lower(), *names} & done)
