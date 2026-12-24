## What does Citebase, the AI SEO and AI visibility MCP server, do?

Citebase is an MCP server for AI SEO and AI visibility. Connect it to ChatGPT, Claude, Cursor or Codex and it returns a website health score, how often AI assistants recommend your brand, the sites they cite instead, keyword and rival research, outreach plans and one clear next step. It saves each project's history in your own Apify account. Citebase adds no fee; paid data jobs are quoted first, for example $3.00 per 1,000 Google results pages or $4.00 per 1,000 Google AI Overview checks.

![Citebase: AI visibility for your brand. You add your website and brand; you get the next fix, AI citations, brand mentions, Google position, search volume and rival sites as JSON, CSV or Excel. AI agents can call it through the Apify API or MCP. People use it to win AI recommendations, plan links and outreach, and track rank changes](https://api.apify.com/v2/key-value-stores/4geMgDe0hd2Kab84y/records/citebase-overview.jpg)

## What data does Citebase return?

| Field | Example | Meaning |
| --- | --- | --- |
| `tool` | `audit_site` | Which of the 20 tools ran |
| `ok` | `true` | The call worked; when false, `error` says what to fix |
| `result.health_score` | `74` | Site health from 0 to 100 (example.com, 17 Dec 2026) |
| `result.subscores` | `{"technical": 69, "on-page": 71, "ai-search": 100}` | Score per area, including AI crawler access |
| `result.problems` | `"Exactly one H1"` | Worst problems first, with example pages |
| `result.headline` | `"... scores 74 out of 100 ..."` | The result in one plain sentence |
| `result.next_action` | `{"tool": "audit_site", ...}` | From `what_next`: the single best next call |
| `result.summary` | `{"all": {"recommendation_share": 0.35}}` | Recommendation Share per AI engine, with a likely range |
| `result.cost_line` | `"This will cost up to ... on your Apify account. OK?"` | From `quote_cost`: the price of a paid job before it runs |
| `error` | `null` | Plain sentence that says what to fix |

## Why use Citebase?

- **One connector, 20 tools**: site checks, AI answer checks on 8 engines (ChatGPT, Claude, Gemini, Perplexity, Grok, DeepSeek, Google AI Overviews and Google AI Mode), research, content, outreach and tracking, all inside the assistant you already use.
- **A start tool that knows the next step**: `what_next` reads your saved projects and returns one next call, with its exact arguments and whether it is paid.
- **Prices before every paid job**: `quote_cost` gives one plain cost line and a spending cap per run, so you avoid surprise bills.
- **History that stays yours**: projects, AI rounds and site scores are saved in your own Apify account, with trends and a shareable report.
- **Outreach with guard rails**: drafts are checked first and wait for your approval, unless you turn on autopilot. A daily send cap (25 to start) and a do-not-contact list apply either way.

## Use cases for AI visibility data

- **Founders**: find out whether ChatGPT and Perplexity recommend you for "best X for Y" questions, and what to fix first.
- **Marketing teams**: track Recommendation Share per AI engine month by month and see which changes moved it.
- **SEO consultants**: run a site check, keyword research and a rival snapshot in one chat, then hand over a ranked plan.
- **Small agencies**: keep one saved project per client, with schedules, alerts and a report link to share.
- **PR and link builders**: list the pages AI cites instead of you, find the right people and prepare checked outreach drafts.

## How much does it cost to use Citebase?

Citebase itself adds no fee: all 20 tools cost nothing extra, with no start fee and no minimum. Running this Actor uses a little Apify platform usage, paid by the account that starts the run, which is yours when you connect with your own sign-in. A 15-page site check finishes in under a minute.

Paid data comes from separate Actors by the same author, each priced per result on your account. Each job is priced before it runs: `quote_cost` returns the total and a spending cap, and your assistant waits for your yes. Apify also bills a small amount of compute on some jobs; it is included in the quote. Examples from the price list read on 2026-12-16 (start fees included):

| Data job | 100 | 1,000 | 10,000 |
| --- | ---: | ---: | ---: |
| `serp_page` (Google results pages) | $0.30 | $3.00 | $30.00 |
| `ai_overview` (Google AI Overview checks) | $0.40 | $4.00 | $40.00 |
| `ai_mode` (Google AI Mode answers) | $0.50 | $5.00 | $50.00 |
| `keyword_metrics` (keyword rows) | $0.30 | $3.00 | $30.00 |
| `backlink_prospects` (link prospects) | $0.60 | $6.00 | $60.00 |
| `broken_links` (links checked) | $0.10 | $1.00 | $10.00 |
| `ai_brand_check` (AI assistant answers) | $8.00 | $80.00 | $800.00 |

Ready-made packs, priced in one go:

| Pack | What you get | Quoted total | Spending cap |
| --- | --- | ---: | ---: |
| `starter` | One deep site check and 15 Google results pages | $0.14 | $0.18 |
| `keywords` | Suggestions, long-tail ideas, trends, numbers and difficulty for one topic | $0.52 | $0.69 |
| `competitors` | Who ranks, rivals' traffic and what they build with | $0.13 | $0.21 |
| `creators` | Video creators on your topic, with stats and reports | $0.32 | $0.43 |
| `local` | Where a business shows on the map for its main searches | $0.10 | $0.13 |
| `ai_check_pilot` | 30 questions on 3 assistants, asked once, plus Google AI Overviews | $7.28 | $9.52 |
| `ai_check` | 30 questions on 3 assistants, 3 times each, plus Google AI Overviews | $21.68 | $28.24 |

## For AI agents

- Call `what_next` first in every chat: it returns `next_action` with the exact tool and arguments, and whether it is paid.
- Smallest useful call: `{"tool": "audit_site", "arguments": {"url": "https://example.com"}}`. It needs no project and no sign-in.
- Show `cost_line` from `quote_cost` and wait for a clear yes before any paid run; use each run's own cap.
- Errors are plain sentences that say what to fix. An unreadable site returns `status: "unreadable"` and no score.

## How to use Citebase with your AI assistant

1. Create an Apify account at apify.com if you do not have one yet.
2. Add Citebase to your assistant with the setup address below and sign in with Apify.
3. Paste your website address and ask for a quick health check.
4. Ask what to do next: the assistant calls `what_next` and suggests one step at a time.
5. For research or AI answer checks, read the cost line and say yes only to what you understand.
6. Give the project a name to save results, then schedule a re-check about 30 days later.

### Connect Citebase (MCP setup and sign-in)

**Setup address (use this everywhere):**

```text
https://mcp.apify.com/?actors=khadinakbar/citebase&tools=fetch-actor-details,call-actor,get-actor-run,get-dataset-items,get-key-value-store-record,abort-actor-run
```

The extra tools in this address let your assistant run the paid data jobs you approve. If your assistant cannot run data jobs, add the connector again using the setup address.

| Way to sign in | Use it when | What you do |
|---|---|---|
| Apify sign-in (OAuth), recommended | Your assistant has a "Connect" or "Sign in" button. ChatGPT only supports this way. | Add the setup address, press Connect, sign in to Apify, press Allow. |
| Apify API token | Your assistant or script cannot do OAuth | Send the header `Authorization: Bearer YOUR_APIFY_TOKEN` (Apify Console, Settings, API and integrations). |

- **ChatGPT (web):** Use ChatGPT on the web. OpenAI lists this for Business, Enterprise and Edu plans: an admin or owner adds it, or gives you access. Open Plugins, press the plus button and choose Add custom MCP server. Name it `Citebase`, paste the setup address as the server URL and choose OAuth. Read the warning, tick "I understand and want to continue", then choose Create as a plugin. Sign in with Apify when asked. Install the plugin, start a new chat, type @ and pick Citebase.
- **Claude (claude.ai and Claude Desktop):** Open Customize → Connectors (Plugins in newer versions). Press + Add, then Add custom connector. Some plans allow only one. Paste the setup address, press Continue, name it `Citebase`, keep OAuth as the sign-in method and press Add. Sign in with Apify when asked. In a chat, press +, choose Connectors and turn Citebase on. On a Team or Enterprise plan, an owner adds it first in Organization settings → Connectors. Then you press Connect.
- **Claude Code:** run this, then type `/mcp`, pick `citebase`, press Authenticate and sign in with Apify.

  ```bash
  claude mcp add --transport http citebase "https://mcp.apify.com/?actors=khadinakbar/citebase&tools=fetch-actor-details,call-actor,get-actor-run,get-dataset-items,get-key-value-store-record,abort-actor-run"
  ```

- **Cursor:** Settings → Tools & MCP. Add this block and connect with Apify. Leave out `headers` to sign in with OAuth.

  ```json
  {
    "mcpServers": {
      "citebase": {
        "url": "https://mcp.apify.com/?actors=khadinakbar/citebase&tools=fetch-actor-details,call-actor,get-actor-run,get-dataset-items,get-key-value-store-record,abort-actor-run",
        "headers": { "Authorization": "Bearer YOUR_APIFY_TOKEN" }
      }
    }
  }
  ```

- **Codex:** run `codex mcp add citebase --url "<setup address>"`, then `codex mcp login citebase`.
- **Gemini CLI, VS Code, Windsurf and Hermes:** add the setup address as a remote HTTP MCP server and sign in with Apify when asked.

**Keep your token safe.** Prefer the sign-in route and never type a token into a chat.

### Input example

Run the Actor directly (for example on an Apify Schedule) with a tool name and its arguments:

```json
{"tool": "audit_site", "arguments": {"url": "https://example.com", "max_pages": 10}}
```

| Input | Default | What it does |
| --- | --- | --- |
| `tool` | `get_playbook` | Which tool to run, or `scheduled_check` (site check plus report refresh, for an Apify Schedule) |
| `arguments` | `{}` | The tool's arguments as JSON, for open tools |
| `private_request` | none | Arguments for saved-project tools; Apify keeps this field encrypted |
| `source_dataset_ids` | none | Finished runs to import with `import_ai_results` |

Open tools need one call: `get_playbook`, `audit_site` without a project, `quote_cost`, `measure_recommendation_share`, `next_steps`, `check_outreach_draft` and `check_ai_content`. Call the tool `khadinakbar--citebase` with method `"POST"`, path `"/run"` and a body like the one above, or use `call-actor` on `khadinakbar/citebase` with the same input. Saved-project tools take two calls: `call-actor` with `waitSecs: 45` and input such as `{"tool": "project_work", "private_request": {"project": "acme-site", "operation": "project_focus"}}`, then read the record the run's status message names with `get-key-value-store-record`. A bad input ends the run as failed, and the error says what to fix.

## The 20 Citebase tools

| Tool | What it returns | Price |
|---|---|---|
| `what_next` | Start here: saved projects, the chosen project's state and `next_action`, the single best next call | No Citebase fee |
| `audit_site` | 0-100 health score, scores per area, the top problems with example pages and a fix, and what the site says it sells, to whom and where; with a project name it is saved and shows what was fixed. With `ai_reading: true` an AI model also reads the public page text through Apify's own AI Actor | No Citebase fee; the AI reading is charged by Apify and priced first with `quote_cost` job `website_ai_reading` |
| `quote_cost` | Cost of each paid job, the total, a spending cap per run and one plain `cost_line` | No Citebase fee |
| `get_playbook` | Citebase's guidelines: 22 workflows and 13 guides and checklists | No Citebase fee |
| `measure_recommendation_share` | How often AI recommends the brand, with ranges, a noise check and a verdict per change | No Citebase fee |
| `next_steps` | Ranked to-do list: what, why, who and how long | No Citebase fee |
| `check_outreach_draft` | Ready yes or no, problems to fix, warnings and a fingerprint of the exact text | No Citebase fee |
| `check_ai_content` | AI-writing pattern density for a draft, plus a pre-publish page check | No Citebase fee |
| `save_results` | Saves AI-answer rounds and site checks under a project name in your Apify account | No Citebase fee |
| `get_history` | Every saved project and what is due; per project the trend, results per engine and logged changes | No Citebase fee |
| `make_report` | A one-page report with a trend chart and a link you can share. You choose what it shows and can stop sharing | No Citebase fee |
| `import_ai_results` | Turns finished AI-check runs into a saved round and flags close calls | No Citebase fee |
| `schedule_checks` | Cron text, the runs to add and the worst-case monthly cost for automatic re-checks | No Citebase fee |
| `get_account_usage` | Your monthly Apify usage, credits left and spending limit (signed-in server and dashboard) | No Citebase fee |
| `project_setup` | Setup stage: what the business sells, priorities, competitors, tracked questions and the search plan | No Citebase fee |
| `project_research` | Research stage: measured results, paid research plans and imports, traffic drop checks, speed checks | No Citebase fee |
| `project_tracking` | Tracking stage: alerts, schedules, runs, changes, digests and search engine submissions | No Citebase fee |
| `project_content` | Content stage: page fixes, briefs, page checks, content drafts and offers | No Citebase fee |
| `project_outreach` | Outreach stage: cited sources, outreach queue, prospects, drafts, replies and the people steps `people_plan`, `people_list` and `people_message` | No Citebase fee |
| `project_work` | Any of the saved-project operations by name; the five stage tools run the same operations | No Citebase fee |

`scheduled_check` is a run-only name for Apify Schedules, not an MCP tool. The people steps find editors and marketers at target sites from public profiles; you send every message yourself.

## Output example

A real `audit_site` row from a check of example.com on 17 December 2026 (lists shortened):

```json
{
  "tool": "audit_site",
  "ok": true,
  "result": {
    "site": "https://example.com",
    "pages_checked": 1,
    "health_score": 74,
    "subscores": {"ai-search": 100, "on-page": 71, "technical": 69},
    "counts": {"fail": 3, "warn": 8, "pass": 17},
    "status": "ok",
    "headline": "https://example.com scores 74 out of 100 from 1 pages: 3 to fix first, 8 to fix soon.",
    "problems": [
      {"level": "fail", "area": "on-page", "check": "Exactly one H1", "detail": "1 missing, 0 multiple", "example_urls": ["https://example.com/"]}
    ],
    "passed": ["Search + AI crawler access (robots.txt)", "Content present in server HTML (heuristic)"],
    "limits": "Reads the page text the server sends (no JavaScript is run). Checks up to 3 pages. Private and local addresses are refused."
  },
  "error": null
}
```

Each run writes one dataset row (`tool`, `ok`, `result`, `error`) and the result on its own in the `OUTPUT` record. Download it as JSON, CSV, Excel, XML or HTML.

### Methodology: how Recommendation Share is measured

Recommendation Share counts how often an engine actively recommends you across a fixed list of customer-style questions, asked several times, with control questions to estimate noise. Use the trend over time and run each question at least three times. Prices on this page were read from Citebase's price list (dated 2026-12-16) and checked on 2026-12-17; the site check example is a real run from that day.

## Integrations and API

Run Citebase on a [schedule](https://docs.apify.com/platform/schedules) for monthly re-checks, send a webhook when a run ends, or connect it to Make, n8n, Zapier or Slack through [Apify integrations](https://docs.apify.com/platform/integrations). AI assistants reach it through the [Apify MCP server](https://docs.apify.com/platform/integrations/mcp).

Example request to an AI assistant that is connected to Citebase:

> Use Citebase to check example.com, tell me the three most important fixes in plain words, and price a Google results check for my top 15 keywords.

```javascript
import { ApifyClient } from 'apify-client';

const token = process.env.APIFY_TOKEN;
const client = new ApifyClient({ token });
const run = await client.actor('khadinakbar/citebase').call({ tool: 'audit_site', arguments: { url: 'https://example.com' } });
const { items } = await client.dataset(run.defaultDatasetId).listItems();
console.log(items[0].result.headline);
```

```python
import os
from apify_client import ApifyClient

client = ApifyClient(os.environ["APIFY_TOKEN"])
run = client.actor("khadinakbar/citebase").call(run_input={"tool": "quote_cost", "arguments": {"pack": "starter"}})
for item in client.dataset(run["defaultDatasetId"]).iterate_items():
    print(item["result"]["cost_line"])
```

### Interactive API endpoints

Citebase runs as a Standby Actor. Its `/mcp` path serves the MCP tools and its `/run` path takes `{"tool": ..., "arguments": {...}}`. Open the Endpoints tab on this page to try them; a direct call needs the `Authorization: Bearer` header with your Apify token.

### Three ready-made workflows

1. **Monthly AI visibility check**: a schedule repeats the AI questions, `import_ai_results` saves the round, and `get_history` shows the change per engine.
2. **Fix-first site plan**: `audit_site` with a project name, then `next_steps`, then `project_content` for page fixes and a re-check after editing.
3. **Citation outreach**: `project_outreach` lists the pages AI cites instead of you, finds contacts, and checks each draft with `check_outreach_draft` before it is approved by you, or by your assistant if you turned on autopilot.

## How Citebase compares

### Compared with other AI visibility and SEO audit Actors

We read the public listings of 4 similar Actors on Apify Store on 17 December 2026: two AI answer trackers and two SEO and AI search audits. None of them was run, and listings change, so treat this as a dated snapshot.

| What you may need | Citebase | The 4 others |
| --- | --- | --- |
| Works inside your assistant as an MCP server | Yes, 20 tools | 0 of 4 |
| AI answer checks across engines, repeated, with ranges | Yes, 8 engines and Recommendation Share | 2 of 4 |
| Sentiment of AI answers | Yes, saved with each round | 2 of 4 |
| Country setting for tracked searches | Yes, per project market | 1 of 4 |
| AI crawler access check | Yes, in every site check | 1 of 4 |
| Core Web Vitals | Yes, through the paid speed check | 1 of 4 |
| Saved project history, schedules and alerts | Yes | 0 of 4 |
| Outreach plans and checked drafts | Yes | 0 of 4 |
| Web dashboard that signs in with Apify | Yes | 0 of 4 |

| Approach | Its strength | What Citebase adds |
| --- | --- | --- |
| AI answer tracker with a sentiment add-on | One quick answer table | Repeated rounds, ranges, a verdict per change and saved history |
| AI answer tracker with country targeting and sentiment score | Market-level answer checks | 8 engines, rival share of voice and the sites AI cites instead of you |
| SEO, GEO and AEO audit with AI crawler checks | AI-readiness scores | A 0-100 site score with an AI search area, fixes ranked by `next_steps` and a re-check that shows what was fixed |
| Complete SEO audit with a JavaScript crawl | Deep page crawl and speed data | A full-site crawl job and Core Web Vitals checks, priced first and run on your account |
| Citebase (this Actor) | One connector for checks, research, content, outreach and tracking | Project memory, schedules, a dashboard and one next step at a time |

### Where others go further, and what you get here instead

| Rival strength | In Citebase | What you get |
| --- | --- | --- |
| Sentiment of AI answers | Covered | Sentiment is saved per round from the AI answer check |
| Country targeting | Covered | Each project has a market country used for tracked searches |
| AI crawler checks | Covered | Every site check scores AI crawler access in robots.txt |
| Core Web Vitals | Covered | `project_research` plans a paid speed check of your key pages |
| AI search volume estimates | Answered differently | Measured AI answers, repeated, plus Google search volume for demand |
| GEO and AEO scores | Answered differently | An AI search subscore inside the site health score, tracked over time |
| JavaScript crawl | Answered differently | The `crawl_page` job crawls the full site page by page, priced first |

## Tips and limits

- Start with a project name so every check is saved and the next one shows what changed.
- Try `ai_check_pilot` before the full `ai_check`: the answers are kept and the full check adds the two missing repeats.
- Batch keyword and backlink jobs into one run: those Actors add a fee per request on top of per-row prices.
- The site check reads up to 30 public pages from the server HTML in about a minute; for a JavaScript-heavy site add the `crawl_page` job.
- Saved projects hold up to 100 projects and 160 rounds each; requests are limited to 2 MB. Save to one project from one conversation at a time.

| Symptom | Likely cause | Fix |
|---|---|---|
| "Cannot reach" on the site check | The address is private, blocked or wrong | Use a public address such as `example.com` |
| "Input should be ..." on `quote_cost` | The job name is not on the list | Use a job name from the related Actors table |
| "Request is too large" | More than 2 MB was sent | Send fewer rows |
| 401 "api-token-missing" | Connected directly without a token | Use the setup address, or pass your Apify token |
| ChatGPT will not accept a token | Custom connectors there use OAuth only | Use the setup address and sign in |
| The assistant says it has no tool to run data jobs | The connector was added without the run tools | Add the connector again using the setup address |

## FAQ

### What does Citebase cost?

Citebase adds no fee. You pay Apify's platform usage for the runs and the data jobs you approve, each priced before it starts.

### Does Citebase store my data?

Only when you give a project name. Rounds and site checks go into a store named `citebase-projects` in the Apify account that runs the Actor, which is yours when you connect with your own sign-in. Reports are shared by link only; delete the record to stop sharing.

### Which assistants work with Citebase?

Any assistant that supports MCP connectors: ChatGPT, Claude, Cursor, Codex, Gemini CLI, VS Code, Windsurf and others. ChatGPT uses the OAuth route through the setup address.

### How accurate is the Citebase AI check?

It uses search-enabled model endpoints, which can differ from what a signed-in person sees. Use the trend over time, with each question asked at least three times.

### How does Citebase handle outreach email?

It checks each draft and returns a fingerprint of the exact text. You approve the draft, or your assistant does if you turned on autopilot for the project. Then you or your own mail connector send it, within a daily cap (25 to start).

### Can I use Citebase from Python, the API, Make or n8n?

Yes. Use the Apify API or the Python and JavaScript clients, the Make, n8n and Zapier integrations, or Apify Schedules with `scheduled_check`.

## Related Actors Citebase runs for paid data

Use these Actors through Citebase's quotes, or on their own when you want one data set. All are owned by the same author. For one-off checks your assistant gets a spending cap, asks for your approval and starts the run on your Apify account.

| Job name | Actor | When to use it |
|---|---|---|
| `site_audit` | [Complete SEO Audit](https://apify.com/khadinakbar/complete-seo-audit) | For a technical audit: crawl rules, redirects, headings, links and structured data |
| `serp_page` | [Google SERP Scraper](https://apify.com/khadinakbar/scrape-google-serp) | When you need who ranks, questions people ask and search features |
| `keyword_ideas` | Keyword Research (keyword ideas Actor by the same author) | When you need keyword ideas with search volume and difficulty |
| `keyword_volume` | Keyword Research (same Actor) | When you need exact search volume, cost per click and competition for keywords you have |
| `backlinks` | [Website Backlink Checker](https://apify.com/khadinakbar/website-backlink-checker) | To see who links to a site: backlinks, referring domains and anchor text |
| `backlink_prospects` | [Backlink Opportunity Finder](https://apify.com/khadinakbar/backlink-opportunity-finder) | When you search for resource pages, best-of lists and guest-post sites |
| `ai_brand_check` | [AI Brand Monitor](https://apify.com/khadinakbar/ai-search-brand-monitor) | To learn whether ChatGPT, Perplexity, Claude, Gemini, Grok and DeepSeek recommend you |
| `ai_page_citation` | [AI Search Visibility Tracker](https://apify.com/khadinakbar/ai-search-visibility-tracker) | To see which of your pages AI cites, and which rivals instead |
| `ai_citation_scan` | [AI Citations Tracker](https://apify.com/khadinakbar/ai-citations-tracker) | When you need the sources behind a Perplexity answer |
| `ai_overview` | [Google AI Overviews Scraper](https://apify.com/khadinakbar/google-ai-overviews-scraper) | When you need Google AI Overviews and whether your domain is a source |
| `ai_mode` | [Google AI Mode Scraper](https://apify.com/khadinakbar/google-ai-mode-scraper) | When you need Google AI Mode answers and their citations |
| `website_contact` | [Bulk Website Contact Extractor](https://apify.com/khadinakbar/bulk-website-contact-extractor) | Before outreach: public emails and social links from a website |
| `site_contacts` | [Contact Details Scraper](https://apify.com/khadinakbar/contact-details-scraper) | Before outreach: emails a site publishes, for the pages you want to pitch |
| `work_email` | [LinkedIn Email Finder](https://apify.com/khadinakbar/linkedin-email-finder) | When you need a confirmed work email for an author you name |
| `linkedin_people` | [LinkedIn Profile Search Scraper](https://apify.com/khadinakbar/linkedin-profile-search-scraper) | When you search for editors, content, SEO, marketing and founder roles at a target site |
| `broken_links` | [Broken Link Checker](https://apify.com/khadinakbar/broken-link-checker) | When you search for broken links on a page you could offer to replace |
| `email_verify` | [Email Address Validator](https://apify.com/khadinakbar/email-address-validator) | Before you send: verify that an email address is real |
| `news_article` | [Google News Scraper](https://apify.com/khadinakbar/google-news-scraper) | When you need news coverage and the journalists who wrote it |
| `reddit_result` | [Reddit Posts and Comments Scraper](https://apify.com/khadinakbar/reddit-posts-comments-scraper) | When you need posts and comments on a topic |
| `youtube_result` | [YouTube Search Scraper](https://apify.com/khadinakbar/youtube-search-scraper) | When you search for videos and channels on a topic |
| `review_site` | [Software Reviews Scraper](https://apify.com/khadinakbar/software-reviews-all-in-one-scraper) | For reviews of software from G2, Capterra and TrustRadius |
| `trustpilot_review` | [Trustpilot Reviews Scraper](https://apify.com/khadinakbar/trustpilot-reviews-scraper) | For reviews: ratings, reviews and replies |
| `google_trend` | [Google Trends](https://apify.com/khadinakbar/google-trends-scraper) | When you need interest over time, regions and rising searches |
| `search_suggestion` | [Google Autocomplete Suggestions](https://apify.com/khadinakbar/google-autocomplete-api) | To see what people start typing in Google |
| `longtail_keyword` | [Long-Tail Keyword Ideas](https://apify.com/khadinakbar/keyword-fanout-longtail) | When you need many specific phrases grown from a seed word |
| `keyword_difficulty` | [Keyword Difficulty Checker](https://apify.com/khadinakbar/ahrefs-keyword-difficulty-checker) | To see how hard each keyword is to rank for |
| `keyword_metrics` | [Keyword Metrics](https://apify.com/khadinakbar/ahrefs-keyword-explorer) | When you need search numbers, matching terms and related terms |
| `content_brief` | [SEO Content Brief Generator](https://apify.com/khadinakbar/frase-alternative) | Before writing: a page outline built from what the top results cover |
| `quora_question` | [Quora Scraper](https://apify.com/khadinakbar/quora-scraper) | When you need real questions and answers on a topic |
| `reddit_search` | [Reddit Search Scraper](https://apify.com/khadinakbar/reddit-search-scraper) | When you search for posts in people's own words |
| `forum_search` | [Google Forums Search](https://apify.com/khadinakbar/google-forums-search-scraper) | When you search for public forum discussions Google shows |
| `youtube_trending` | [YouTube Trending Videos](https://apify.com/khadinakbar/youtube-trending-videos-scraper) | When you need trending videos by country |
| `youtube_transcript` | [YouTube Transcript Extractor](https://apify.com/khadinakbar/youtube-transcript-extractor) | For transcripts: what is said in a video, as text |
| `youtube_channel_stats` | [YouTube Channel Statistics](https://apify.com/khadinakbar/youtube-channel-statistics-scraper) | Before you approach a channel: subscribers, views and activity |
| `youtube_comment` | [YouTube Comments Scraper](https://apify.com/khadinakbar/youtube-comments-scraper) | To read what viewers say under a video |
| `creator_report` | [Creator Intelligence Report](https://apify.com/khadinakbar/influencer-marketing-intelligence-scraper) | Before you approach a creator: audience fit and recent posts |
| `newsletter_post` | [Substack Posts Scraper](https://apify.com/khadinakbar/substack-posts-scraper) | For posts from newsletters on your topic |
| `traffic_rank` | [Website Traffic and Rank](https://apify.com/khadinakbar/similarweb-traffic-rank-scraper) | When you need estimated traffic and rank of a website |
| `page_speed` | [PageSpeed Insights Audits](https://apify.com/khadinakbar/google-pagespeed-insights) | When you need loading speed, Core Web Vitals and fixes for key pages |
| `domain_ranked_keywords` | [SEO Competitor Analyzer](https://apify.com/khadinakbar/semrush-alternative) | When you need rival ranking pages, positions and estimated visits |
| `tech_stack` | [Website Tech Stack Checker](https://apify.com/khadinakbar/website-tech-stack-sales-signals) | To see what a site is built with |
| `bing_rank` | [Bing Rank Tracker](https://apify.com/khadinakbar/bing-rank-tracker) | When you monitor where a domain ranks on Bing |
| `crawl_page` | [Website SEO Crawler](https://apify.com/khadinakbar/website-seo-spider) | When you need a full-site crawl, page by page |
| `local_rank` | [Local Rank Tracker](https://apify.com/khadinakbar/local-rank-tracker) | When you monitor where a business shows on the map around a location |
| `local_pack` | [Google Local Pack](https://apify.com/khadinakbar/google-local-pack-api) | To see who appears in Google's map results |
| `agency_listing` | [Clutch Scraper](https://apify.com/khadinakbar/clutch-scraper) | When you search for agencies and companies in a category |

## Support

Found a problem or need a tool added? Open a ticket in the **Issues** tab of this Actor and include the run ID, so the problem can be found quickly.

## Legal, trademarks and responsible use

Use Citebase for honest marketing that earns real recommendations: genuine reviews, real press and pages written for people. Its outreach checks are not legal advice: follow email laws such as CAN-SPAM, GDPR and CASL, and collect and keep personal data only when you have a lawful reason to use it.

ChatGPT is a trademark of OpenAI. This independent Actor is not affiliated with, associated with, or endorsed by OpenAI.

Claude is a trademark of Anthropic. This independent Actor is not affiliated with, associated with, or endorsed by Anthropic.

Google, Gemini and YouTube are trademarks of Google LLC. This independent Actor is not affiliated with, associated with, or endorsed by Google.

Perplexity is a trademark of Perplexity AI. This independent Actor is not affiliated with, associated with, or endorsed by Perplexity AI.

Reddit is a trademark of Reddit, Inc. This independent Actor is not affiliated with, associated with, or endorsed by Reddit.

Trustpilot is a trademark of Trustpilot A/S. This independent Actor is not affiliated with, associated with, or endorsed by Trustpilot.

G2, Capterra and TrustRadius are trademarks of their respective owners. This independent Actor is not affiliated with, associated with, or endorsed by them.

## What's new

- `what_next` start tool and five stage tools for setup, research, tracking, content and outreach.
- People steps in the outreach stage, with every message sent by you.
- AI answer checks on any of 8 engines, with a report per engine.
- One plain cost line before every paid run.
