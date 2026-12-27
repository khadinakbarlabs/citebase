# Counting errors

The site log lasts about a day. To see 90 days, the website can keep a count of the errors people saw.

**What is kept:** the day, the kind of error and the page name, from fixed lists. No name, address, project, IP or text.

**Without any setup** every error is one line in the Vercel log (`citebase problem: ...`), and so is every refused sign-in
(`citebase sign-in: refused, asked by <host>`).

**To keep 90 days:**

1. In the Vercel project open Storage, create a Blob store, choose **private** access, and connect it to the project
   (production). Vercel adds `BLOB_READ_WRITE_TOKEN` by itself.
2. Deploy again, so the website sees it.
3. To read the count: copy the same key from Storage and run
   `BLOB_READ_WRITE_TOKEN=... python3 scripts/error_counts.py --days 7`.

Days older than 90 are removed by the website itself and by the script. Each error is one write to the store. There are at
most 20 a minute for each running copy of the function.

Code: `site/app/report-problem.js`, `site/api/problem.js`, `site/api/_lib/problem-count.js`.
