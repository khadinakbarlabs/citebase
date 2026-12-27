# Citebase — Google app approval pack

Prepared 23 November 2026 for Phase 2. Updated 23 December 2026. Google Cloud project: **Citebase** (`citebase-515306`), owner `hello@khadinakbar.com`. On 23 December 2026 the app was still in **Testing** (Google shows "This app is currently being tested"). In Testing only listed testers can connect (100 at most) and each sign-in ends after 7 days. Publishing without verification is not enough: people then see a warning, and Google allows 100 new users in total for the life of the project.

The goal is to move the app to **In production** and pass Google's check for its **sensitive** permissions. None of them are **restricted**, so the security assessment should not be needed. Google says the check for sensitive permissions can take up to 10 days.

## What Google asks for (and status)

| Item | Status |
|---|---|
| App name, logo, support email | Name and email set. Logo ready to upload: `docs/citebase-logo-120.png` |
| App home page on a domain we own | **citebase.dev**, bought 23 December 2026 at Namecheap |
| Privacy policy on that domain | Done: `/privacy/`, updated 23 December 2026 to cover every permission (moves with the site) |
| Terms of service | Done: `/terms/` |
| Domain proven in Search Console by the project owner | To do, once the domain records are set |
| Redirect address updated to the new domain | After the move: `https://citebase.dev/api/google` |
| Reason for each permission | Below |
| Demo video (unlisted YouTube) | Script below; record after the move |

## Permissions and the reason to paste

**`https://www.googleapis.com/auth/webmasters.readonly`** (Search Console, read only)
> Citebase shows website owners their own Google Search performance next to how AI assistants mention them. After the user picks one of their Search Console properties, Citebase reads clicks, impressions, average position, search queries, pages, countries, devices and daily totals for the last 28 days and the 28 days before, plus monthly totals, top pages and top searches for up to 16 months. It also checks which of the user's own pages Google has indexed. It shows them in the Search tab and uses them to point out searches where the site ranks but gets few clicks. Read-only access is the narrowest scope that returns this data. Citebase never changes Search Console settings.

**`https://www.googleapis.com/auth/analytics.readonly`** (Google Analytics, read only)
> Citebase shows how many visits a website gets from AI assistants such as ChatGPT and Perplexity, compared with all other sources. After the user picks one of their GA4 properties, Citebase reads sessions by source and shows them in the Traffic tab. Read-only access is the narrowest scope that returns this report. Citebase never changes Analytics settings or data.

**`https://www.googleapis.com/auth/gmail.send`** (send only)
> Citebase helps users ask websites that AI assistants cite to mention their business. The user can review and edit each outreach email in Citebase. Citebase sends that single approved email only when the user presses Send, from the user's own Gmail. Citebase cannot read, search or delete mail. Send-only is the narrowest scope that lets the email come from the user's own address.

**`https://www.googleapis.com/auth/drive.file`** (Export to Google Sheets and Google Docs; **non-sensitive**, no review needed)
> Citebase copies the user's own project report (searches, AI visits, rankings, AI answers, link prospects and action plan) into one Google Sheet it creates in their Drive, and updates that same sheet on later exports. Email addresses of contacts are left out unless the user ticks a box for that export. It also copies a draft the user chooses into a Google Doc it creates, and reads that same doc back when the user asks for it. It can only open files it created, never anything else in the user's Drive.
> When the user clicks Open in Google Docs on one of their drafts, Citebase creates a Google Doc with that draft, and later reads that same doc back when they click Bring back edits; it cannot see or open any other file in their Drive.

**`https://www.googleapis.com/auth/business.manage`** (Google Business Profile, for local businesses)
> Citebase helps local businesses see how people find them on Google Search and Maps. After the user picks the Business Profile location whose website matches their project, Citebase reads the profile details (name, category, address, phone, website, hours, description), the last 28 days of views, calls, website clicks and direction requests, the top search words, and recent reviews with their ratings. It shows these on the dashboard with a plain checklist of missing profile details and the number of reviews still waiting for a reply. business.manage is the only scope the Business Profile APIs accept. Citebase only reads: it never edits the profile, posts, or replies to reviews.

**Data handling (for the form):** tokens are encrypted with AES-256-GCM and stored in a restricted key-value store in the user's own Apify account. If the user chooses to track a search term suggested from their Search Console report, that term's text is sent to the data providers that run the check; no other Google data goes to them. Google data is never sold, never used for ads and never used to train AI models. Disconnecting deletes the stored token. We follow the Google API Services User Data Policy, including Limited Use.

## Demo video script (2–3 minutes, English, unlisted on YouTube)

Google's rules for the video: upload it to YouTube as **Unlisted**, set Google's consent screen to **English**, use the same app name and logo as in the form, and keep the whole browser address bar visible on every consent screen, so the **OAuth client ID** in it can be read. Use a test project with no private client data on screen.

1. Show the browser address bar on `https://citebase.dev/` and the Citebase home page. Open `/privacy/`.
2. Sign in to Citebase. Open a project and go to **Connections**.
3. Click **Connect** for Search Console. Show Google's consent screen with the app name **Citebase**, the domain, and the permission. Approve it. Pick a property and click **Import 28 days**. Open the **Search** tab and show the data being used.
4. Do the same for Google Analytics. Show the **Traffic** tab with "Visits from AI".
5. Connect Gmail and show the send-only consent screen. In **Outreach**, open a draft, edit it, approve it, then send it to a test inbox you own. Show the email arriving.
6. Connect Google Business Profile, pick the location, import, and show the **Local** card.
7. Back in **Connections**, click **Disconnect** for one service to show the token being removed.

## Moving to citebase.dev, in order

1. **Domain records at Namecheap** (done 23 December 2026): `A` record, host `@`, value `76.76.21.21`; `CNAME` record, host `www`, value `cname.vercel-dns.com`. Both names are on the `citebase` Vercel project.
2. **Release the Actor** (0.5.14 accepts both addresses), then build and deploy the website:
   `python3 scripts/build_site.py --site https://citebase.dev --moved-from citebase-iota.vercel.app --moved-from www.citebase.dev --out <folder>`
   Google, Bing and GitHub keep sending people back to the old address, and the site passes each sign-in on to citebase.dev. Leave the three `CITEBASE_..._REDIRECT_URI` variables as they are.
3. **Check:** the old address forwards, sign-in works (people sign in once more), one Google connection works, and `https://citebase.dev/mcp` connects an assistant.
4. **Search Console**, signed in as `hello@khadinakbar.com`: add `citebase.dev` as a Domain property and put the TXT record it gives at host `@` in Namecheap.
5. **Google client:** add `https://citebase.dev/api/google/` as a second return address, keep the old one, then set `CITEBASE_GOOGLE_REDIRECT_URI` to the new one and deploy again. Google reviews the app on this domain, so do it before the video.
6. **Google branding page:** home page, privacy page, terms page, authorized domain `citebase.dev`, logo.
7. Record the video, paste the permission reasons, click **Publish app**, then **Prepare for verification**, and submit.
8. GitHub can move the same way later. Bing cannot change an app's address: it needs a new app, a new secret, and everyone reconnects Bing, so leave it on the forward. The old address must stay on the Vercel project.

To go back: redeploy the earlier Vercel version (and put the Google variable back if step 5 is done). The Actor accepts both addresses, so it can stay.

## Google Business Profile: extra approval (separate from the steps above)

Business Profile is behind the `CITEBASE_GOOGLE_GBP_ENABLED` switch. On 23 December 2026 the live site offers it, so it belongs in the verification and the video. Check that steps 1 to 3 are really done in the Google project; if they are not, switch it off until they are.

1. **Ask Google for API access.** The Business Profile APIs start with a quota of **0 requests per minute** on every Cloud project, so nothing works until Google approves the project. Requirements: a Business Profile that has been verified and active for 60+ days, and a website for that business. In Google Cloud Console, copy the **project number** of `citebase-515306`. Then fill in the GBP API contact form at https://support.google.com/business/contact/api_default, choose **Application for Basic API Access**, and use an email that is an owner or manager of that profile. Approval shows as a quota of **300 requests per minute**.
2. **Turn on the APIs** in the same Cloud project: My Business Account Management API, My Business Business Information API, Business Profile Performance API, and Business Profile Reviews API (reviews; `businessprofilereviews.googleapis.com`). The older Google My Business API is not needed.
3. **Add the permission** `https://www.googleapis.com/auth/business.manage` to the OAuth consent screen, with the reason above. It is a sensitive permission, so it joins the same verification. Add a step to the demo video: connect Business Profile in Connections, pick the location, Import 28 days, then show the **Local** card on the Traffic tab.
4. **Switch it on:** set the Vercel environment variable `CITEBASE_GOOGLE_GBP_ENABLED=1` and redeploy. Leave it unset until steps 1 to 3 are done; otherwise users would see Google errors.

Users connect Business Profile with its own Google consent, separate from Search Console, Analytics and Gmail. Each import is saved as `p.<project>.google.gbp.<end date>` with source "Google Business Profile". Review replies: the user's assistant can draft replies to reviews waiting for one, and the owner posts each approved reply in Google Business Profile. Citebase does not post replies.
