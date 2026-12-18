# Citebase — Google app approval pack

Prepared 23 November 2026 for Phase 2. Google Cloud project: **Citebase** (`citebase-515306`), owner `hello@khadinakbar.com`. Today the app is in **Testing** with two testers. Google normally ends a test app's sign-in after about 7 days, and only listed testers can connect.

The goal is to move the app to **In production** and pass Google's check for its three **sensitive** permissions. None of them are **restricted**, so the paid security audit (CASA) should not be needed.

## What Google asks for (and status)

| Item | Status |
|---|---|
| App name, logo, support email | Name and email set. Logo 120×120 PNG still to upload (from `site/favicon.svg`) |
| App home page on a domain we own | **Waiting on address choice** (`citebase-iota.vercel.app` cannot be approved) |
| Privacy policy on that domain | Done: `/privacy/` (moves with the site) |
| Terms of service | Done: `/terms/` |
| Domain proven in Search Console by the project owner | After the address is chosen |
| Redirect address updated to the new domain | After the move: `https://<domain>/api/google` |
| Reason for each permission | Below |
| Demo video (unlisted YouTube) | Script below; record after the move |

## Permissions and the reason to paste

**`https://www.googleapis.com/auth/webmasters.readonly`** (Search Console, read only)
> Citebase shows website owners their own Google Search performance next to how AI assistants mention them. After the user picks one of their Search Console properties, Citebase reads clicks, impressions, average position, search queries, pages, countries, devices and daily totals for the last 28 days and the 28 days before. It shows them in the Search tab and uses them to point out searches where the site ranks but gets few clicks. Read-only access is the narrowest scope that returns this data. Citebase never changes Search Console settings.

**`https://www.googleapis.com/auth/analytics.readonly`** (Google Analytics, read only)
> Citebase shows how many visits a website gets from AI assistants such as ChatGPT and Perplexity, compared with all other sources. After the user picks one of their GA4 properties, Citebase reads sessions by source and landing page and shows them in the Traffic tab. Read-only access is the narrowest scope that returns this report. Citebase never changes Analytics settings or data.

**`https://www.googleapis.com/auth/gmail.send`** (send only)
> Citebase helps users ask websites that AI assistants cite to mention their business. The user writes or edits each outreach email in Citebase and approves it. Only then does Citebase send that single email from the user's own Gmail. Citebase cannot read, search or delete mail. Send-only is the narrowest scope that lets the email come from the user's own address.

**`https://www.googleapis.com/auth/drive.file`** (Export to Google Sheets and Google Docs; **non-sensitive**, no review needed)
> Citebase copies the user's own project report (searches, AI visits, rankings, AI answers, link prospects and action plan) into one Google Sheet it creates in their Drive, and updates that same sheet on later exports. It can only open files it created, never anything else in the user's Drive.
> When the user clicks Open in Google Docs on one of their drafts, Citebase creates a Google Doc with that draft, and later reads that same doc back when they click Bring back edits; it cannot see or open any other file in their Drive.

**`https://www.googleapis.com/auth/business.manage`** (Google Business Profile, for local businesses)
> Citebase helps local businesses see how people find them on Google Search and Maps. After the user picks the Business Profile location whose website matches their project, Citebase reads the profile details (name, category, address, phone, website, hours, description), the last 28 days of views, calls, website clicks and direction requests, the top search words, and recent reviews with their ratings. It shows these on the dashboard with a plain checklist of missing profile details and the number of reviews still waiting for a reply. business.manage is the only scope the Business Profile APIs accept. Citebase only reads: it never edits the profile, posts, or replies to reviews.

**Data handling (for the form):** tokens are encrypted with AES-256-GCM and stored in a restricted key-value store in the user's own Apify account. Google data is never sold, never used for ads and never used to train AI models. Disconnecting deletes the stored token. We follow the Google API Services User Data Policy, including Limited Use.

## Demo video script (2–3 minutes, English, unlisted on YouTube)

1. Show the browser address bar on `https://<domain>/` and the Citebase home page. Open `/privacy/`.
2. Sign in to Citebase. Open a project and go to **Connections**.
3. Click **Connect** for Search Console. Show Google's consent screen with the app name **Citebase**, the domain, and the permission. Approve it. Pick a property and click **Import 28 days**. Open the **Search** tab and show the data being used.
4. Do the same for Google Analytics. Show the **Traffic** tab with "Visits from AI".
5. Connect Gmail and show the send-only consent screen. In **Outreach**, open a draft, edit it, approve it, then send it to a test inbox you own. Show the email arriving.
6. Back in **Connections**, click **Disconnect** for one service to show the token being removed.

## Steps after the address is chosen

1. Point the domain at the `citebase` Vercel project. Rebuild with `--site https://<domain>`, then deploy.
2. Update the Vercel environment variable `CITEBASE_GOOGLE_REDIRECT_URI` to `https://<domain>/api/google`. Add that redirect and the JavaScript origin to the Google OAuth client.
3. Prove the domain in Search Console with `hello@khadinakbar.com`.
4. Branding page: home page, privacy page, terms page, authorized domain, logo.
5. Record the video and fill in the permission reasons above.
6. Click **Publish app**, then **Prepare for verification**, and submit.
7. Keep `citebase-iota.vercel.app` redirecting to the new domain. Apify sign-in uses `oauth-client.json` on the site address, so check sign-in after the move.

## Google Business Profile: extra approval (separate from the steps above)

Business Profile ships switched **off**. The Connections page shows it as "Not available" until both steps below are done.

1. **Ask Google for API access.** The Business Profile APIs start with a quota of **0 requests per minute** on every Cloud project, so nothing works until Google approves the project. Requirements: a Business Profile that has been verified and active for 60+ days, and a website for that business. In Google Cloud Console, copy the **project number** of `citebase-515306`. Then fill in the GBP API contact form at https://support.google.com/business/contact/api_default, choose **Application for Basic API Access**, and use an email that is an owner or manager of that profile. Approval shows as a quota of **300 requests per minute**.
2. **Turn on the APIs** in the same Cloud project: My Business Account Management API, My Business Business Information API, Business Profile Performance API, and Business Profile Reviews API (reviews; `businessprofilereviews.googleapis.com`). The older Google My Business API is not needed.
3. **Add the permission** `https://www.googleapis.com/auth/business.manage` to the OAuth consent screen, with the reason above. It is a sensitive permission, so it joins the same verification. Add a step to the demo video: connect Business Profile in Connections, pick the location, Import 28 days, then show the **Local** card on the Traffic tab.
4. **Switch it on:** set the Vercel environment variable `CITEBASE_GOOGLE_GBP_ENABLED=1` and redeploy. Leave it unset until steps 1 to 3 are done; otherwise users would see Google errors.

Users connect Business Profile with its own Google consent, separate from Search Console, Analytics and Gmail. Each import is saved as `p.<project>.google.gbp.<end date>` with source "Google Business Profile". Review replies: the user's assistant can draft replies to reviews waiting for one, and the owner posts each approved reply in Google Business Profile. Citebase does not post replies.
