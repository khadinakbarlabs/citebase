# Changelog

## 0.5.25
- Work says who did it. A saved project, AI check, site check and test carries `by`: an AI assistant (with its name when it says one), the dashboard, or an automatic check. `get_history` and the project list return it.
- A project that an AI assistant set up or changed carries `review` until its owner has looked. New operation `review_done` (stage `project_setup`) clears it, from the dashboard only. `what_next` says when a project waits for that look.
- Results link to the dashboard: `dashboard_url` on a project and in `get_history`, so an assistant can send its person to the right page.
- The website serves `/llms.txt` and `/openapi.json` for assistants that read a site before they use it.
- Dashboard: setup opens with the verdict. Name, address, what the site sells, the site health score, one sentence and the three fixes that matter most; the five longer parts are closed rows below it.
- Dashboard: the sign-in page offers a Connect row for each AI assistant. A project can be handed to an assistant with one copied message, and "Copy for AI" copies the page on screen as plain text.
- Dashboard: a project an assistant set up says so on Home and in Project setup, with "Check it" and "Looks right". Activity says who started each check.
- Dashboard: a page that loads shows its own shape in grey instead of a sentence, and a running AI check shows its steps. A check that runs while you look elsewhere stays in view in one small card.
- Dashboard: one set of charts. Line charts can be read day by day with the pointer or the arrow keys, and Questions has a grid of question by AI tool.
- Dashboard: on a phone, tables read as rows, Home starts with the AI score, and Google Search folds its lower parts.
- Dashboard: a quieter look and one way of moving. Main buttons are ink, the Projects page lost its outer box and its number tiles, and every movement uses one of three speeds.

## 0.5.24
- `get_history` takes `view`: a first and last round, one topic, some AI tools. The tables are those of the last round in view, counted as always. Rounds are never blended into a new number. `since_first` says what moved from the first round in view to the last, and `matched` is false when the last round has no answers for the filter.
- Dashboard: one filter row above AI answers, Questions and Competitors, with dates, topic and AI tool. The choice goes along between the pages and stands in the address, so a copied link opens the same view.
- Dashboard: Latest answers shows one row per question with a mark for each AI tool. A row opens to the answer of each tool.
- Dashboard: a change names its check when that is not the one just before.

## 0.5.23
- `project_focus` says why. A next step comes with its proof from saved results: the question you lose, the rival that is named most, the page the AI tool quoted and the draft that is ready.
- One list of work, one count. A job is in the list once, and `open_todos` of a project counts every saved to-do, also those made on the dashboard.
- Dashboard: Home, AI answers, Competitors and To-do open with the result in one sentence, four numbers that open the page behind them, and one thing to do.
- Dashboard: "Open" leads to exactly that problem or question, already unfolded.
- Home and To-do put the jobs in one order: late first, then by due date, then what somebody has taken, then the newest.
- Dashboard: a site or question that is on your list already says so, and links to its to-do.
- Dashboard: when a site could not be read, Site fixes says why and from which day the older result is.
- Dashboard: each question can be asked once or three times, and the result says which. A running AI check can be stopped, and answers that already came back are kept.
- Dashboard: a speed check is a button. Visits, bot logs and fact checks are added as a file.
- Dashboard: a first project shows one next step, and a step is offered only when it can be done.

## 0.5.22
- Big projects open fast. What a finished check adds up to is worked out once and kept, saved answers are read piece by piece instead of all at once, and several questions about the same project share one reading. A project with many saved checks no longer gets slower with each one.
- One very large project no longer holds up a small one that is opened at the same moment.
- New operation `waiting_counts`: how many emails, replies and tasks wait for a decision, in every project, however many projects there are.
- `schedule_list` says whether the automatic checks really run. A missed check comes with its date, a reason and the one step that repairs it, also when the schedule was changed, switched off or deleted in Apify.
- Pages that are cited equally often now always come in the same order.
- Dashboard: a page that could not be read says so in one sentence, tries again by itself and has a "Try again" button. "Could not be read" is never shown as "not connected" or as a zero.
- Dashboard: a click in the menu answers at once. After six seconds the page says that it is still working.
- Dashboard: the first visit loads about half as much, and pages jump less while they fill.
- Dashboard: when access ended at Google or another app, its card says "Sign in again" with the last date it worked. A missing permission has its own sentence.
- Dashboard: a long list of Google Analytics properties can be searched.
- Dashboard: when a new version is out, a line offers to load it. Switched-off cookies and files that did not arrive are explained, and a signed-in person never sees the sample projects.
- Dashboard: errors are counted by kind and page, without names, addresses or texts.
- Dashboard: Esc no longer closes a window that is still saving, and a keyboard stays on the same button when a page repairs itself.

## 0.5.21
- Your live page is never replaced unseen. Before a title or description goes to WordPress, Shopify or Webflow, the window shows the words that are on the page now next to the new ones. Only the search title and description change unless you tick more, a page that changed in the meantime is shown again, and "Put the old words back" undoes it.
- A lost answer makes no second copy. A WordPress, Shopify or Webflow draft, a Google Doc and a GitHub change are looked for first, and only then made.
- "Bring back edits" from Google Docs compares both texts when both changed and asks which one to keep. The other one stays as an earlier version. Bold words, links, lists, tables and pictures come along, and what a Google Doc or a shop cannot hold is named before sending.
- One contact list and one daily limit for all projects. Someone you emailed from another project is named before you send, and nobody gets two emails without your yes.
- "Stop" counts at once and in every project: in many languages, for a bounced address, and for a colleague who answers instead. A reply that may ask to stop holds every next email until you read it (`reply_decide`).
- The true reason when an email cannot go out: the daily limit, a missing approval, a changed draft or a refusal by your mail service. A refused email keeps its draft and costs no send.
- When nobody knows if an email went out, it has its own state and one question. A wrong "Email sent" can be taken back (`outreach_undo`), and an address typed in by hand can be sent to once you confirm it (`contact_confirm`).
- Visits and search exports are read as they are written: 8,3 and 8.3, 1.234,56 and 1,234.56, days first or months first, in several languages. When a column can be read in two ways, `save_results` asks and takes the answer in `file_style`. A preview says how the file was read and what was left out. Up to 100,000 rows.
- Email addresses and phone numbers are taken out of a public report, and the text is shown before the link is made. The Google Sheet leaves contact addresses out unless you ask, and says when a list was cut.
- A field that does not exist is named, with the fields that do. Nothing is saved then.
- Dashboard: contacts come 25 at a time, what needs your yes first. The mailbox that sends is named, and a typed contact date is saved.

## 0.5.20
- `audit_site` puts a disaster first: a site that is hidden from search engines, names another website as the original, or whose pages do not open. Such a site never scores above 40.
- The health score weighs each problem by how many pages it is on. A fault on one page costs less than the same fault everywhere, and things that are fine no longer lift the score. The total always lies between the scores of its areas. Speed is told and not counted, because it is measured from one place. New field `score_version`: scores counted in the two ways are never compared, so the first new check shows no change.
- A page that is not the website gets no score but a reason: a parked name, a sign-in page, a robot check, an address that does not answer, or a page that stays empty without JavaScript. `status` is then `unreadable` and `unreadable_kind` says which.
- Each problem says on how many pages it was found (`pages`) and what was seen there (`found`). `notes` tells what was not read, for example pages that refused the reader. Those are no fault of the site.
- Fewer false alarms: one page under two addresses counts once, prices are asked only of those who sell, dates and writers only of articles, trust pages are found in many languages, and lists that only sort or filter are left out.
- Addresses with other alphabets, emoji, a port or a dot at the end are read. When only the insecure version of an address answers, that one is read and the report says so.
- New checks: a page that says it is in another language than it is, and sample words a website builder left behind. The check "Search words at the start of buyer pages" is gone, because it was wrong too often.
- The robots file is read the way Google reads it: the longest rule wins, `*` and `$` count, and each robot follows its own group. Every way to hide a page is seen, also `none`, a tag for Googlebot only and several headers.
- Saved addresses keep only the parts that tell two pages apart, such as `page` or `id`. Everything else after the question mark is dropped, because it can be a key.
- The facts about the business are fewer and right: opening hours, menu words and help pages are no longer listed as services, similar languages are told apart, and a school, charity or public body is named as one.
- Suggested keywords are real searches. Labels that only sort questions, such as "price", and repeats are left out. What you typed or confirmed stays.
- Dashboard: a problem has one title, one advice and one place in the order, before and after you save the check. It opens to show the pages and what was seen there. What hides or kills a site comes first and says "Fix now".
- Dashboard: notes under the score say what was not read. A site that could not be read shows why and one next step, and no number.
- Dashboard: one to-do for each problem, also when it was saved under an older title. A finished one can be opened again.
- Dashboard: scores counted in two ways are never compared. The first new check reads "Counted in a new way" and shows no rise or fall.
- Dashboard: an address that forwards to another one is saved as the one that was checked. Names in other alphabets show as you typed them.

## 0.5.19
- The words of an answer decide whether AI recommends you. A list that only names you, a comparison or a warning is no recommendation, and a clear pick counts also inside a table, a footnote or a sentence with links. Saved checks whose answers can be read again are counted once by the new rule, so some scores change. What you marked yourself stays as it is.
- When the AI check read the whole answer, its verdict counts, with the words that show it. Citebase itself keeps only the start of an answer, and a recommendation often comes later. The first check that reads whole answers is compared with the one before on the part both saved, so the new way of reading never looks like growth. `since_last` says so in `saved_part_only`, and `read_in_full` counts such answers. The trend line, the shared report and the Google Sheets export keep the two ways of reading apart.
- An answer whose wording cannot be judged is left out of the score and counted beside it, and a Google search without an AI answer no longer counts as an answer that leaves you out. `get_history` says for how many searches Google showed one in `no_ai_answer`.
- A brand whose name is part of a longer name, or of another word, is no longer mixed up with it.
- An old check keeps the number it had with the questions it asked, also when you remove or reword questions later. A change between two checks is counted on the questions both asked.
- `since_last` says in `clear` whether a change is bigger than chance. "Named" is counted for each question, the same way as "recommended".
- Slack tells good news about AI answers only when the change is bigger than chance. The alert about lost recommendations also comes when Google shows no AI answer for one of the searches that week.
- `save_results` warns when a round then mixes answers to current questions with answers to questions no longer asked.
- Dashboard: "Growing", "Dropping", "What worked", the green and red arrows and the notice about a big fall show only for a change bigger than chance. A smaller one reads "No clear change".
- Dashboard: one change has one number on every page, percentage bars run from 0 to 100, and each share says what it counts.
- Dashboard: Competitors shows its ranking with your own place marked, and the table fits small phones.
- Dashboard: no "All done" beside a number that went down, and one state for each to-do.
- Dashboard: the Google page compares only full periods and counts searches for your name one way.
- Dashboard: saved moments show your own day, and schedules the day of their own clock.
- Dashboard: the sample keeps what you type while you look around, and a practice setup asks before it closes.

## 0.5.18
- Two saves in one project at the same moment are both kept, also when one is an automatic check. They take turns, in every process of Citebase.
- `save_results` and `audit_site` refuse details that belong to another business than the saved project, and name both. A project of its own name takes them. New field `brand.replaces` moves a project to a new address on purpose.
- A deleted project stays deleted. A save that was still on its way does not bring it back.
- A project keeps opening however many AI checks it holds. `research_get` sends the newest 100 rows of `ai` and `citations` with their totals, and more with `lists` and `offset`.
- One damaged record hides only itself and is named. A project that cannot be opened stays listed and can be deleted. Dates that cannot be read, empty names and empty questions are refused with a clear message. A check that gets a price can also be saved: one damaged question no longer stops the answers from coming in. An answer without a verdict counts nowhere, and a later save keeps it where it was.
- To-dos, the weekly summary and research open at once, also while something else is being saved.
- A full project, at 160 AI checks, says so before a check starts, and warns from 150.
- New operation `project_restore`: loads a project from its backup file, always as a new project. Every record is checked first. Approved emails and approved to-dos need a new yes, and automatic checks, app connections and public links do not come back. People marked "do not contact" stay protected.
- `project_export` also sends the large records it only named before.
- When brand names, rivals or questions are more than a project can keep, the reply says which were left out.
- Dashboard: typed text is kept when a window closes, a save fails, the page reloads or a sign-in ends. It stays in that browser tab for one day at most, only for the account that typed it. Passwords and keys are never kept.
- Dashboard: closing a window with unsaved text asks first. While a save is on its way the window says so and cannot be sent twice.
- Dashboard: a save whose answer got lost is looked up instead of guessed, and a correction typed after it is really saved. When somebody else changed the same record, both versions are shown and you choose.
- Dashboard: a sign-in that ends brings you back to the same page after signing in again. It is renewed in the background before it ends.
- Dashboard: new results wait for a press while you type or read further down, and the page keeps its place.
- Dashboard: red notices stay until you close them.
- Dashboard: the delete window offers a backup file first, and "Load a backup" on the Projects page brings a project back from it. This works for a project that cannot be opened too.
- Dashboard: signing out is done at once, also when the sign-in was just being renewed.

## 0.5.17
- The first project of a new Apify account is kept. Before, it could be saved and then not be opened again, and no app could be connected to it.
- Accounts whose records ended up in two stores are joined once, by themselves, the next time Citebase runs. Nothing is deleted. An app that was connected before asks to be connected once more.
- A first save that is cut off no longer blocks that website. The same save works again at once, a changed one after two minutes, and the site check comes along.
- The first to-do, contact, goal and email review of an account are saved, and a record that got lost no longer blocks the ones after it.
- Deleting a project clears every store that holds a part of it, and only then says that it is deleted. A schedule made by hand for that project is switched off, and the same website added again starts with its whole month of checks. Something saved in another window during the delete leaves nothing behind.
- An automatic check starts no paid step unless its results can be saved, and what one step already brought in is saved even when a later step fails.
- When an automatic check does not run, it says why. After a change of the brand, the questions or the country its AI part waits until the schedule is confirmed once more, and the other parts go on; before, it stopped without a word. Confirming brings back the questions, search terms and rivals that were chosen.
- A schedule that Apify did not make at the first try can be confirmed again. Before, that project could not get one any more.
- `audit_site` and new projects use the address the website really answers on. When the typed address forwards to another one, both count as yours, also in the list of sources, the outreach queue and the check for won links. A domain that forwards to your page on a shared website stays your domain. A domain that only leads to a part of itself, such as its own shop address, stays yours as a whole, and one page checked by an assistant is not taken for the website.
- Taking a wrong address out of a project also takes back the links that were counted for it.
- Saved months from Search Console are read once more, with and without www together.
- Dashboard: works in Safari and in every browser on an iPhone. Before, every page after signing in was refused there.
- Dashboard: on phones, typing in a field no longer zooms the page, date and time fields fit the screen, and the buttons of a window stay in sight.
- Dashboard: "No connection" shows only when Citebase cannot be reached.
- Dashboard: a press on a connection card is always answered on that card. A sign-in that ended says so and can be renewed without disconnecting first, and a Search Console without searches yet shows as connected.

## 0.5.16
- A brand whose address is one page on a shared website (an app store, a marketplace, a code host) is scored on that page only. The shared site's own name and links no longer count for it, so scores of such projects can fall.
- The change since the round before compares only the questions and AI tools both rounds have. Each round in `get_history` returns `since_last` with what was compared, what had no answers and what was added. Alerts and shared reports use the same rule.
- `rivals` ranks every brand the answers name before the list is cut to twelve, so your place is right with many rivals. It returns `place` with your rank now and in the round before.
- Answers in German, Spanish, French and Arabic count as a recommendation when they plainly pick the brand. An answer in another language that cannot be judged is left out of the share and reported in `judged` and `unjudged`. It is never counted as a no, and a round with nothing to judge has no share.
- AI assistants are asked from the project's country when they can be; before, only Google was. `quote_cost` returns `asked_from`. A schedule approved earlier keeps running as it was approved until you save it again.
- Saved answers are counted again once with these rules, with no new check. `get_history` returns `recount_due` until then.
- A first look is only topped up within seven days. Later checks get their own round, so answers from two dates never mix.
- Dashboard: every AI check is saved on its own, also two on one day. A check asks for a country first when the project has none. When a check could not start, the page says so and lets you try again.
- Dashboard: Home says when something could not be read instead of "All done", and shows a big fall first.
- Dashboard: connecting an app that you cancel, or that fails, brings you back to the Connections page with one plain sentence and a way to try again.
- The privacy page names every app you can connect and what stays after you disconnect it.

## 0.5.15
- `audit_site` now says what the website is about: `business` lists what it sells with the prices on its pages, what kind of business it is, its customers, places, languages, competitors, search topics and the questions buyers ask. Facts from the website name the page they came from, and a competitor that only the AI suggested says so.
- New option `ai_reading` for `audit_site`: an AI model reads the same pages for better offers, competitors and questions, in the website's own language. It is a small paid step on your own Apify account, off unless you ask for it, and `quote_cost` prices it as `website_ai_reading`. The page rules stay as the backup when it cannot run.
- New operations `business_get` and `business_save` keep the corrected facts with a project.
- Site checks read the pages that sell first, a few at a time. A health score can move a few points because other pages are read now, without a change on the website.
- A robot check or a maintenance notice is no longer scored as if it were the website. The check says the website could not be read and gives no score.
- Standard ports no longer appear in page addresses.
- Dashboard: a new project starts with one address and one press, and shows a full report to correct before anything is saved. Nothing typed is lost when the tab closes.
- Dashboard: what a check costs is explained on one page, the glossary, and no longer on each screen. Spending caps, limit checks and receipts work as before, and assistants still show `cost_line` and wait for a yes.
- Dashboard: the first minutes after a new sign-in wait and try again when Apify is still opening the account.

## 0.5.14
- The dashboard accepts its new web address. Links to review a schedule open there, and the earlier address keeps working while people switch.
- One short address for every assistant: citebase.dev/mcp. It leads to the same Apify sign-in and the same tools. The longer address keeps working, so nobody has to reconnect.
- The privacy page names every Google permission, what each one reads, and what leaves Citebase when you share or connect other tools.

## 0.5.13
- A shared report shows AI results only, unless you choose more. `make_report` takes `show` with any of `ai`, `rivals`, `questions`, `site`, `positions`, `visits`, `changes` and `steps`, and returns `shows`. Making the report again keeps its link and its choice.
- Stop sharing: `share_get` lists a project's live public links and what each one shows, and `share_stop` takes one down. A later link gets a new address.
- Automatic checks no longer make a report page public. They update a page you already share, with the same parts. A link made before this version still shows everything until you make the report again or stop it.
- Deleting a project also removes its public report and prospect pages (`share_links_removed`).
- Emails sent from Gmail are marked contacted with a follow-up date, as Outlook sends already were. `outreach_status` returns `claimId` and `recorded`, and `outreach_finish` accepts `sentByMe: true` for an email the person sent from their own mail.
- New read-only operation `project_export`: every record a project saved, in pages. App sign-ins are never included.
- Dashboard: a Share window with switches and a preview, a list of live links, a full "Everything" download, and plain wording that approving an email is the last yes when the weekly task is on.

## 0.5.12
- An AI answer that clearly picks the brand now counts as a recommendation. Imports read the saved wording of each answer, not only the check's own label, and find the brand the way people write it ("Mail Otter" for mailotter.com). Only a plain, unconditional pick counts; anything unclear stays in `needs_review`. English wording only.
- Correcting the brand name or its other names scores the saved answers again, with no new paid check. Results a person recorded are never changed. `save_results` returns `rescored` with the counts before and after. The first save on an older project also reads its imported answers again, so past scores can change.
- New read-only operation `names_preview` (in `project_setup`, no paid check): shows how saved answers would count under other names before anything is saved.
- `save_results` warns when names change while automatic checks still use the old ones.
- Site checks report how many pages the score came from (`pages_checked`), and the dashboard and reports show it.
- Question ideas skip stray words that are not topics, and page advice no longer suggests building pages without Search Console data behind it.
- Renaming a project changes its label only, not the brand name that AI answers are searched for.
- Dashboard: brand name on the first setup step, "Try these names on saved answers", a suggested brand name read from the site, and the sentence that made an answer count.

## 0.5.11
- New start tool `what_next {project?}`. One call (no Citebase fee) returns the saved projects, the chosen project's state (setup stage, last site check, AI rounds, what is due, high alerts, open inbox items) and `next_action`: the single best next step with the exact tool and arguments, and whether it is paid. Assistants are told to call it first in every chat and after each finished step.
- Five stage tools make `project_work` easier to find: `project_setup`, `project_research`, `project_tracking`, `project_content` and `project_outreach`. Each takes `{project, operation, data?}` with only its own operations listed, and runs exactly like `project_work`, which still works unchanged for every operation.
- Cost is always shown before a paid run. `quote_cost` now returns `cost_line`, one standard sentence ("This will cost up to $<total> on your Apify account. OK?"), and the price rule, tool texts and playbooks all say to show it and wait for a clear yes.
- The daily outreach send cap defaults to 25 everywhere (plugin setting, send hook, `check_outreach_draft` and the app).
- One release number everywhere: `.claude-plugin/plugin.json` is the source of truth, and a test fails if the other manifests, the server, the web description, the README or this changelog drift.

## 0.5.10
- A one-off AI check can now be asked of any of the 8 engines: `quote_cost` with a project takes `platforms` (Perplexity, ChatGPT, Gemini, Claude, Grok, DeepSeek, Google AI Overviews, Google AI Mode), as `schedule_checks` already did. Adding an engine the last round did not have starts a full new round instead of topping up, and says the overall numbers will not be fully comparable with the first round.
- `get_history` returns `engine_report`: per engine for the latest round, how often it recommends the brand (with range), the change since the round before, the sites it cites most (your own marked) and the price per answer, plus the engines not checked yet with their price.

## 0.5.9
- Price list re-read from every Actor's live price on 16 Dec 2026. About 25 checks were quoted above what they now cost (some 5 to 25 times too high, such as Google AI Overviews, keyword numbers and difficulty, and local rank checks), so quotes and spending caps now match the live prices.
- Content briefs now use `khadinakbar/frase-alternative` (the earlier brief Actor was retired), and "what a site is built with" now uses `khadinakbar/website-tech-stack-sales-signals` (the earlier detector was retired).

## 0.5.8
- Competitor ranking pages and the rival snapshot's top searches now come from `khadinakbar/semrush-alternative` (organic keywords, sorted by estimated traffic). The earlier route was rebuilt into a different tool and refused these checks.
- Backlink checks are capped at the link index's current fee ($0.126 per site looked up); the rival snapshot's links part pays one lookup per site, so it no longer stops early with no rows.
- Scheduled tracking keeps what came back when one paid part could not start: Apify refusing one check no longer throws away the others' results, and an unclear start is never retried, so nothing is bought twice.

## 0.5.7
- Scheduled tracking adds three paid parts, all off until the user turns them on, each with its own cap shown before the schedule is confirmed: Bing positions (`track_bing`, through `khadinakbar/bing-rank-tracker`), up to 30 tracked search terms (was 10), and a monthly rival snapshot (`track_rivals`, up to 3 rivals): estimated search visits and linking sites for the site and each rival, and each rival's top searches and pages. The snapshot runs on the first check of each month only; later checks that month skip it and spend nothing on it.
- `get_history` returns `ranks.history` (position per search and engine over the last 8 checks) and `rival_snapshot` (latest snapshot and up to 13 months of trend). Missing values stay unmeasured, never zero.
- Dashboard: schedule form switches for Bing and the rival snapshot, a Position history card and a Rivals card on the Traffic page.

## 0.5.6
- Search history that outlives Google's 16 months: each Search Console sync from the dashboard saves every whole month Google still keeps (totals, top 25 pages, top 250 searches) into the project, once. `research_get` returns `first_party.gsc.history`: clicks, impressions and position by month, how many months are older than Google keeps, the top searches and pages of the last 13 months and, when the project has a brand name, brand and not-brand clicks by month.
- `first_party.gsc.hidden_searches`: the share of clicks that come from searches Google counts but does not name, for the site and for the pages where it is highest. Measured from the user's own data, never estimated; when Citebase's read limit is reached it is marked as an upper bound.
- Dashboard Search page: a Search history card (monthly trend, same month a year before, brand and not-brand lines, top searches and pages by month) and a Hidden searches card.

## 0.5.5
- Site check goes deeper, with no paid data: noindex sent in a server header, mixed index signals, redirect loops, temporary (302/307) redirects, canonical chains, indexable parameter addresses, paginated pages pointed at page 1, internal links to broken pages (with the page that links), nofollow on internal links, mixed http content, a sample of broken outbound links, buyer pages nothing links to, shared H1 headings, near-duplicate pages, hreflang codes, return links, x-default and broken targets, required fields for Product, software app, Organization, Article, FAQ, Review and Breadcrumb data, time to first byte, a sample of images over 300 KB, pricing one click from home and comparison pages that link to pricing.
- Pricing and comparison pages are read first on large sites, and their problems are listed first. A site check returns up to 40 problems and the home and key buyer pages it read (`key_pages`).
- `project_work speed_plan` lists a paid speed check of those key pages through `khadinakbar/google-pagespeed-insights`, with its spending limit; the user's assistant asks first and runs it on the user's own Apify account. `speed_import` reads the finished run (only this project's key pages are accepted) and `speed_get` shows the slowest pages, Core Web Vitals and what to fix first.

## 0.5.4
- Site check finds more blockers: pages closed to Google or AI search bots, canonical tags pointing to broken or redirecting pages, sitemap entries that redirect or fail, sitemap pages nothing links to, unfinished template text, links to staging sites, indexable internal search pages and tracking tags on internal links.
- Buyer pages (pricing, comparisons, alternatives, use cases) are checked for the search words at the start of the title, H1 and first lines, an early sign-up button, answers hidden in collapsed sections, stock photos, prices shown as text and links to about, contact, privacy and terms pages. Folders of near-identical template pages are flagged.
- Fewer false alarms: thin pages are judged at 100 words, meta descriptions are required only on the home page and buyer pages, and page data is checked on the home page only.
- `project_work drop_diagnosis` (no Citebase fee, no Apify data jobs) explains a fall in search traffic in a fixed order: real drop or normal movement, the season, a Google ranking update (read from Google's own status page), which pages and searches lost clicks, and whether pages are still indexed. While an update is rolling out it says to wait before changing pages that rank.
- `seo_plan` adds a search-to-page map (one page per search, pages that compete for the same search, tracked buyer searches with no page yet), pages to refresh (lost 30% or more of their clicks) and pages Google will not index (improve, merge or remove).
- `check_ai_content` takes an optional `target_search` and returns `page_check`: what blocks publishing a page draft and 5 yes/no questions to answer before it goes live.
- Search Console data now includes search-and-page pairs, 16 months of monthly totals and the latest indexing check; `research_get` lists searches close to page one, searches that need a page and top-3 searches with few clicks.
- An alert is raised when Google has indexed under 90% of the sitemap pages checked.

## 0.5.3
- Weekly tracking (Stage 2): a schedule can now also check Google positions for up to 10 search terms (`track_ranks`, optional `rank_terms`) and the site's backlinks (`track_backlinks`, `backlink_rows` 10 to 100 strongest linking sites). Each check starts from the confirmed schedule with its own spending limit, on the user's own Apify account.
- Monthly spending limit: `monthly_budget_usd` sets the most a schedule may spend in a month; Citebase turns it into the number of runs it covers at the worst-case cost and stops there. The preview shows `max_month_usd`.
- `alerts_list` reports what got worse or better since the last check: Google positions that fell 3 places or more or left the first page, lost and new strong linking sites, lost AI recommendations and scheduled checks that failed.
- `assistant_tasks` returns a ready weekly task for Claude, Claude Code, ChatGPT, Cursor or Codex that works through the outreach queue: logs replies, sends approved pitches and follow-ups inside the limits, writes new drafts, checks links won and reports alerts. Citebase still never sends email.
- `get_history` returns `backlinks` (latest counts, strongest linking sites and what changed).
- `plays_plan` no longer lists a paid job that already ran with the same input in the last 30 days.

## 0.5.2
- Off-page work (Stage 1): `sources_list` sorts Google-ranked and AI-cited pages by type with one action each; `outreach_queue` is one shared work list for every assistant.
- Contact finding: a page check now also returns authors from bylines and page data, contact-form links and X or LinkedIn profiles. `plays_plan` and `plays_import` run capped jobs on the user's own Apify account for unlinked mentions, resource pages, guest posts, podcasts, competitor links, broken links, site emails, confirmed work emails and email checks. An address marked invalid cannot be sent to.
- Safer sending: approval mode by default, optional autopilot after the user's yes, a daily cap of 25, a first-week ramp, one pitch per site per 30 days, a do-not-contact list for emails and whole domains, and near-copies of another pitch are refused.
- Fix: finished Google and AI check runs can be imported again. Apify now stores an Actor's default settings with each run's input; Citebase accepts those harmless defaults but still refuses any added search terms, web addresses or lists.
- Page checks follow redirects that stay on the same site (example.com to www.example.com), never to another site. Social profiles (LinkedIn, X and others) are marked as hand-only.
- Up to 2 follow-ups on a fixed timetable, new reply outcomes (`later`, `paid_offer`) and a weekly link-won check that marks a link as won.

## 0.5.1
- Saved-project tools (`project_work`, `get_history`, `save_results`, `import_ai_results`, `make_report`) take two calls through the Apify connector: `call-actor` with the arguments in `private_request`, then read the record that the run's status message names. Other tools still take one call.
- `import_ai_results` and `make_report` now work from every assistant through `private_request`. For `import_ai_results`, list the finished runs' dataset ids in top-level `source_dataset_ids`.
- Clearer errors: a wrong `project_work` operation lists the valid operations, and a call sent the wrong way says how to send it again.
- A new user gets a site check first, with no project and no sign-in, before any question. `get_history` comes first only when the user already has a project.
- Claude Code plugin: Citebase's own calls (`khadinakbar/citebase`) are never held back by the approval hook, and block messages say what was blocked and how to fix it.

## 0.5
- Set up each website with a shared competitor shortlist, reviewable search terms, and questions that the dashboard and assistant can resume.
- Compare sourced keyword demand, competitor traffic estimates, ranking pages and observed AI recommendations. Open a question's cited article to review its published contact and approve a draft.
- Recover project saves under Limited permissions with Actor-owned storage. Runs can explicitly select an existing project store.
- Use a single scheduled Citebase action to start capped AI checks and read their results through Apify's child-run access.
- Keep available AI answer text in restricted storage and attach a source to each true or false claim review.
- New AI schedules can import a completed round automatically and flag lost recommendations when the checks are comparable.
- `make_report` with `prospect=true` creates a separate shareable page from aggregate buying-question results.
- Grok and DeepSeek: plans and schedules accept `grok` and `deepseek` as assistant engines (checked by AI Brand Monitor 1.8.6).
- Share of voice: `get_history` returns `rivals` for the latest round (how many buying answers name you and each rival, the round before, your average position when named, and how the answers spoke about you). Imported AI Brand Monitor results now keep each answer's sentiment.
- Dashboard data: `get_history` now returns `by_engine` for each round (recommended, mentioned and cited per AI engine) and `questions` (each test question in the latest round, per engine, with the round before), so a dashboard can show which engine and which question moved.
- Search Console import: paste the Performance export (Queries tab) into `save_results` (`gsc_csv`) to see which questions people search, where the site is seen but rarely clicked, and which searches to test in AI assistants. Only a short summary is kept, with no Google sign-in. Shown in `get_history`.
- Schedules are always created by the user in Apify Console: `schedule_checks` no longer lets an assistant create one, because a schedule runs outside the approval and spending checks.
- Only Citebase's own Actors: `import_ai_results` refuses a dataset made by another creator's Actor, and the server instructions and every quote tell the assistant to run only the named `khadinakbar/*` Actors. A job quoted with zero requests now still counts the per-run request fee, and the approval gate recognises sends under more tool names.
- Safer spending: `quote_cost` now returns `run_caps`, the spending cap for each separate Actor run, so a cap meant for a whole job is never set on every run. Every quote and playbook says to start a paid run once and to check a running one with `get-actor-run` instead of starting it again.
- Results are not counted twice: the same answers sent again to a round are left out, and a dataset already imported into a round is refused.
- A site that cannot be read (blocked, login, server error) now returns `status: "unreadable"` and no score, and is not saved. A check cut short by the time limit says `status: "partial"`.
- Projects remember more: `get_history` with no project lists every saved project with its last checks and what is due; `audit_site` takes a `project`, saves the check and returns what was fixed, what is new and what is still open; `next_steps` takes a `project`, reads the saved results and skips steps marked done; `save_results` stores `settings` (country, language, device, frequency) and `todo` updates, which later checks reuse.
- `import_ai_results` takes `dataset_ids` and reads the finished runs' results itself, so they do not pass through the chat.
- New pack `ai_check_pilot`: a first look at AI recommendations with one answer per question. The answers are kept, so the full `ai_check` baseline only adds two more repeats to them. `quote_cost` takes a `project` for these two packs and returns `ready_runs`, the exact Actor inputs built from the saved question list.
- Every result now ends with one next step, and site checks, measurements and reports offer a monthly re-check. `schedule_checks` says what the user must agree to, who creates the schedule and how to switch it off.
- Amounts are no longer volunteered in tool text: the assistant says when a check is paid and waits for a yes, and gives the amount when asked.
- First-party signals: paste the site's own access log into `save_results` (`server_log`) to see which AI bots read the site and whether any are refused, or paste an analytics export (`traffic` or `traffic_csv`) to see the visits AI assistants sent, by month. Only counts are kept. `get_history` shows both.
- Where to act and why to trust it: `measure_recommendation_share` with a project now returns `citation_gap` (sites AI cited for rivals while leaving the brand out) and `proof` (each question's result per engine, with links to the raw answers in the user's own account when the round was imported by dataset id). `next_steps` turns the gap into a step.
- `save_results` keeps search positions over time (`ranks`) and can review a question list before it is frozen (`check_only`): mix of question types, topics and near-duplicates. The report page shows the new sections.
- Misspelt project names: an unknown name suggests the closest saved one, a look-alike new project is flagged, and `schedule_checks` stops instead of planning for the wrong project.

## 0.4
- Easier “get cited by AI” path: `get_playbook` lists a short journey and featured playbooks first; `audit_site` points at `next_steps` plus a quoted AI recommend check; `next_steps` always keeps the AI-recommend step even when the site has many problems, and an empty call offers the site check + AI path instead of only a 30-day reminder.
- Every skill now has a **Web connector mode** that names the exact tools (`audit_site`, `next_steps`, `quote_cost`, `call-actor`, `check_ai_content`, `check_outreach_draft`, …). `WEB_NOTE` includes `next_steps` and pack `ai_check`.
- Twelfth tool with no Citebase fee: `check_ai_content` — local AI-writing pattern lint (density + hits). No API, no Apify spend.
- New playbooks: `ai-content-check`, `humanize-content`, `eeat-audit`, `content-optimize`, `content-brief`, `entity-seo`, `programmatic-seo`, `platform-presence`, `directory-listings`, `social-content`, `social-listening` (adapted from MIT/Apache sources; Apify-compliant — no third-party Actors; connector auth remains Apify OAuth/token on mcp.apify.com).
- Explicit refusal of parasite / rented-subfolder spam; white-hat `platform-presence` instead.
- Eleven tools with no Citebase fee. New: save_results, get_history, make_report, import_ai_results, schedule_checks (plus scheduled_check for Apify Schedules in normal run mode).
- Optional saved projects: progress, site checks and a shareable one-page report are kept in a named key-value store (`citebase-projects`) in the account that runs the Actor. Nothing is saved unless a project name is given.
- measure_recommendation_share can read a saved project instead of new data. Reads stay read-only; only save_results, import_ai_results and make_report write.
- import_ai_results converts AI Brand Monitor output into Citebase rows and flags close calls for review.
- schedule_checks gives the cron text, ready-to-paste inputs and a monthly cost estimate for Apify Schedules.
- Tool annotations now mark the tools that write (destructiveHint where a round can be replaced).
- 22 new priced jobs (keywords, trends, questions and forums, content briefs, newsletters, YouTube, creators, rival sites, agency listings, page crawling, local search) behind six easy packs: `starter`, `keywords`, `competitors`, `creators`, `local` and `ai_check`. `quote_cost` takes a pack name and totals every job in it.
- The site check now separates answer bots (allow them) from training-only bots (your choice).
- One setup address now also adds the tools that run the paid data jobs you approve.
- Recommendation Share is now counted over buying questions only (counting rule version 2). Questions that name the brand are shown separately as a reputation check. Rounds saved by an earlier build used the old rule, so comparing them with new rounds reads "not comparable": start a new baseline.
- Change verdicts are stricter: "too early to tell", "engines moved" and "not comparable" join "improved" and "worsened", every result says the smallest change the panel can see, and a change is scored only when it was made between the two rounds.
- measure_recommendation_share takes an optional `brand` (name, domain, aliases) so questions that give the brand away are flagged. Saved projects now keep brand aliases too.
- import_ai_results counts only positive wording as a recommendation; every other mention is listed for review.
- check_outreach_draft now reports a missing opt-out line or sender identity as a problem that blocks `ready`, and rejects numbers that are not finite.
- The AI check pack now covers 30 questions (20 buying questions, 5 controls, 5 brand-name checks) so a first baseline meets the minimums: about $23.60.
- `quote_cost` now prices each job at its realistic worst case: start fees that follow run memory, the fallback rate Google AI Overviews checks used in every test run, per-run product fees, and the Apify compute that some jobs bill on top of the data price. It says how much of the total is compute, warns when a job cannot run yet (keyword ideas and volume, until 2026-11-14) and keeps such jobs out of the spending cap. Whether Apify's cap counts compute is unconfirmed, so the cap stays 30% above the total.
- The site check also looks for rules that stop search and AI from quoting your pages.
- Quotes now price the worst case, compute included, so the number you are shown is the number to plan with.
- import_ai_results now reads the results of Google AI Overviews, Google AI Mode and the two tracker Actors as well as AI Brand Monitor. Anything that cannot be judged honestly is listed as skipped or sent to review.
- Each saved answer can carry the model, country, language, device and how it was collected. Measurements warn in plain words when two rounds were not asked under the same conditions. import_ai_results takes `context` (country, language, device) for results that do not say; Google AI Mode does not.
- The first round can be imported in one step: send `panel` and `brand` with `save` and the project is created with its results. No retyping.
- Google AI Overviews and AI Mode give one answer per search, so they are no longer held to the three-repeat minimum. A round bought exactly as the AI check pack quotes it carries no repeat warning.
- schedule_checks takes `repeats` (1 to 5, default 3) for the AI assistants, plans Google AI Overviews and AI Mode once, splits long question lists into runs the Actor accepts, takes the website from the saved project when `url` is left out, follows the engines of the first saved round, and shows the worst-case monthly cost.
- quote_cost answers a wrong pack name with a plain sentence that lists the packs.
- The daily spend ceiling of the Citebase plugin now defaults to $40 (it was $25), so the AI check baseline can run. Runs above $2 still ask first.

## 0.3
- Six stateless tools: get_playbook, audit_site, quote_cost, measure_recommendation_share, next_steps, check_outreach_draft.
- Every tool has a described input schema, a typed output schema, annotations and a plain-language description.
- Works as a Standby MCP server (`/mcp`) and through a plain JSON endpoint (`/run`), which is what mcp.apify.com exposes.
- One-shot run mode with dataset, output and key-value-store schemas.
- Site check refuses private and local addresses, bounds response size and time, and never runs JavaScript.
- Logs one safe line per call (tool, input size, outcome, time); never the content.
