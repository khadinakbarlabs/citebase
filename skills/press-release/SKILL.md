---
name: press-release
description: Digital PR and press releases — find a genuine news angle, write a wire-ready press release, find journalists who recently covered the topic, pitch data stories, answer journalist queries from expert-request platforms the user already uses, and track coverage and AI pickup. Use for press release, PR, digital PR, newswire, journalist pitch, HARO-style requests, media coverage, brand mentions.
argument-hint: "<domain> [release|pitch|reactive] [news/angle]"
---

# Press releases and digital PR

Talk like `../../references/plain-language.md`: plain words, and end each step with Done / Cost so far / Next, asking for one yes.

Read `../../references/outreach-playbook.md` (§ Press releases, templates 1 and 9, hard rules) and `../../references/checklist-offpage.md` §C1–C2. Paid data runs follow the protocol in `../../references/tools-and-apis.md`.

## Web connector mode
Keep the release and pitch drafts in chat (no `seo-workspace/pr/`). Paid journalist or news research: say it is a paid check billed to the user's own Apify account, wait for a clear yes, then `quote_cost` for the cap and `call-actor` on `khadinakbar/*` only. Show `quote_cost`'s `cost_line` before the run ("This will cost up to $<total> on your Apify account. OK?"). Any pitch email goes through `outreach` — call `check_outreach_draft` before asking for a send yes. Nothing is published or wired without the user's explicit approval of plan and price.

## A. Press release
Write for readers and journalists. Never write a release only to plant claims for AI to repeat, and never use cheap wire networks for that: it is a gaming tactic that spam updates target.

1. **Angle check** — real and verifiable: launch, feature, funding, partnership, expansion, hire, award actually won, original data study, customer result (with permission). No angle → say so and suggest creating one (a data study or a useful tool) instead of a fluff release.
2. **Write** `seo-workspace/<domain>/pr/release-<slug>.md` with: headline (entity + the real news, in plain words people would search), optional summary ≤45 words, dateline (City, Country — Date), lead answering who/what/when/where/why, 2–3 specific body paragraphs, a quote from a named person, consistent "About [Brand]" boilerplate (include the facts AI engines tend to get wrong: pricing model, locations, integrations), media contact. 250–1,200 words, ≤5 links (brand or naked URLs, no keyword anchors).
3. **Check** against the typical wire limits in the playbook and list any violations.
4. **Distribution**: the user publishes through their wire or PR partner. Any paid distribution needs their explicit approval of plan and price. Recommend pairing the release with an on-site page stating the same facts (a release fades within about 4–6 weeks; the page lasts).
5. **Track**: when the user shares the live/report URLs, log them to `offpage-log.csv` (`type=press_release`). After ~7 days, check pickup: `khadinakbar/google-news-scraper` for the brand (paid; ask first) and the brand prompts from `ai-search-visibility`. Do not promise AI pickup: AI answers repeat releases far less often since 2026. Report what changed.

## B. Proactive digital PR (data-led)
1. Pick a data angle tied to the business (survey, public-data analysis, pricing index, "cost by city/state", industry benchmark). Optional research inputs: `khadinakbar/reddit-posts-comments-scraper` (what people ask), `khadinakbar/google-trends-scraper` (timing), `khadinakbar/software-reviews-all-in-one-scraper` / `trustpilot-reviews-scraper` (review-mining studies).
2. Build the asset page on the site (methodology, charts, embed code, quotable stats).
3. **Journalist list**: `khadinakbar/google-news-scraper` for the topic over the last 60–90 days → bylines, outlets, article URLs. Contacts via the `outreach` skill (author pages, `bulk-website-contact-extractor`, `email-address-validator`).
4. Pitch with template 1 (≤90 words, 2–3 stats matched to each journalist's angle). Follow-ups day 3–4 and +2–3 days. Drafting and sending go through `outreach` (approval-gated).

## C. Reactive PR (expert-request platforms)
Status of HARO (Help a Reporter Out), checked November 2026: it is running again. Cision closed it in December 2024 (it had been renamed Connectively), sold it to a new owner in April 2025, and that owner restarted the email digests (Cision's announcement: https://www.cision.com/about/press-releases/2025-press-releases/cision-announces-sale-of-help-a-reporter-out-haro-to-featuredcom-302427990/). It has closed and changed hands before, so confirm it is still running, and read its current rules, before relying on it. This is a status note, not a recommendation: Citebase does not recommend any platform. **Daily habit:** one journalist-request answer a day, sent fast (the first good answer usually wins), specific, in the founder's real field. If the user already receives journalist query digests from an expert-request platform and they reach a connected inbox: triage today's queries against the client's real expertise, sort by time left, and skip ones that conflict with their stance. The founder writes the answer. Citebase gives only a skeleton from template 9 (credential line, the journalist's angle, a **required first-hand slot** the founder fills with a real story, number or example, naked URL), then runs `check_ai_content` on the finished answer. Platforms filter or ban AI-written answers, so never send an AI-written one. Never fabricate credentials or personas. Keep a log of quotes published.

## Rules
- No fabricated events, awards, quotes or customers; no competitor attacks; no anchor-text stuffing.
- Nothing is published or sent without the user's explicit approval.
