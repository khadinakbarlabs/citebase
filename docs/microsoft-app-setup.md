# Switch on "Sign in with Microsoft" (Outlook)

This turns on the **Outlook** card on the Connections page. Once it is on, your customers can:

- send the outreach emails they approve from their own Outlook or Microsoft 365 address, and
- see replies to those emails on the Outreach page.

Citebase only asks Microsoft for four things: stay signed in (`offline_access`), send mail (`Mail.Send`), make and read mail (`Mail.ReadWrite`: Microsoft needs it to make the email that is sent, and it is used to find replies to emails Citebase sent) and see the account's email address (`User.Read`). Microsoft does not charge for this and there is no paid security review.

Until you finish these steps the Outlook card says **Not available** and nothing else changes.

It takes about 20 minutes. You need: a Microsoft account, access to your Vercel project, and your Citebase website address (below we write it as `https://YOUR-SITE`, for example `https://citebase.app`).

---

## Step 1: Open Microsoft Entra

1. Go to **https://portal.azure.com** and sign in with your Microsoft account. (No Azure subscription or payment is needed for this.)
2. In the search bar at the top, type **App registrations** and open it.

## Step 2: Register the app

1. Click **+ New registration**.
2. **Name:** `Citebase` (customers see this name when they sign in).
3. **Supported account types:** choose **Accounts in any organizational directory (Any Microsoft Entra ID tenant – Multitenant) and personal Microsoft accounts (e.g. Skype, Xbox)**. This lets both work (Microsoft 365) and personal (Outlook.com, Hotmail) accounts connect.
4. **Redirect URI:** choose **Web**, then type exactly:
   `https://YOUR-SITE/api/microsoft/`
   (with `https`, and with the `/` at the end).
5. Click **Register**.

## Step 3: Copy the app's ID

On the app's **Overview** page, copy **Application (client) ID**. Keep it for Step 8 (`CITEBASE_MS_CLIENT_ID`).

## Step 4: Create the client secret

1. In the left menu, open **Certificates & secrets**.
2. Under **Client secrets**, click **+ New client secret**.
3. Description: `Citebase website`. Expires: **24 months**.
4. Click **Add**, then copy the **Value** right away (not the "Secret ID"). Microsoft shows it only once. Keep it for Step 8 (`CITEBASE_MS_CLIENT_SECRET`).
5. Put a reminder in your calendar a few weeks before it expires. When it does, make a new one here and update it in Vercel, or Outlook stops working for everyone.

## Step 5: Add the four permissions

1. In the left menu, open **API permissions**.
2. **User.Read** is usually already there. Click **+ Add a permission** → **Microsoft Graph** → **Delegated permissions**.
3. Tick **offline_access**, **Mail.Send** and **Mail.ReadWrite** (use the search box). Click **Add permissions**.
4. Check that the list shows exactly these four, all "Delegated": `offline_access`, `Mail.Send`, `Mail.ReadWrite`, `User.Read`.
5. Do **not** add anything else. Do not use "Application" permissions. You do not need to click "Grant admin consent": each customer approves for themselves when they connect.

## Step 6: Fill in branding

1. In the left menu, open **Branding & properties**.
2. Add your logo, **Home page URL** `https://YOUR-SITE/`, **Terms of service URL** `https://YOUR-SITE/terms.html` and **Privacy statement URL** `https://YOUR-SITE/privacy.html`.
3. Click **Save**.

## Step 7: Verify yourself as the publisher (recommended before inviting customers)

Without this, Microsoft shows customers an "unverified" warning, and many companies block their staff from approving unverified apps.

1. Join the free **Microsoft AI Cloud Partner Program** at https://partner.microsoft.com (it gives you a "Partner ID", also called MPN ID). Use a work email on your own domain.
2. Make sure the publisher domain on **Branding & properties** is your own domain (Microsoft explains how to verify it with a small file on your website).
3. On **Branding & properties**, under **Publisher verification**, click **Add MPN ID to verify publisher**, enter your Partner ID and confirm.
4. When it works, a blue "verified" badge appears. Microsoft's guide: search "Microsoft Entra publisher verification".

You can switch Outlook on before this step to test it with your own account.

## Step 8: Add the settings to Vercel

1. Make a random secret key that encrypts customers' Microsoft sign-ins. On a Mac, open **Terminal** and run:
   `openssl rand -base64 32`
   Copy the line it prints. Keep it private. If you ever change it, every customer has to connect Outlook again.
2. In Vercel, open your Citebase project → **Settings** → **Environment Variables**. Add these four for **Production**:

| Name | Value |
| --- | --- |
| `CITEBASE_MS_CLIENT_ID` | the Application (client) ID from Step 3 |
| `CITEBASE_MS_CLIENT_SECRET` | the secret Value from Step 4 |
| `CITEBASE_MS_REDIRECT_URI` | `https://YOUR-SITE/api/microsoft/` (exactly as in Step 2) |
| `CITEBASE_MS_TOKEN_KEY` | the line from `openssl rand -base64 32` |

3. Open **Deployments**, click the three dots on the latest one and choose **Redeploy** so the settings take effect.

## Step 9: Check it works

1. Open Citebase, pick a project and go to **Connections**. The **Outlook** card should say **Not set up** with a **Connect Outlook** button. (If it still says **Not available**, one of the four settings is missing or mistyped.)
2. Click **Connect Outlook**, sign in with your own Microsoft account and approve. You come back to Connections and the card says **Connected**, with your email address.
3. On **Outreach**, open an approved draft with **Review and send**: you now see **Send from Outlook to …** next to the Gmail options, and a **Replies in Outlook** box with **Check Outlook for replies**.

## Good to know

- Customers can disconnect any time on the Connections page. To remove Citebase's access completely they can also go to https://myapps.microsoft.com (work accounts) or https://account.live.com/consent/Manage (personal accounts).
- Some companies only let their IT team approve new apps. Those customers see an "approval required" message and need to ask their IT team.
- Citebase never reads the whole mailbox: it only looks inside the email conversations it started, and keeps the sender, subject, date and a short preview of each reply.
