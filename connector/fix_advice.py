"""What the user reads next to each problem of a site check: what to do, where, and what it gets them.

One or two short sentences, 40 to 200 characters, starting with a verb. No promise about rankings and no paid tools. The
keys are the same check names as in fix_rules.STEP_RULES, a test keeps both in step.
"""
from __future__ import annotations

ADVICE = {
    "robots.txt reachable": "Ask your host why /robots.txt does not load, and put the file back. Search engines read it before "
                            "they visit your pages.",
    "Search + AI crawler access": "Open your robots.txt file and remove the lines that block search or AI answer bots. They can "
                                  "only mention pages they are allowed to read.",
    "Site hidden from search engines": "Open your site's search settings and turn off \"discourage search engines\" or \"noindex\". "
                                       "Until then your site cannot be found.",
    "Site names another website as the original": "Set the canonical address of every page to its own address, in your SEO plugin "
                                                 "or template. Search engines then show your site again.",
    "Most pages do not open": "Ask your host today why these pages do not open. Visitors and search engines get an error "
                              "instead of your page.",
    "No secure version": "Turn on the security certificate (SSL) in your hosting settings. Browsers then stop warning your "
                         "visitors.",
    "Page language mark fits the text": "Set the language of the pages listed here in your site settings, so it matches the words on "
                                        "them. Search engines then show them to the right people.",
    "Words left by the website builder": "Replace the sample text on the pages listed here with your own words. Visitors then see a "
                                         "finished site.",
    "HTTP redirects to HTTPS": "Turn on \"force HTTPS\" in your hosting settings. Every visitor then lands on the secure version "
                               "of your site.",
    "Content present in server HTML": "Ask your developer to send the page text from the server, not only with JavaScript. Many "
                                      "AI tools see an empty page today.",
    "Broken internal pages": "Open each page listed here. Bring it back, or send visitors to the closest live page with a "
                             "permanent redirect.",
    "Unreachable pages": "Open each page listed here in your browser. If it does not load, ask your host to check the server for "
                         "errors.",
    "XML sitemap": "Turn on the sitemap in your website builder or SEO plugin, then send its address to Google Search Console. "
                   "It helps Google find every page.",
    "Soft 404": "Set your site to answer missing pages with a real \"404 not found\". Search engines then stop keeping empty "
                "pages.",
    "Title tag present": "Write a title for each page listed here, in the page's SEO settings. It is the blue line people click "
                         "in search results.",
    "Title length": "Rewrite the titles listed here so each says in about 50 to 60 characters what the page offers. Longer ones "
                    "get cut off in search.",
    "Unique title": "Give each page listed here its own title that names what only that page offers. People and search engines "
                    "can then tell them apart.",
    "Exactly one H1": "Give each page listed here one main headline that says what it is about. Turn any extra main headlines "
                      "into smaller ones.",
    "Meta description present": "Write one or two sentences about each page listed here, in its SEO settings. Search engines "
                                "often show them under your link.",
    "Mobile viewport": "Ask your developer to add the mobile viewport tag to every page. Text then fits a phone screen without "
                       "zooming.",
    "Canonical tag": "Turn on canonical tags in your website builder or SEO plugin. They tell search engines which address of a "
                     "page is the main one.",
    "Pages blocked for Google or AI search bots": "Check which lines in robots.txt hide the pages listed here, and remove those "
                                                  "you did not mean. Hidden pages cannot be quoted.",
    "Canonical targets work": "Change the canonical tag on each page listed here so it points to a page that loads. Google may "
                              "skip both pages until you do.",
    "Sitemap lists only live": "Remove moved, missing and hidden pages from your sitemap. Search engines then spend their visits "
                               "on pages you want seen.",
    "Pages linked from your own pages": "Add a link to each page listed here from a related page or your menu. Visitors and "
                                        "search engines find pages through links.",
    "Template placeholders": "Replace the unfilled template text, such as {{name}}, in the titles listed here. Right now "
                             "visitors see it in search results.",
    "Links to staging or preview sites": "Change the links listed here so they open your live site. Then hide the test copy from "
                                         "search engines.",
    "Search and share pages left indexable": "Add a noindex setting to your site-search and share pages. Search engines then "
                                             "show your real pages instead.",
    "Tracking tags on internal links": "Remove the utm_ part from links between your own pages. Your visitor reports will show "
                                       "the true source again.",
    # Not checked any more. Checks saved before 26 December 2026 can still show it.
    "Search words at the start of buyer pages": "Use the words your buyers search for in the title, main headline and first "
                                                "lines of each page listed here. It shows at once what the page is for.",
    "Call to action in the first screen": "Add one clear button, such as \"Book a visit\", under the main headline of each page "
                                          "listed here. Buyers then know the next step.",
    "Answers hidden in collapsed sections": "Show the answers in full on the pages listed here, without a click to open them. "
                                            "Readers and AI tools miss hidden text.",
    "Titles that start with 'Home'": "Start each title listed here with what you sell, not with \"Home\" or \"Welcome\". The "
                                     "first words are what people read in search.",
    "Stock photos instead of real screenshots": "Replace the stock photos on these pages with your own pictures of the product, "
                                                "the work or the team. Real photos build trust.",
    "Prices shown as text": "Write your prices as normal text, not inside a picture. If prices vary, say what they start from, "
                            "so buyers and AI tools can quote them.",
    "About, contact, privacy and terms": "Add the missing pages and link them at the bottom of your site. They show buyers that a "
                                         "real business stands behind it.",
    "Folders of template pages": "Add facts to each page in this folder that no other page has. Merge or remove pages that stay "
                                 "almost the same.",
    "Near-empty pages": "Add the answer a visitor came for to each page listed here. If a page has nothing to say, merge it with "
                        "another or remove it.",
    "Thin content": "Check that each page listed here fully answers its question. Add what is missing: price, steps, examples or "
                    "a photo.",
    "Pricing or comparison pages": "Add a page with your prices and one that compares you with other options. Buyers and AI tools "
                                   "look there before they choose.",
    "Money pages linked from": "Link to your pricing and comparison pages from more pages, such as your posts and services. More "
                               "visitors will then reach them.",
    "Published / updated date": "Show the date of the last update at the top of each long page listed here. Readers see at a "
                                "glance that the advice is current.",
    "Author byline": "Add the writer's real name to the articles listed here, with a line about what they know. Readers can see "
                     "who stands behind the advice.",
    "Click depth": "Link to the pages listed here from your menu, home page or a main page. Visitors then need fewer clicks to "
                   "reach them.",
    "Canonical points to another URL": "Check the main address set on each page listed here. If a page should show up in search "
                                       "itself, set its own address there.",
    "Image alt text": "Describe each picture in a few plain words in its alt text field. It helps blind visitors, and image "
                      "search can understand it.",
    "Entity schema": "Add your business name, logo and address in the business details of your SEO plugin. Search engines can then "
                     "tell who runs the site.",
    "JSON-LD structured data": "Fill in the business details in your website builder or SEO plugin for the home page. Search "
                               "engines use them to show your name and logo.",
    "Snippets allowed": "Remove the \"nosnippet\" setting from pages you want quoted. Search and AI tools may not show any of "
                        "their text now.",
    "Broken outbound links": "Replace or remove the links listed here. They lead to pages on other sites that no longer work.",
    "Buyer pages with no links in": "Add a link to each page listed here from your menu or a related page. Buyers cannot find it "
                                    "on your site today.",
    "Canonical chains": "Change the canonical tag on these pages so it points straight to the final page. Search engines may "
                        "ignore a tag that points to another tag.",
    "Comparison pages link to pricing": "Add a link to your prices on each comparison page listed here. A reader who compares is "
                                        "close to buying.",
    "HTML under": "Ask your developer to remove unused code from the pages listed here. Lighter pages open faster, above all on "
                  "phones.",
    "Images under": "Save the pictures listed here in a smaller size, or turn on image compression in your website builder. Your "
                    "pages will open faster.",
    "Internal links to broken pages": "Change the links listed here so they open a page that works. Visitors hit a dead end "
                                      "today.",
    "Meta description": "Rewrite the summaries listed here to about 70 to 160 characters, each one different. Longer ones get cut "
                        "off in search results.",
    "Mixed content": "Change the picture and script addresses listed here from http to https. Browsers block the old ones, so "
                     "parts of the page can go missing.",
    "Mixed index signals": "Decide for each page listed here whether it belongs in search. Then make its noindex, canonical and "
                           "sitemap settings say the same.",
    "Near-duplicate pages": "Merge the pages listed here that say nearly the same, or add facts only one of them has. Copies "
                            "compete with each other in search.",
    "Open Graph title": "Set a share title and picture for the pages listed here, in their social settings. Your links then look "
                        "right on social media and in chats.",
    "Paginated pages": "Set each page of a long list as its own main address, not page 1. Search engines can then find what is "
                       "further down the list.",
    "Parameter addresses": "Set the plain list as the main address for its filtered and sorted versions. Search engines then see "
                           "one page instead of many copies.",
    "Permanent redirects": "Change the redirects listed here from temporary (302) to permanent (301). Search engines then keep "
                           "the new address instead of the old one.",
    "Pricing one click from home": "Add a link to your prices on the home page or in the main menu. It is one of the first things "
                                   "a buyer looks for.",
    "Redirect chains": "Point each old address listed here straight to its final page. Visitors get there faster and search "
                       "engines do not get lost.",
    "Redirect loops": "Remove the redirects that send these pages in a circle, in your host or redirect plugin. Nobody can open "
                      "them now.",
    "Server response under": "Turn on caching, or ask your host why the pages listed here answer slowly. Visitors leave when a "
                             "page takes too long.",
    "Time to first byte": "Ask your host why the server is slow to start answering, and turn on caching. Everything else on the "
                          "page waits for it.",
    "Unique H1 headings": "Write a different main headline for each page listed here. Say what only that page offers, so readers "
                          "know they are in the right place.",
    "Unique meta descriptions": "Write a different short summary for each page listed here, in its SEO settings. Searchers can "
                                "then pick the right page.",
    "Valid JSON-LD": "Ask your developer to repair the hidden business data on these pages. One typing mistake makes search "
                     "engines skip all of it.",
    "hreflang x-default": "Add a page for visitors whose language you do not have, in your translation plugin. This is optional. They "
                          "then land on a page you chose.",
    "hreflang": "Correct the language tags on the pages listed here, in your translation plugin. Visitors then land on the "
                "version in their own language.",
    "nofollow on links to your own pages": "Remove \"nofollow\" from links to your own pages. It tells search engines not to "
                                           "follow them.",
    "noindex sent in": "Remove the hidden \"noindex\" your server sends for these pages, if you want them found. Your host can "
                       "show you where it is set.",
    "noindex pages": "Check that you want each page listed here hidden from search. If not, turn off \"noindex\" in its SEO "
                     "settings.",
    "www / non-www": "Pick one address, with or without www, and redirect the other to it in your hosting settings. Search "
                     "engines then see one site, not two.",
    "<html lang>": "Set the site language in your website builder. Screen readers and translation tools then read your pages the "
                   "right way.",
    "Site could not be read": "Check that the address is right and opens in your browser. If it does, allow crawlers in your "
                              "security settings, then run the check again.",
}
