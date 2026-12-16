# Switch on Slack alerts

Slack alerts are **off** until you do the steps below. Until then, the Slack card on each project's
Connections page says "Not available".

What your customers get once it is on: an **Add to Slack** button. They pick one Slack channel, and
Citebase posts short messages there:

- Google position drops and other alerts from the weekly check
- AI answers: lost recommendations, or more mentions and citations
- New outreach replies (who replied and what kind of reply, never the email itself)
- A weekly summary after each scheduled check

Customers never paste keys or passwords. Slack gives Citebase a private posting address for that one
channel; Citebase stores it locked (encrypted) in the customer's own Apify storage.

Time needed: about 15 minutes.

---

## Step 1: Create the Slack app

1. Go to **https://api.slack.com/apps** and sign in to Slack.
2. Click **Create New App**.
3. Choose **From scratch**.
4. App Name: `Citebase`. Pick any Slack workspace you own (this is just where the app "lives").
5. Click **Create App**.

## Step 2: Turn on incoming webhooks

1. In the left menu, click **Incoming Webhooks**.
2. Switch **Activate Incoming Webhooks** to **On**.
3. Do **not** click "Add New Webhook to Workspace". Customers do that themselves with the Add to Slack button.

## Step 3: Add the redirect address

1. In the left menu, click **OAuth & Permissions**.
2. Under **Redirect URLs**, click **Add New Redirect URL**.
3. Paste your website address followed by `/api/slack/`, for example:
   `https://YOUR-CITEBASE-WEBSITE/api/slack/`
   (Use your real Citebase website address. It must start with `https://` and end with `/api/slack/`.)
4. Click **Add**, then **Save URLs**.
5. Still on this page, under **Scopes → Bot Token Scopes**, check that only `incoming-webhook` is listed.
   Do not add any other scope.

## Step 4: Add the app icon and description (optional, looks nicer)

1. In the left menu, click **Basic Information**.
2. Scroll to **Display Information**. Add a short description such as
   "SEO and AI search alerts from Citebase" and upload the Citebase logo.
3. Click **Save Changes**.

## Step 5: Let other workspaces install it (public distribution)

Without this, only your own workspace can use the button.

1. In the left menu, click **Manage Distribution**.
2. Work through the checklist Slack shows (it should all be green after Steps 2 and 3).
   If it asks you to remove hard-coded information, tick the box to confirm there is none.
3. Click **Activate Public Distribution**.

You do **not** need to submit the app to the Slack Marketplace. Public distribution is enough for the
Add to Slack button to work in any workspace.

## Step 6: Copy the app's ID and secret

1. In the left menu, click **Basic Information**.
2. Under **App Credentials**, copy:
   - **Client ID**
   - **Client Secret** (click **Show** first)

Keep the Client Secret private. Do not paste it into chats, emails or code.

## Step 7: Make a locking key

Citebase needs its own secret key to lock (encrypt) each customer's Slack address. Make one in Terminal:

```bash
openssl rand -base64 32
```

Copy the result (it ends with `=`). Use a **new** key just for Slack, not the Google one.
If you ever change this key, every customer has to choose Reconnect Slack once.

## Step 8: Add the settings in Vercel

1. Go to **https://vercel.com**, open the Citebase project.
2. Click **Settings → Environment Variables**.
3. Add these four, for the **Production** environment:

| Name | Value |
| --- | --- |
| `CITEBASE_SLACK_CLIENT_ID` | the Client ID from Step 6 |
| `CITEBASE_SLACK_CLIENT_SECRET` | the Client Secret from Step 6 |
| `CITEBASE_SLACK_REDIRECT_URI` | exactly the address from Step 3, e.g. `https://YOUR-CITEBASE-WEBSITE/api/slack/` |
| `CITEBASE_SLACK_TOKEN_KEY` | the key from Step 7 |

4. Redeploy the site (Deployments → the latest one → **Redeploy**). Settings only apply after a redeploy.

If any of the four is missing, Slack stays switched off and the card keeps saying "Not available".
Nothing breaks.

## Step 9: Try it

1. Open a project in Citebase and go to **Connections**.
2. On the **Slack alerts** card, click **Add to Slack**, pick a channel and click **Allow**.
3. Back in Citebase, click **Send test message**. A message should appear in the channel.

---

## Good to know

- **When alerts arrive.** The weekly check runs inside Apify, which cannot unlock the Slack address
  (only the website has the key). So the check leaves its alerts waiting, and they are posted to Slack the
  next time someone opens that project in the Citebase dashboard. If nobody opens it, the alerts wait
  (up to two weeks, then they are dropped).
- **Limits.** At most 4 separate alerts each time the dashboard is opened (the rest are summed up in one
  "N more alerts" line), 20 messages per project per day, and one test message per minute. The same alert is
  never sent twice.
- **Disconnect.** The card's **Disconnect Slack** button stops all messages straight away. To also remove
  the app from the Slack channel, the customer removes it in Slack (Slack → Apps → Citebase → Remove).
- **Archived channel or removed app.** The card shows "Needs action" and a **Reconnect Slack** button.
