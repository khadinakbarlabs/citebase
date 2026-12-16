# Switch on "Connect Shopify"

This guide is for the Citebase owner. Do it once. After that, every Citebase user can connect their own Shopify store from **Connections**.

Until you finish, the Shopify card shows **Not available**. Nothing breaks.

**What users get:** Citebase sends the SEO fixes they approve (search title and description of a product, collection or page) to their store. It can also add a blog article as a **hidden draft**. The article goes live only after the user approves it in Actions and then clicks **Publish article**.

**What Citebase asks Shopify for (the smallest set that works):**

| Permission | Why |
|---|---|
| `write_products` | Change the search title and description of products and collections. Includes reading them. |
| `write_content` | Change the search title and description of pages, list blogs, add hidden article drafts, publish approved articles. Includes reading them. |

Citebase never asks for orders, customers or payments.

Replace `citebase.example` below with your real Citebase web address.

---

## Part 1: Create the app in Shopify (about 20 minutes)

1. Go to **partners.shopify.com** and sign up for a free Shopify Partner account (or log in).
2. In the Partner Dashboard, click **Apps** in the left menu. Then click **Create app**. (Shopify may open its **Dev Dashboard** for this step. That is fine.)
3. Choose **Create app manually**. Name it **Citebase**. Click **Create**.
4. Open the app's **Configuration** (in the Dev Dashboard it is a **Version**: click **Create a version**).
5. Fill in **URLs**:
   - **App URL:** `https://citebase.example/app/`
   - **Embed app in Shopify admin:** turn this **off**. Citebase opens in its own tab.
   - **Allowed redirection URL(s):** `https://citebase.example/api/shopify/` (keep the slash at the end)
6. Fill in **Access scopes**: type `write_products,write_content` and nothing else.
7. If you see **Use legacy install flow**, leave it **off**.
8. **Privacy webhooks (required by Shopify).** Find **Compliance webhooks** (sometimes called "Mandatory webhooks" or "Privacy compliance"). Put the same address in all three boxes:
   - Customer data request endpoint: `https://citebase.example/api/shopify/`
   - Customer data erasure endpoint: `https://citebase.example/api/shopify/`
   - Shop data erasure endpoint: `https://citebase.example/api/shopify/`

   If Shopify asks for an API version for webhooks, choose **2026-10**.
   Citebase answers these at once. It keeps no shopper or order data, so there is nothing to send or erase.
9. Click **Save** (or **Release** the version).
10. Open **Client credentials** (or **API access**). Copy the **Client ID** and the **Client secret**. Keep the secret private, like a password.

### Pick how stores can install it (distribution)

Click **Distribution** in the app menu.

- **Public distribution** (recommended): any store can connect. Shopify reviews the app first. Until review passes, it still works on **development stores** you create in the Partner Dashboard, so you can test right away.
- **Custom distribution**: only one store (or one Shopify Plus organization) can install it. Use this only if Citebase is for a single client.

Shopify does not let you change this choice later, so pick public unless you are sure.

**Sign-ins that expire:** Shopify requires new apps to use sign-ins that expire and refresh themselves. Citebase already does this. You do not need to set anything.

---

## Part 2: Add four settings in Vercel (about 5 minutes)

1. Make the encryption key. On a Mac, open **Terminal** and paste:

   ```bash
   openssl rand -base64 32
   ```

   Copy the line it prints. This key locks each store's sign-in. Do not change it later, or users must reconnect.

2. Go to **vercel.com**, open the **citebase** project, then **Settings → Environment Variables**.
3. Add these four, each for **Production**:

   | Name | Value |
   |---|---|
   | `CITEBASE_SHOPIFY_CLIENT_ID` | The Client ID from step 10 |
   | `CITEBASE_SHOPIFY_CLIENT_SECRET` | The Client secret from step 10 |
   | `CITEBASE_SHOPIFY_REDIRECT_URI` | `https://citebase.example/api/shopify/` (exactly the same as in Shopify) |
   | `CITEBASE_SHOPIFY_TOKEN_KEY` | The line from Terminal |

4. Go to **Deployments** and click **Redeploy** on the latest one, so the settings take effect.

If any of the four is missing or wrong, the card stays **Not available**. That is on purpose.

---

## Part 3: Test it (about 10 minutes)

1. In the Partner Dashboard, click **Stores → Add store → Development store**. Add one product, one page and one blog.
2. In Citebase, open a project whose website is that store. Go to **Connections**.
3. On the **Shopify** card, type the store's address (for example `my-test-store.myshopify.com`) and click **Connect Shopify**.
4. Shopify shows what Citebase may do. Click **Install**. You come back to Connections and the card says **Connected**.
5. In **Actions**, approve a fix for a product address, for example `https://your-store/products/blue-shirt`, with a new title and description.
6. Back on the Shopify card, click **Send to Shopify**. The fix is listed. Click **Send this fix**, then **Yes, send this fix**. Check the product in Shopify: its search engine listing shows the new text. The action in Actions is now **Done**.
7. Add a blog article with the form under the list. It appears in Shopify as **Hidden** and in Actions as **Publish blog article: …**. Approve that action, then click **Publish article** and confirm.

---

## Good to know

- **Project storage must be Restricted.** Like Google, Citebase saves each store's sign-in (locked with your key) in the user's own private Apify storage. Citebase asks the user to restrict it first if needed.
- **Disconnect** on the card removes the saved sign-in. To remove the app fully, the store owner uninstalls it in Shopify under **Settings → Apps**.
- **What can be updated:** addresses that look like `/products/…`, `/collections/…`, `/collections/…/products/…` and `/pages/…` (also with a language part like `/fr/products/…`). Other approved fixes are counted but must be changed by hand.
- **Help pages:** Shopify's guides are at shopify.dev: "Authorization code grant", "Access tokens" (expiring offline tokens) and "Privacy law compliance".
