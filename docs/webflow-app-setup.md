# Turn on “Sign in with Webflow”

Written 15 December 2026. About 15 minutes. You need to be an **Admin** of a Webflow Workspace and have access to the Citebase project in Vercel.

## What it does for your customers

- They click **Connect Webflow** on the Connections page and approve Citebase in Webflow. They never paste a key or password.
- Citebase only offers the Webflow site whose web address matches the project’s website.
- **Approved page fixes** (new page title and description) are saved into that page’s settings in Webflow. They go live when the customer publishes their site in Webflow, as usual.
- **Approved articles** are created as **drafts** in the blog collection the customer picks. Nothing goes live unless the customer ticks “Yes, make this article live on my website now” and presses **Publish**.
- Every send is saved in the project (Recent sends on the Webflow card, and the fix is marked done in Actions).

Until you finish the steps below, the Webflow card says **Not available** and nothing can be sent. That is on purpose.

## Step 1. Create the app in Webflow

1. Sign in at webflow.com and open your **Workspace** (the one that will own the Citebase app).
2. In the left menu, click **Settings**.
3. Click **Apps & Integrations**, then the **Develop** (App Development) section.
4. Click **Create an App**.
5. Fill in the app details:
   - **Name:** `Citebase`
   - **Description:** `Sends the SEO fixes and articles you approve in Citebase to your Webflow site.`
   - **Icon:** upload the Citebase logo (`site/favicon.svg`, exported as a PNG).
   - **Homepage URL:** your Citebase address, for example `https://citebase.example/`
   - Leave “Restrict app installation to a specific site” **off**.
6. Click **Continue**. Under building blocks, turn on **Data Client** only (not Designer Extension).
7. Click **Add redirect URI** and enter your Citebase address followed by `/api/webflow/`, for example:
   `https://citebase.example/api/webflow/`
   It must start with `https://` and end with `/api/webflow/` exactly.
8. Click **Select scopes** and tick only these five:

   | Scope | Why Citebase needs it |
   |---|---|
   | `sites:read` | Find the Webflow site that matches the project website. |
   | `pages:read` | Find the page an approved fix is for. |
   | `pages:write` | Save the approved page title and description (search and social preview). |
   | `cms:read` | List the blog collections and their fields. |
   | `cms:write` | Create the approved article as a draft, and publish it only when the customer asks. |

   Do **not** tick `sites:write` or anything else. Citebase never publishes the whole site.
9. Click **Create app**. Webflow shows the **Client ID** and **Client Secret**. Keep this tab open.

Note: Webflow locks the scopes once an app is published to its Marketplace. You do not need to publish it to the Marketplace for your customers to connect.

## Step 2. Make the encryption key

Citebase encrypts every customer’s Webflow sign-in before saving it. Make one random key, once:

```bash
openssl rand -base64 32
```

Copy the line it prints (it ends with `=`). Keep it safe. If you ever change it, every customer has to connect Webflow again.

## Step 3. Add four settings in Vercel

1. Open vercel.com, then the Citebase project.
2. Click **Settings**, then **Environment Variables**.
3. Add these four, for the **Production** environment:

   | Name | Value |
   |---|---|
   | `CITEBASE_WEBFLOW_CLIENT_ID` | the Client ID from Step 1 |
   | `CITEBASE_WEBFLOW_CLIENT_SECRET` | the Client Secret from Step 1 (mark it **Sensitive**) |
   | `CITEBASE_WEBFLOW_REDIRECT_URI` | the exact redirect URI from Step 1, for example `https://citebase.example/api/webflow/` |
   | `CITEBASE_WEBFLOW_TOKEN_KEY` | the key from Step 2 (mark it **Sensitive**) |

4. Redeploy Citebase (Deployments, then **Redeploy** on the latest one) so the new settings load.

If any of the four is missing or wrong, the card keeps saying **Not available**. Nothing breaks.

## Step 4. Check it works

1. Open a project whose website is a Webflow site you own. Go to **Connections**.
2. The **Webflow** card should say **Not set up** with a **Connect Webflow** button.
3. Click it, choose your site in Webflow, and approve.
4. Back in Citebase, click **Choose site**, pick your site, then **Choose blog collection**.
5. Click **Send to Webflow**. Create a test article, approve it, and send it as a draft. Check it appears as a draft in Webflow’s CMS. Delete it there afterwards.

## Good to know

- Customers can disconnect any time on the Webflow card. To remove the permission on Webflow’s side too, they remove Citebase under their site’s **Apps & Integrations** settings.
- Webflow pages built from a CMS template (for example each blog post page) are not changed by page fixes. Their titles come from the CMS item.
- If a customer’s blog collection has extra required fields (for example an author or a main image), Citebase says which ones and does not send. They can make those fields optional in Webflow or fill them in there.
