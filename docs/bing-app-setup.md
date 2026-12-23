# Switch on the Bing connection

Citebase can read your customers' Bing search numbers (searches, clicks, top pages and crawl problems) once you register Citebase with Bing. Until you do, the Bing card on the Connections page says **Not available** and nothing on the Search page changes.

It takes about 10 minutes. You do it once, for everyone.

Customers never paste a key. They click **Connect Bing**, sign in with Microsoft and approve read-only access.

## What you need

- A Microsoft, Google or Facebook login you can use for Bing Webmaster Tools.
- Your Citebase web address. Below it is written as `https://citebase.dev`. If you use your own domain, use that instead everywhere.
- Access to the `citebase` project in Vercel.

## Part 1: Register Citebase in Bing Webmaster Tools

1. Go to <https://www.bing.com/webmasters> and sign in.
2. Click the **gear icon (Settings)** in the top right corner.
3. Click **API access**.
4. If Bing shows terms and conditions, read them and click **Accept**.
5. Click **OAuth Client**.
6. Fill in the two boxes:
   - **Client name:** `Citebase` (customers see this name when they approve access).
   - **Redirect URI:** `https://citebase.dev/api/bing/`
     Type it exactly like this, with `https`, and with the `/` at the end. Bing rejects sign-ins if even one character is different. Bing cannot change this address later. Citebase's own live app was registered with the earlier address (`citebase-iota.vercel.app`), which forwards here, so its variable in Part 3 keeps that value.
7. Save. Then click the client name **Citebase** in the list.
8. You now see a **Client ID** and a **Client secret**. Keep this page open. You copy both in Part 3.

Treat the client secret like a password. Do not email it or paste it in a chat.

## Part 2: Make a token key

Citebase locks every customer's Bing sign-in with a secret key before saving it. Make one new key for Bing (do not reuse the Google one).

On a Mac, open **Terminal** and paste:

```bash
openssl rand -base64 32
```

Press Enter. Copy the line it prints (it ends with `=`). That is your token key.

Make it once and keep it. If you change it later, every customer has to connect Bing again.

## Part 3: Add four settings in Vercel

1. Go to <https://vercel.com> and open the **citebase** project.
2. Click **Settings**, then **Environment Variables**.
3. Add these four, one at a time. For each one tick **Production** (and **Preview** if you test there), then click **Save**.

| Name | Value |
| --- | --- |
| `CITEBASE_BING_CLIENT_ID` | The Client ID from Part 1 |
| `CITEBASE_BING_CLIENT_SECRET` | The Client secret from Part 1 |
| `CITEBASE_BING_REDIRECT_URI` | `https://citebase.dev/api/bing/` (exactly the same as in Part 1) |
| `CITEBASE_BING_TOKEN_KEY` | The token key from Part 2 |

4. Click **Deployments**, open the newest one, click the **⋯** menu and choose **Redeploy**. New settings only work after a redeploy.

## Part 4: Check it works

1. Open your Citebase dashboard and pick a project whose website you have in Bing Webmaster Tools.
2. Open **Connections**. The **Bing Webmaster Tools** card should now say **Not set up** with a **Connect Bing** button.
3. Click **Connect Bing**, sign in and approve.
4. Back in Citebase, click **Choose site**, pick your site and click **Use selected site**.
5. Click **Import 28 days**. The card turns **Connected** and shows the import date.
6. Open the **Search** tab. Below the Google section you now see **Bing search**.

If step 3 ends with "Bing connection cancelled or expired", check that the Redirect URI is exactly the same in Bing and in Vercel, then try again.

## Good to know

- Access is read-only (`webmaster.read`). Citebase cannot change anything in Bing.
- A customer's website must be added and verified in Bing Webmaster Tools first. The quickest way is **Import from Google Search Console** inside Bing Webmaster Tools.
- Bing updates its search numbers about once a week, so the newest days can be empty.
- To switch Bing off again, delete any one of the four settings in Vercel and redeploy.
