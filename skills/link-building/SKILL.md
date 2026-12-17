---
name: link-building
description: Backlink analysis and link building — audit the backlink profile, find competitor link gaps and AI-cited link targets, discover and vet prospects (journalist requests, AI-cited listicles, resource pages, directories, broken links, unlinked mentions; guest posts only on request), and hand them to outreach. Use for backlinks, link building, guest posts, link insertions, link gap, "toxic links" worries, "get more links", or link prospecting.
argument-hint: "<domain> [audit|prospect] [topics...]"
---

# Link building

Talk like `../../references/plain-language.md`: plain words, at most five prospects per message, and end each step with Done / Cost so far / Next, asking for one yes.

Read `../../references/checklist-offpage.md` (criteria, tactics, never-do list) and the run protocol in `../../references/tools-and-apis.md` (ask → cap → run).

## Web connector mode
No `seo-workspace/` or `prospects.csv` here — keep the shortlist in chat (or `save_results` under a project name if they want history). Research is a paid check billed to the user's own Apify account: call `quote_cost` for the spending cap (often pack `competitors`, or custom backlink/opportunity jobs), show its `cost_line` ("This will cost up to $<total> on your Apify account. OK?") and wait for a clear yes, then `call-actor` on `khadinakbar/*` only. Show at most five prospects per message. Hand outreach drafts to the `outreach` skill; on the web that means `check_outreach_draft` before any email yes. With a saved project, start from `project_work` `sources_list`, then `plays_plan` for competitor links, resource pages, lists, podcasts, broken links, unlinked mentions and contacts (paid: ask first; leave guest posts out unless the user asks for them), and `plays_import` each finished run.

## 1. Profile audit (always first)
- `khadinakbar/website-backlink-checker`: `mode: summary` for the client and the top 3 competitors, then `referring_domains` and `anchors` for the client (`maxResults` ≤100; paid). Or delegate to the `backlink-analyst` agent, passing it only the caps the user approved.
- Compare referring domains, anchor mix and dofollow share to the competitors. Flag over-optimised exact-match anchors, unexplained bursts, and backlinks pointing at 404/redirected URLs (reclaim with 301s).
- Do not flag "toxic" links or bad neighbourhoods as a risk: Google ignores most bad links, and toxic scores are not a Google signal. Disavow only after a manual action that is still in place.

## 2. Build the opportunity list (`seo-workspace/<domain>/prospects.csv`)
Columns: `domain,url,type,source,dr,traffic,relevance,contact,email,verified,status`. Judge a target by whether the linking page itself ranks and gets traffic, not by DR; the `dr` column is context only. Sources, in order of value:
1. **Journalist requests**: one expert-request answer a day, written by the founder (see `press-release` §C).
2. **AI-cited pages** from `ai-search-visibility` (listicles, roundups, comparison pages) → inclusion requests. Lists that name 2+ rivals but not the client first.
3. **Relationships already yours**: partners, suppliers, integrations, clients, associations, awards; broken links pointing at the client's old URLs.
4. **Competitor gap**: referring domains linking to ≥2 competitors but not the client (diff the `referring_domains` reports) — directories and review sites first, then editorial.
5. **Prospect discovery**: `khadinakbar/backlink-opportunity-finder` — `keywords` (3–10 topics), `targetDomain` (client), `excludeDomains` (competitors, marketplaces), `opportunityTypes` (resource pages, listicles, directories…; guest-post guidelines only if the user asked for guest posts), `countryCode`, `maxResultsPerKeyword` (default 25), `minimumRelevanceScore`. Charged per saved prospect, so keep the count small (for example 5 topics × 20). Paid: ask first. Start with the sites AI cites for two or more competitors but not the brand, when `ai-search-visibility` or `competitor-research` has that list.
6. **Custom footprints** via `khadinakbar/scrape-google-serp` when needed: `intitle:"best [category]"`, `"[topic]" inurl:resources`, `inurl:sponsors [city]`, `"[competitor]" review -site:[competitor]`.
Never search "write for us": those results are mostly link sellers and private blog networks.
7. **Broken-link building**: run `khadinakbar/broken-link-checker` (paid; ask first) on the best resource pages; each dead outbound link relevant to a client page = a replacement pitch.
8. **Unlinked brand mentions** (SERP: `"[brand]" -site:[domain]`): cheap, but it pays off only at volume, so it comes last.
De-duplicate by domain; drop domains already linking to the client.

## 2b. Score and rank (so the user works on the best 20, not the first 200)
Score each prospect 0 to 2 on: topical relevance, the linking page ranks and gets real traffic in the target country, page likelihood to link (it already lists similar resources), ease (contact found, clear ask), and what the link would add that the profile lacks. Contact at 6 or more out of 10, best first. Show the user the top 20 in plain words: who, why them, what to ask for.

## 3. Vet every candidate (no exceptions)
Pass all: real organic traffic with no recent cliff, traffic in the target country, topical relevance to the page you'd link, the page indexed (`site:` check) and not crowded with outbound links, not a link farm / sell-to-anyone site, sensible price if paid. Record the reason in `relevance`. A smaller relevant site beats a big irrelevant one.

## 4. Act
- **Outreach links** (`type` = listicle / resource / broken-link / unlinked-mention / competitor-gap / guest-post): set `status=to_contact` and hand to the `outreach` skill (templates in `../../references/outreach-playbook.md`). Contacts come from `khadinakbar/bulk-website-contact-extractor` and are verified with `khadinakbar/email-address-validator` there.
- **Claimable listings** (directories, review sites, partner pages): list the exact URL and the fields to submit; the user (or a browser session they supervise) completes them.
- **Paid placements**: Citebase does not sell, resell or recommend vendors for links or placements. If the user decides to buy one on their own, help vet the site with §3, link the most relevant page, every paid link must carry `rel="sponsored"` or `nofollow` (if the publisher refuses, do not buy it), and never place an order yourself.
- Guest posts are opt-in, never a default: only when the user asks, and only on a host page that is indexed, gets traffic and fits the topic. Draft the article to the publisher's guidelines: genuinely useful, original, one contextual link, brand mention, no AI slop.
- Log every placement in `seo-workspace/<domain>/offpage-log.csv`: `date,type,vendor,target_url,live_url,anchor,cost_usd,status`.

Pace by site stage: a new site (under 20 pages) earns 3 to 5 links a month from journalist answers and relationship sources first (partners, suppliers, directories); an established site adds competitor-gap and listicle asks; only then consider paid placements. Report each month in plain words: links won, from whom, to which page, and what to ask for next.

## 5. Verify and maintain
Fetch each live URL: confirm the link exists, its `rel`, anchor and target; check the page is indexed after ~2 weeks; re-check monthly and log lost links. Pace: steady monthly cadence sized to the site (a 10-page new site ≈5 links in month 1), never bursts to one page.

## Never
PBNs, link farms, expired-domain redirect schemes, hacked/parasite placements, link exchanges at scale, comment/forum spam, automated directory bots. Flag these if found in the profile.
