---
name: eeat-audit
description: Audit a page or draft for E-E-A-T trust signals (Experience, Expertise, Authoritativeness, Trustworthiness). Use when the user asks for EEAT, content quality, publish readiness, author credibility, YMYL caution, or whether an article looks trustworthy to Google and AI citation engines.
argument-hint: "[URL or pasted draft]"
---

# E-E-A-T audit

Talk like `../../references/plain-language.md`. Call it "trust signals" first; expand E-E-A-T once. E-E-A-T is a way of thinking, not a score: never give the page a number.

## Input
A public URL and/or pasted draft. If the fetch fails, ask them to paste the text.

## Web connector mode
Check pasted text or a public URL in chat. Optional style gate: `check_ai_content`. Paid SERP/backlink extras only after `quote_cost` and a yes. No Citebase fee for the trust audit itself.

## Steps
1. Read the page or draft. Note byline, dates, first-person detail, sources, schema hints, about/contact links, disclosures.
2. Answer the 5 effort questions in `../../references/eeat-checklist.md` with yes or no (first-hand experience, original data or screenshots, named author with a real bio, a source linked for every number, would a reader trust and bookmark it). Quote evidence; do not invent credentials.
3. Apply vetoes (fake reviews, undisclosed paid placement, YMYL without qualified review, scaled unreviewed AI filler).
4. Optionally run `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/ai_content_lint.py" --json` on the draft when text is available (web: call `check_ai_content`).
5. Deliver: the 5 answers with evidence + the fix for each "no" + verdict **ship / fix then ship / rewrite**. Ship only when all 5 are yes and no veto applies. End with Done / Cost so far / Next.

## Rules
- White-hat only. Never suggest fake authors, bought reviews or undisclosed affiliates.
- Local; no Citebase fee and no Apify spend unless the user separately asks for live SERP/backlink data.
- For AI citation goals after trust fixes, hand off to `ai-search-visibility` or `citation-loop`.
