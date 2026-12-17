---
name: directory-listings
description: Plan white-hat directory and listing submissions that reinforce brand entities (niche directories, associations, app stores, local listings). Use when the user asks for directory submission, listing outreach, citation building for local SEO, or where to list the brand safely.
argument-hint: "[brand + niche + locations]"
---

# Directory listings (white-hat)

Talk like `../../references/plain-language.md`.

## Vetoes
- Mass auto-submit to spam directories
- Paid link schemes disguised as "directories"
- Fake NAP (name/address/phone) inconsistencies for local

## Web connector mode
Produce the submission sheet in chat. Live competitor/local research is a paid check billed to the user's own Apify account: say so and wait for a clear yes, then `quote_cost` for the cap (pack `local` when relevant) and `call-actor` on `khadinakbar/*` only. Show `quote_cost`'s `cost_line` before the run ("This will cost up to $<total> on your Apify account. OK?"). Never create accounts or submit without an explicit yes per directory.

## Workflow
1. Collect canonical NAP + website + categories from the user / site.
2. Prioritise **relevant** listings: industry associations, local chambers, app marketplaces, well-known SaaS directories. Google Business Profile and Apple/Google maps only when there is a real physical location or service area; a fully remote company skips them.
3. Produce a submission sheet: directory name, URL, why it fits, required fields, whether an editorial review is needed, estimated effort.
4. Draft one blurb per listing from the entity statement library (`entity-seo`): the same facts everywhere (name, pricing model, category, founding date, URL), but vary the wording and the key phrase in each listing. Do not paste one identical blurb everywhere.
5. After live research is needed (competitor citations, local pack): `quote_cost` + `khadinakbar/*` only (local pack when relevant).
6. Log completed submissions for the user; never create accounts or submit without explicit approval per site.
7. Done / Cost so far / Next — offer `link-building` for editorial links, `platform-presence` for social/profile surfaces.

## Rules
- Apify auth only via the documented Citebase MCP setup (OAuth or token). No third-party Store Actors.
- Consistent facts beat volume: fewer accurate listings beat hundreds of junk ones. Facts stay identical; wording varies.
