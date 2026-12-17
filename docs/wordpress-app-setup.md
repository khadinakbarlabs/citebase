# Switch on WordPress publishing

This lets your customers press **Connect WordPress** on a project's Connections page and approve Citebase
on their own WordPress site. Citebase can then send drafts and approved title and description fixes to that
site. Until you finish the one step below, the WordPress card says **Not available** and nothing else changes.

It uses **Application Passwords**, a feature built into WordPress itself (version 5.6 and newer). There is no
plugin to install and no app to register with WordPress.com. Normally customers never type or paste a password or
key. Only when their web host blocks the normal approval do they paste one code, once (see "Connect with a code" below).

Time needed: about 5 minutes.

## What you (the Citebase owner) do: one setting in Vercel

1. Open the Terminal app on your Mac and run:

   ```bash
   openssl rand -base64 32
   ```

   It prints one line that ends with `=`. This is a new secret key. Do not email it or paste it into a chat.
2. Open **https://vercel.com**, open the Citebase project, then **Settings → Environment Variables**.
3. Add one variable for the **Production** environment:

   | Name | Value |
   | --- | --- |
   | `CITEBASE_WP_TOKEN_KEY` | The line from step 1 |

   Keep it safe. If it is lost or changed, every customer has to press Connect WordPress again.
4. Go to **Deployments**, open the menu (⋯) on the latest deployment and click **Redeploy**.

If you set up the older WordPress.com version before, delete these four variables: `CITEBASE_WPCOM_CLIENT_ID`,
`CITEBASE_WPCOM_CLIENT_SECRET`, `CITEBASE_WPCOM_REDIRECT_URI` and `CITEBASE_WPCOM_TOKEN_KEY`. They are no longer used.
You can also delete the Citebase app at https://developer.wordpress.com/apps/.

## Check it works

1. Open your Citebase dashboard, choose a project whose website is a WordPress site you can edit, and open
   **Connections**.
2. The **WordPress** card should say **Not set up** with a **Connect WordPress** button.
   If it still says **Not available**, the variable is missing or is not 32 bytes. Fix it and redeploy.
3. Click **Connect WordPress**. Check the site address and click **Continue to WordPress**.
4. Your WordPress site opens an **Authorize Application** screen that names Citebase. Sign in if asked, then
   click **Yes, I approve of this connection**. You come back to Connections and the card says **Connected**.
5. Click **New WordPress draft**, type a title and a line of text, and click **Send as draft**.
   It appears in WordPress under Posts → Drafts. Delete it there when you are done.

## What customers do

1. On the project's **Connections** page, click **Connect WordPress**.
2. Check the site address (Citebase fills in the project's website) and click **Continue to WordPress**.
3. On their own WordPress site, sign in if asked and click **Yes, I approve of this connection**.

That is all. To disconnect, they click **Disconnect** on the WordPress card.

### Connect with a code (when the web host blocks the approval)

Some web hosts run a firewall that blocks the approval click. Hostinger does this: after **Yes, I approve of this
connection**, the customer sees a blank page that only says **Forbidden**. The firewall blocks any form that
sends an address on another website, and the normal approval sends Citebase's return address. Nothing was
connected, and nothing harmful happened.

For these sites the WordPress card and the Connect box have a second link:
**Blocked by your host? Connect with a code instead**. The customer:

1. Clicks that link, checks the site address and clicks **Next**.
2. Clicks **Open the approval page**. Their WordPress site opens the same **Authorize Application** screen in a
   new tab, this time without a return address, so the firewall lets it through.
3. Clicks **Yes, I approve of this connection**. WordPress shows **Your new password for Citebase is:** and a code
   in groups of four letters and numbers. They copy all of it.
4. Back in Citebase, they type their WordPress username (or email address), paste the code and click **Connect**.

Citebase checks the code with their site right away, with the same rules as the normal route (same website,
Editor or Administrator, made for Citebase). Wrong username, wrong code or too few rights each get a plain
message. After 5 wrong tries the form pauses for 15 minutes. The code is stored encrypted, like the normal route,
and **Disconnect** removes it from the site in the same way.

## What Citebase can do, and the safety rules

- The account that approves must be an **Editor** or **Administrator** (it must be able to edit posts and
  pages). Otherwise nothing is connected and the card says why.
- The site address must be the project's own website (the same domain, with or without `www`). If someone
  approves on a different site, nothing is connected.
- New posts and pages are always saved as **drafts**. A draft goes live only when the customer clicks
  **Publish**, reviews it and clicks **Publish now**.
- Approved title and description fixes from **To do** show a **Send to WordPress** button. It changes the live
  page right away, after the customer confirms. Search descriptions go into Yoast or Rank Math only when the site
  lets apps change them; otherwise Citebase puts the text in the summary or says to paste it in by hand.
- The WordPress password that Citebase receives is stored encrypted in the project's private (Restricted) Apify
  storage. It is never shown, never written to logs and never sent anywhere except the customer's site.
- **Disconnect** deletes the saved password and also asks the site to remove it. If the site does not allow
  that, the card tells the customer to remove "Citebase" under **Users → Profile → Application Passwords**.

## Limits

- The site must open over **https**. WordPress only offers Application Passwords on https sites.
- WordPress **5.6 or newer** is needed.
- Some web hosts and security plugins (for example some Wordfence, iThemes or "disable REST API" settings)
  switch Application Passwords off. The card then says so. The customer, their host or site admin must turn
  the feature back on.
- Some hosts (mostly older Apache setups) strip the sign-in header WordPress needs on `/wp-json/` addresses.
  Citebase then tries the same request through `?rest_route=`, which many of these hosts leave alone. If both are
  blocked, the card asks the customer to have their host pass the `Authorization` header to WordPress.
- Some host firewalls (for example Hostinger's) block the approval click itself. The customer then uses
  **Connect with a code** (see above).
- Citebase only talks to public addresses on the normal https port. Sites on a private network, an IP address or
  a custom port cannot connect.
- WordPress.com sites on plans without plugins may not offer this approval screen. They cannot connect until it is available.

## If something goes wrong

- **A blank "Forbidden" page after clicking Yes, I approve**: the web host's firewall blocked it. Go back to
  Citebase and use **Blocked by your host? Connect with a code instead**.
- **"That password does not match"** or **"WordPress has no user"**: the code was not copied whole, or the
  username is not the one that approved. WordPress only shows a new password once, so if it is lost, start again
  from **Connect with a code**.
- **"not made for Citebase"**: the pasted password was made somewhere else (for example by hand in the profile).
  Use the approval page Citebase links.
- **"Too many tries"**: wait 15 minutes.

- **"Not available"** after setup: `CITEBASE_WP_TOKEN_KEY` is missing or is not the line from `openssl rand -base64 32`.
- **"does not offer WordPress Application Passwords"**: the feature is switched off on that site (see Limits).
- **"could not find a WordPress site"**: the address is wrong, the site is down, or it does not open over https.
- **"WordPress refused this request"**: the password was removed on the site, or the account lost editing
  rights. The customer clicks Reconnect WordPress.
