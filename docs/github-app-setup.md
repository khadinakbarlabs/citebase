# Switch on "Sign in with GitHub"

This lets Citebase customers send the SEO fixes they approve to their website code on GitHub. Citebase never
changes a live site directly: it always opens a **pull request** on a new branch, and nothing goes live until
someone merges it.

Until you finish these steps, the GitHub card in Connections shows **Not available**. That is expected.

You need: a GitHub account that will own the app (your own or your company's organization), and access to the
Citebase project in Vercel. It takes about 15 minutes.

Below, replace `https://YOUR-CITEBASE-SITE` with the address of your Citebase website (for example
`https://citebase.example`). No slash at the end.

## Step 1. Create the GitHub App

1. Sign in to GitHub.
2. Open **https://github.com/settings/apps/new**
   (for an organization: **https://github.com/organizations/YOUR-ORG/settings/apps/new**).
3. Fill in the form:
   - **GitHub App name**: `Citebase` (if it is taken, try `Citebase SEO` or add your company name).
   - **Homepage URL**: `https://YOUR-CITEBASE-SITE`
   - **Callback URL**: `https://YOUR-CITEBASE-SITE/api/github/`  (keep the slash at the end)
   - **Expire user authorization tokens**: ticked (keep it ticked).
   - **Request user authorization (OAuth) during installation**: NOT ticked.
   - **Enable Device Flow**: NOT ticked.
   - **Setup URL** (optional): `https://YOUR-CITEBASE-SITE/app/`
     and tick **Redirect on update**. This only brings people back to Citebase after they install.
   - **Webhook**: untick **Active**. Citebase does not need webhooks.
4. **Permissions** → **Repository permissions**. Set only these three; leave everything else at "No access":
   - **Contents**: Read and write  (to put the changed files on a new branch)
   - **Pull requests**: Read and write  (to open the pull request and read whether it was merged)
   - **Metadata**: Read-only  (GitHub sets this one automatically)

   Do **not** add **Workflows**. Citebase never touches `.github/` folders, and without this permission GitHub
   blocks it too.
5. **Where can this GitHub App be installed?** → choose **Any account**, so your customers can install it.
6. Click **Create GitHub App**.

## Step 2. Copy the app details

You are now on the app's settings page (**General**).

1. Copy the **App ID** (a number). Keep it for Step 4.
2. Copy the **Client ID** (starts with `Iv`). Keep it for Step 4.
3. Under **Client secrets**, click **Generate a new client secret** and copy it right away (GitHub shows it once).
4. Scroll to **Private keys** and click **Generate a private key**. Your browser downloads a `.pem` file.
   Open it with a text editor and copy everything, including the `-----BEGIN` and `-----END` lines.

Keep these somewhere private, like your password manager. Never paste them into a chat, email or ticket.

## Step 3. Make an encryption key

Citebase encrypts each customer's GitHub sign-in before saving it. It needs its own random key.

On a Mac, open the **Terminal** app and paste:

```bash
openssl rand -base64 32
```

Copy the line it prints (it ends with `=`). Use a new key here: do not reuse the Google key.

## Step 4. Add the settings in Vercel

1. Open **https://vercel.com**, open the Citebase project, then **Settings** → **Environment Variables**.
2. Add these six variables for the **Production** environment:

| Name | Value |
| --- | --- |
| `CITEBASE_GITHUB_APP_ID` | the App ID from Step 2 |
| `CITEBASE_GITHUB_CLIENT_ID` | the Client ID from Step 2 |
| `CITEBASE_GITHUB_CLIENT_SECRET` | the client secret from Step 2 |
| `CITEBASE_GITHUB_PRIVATE_KEY` | the whole `.pem` text from Step 2 (multi-line is fine) |
| `CITEBASE_GITHUB_REDIRECT_URI` | `https://YOUR-CITEBASE-SITE/api/github/` (exactly the Callback URL from Step 1) |
| `CITEBASE_GITHUB_TOKEN_KEY` | the key from Step 3 |

3. Mark the secret, private key and token key as **Sensitive** if Vercel offers it.
4. Redeploy: **Deployments** → the latest one → **⋯** → **Redeploy**.

If any one of the six is missing or mistyped, GitHub stays switched off and the card says **Not available**.

## Step 5. Check it works

1. Open the Citebase dashboard, open a project, then **Connections**.
2. The **GitHub** card should say **Not set up** with a **Connect GitHub** button.
3. Click **Connect GitHub** and approve. You come back to Connections.
4. Click **Choose repository**. If the list is empty, click **Install Citebase on your repository**, pick
   **Only select repositories**, choose the one repository that holds the website, and click **Install**.
   Back in Citebase, click **Check again** and choose it.
5. In **Actions**, approve a title or description fix (set its status to **Approved**), then click
   **Publish as pull request**. Review the list and tick the approval box. A link to the new pull request appears.

## What customers see and what Citebase can do

- Citebase works only on repositories the customer installs it on, and only if their own GitHub account can
  write there.
- Every publish is one new branch (named `citebase/seo-…`) with one pull request. The main branch is never
  changed by Citebase.
- It only writes page and site files (for example `.html`, `.md`, `robots.txt`, `sitemap.xml`, `llms.txt`,
  the IndexNow key file). It refuses `.github/`, hidden folders, build and deploy settings, files over 256 KB,
  more than 25 files at once, and anything that looks like a password or key.
- Title and description fixes are applied only when the current text is found in exactly one file, in the page
  head. Anything unclear is listed as "Needs a hand edit" instead of guessed.
- Disconnect (in Connections) deletes the saved sign-in and withdraws the token on GitHub. To remove access
  completely, the customer can also uninstall the app on GitHub (**Settings** → **Applications**).

## If something goes wrong

- **"Not available"** after setup: one of the six Vercel settings is missing or mistyped, or you did not
  redeploy. The Callback URL in GitHub and `CITEBASE_GITHUB_REDIRECT_URI` must match exactly and start with `https://`.
- **"Reconnect GitHub to continue"**: the customer's sign-in expired (GitHub sign-ins last up to six months)
  or was withdrawn. Click **Reconnect GitHub**.
- **Repository missing from the list**: the app is not installed on it, or the customer cannot write to it.
