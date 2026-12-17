---
name: platform-presence
description: Build genuine brand presence on high-authority platforms AI and Google already trust (LinkedIn, YouTube, Reddit answers, Medium, GitHub, review sites). Use when the user asks for platform presence, off-site entity reinforcement, "parasite SEO" alternatives, or profiles that confirm who you are.
argument-hint: "[brand + priority platforms]"
---

# Platform presence (white-hat)

Talk like `../../references/plain-language.md`.

## Important
If the user asks for **parasite SEO** (publishing on rented subfolders of unrelated high-DR sites, PBNs, or doorway placements), **refuse**. Explain the spam risk and offer this skill plus `press-release`, `link-building`, and `entity-seo` instead. Citebase never executes black-hat placements.

## Goal
Earn mentions and profiles on **real platforms you control or are invited to**, so Google and AI assistants can verify the entity map.

## Web connector mode
Deliver the platform checklist and bios in chat. Optional live research on who AI already cites: `quote_cost` then `call-actor` on `khadinakbar/*` only (often after an `ai_check` / `ai-search-visibility` pass). Draft profile copy may go through `check_ai_content` if it sounds robotic. Never create accounts or submit listings without an explicit yes per site.

## Workflow
1. From the entity map (or a quick brand brief), list platforms that already cite competitors in AI answers (`ai-search-visibility` / cited domains).
2. Prioritise owned or authorized profiles: the founders' personal LinkedIn profiles first (company pages get very little reach; keep one for facts, but post from the person), YouTube, GitHub, Crunchbase, Product Hunt, G2/Capterra (if reviews are earned), Medium/Dev.to for original posts, niche associations.
3. For each surface: exact bio from the statement library, link to the canonical entity URL, disclosure rules for any gifted/paid placement (`creator-outreach` / FTC).
4. Content plan: 3–5 first-hand posts that demonstrate relationships (build logs, case studies) — not spun syndication. The user supplies the substance (a voice memo, notes, a real story); AI may rework their own words, never invent a post from scratch. YouTube: keyword-first titles, and the transcript or a written summary in the description.
5. **Stores only: product feed.** Applies to stores only. Keep the merchant product feed complete and current (title, price, stock, images, product identifiers, shipping and returns), because shopping results inside assistants read feeds. Details in `ai-search-visibility`.
6. Track which platforms AI already cites; feed wins into `citation-loop`.
7. Done / Cost so far (say "no paid checks" unless an approved Apify research job ran) / Next.

## Rules
- No fake reviews, bought "as seen in", or undisclosed paid posts.
- Scraping/research jobs: Apify sign-in + `khadinakbar/*` only. Say it is a paid check billed to the user's own Apify account, wait for a clear yes, then `quote_cost` for the cap → `call-actor`. Show `quote_cost`'s `cost_line` before the run ("This will cost up to $<total> on your Apify account. OK?").
