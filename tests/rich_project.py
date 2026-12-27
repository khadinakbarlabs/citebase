"""A made-up project that uses every part of Citebase, for the tests that delete it and load it back from its file.

What a person can do is done through the real operations. What an app, a paid check or a schedule leaves behind is written
in the form the engine writes it.
"""
import datetime as dt
import json

import storage
import test_first_day as day
import work_actions

TODAY = dt.date.today()
SITE = "https://shop.example"
ANSWER = "Shop Co is good. Rival is cheaper — «ça va»."
PITCH = ("Hi Sam, your list of plant shops is one of the pages people read before they buy. It names six shops but not Shop Co, "
         "which delivers large plants the next day. If you think it earns a spot, here is a line you can use. If this isn't "
         "relevant, just tell me and I won't write again.\n\nAli Example\nShop Co")

NED = ("Hello Ned, I read your notes on dark rooms and plants. We measured which twelve plants live longest without sun and kept every "
       "number. May I send you the table for your next post? If it is not for you, just say so and I will not write again.\n\nAli Example\nShop Co")


def ago(days):
    return (TODAY - dt.timedelta(days=days)).isoformat()


def answers(label, days):
    return [{"prompt_id": f"q{n}", "platform": engine, "snapshot": label, "repeat": 1, "mentioned": 1, "cited": n % 2,
             "recommended": int(engine == "chatgpt"), "competitors": "Rival", "cited_domains": "list.example", "sentiment": "positive",
             "date": ago(days), "answered_at": f"{ago(days)}T08:0{n}:00Z", "answer_text": f"{ANSWER} {label} {engine} {n}",
             "cited_urls": ["https://list.example/a", SITE + "/plants"]} for n in (1, 2, 3) for engine in ("chatgpt", "perplexity")]


APPS = {
    "google.gsc." + ago(3): {"service": "gsc", "source": "Google Search Console", "website": "shop.example", "property": "sc-domain:shop.example",
                             "start_date": ago(31), "end_date": ago(3), "observed_at": ago(2), "rows": [{"term": "plant shop", "clicks": 9, "impressions": 90, "position": 2.1}]},
    "google.gsc-month.9735c5ad0582." + ago(40)[:7]: {"service": "gsc", "website": "shop.example", "rows": [{"term": "plant shop", "clicks": 4, "impressions": 40, "position": 3.1}]},
    "google.ga4." + ago(3): {"service": "ga4", "source": "Google Analytics 4", "website": "shop.example", "property": "owned", "start_date": ago(31),
                             "end_date": ago(3), "observed_at": ago(2), "rows": [{"source": "chatgpt.com", "sessions": 52}, {"source": "google", "sessions": 143}]},
    "google.gbp." + ago(3): {"service": "gbp", "source": "Google Business Profile", "website": "shop.example", "property": "accounts/1/locations/2",
                             "start_date": ago(31), "end_date": ago(3), "observed_at": ago(2), "count": 1, "rows": [], "profile": {"name": "Shop Co"},
                             "totals": {"views": 120, "calls": 4}, "completeness": {"score": 71, "missing": [{"field": "hours", "fix": "Add your opening hours."}]}},
    "bing." + ago(3): {"service": "bing", "source": "Bing Webmaster Tools", "website": "shop.example", "start_date": ago(31), "end_date": ago(3),
                       "observed_at": ago(2), "rows": [{"term": "plant shop", "clicks": 2, "impressions": 20, "position": 4}]},
    "signal.backlinks." + ago(9): {"date": ago(9), "sites": [{"domain": "list.example", "links": 2, "first_seen": ago(9)}], "total": 1},
    "speed": {"pages": {"mobile " + SITE + "/": {"latest": {"url": SITE + "/", "strategy": "mobile", "performance": 41, "seo": 92, "lcp_ms": 4200, "cls": 0.02,
                                                            "fix_first": ["Reduce unused JavaScript"], "date": ago(5)}, "history": [{"date": ago(5), "performance": 41}]}},
              "runs": ["aaaaaaaaaaaaaaaaa"], "updated": ago(5)},
    "indexnow": {"key": "e7a4969f198c79f50fd9c73613e92f39", "host": "shop.example", "created": ago(9) + "T08:00:00+00:00", "check": {},
                 "log": [{"at": ago(8) + "T08:00:00+00:00", "source": "urls", "count": 1, "skipped": 0, "code": 200, "message": "Sent.", "sample": [SITE + "/a"]}]},
}
PLAYS = {"rows": [{"url": "https://list.example.org/links", "play": "resource_page", "type": "resource", "channel": "email", "action": "Suggest your guide.",
                   "detail": "Links page", "run_id": "p" * 17, "observed_at": ago(7)}],
         "contacts": [{"domain": "list.example.org", "email": "desk@list.example.org", "sourceUrl": "https://list.example.org/contact", "kind": "site", "name": ""}],
         "people": [{"domain": "list.example.org", "company": "List", "name": "Jane Doe", "headline": "Editor at List", "role": "Editor", "location": "London",
                     "profileUrl": "https://www.linkedin.com/in/jane-doe-123/", "run_id": "p" * 17, "observed_at": ago(7), "message": "Hi Jane"}],
         "checks": {"desk@list.example.org": {"status": "valid", "observed_at": ago(7)}}, "runs": ["p" * 17],
         "done": [{"actor": "khadinakbar/linkedin-profile-search-scraper", "input": {"compact": True}, "day": ago(7)}], "revision": 1}
# Sign-ins, automatic checks and public pages: they never come back.
NOT_IN_THE_FILE = {"p.shop.report.abc.html": "<!doctype html>public", "oauth.google.shop.gsc": {"ciphertext": "sealed-secret"},
                   "wordpress.shop.site": {"ciphertext": "sealed-secret"}}
LEFT_BEHIND = {"p.shop.schedule-plans.0123456789abcdef": {"plan": "old"}, "p.shop.check-job": {"state": "running"}, "p.shop.slack-state": {"on": True}}


async def fill(test, *, big=False):
    """The project 'shop' on the test's practice account. `test.ask` and `test.work` send one request each."""
    save = test.work
    await test.ask("save_results", {**day.NEW, "settings": {**day.NEW["settings"], "frequency": "weekly"}})
    for label, days in (("first", 60), ("second", 30), ("third", 1)):
        rows = answers(label, days)
        if big:
            rows = [{**row, "answer_text": f"{row['answer_text']} {'Long text. ' * 1700}", "repeat": n} for row in rows for n in range(1, 81)]
        await test.ask("save_results", {"project": "shop", "runs": rows})
    review = (await test.ask("get_history", {"project": "shop", "answer_review": {"snapshot": "third"}}))["answer_review"]
    first = review["answers"][0]
    await test.ask("save_results", {"project": "shop", "fact_checks": {"snapshot": "third", "claims": [
        {"answer_id": first["answer_id"], "quote": "Shop Co is good.", "verdict": "false", "source_url": SITE + "/about", "evidence": "We are better than good."}]}})
    await test.ask("save_results", {"project": "shop", "audit": {**day.AUDIT, "health_score": 60}})
    await test.ask("save_results", {"project": "shop", "todo": [{"step": "Rewrite the pricing page", "status": "done"}],
                                    "experiments": [{"action": "Added prices", "date": ago(20)}],
                                    "ranks": [{"keyword": "plant shop", "position": 4, "url": SITE + "/plants"}],
                                    "traffic": [{"month": ago(30)[:7], "source": "chatgpt.com", "visits": 12}, {"month": ago(30)[:7], "source": "google", "visits": 200}],
                                    "gsc_csv": "Top queries,Clicks,Impressions,CTR,Position\nwhich plant shop is best,8,100,8%,3.5\n",
                                    "server_log": '1.1.1.1 - - [20/Dec/2026:10:00:00 +0000] "GET /plants HTTP/1.1" 200 1 "-" "OAI-SearchBot/1.0"\n' * 6})
    await save("business_save", expected_revision=0, source="person", business={
        "summary": "Sells large house plants.", "kind": "", "offers": [{"name": "Monstera", "type": "product", "price": "39", "url": SITE + "/monstera"}],
        "audiences": [{"name": "New home owners"}], "topics": ["Plant care"]})
    await save("brief_save", expected_revision=0, goal="Sell more large plants", confirmed_facts=["We deliver the next day"], key_pages=[SITE + "/plants"])
    state = await save("onboarding_get")
    state = await save("onboarding_save", step="competitors", revision=state["revision"], competitors=["Rival", "Leaf Lane"])
    await save("onboarding_save", step="terms", revision=state["revision"], terms=["plant shop", "large plants"])
    found = (await save("opportunities_list"))["opportunities"]
    if found:
        await save("action_save", expected_revision=0, title=found[0]["title"], finding_id=found[0]["id"], evidence="Seen in the answers")
    for old in (await save("actions_list"))["actions"]:
        if old["status"] == "open":
            await save("action_save", id=old["id"], expected_revision=old["revision"], status="in_progress", owner="Ali", due_date=ago(-5))
    draft = (await save("content_draft_save", type="answer_article", title="Best plant shop", body="Plants need light.\n\nWater them weekly."))
    draft = draft.get("draft") or draft
    await save("doc_link_save", kind="content", id=draft["id"], doc_id="d" * 44, exported_revision=draft["revision"], doc_format=2,
               doc_revision="ALm37BW_x-1", doc_print="a" * 64, replaced_title="Best plant shops", replaced_text="As it was in the doc.")
    await save("research_import", expected_revision=0, source="Sheet", observed_at=ago(4),
               keywords=[{"term": "plant shop", "search_volume": 900, "country": "us", "language": "en"}],
               pages=[{"term": "plant shop", "domain": "list.example.org", "url": "https://list.example.org/best", "position": 2, "country": "us", "language": "en"}])
    people = {}
    for name in ("sam@list.example.org", "ned@blog.example.org", "kim@shut.example.org", "lee@sub.quiet.example.org", "max@later.example.org", "zoe@out.example.org"):
        people[name.split("@")[0]] = (await save("prospect_save", email=name, recipientType="editor", sourceUrl=f"https://{name.split('@')[1]}/best",
                                                 readerFit="Plant lovers", asset="Survey", contactProvenance="Byline"))["prospect"]
    home, private = (test.account.named(name) for name in (day.HOME, day.PRIVATE))
    base = f"p.shop.work.{work_actions.tag(home.id)}."
    versions = {}
    for name, words in (("sam", PITCH), ("ned", NED), ("max", PITCH.replace("Sam", "Max"))):
        pid = people[name]["id"]
        written = (await save("draft_save", prospectId=pid, expected_revision=0, subject="Survey for your list", body=words))["draft"]
        versions[name] = {field: written[field] for field in ("to", "subject", "body", "version")}
        if name != "max":
            await save("draft_approve", prospectId=pid, version=written["version"], expected_revision=written["revision"], confirmed=True)
        private.records[f"{base}prospect.{pid}.citation"] = {"email": people[name]["email"], "sourceUrl": people[name]["sourceUrl"], "kind": "author",
                                                             "name": name.title(), "url": people[name]["sourceUrl"], "term": "plant shop"}
    sent = await save("outreach_claim", prospectId=people["sam"]["id"], confirm=True, **versions["sam"])
    await save("outreach_finish", prospectId=people["sam"]["id"], version=versions["sam"]["version"], claimId=sent["claimId"], messageId="m0")
    await save("prospect_save", id=people["max"]["id"], expected_revision=people["max"]["revision"], outcome="contacted")
    await save("replies_import", provider="gmail", replies=[{"from": "max@later.example.org", "subject": "Re: A plant survey", "receivedDate": ago(0),
                                                             "snippet": "Sounds good, send the data.", "messageId": "m1", "threadId": "t1", "classification": "interested"}])
    await save("prospect_save", id=people["zoe"]["id"], expected_revision=people["zoe"]["revision"], outcome="opted_out")
    await save("dnc_save", entry="kim@shut.example.org", confirmed=True)
    await save("dnc_save", entry="@quiet.example.org", confirmed=True)
    await save("outreach_settings", expected_revision=0, dailyCap=7, followUps=1, ramp=False)
    await save("digest_save", expected_revision=0, enabled=False, muteUnchanged=True, recipients=["ali@example.com"])
    for name, value in {**APPS, **{key.removeprefix("p.shop."): value for key, value in LEFT_BEHIND.items()}}.items():
        home.records["p.shop." + name] = json.loads(json.dumps(value))
    home.records["p.shop.gmail-receipt." + sent["claimId"]] = {"provider": "gmail", "prospectId": people["sam"]["id"], "version": versions["sam"]["version"],
                                                               "claimId": sent["claimId"], "messageId": "m0", "status": "provider_accepted", "sentAt": ago(0) + "T09:00:00.000Z"}
    home.records.update(json.loads(json.dumps(NOT_IN_THE_FILE)))
    with test.account.signed_in():
        async with day.work_auth.legacy_scope("save_results", {"project": "shop", "todo": []}):
            be = await storage.get_backend()
            await (await work_actions.RevisionStore.open(be, await be.private_store(), "job")).set(base + "plays", json.loads(json.dumps(PLAYS)))
    return people, versions


READS = ("project_focus", "business_get", "onboarding_get", "seo_plan", "brief_get", "research_get", "actions_list", "opportunities_list", "changes_list",
         "runs_list", "prospects_list", "offers_list", "sources_list", "outreach_queue", "people_list", "alerts_list", "assistant_tasks",
         "speed_get", "replies_to_check", "indexnow_status", "content_drafts_list", "digest_get", "research_plan")


async def seen(test, slug="shop"):
    """Everything the pages read about a project."""
    async def one(operation, **data):
        return (await test.ask("project_work", {"project": slug, "operation": operation, "data": data}))["result"]
    shown = {operation: await one(operation) for operation in READS}
    for draft in shown["content_drafts_list"]["drafts"]:  # with its Google Doc and its earlier version
        shown["draft " + draft["id"]] = await one("doc_draft_get", kind="content", id=draft["id"])
    shown["project"] = await test.ask("get_history", {"project": slug})
    for label in ("first", "third"):
        shown["answers " + label] = (await test.ask("get_history", {"project": slug, "answer_review": {"snapshot": label}}))["answer_review"]
    shown["list"] = next(p for p in (await test.ask("get_history", {}))["projects"] if p["project"] == slug)
    shown["next"] = await test.ask("next_steps", {"project": slug})
    shown["measured"] = await test.ask("measure_recommendation_share", {"project": slug})
    return shown


async def seen_quietly(test):
    """Every page still opens."""
    for operation in READS:
        await test.work(operation)
