---
name: content-brief
description: Produce an entity-aware SEO content brief with outline, snippet answer, required entities, internal-link targets and a do-not-fabricate list. Use when the user asks for a content brief, article outline for SEO, Frase/Surfer-style brief, or topical brief before drafting.
argument-hint: "[keyword or topic] [URL optional]"
---

# Content brief

Talk like `../../references/plain-language.md`. Fabrication guard: never invent stats, quotes or "studies show" claims.

## Input
Primary keyword / question, optional URL of a draft or competitor page, brand facts the user already confirmed.

## Web connector mode
Deliver the brief in chat. Optional live SERP skim: say it is a paid check billed to the user's own Apify account → yes → `quote_cost` for the cap (pack `keywords` or `starter`) → `call-actor` on `khadinakbar/*`. Show `quote_cost`'s `cost_line` before the run ("This will cost up to $<total> on your Apify account. OK?"). Without live data, label assumptions.

## Steps
1. Clarify intent (informational / commercial / comparison). If unclear, ask one question.
2. Optional live SERP skim: `quote_cost` then only `khadinakbar/*` (or the `keywords` / `starter` pack). Without live data, work from the brief + user notes and label assumptions.
3. Deliver a Markdown brief:
   - Target query, intent, primary entity
   - Page type and length taken from what ranks for the query (landing page, comparison, guide, tool). There is no minimum word count; buyer pages that rank are often 400–500 words. Without a live results skim, label both as assumptions
   - Keyword in the first words of the title, slug, H1 and first sentence
   - 40–60 word suggested snippet answer (placeholder facts marked `[NEED FACT]`)
   - H2/H3 outline ordered by searcher needs
   - Required entities / attributes to mention (from `entity-seo` map if present)
   - Internal link targets (ask for real URLs; do not invent paths)
   - **Do-not-fabricate** list (numbers, awards, customers that must come from the user)
   - Structured data: standard Article and Organization markup only, as hygiene. Do not suggest FAQ or HowTo markup (Google no longer shows those rich results). Never an AI-ranking promise
4. Offer next: draft via `humanize-content` rules, or score trust with `eeat-audit`, or optimize an existing URL with `content-optimize`.
5. Done / Cost so far / Next.

## Rules
- White-hat. No scaled unreviewed AI page farms.
- Auth for paid data: Apify OAuth or token on the Citebase MCP setup address.
