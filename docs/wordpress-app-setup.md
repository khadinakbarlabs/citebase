# Switch on WordPress publishing

This lets your customers press **Connect WordPress** on a project's Connections page, sign in with
WordPress.com, and send drafts and approved fixes to their own site. Until you finish these steps the
WordPress card says **Not available** and nothing else changes.

It works for:

- sites hosted on WordPress.com, and
- self-hosted WordPress sites that have the free **Jetpack** plugin connected to a WordPress.com account.

A self-hosted site without Jetpack cannot connect this way. Citebase never asks customers to paste a
password or key. Those customers can install Jetpack (Plugins → Add New → "Jetpack" → Activate → Connect),
then press Connect WordPress again.

Time needed: about 10 minutes.

## 1. Create the WordPress.com app

1. Sign in to WordPress.com with the account that should own the app (your business account).
2. Open **https://developer.wordpress.com/apps/** and click **Create New Application**.
3. Fill in the form:
   - **Name:** `Citebase`
   - **Description:** `Sends drafts and approved SEO fixes from Citebase to your WordPress site.`
   - **Website URL:** your Citebase address, for example `https://citebase.example`
   - **Redirect URLs:** your Citebase address followed by `/api/wordpress/`, for example
     `https://citebase.example/api/wordpress/`
     Type it exactly like this, with `https://` and the slash at the end. It must match step 2 letter for letter.
   - **JavaScript Origins:** leave empty.
   - **Type:** **Web**.
4. Answer the anti-spam question and click **Create**.
5. On the next page, click the app name, then find **OAuth Information**. Keep this page open. You need the
   **Client ID** (a number) and the **Client Secret** (a long code) in step 2.
   Treat the Client Secret like a password: do not email it or paste it into a chat.

## 2. Add four settings in Vercel

1. Open **https://vercel.com**, open the Citebase project, then **Settings → Environment Variables**.
2. Add these four, each for the **Production** environment:

| Name | Value |
| --- | --- |
| `CITEBASE_WPCOM_CLIENT_ID` | The Client ID from step 1 |
| `CITEBASE_WPCOM_CLIENT_SECRET` | The Client Secret from step 1 |
| `CITEBASE_WPCOM_REDIRECT_URI` | The same Redirect URL as step 1, for example `https://citebase.example/api/wordpress/` |
| `CITEBASE_WPCOM_TOKEN_KEY` | A new random key (see below) |

To make the random key, open the Terminal app on your Mac and run:

```bash
openssl rand -base64 32
```

Copy the line it prints (it ends with `=`) into `CITEBASE_WPCOM_TOKEN_KEY`. Use a new key, not the Google one.
Keep it safe: if it is lost or changed, every customer has to press Connect WordPress again.

3. Go to **Deployments**, open the menu (⋯) on the latest deployment and click **Redeploy**.

## 3. Check it works

1. Open your Citebase dashboard, choose a project whose website is a WordPress.com or Jetpack site you can edit,
   and open **Connections**.
2. The **WordPress** card should say **Not set up** with a **Connect WordPress** button.
   If it still says **Not available**, one of the four settings is missing or mistyped. Fix it and redeploy.
3. Click **Connect WordPress**, sign in, pick the site and click **Approve**.
   You come back to Connections and the card says **Connected** with the site's name.
4. Click **New WordPress draft**, type a title and a line of text, and click **Send as draft**.
   It appears in WordPress under Posts → Drafts. Delete it there when you are done.

## What customers see and what Citebase can do

- Citebase asks for access to **one site only** (the one matching the project's website), with permission
  to manage posts. It does not ask for access to all of the customer's sites.
- If a customer picks a different site from the project's website, nothing is connected and the card says which
  site to pick.
- New posts and pages are always saved as **drafts**. A draft goes live only when the customer clicks
  **Publish**, reviews it and clicks **Publish now**.
- Approved title and description fixes from **To do** show a **Send to WordPress** button. It changes the live
  page right away, after the customer confirms. Search descriptions are written into Jetpack SEO, Yoast or
  Rank Math only when the site lets apps change them; otherwise Citebase says to paste it in by hand.
- Every draft, publish and fix is listed on the WordPress card under the project.
- **Disconnect** removes the saved sign-in from the project. Customers can also remove Citebase from their
  WordPress.com account under **Security → Connected applications**.

## If something goes wrong

- **"Not available"** after setup: a Vercel setting is missing, the key is not 32 bytes, or the redirect URL
  does not start with `https://` and end with `/api/wordpress/`.
- **WordPress shows "redirect_uri mismatch"**: the Redirect URL in the WordPress.com app and in Vercel differ.
  Make them identical and redeploy.
- **"WordPress refused this request"**: the customer's account lost editing rights or removed the app. They
  press Reconnect WordPress.
