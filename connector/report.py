"""Shareable one-page report built from a saved project.

Self-contained HTML (no scripts, no external files). Every value from the project goes through `esc`: email addresses and
phone numbers are hidden and the rest is HTML-escaped, so the preview and the public page are the same text. The page holds only
the parts the person chose (see sharing.py). It is saved in the user's own store; the link is whatever that store can
give (a link that only people holding it can open).
"""
from __future__ import annotations

import asyncio
import html
from typing import Any

import history as hist
import private_details
import sharing
import storage as stg

W, H, PAD = 560, 140, 28
HOW_TO_STOP = ("To stop sharing, open Reports in the Citebase dashboard, or use project_work share_get to find the link and "
               "share_stop to take it down.")

CSS = """
:root{--bg:#fbfaf7;--ink:#1b1b18;--mute:#6b6a63;--line:#e4e1d8;--acc:#1f6f5c;--bad:#b3402a;--card:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--ink:#f1efe8;--mute:#a09e94;--line:#2c2b27;--acc:#58c2a6;--bad:#ef8a73;--card:#1e1e1b}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:32px 16px 64px}h1{font-size:1.7rem;margin:0 0 4px}h2{font-size:1.1rem;margin:32px 0 8px}
.sub{color:var(--mute);margin:0 0 24px}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px}
.big{font-size:2.4rem;font-weight:700;color:var(--acc);line-height:1}table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--mute);font-weight:600;font-size:.85rem}
section{overflow-x:auto}td{overflow-wrap:break-word}@media (max-width:480px){table{font-size:.85rem}th{font-size:.75rem}th,td{padding:8px 4px}}
.up{color:var(--acc)}.down{color:var(--bad)}svg{width:100%;height:auto}small{color:var(--mute)}
"""


def pct(x: Any) -> str:
    return "n/a" if x is None else f"{100 * float(x):.1f}%"


def esc(x: Any) -> str:
    """Text for a public page: safe to put in HTML, and without email addresses or phone numbers."""
    if isinstance(x, str):
        x = private_details.hide(x)
    return html.escape("" if x is None else str(x), quote=True)


def spark(points: list[tuple[str, float, float, float]], unit_pct: bool, breaks: tuple[int, ...] = ()) -> str:
    """Inline SVG line: points are (label, value, low, high). The range is drawn as a soft band. The line starts anew at
    each index in `breaks`."""
    if len(points) < 2:
        return ""
    hi = max(max(p[3] for p in points), 1e-9)
    xs = [PAD + i * (W - 2 * PAD) / (len(points) - 1) for i in range(len(points))]

    def y(v: float) -> float:
        return H - PAD - (v / hi) * (H - 2 * PAD)

    placed, edges = list(zip(xs, points)), [0, *breaks, len(points)]
    parts = [placed[a:b] for a, b in zip(edges, edges[1:])]
    band = "".join('<polygon points="' + " ".join([*(f"{x:.1f},{y(p[3]):.1f}" for x, p in part),
                                                   *(f"{x:.1f},{y(p[2]):.1f}" for x, p in reversed(part))])
                   + '" fill="var(--acc)" opacity=".15"/>' for part in parts)
    line = "".join('<polyline points="' + " ".join(f"{x:.1f},{y(p[1]):.1f}" for x, p in part)
                   + '" fill="none" stroke="var(--acc)" stroke-width="2.5"/>' for part in parts)
    dots = "".join(f'<circle cx="{x:.1f}" cy="{y(p[1]):.1f}" r="3.5" fill="var(--acc)"/>' for x, p in zip(xs, points))
    labels = "".join(f'<text x="{x:.1f}" y="{H - 6}" font-size="10" fill="var(--mute)" text-anchor="middle">{esc(private_details.hide(str(p[0]))[:10])}</text>'
                     for x, p in zip(xs, points))
    top = f"{100 * hi:.0f}%" if unit_pct else f"{hi:.0f}"
    return (f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="Trend chart">{band}{line}{dots}{labels}'
            f'<text x="4" y="14" font-size="10" fill="var(--mute)">{top}</text></svg>')


def verdict_cell(verdict: str) -> str:
    cls = "up" if verdict == "improved" else ("down" if verdict == "worsened" else "")
    return f'<span class="{cls}">{esc(verdict)}</span>'


def table(headers: list[str], rows: list[list[Any]]) -> str:
    """An HTML table with every cell escaped."""
    head = "".join(f"<th>{esc(h)}</th>" for h in headers)
    body = "".join("<tr>" + "".join(f"<td>{esc(c)}</td>" for c in row) + "</tr>" for row in rows)
    return f"<table><tr>{head}</tr>{body}</table>"


def rivals_part(gap: dict) -> str:
    if not gap.get("sites"):
        return ""
    return "<h2>Sites AI cites for rivals, not for you</h2>" + table(
        ["Site", "Answers for rivals without you", "Rivals named"],
        [[s["site"], s["answers_for_rivals_without_you"], ", ".join(s["rivals_named"])] for s in gap["sites"][:10]]
    ) + f"<p><small>{esc(gap.get('note'))}</small></p>"


def questions_part(proof: dict) -> str:
    """The raw answers stay out: they open only in the owner's Apify account, so a public page has no use for them."""
    if not proof.get("questions"):
        return ""
    def said(q: dict) -> str:
        counted = q["answers"] - (q.get("unjudged") or 0)
        return f"{q['recommended']} of {counted}" if counted or not q["answers"] else "Not judged"

    rows = [[q["question"], q["type"], said(q)] for q in proof["questions"][:60]]
    return (f"<h2>Each question, round {esc(proof.get('round'))}</h2>"
            + table(["Question", "Kind", "Recommended"], rows))


def visits_part(bots: dict, traffic: dict) -> str:
    out = ""
    if bots.get("bots"):
        period = bots.get("period") or {}
        out += (f"<h2>AI bots that read the site</h2><p><small>From the site's own log, "
                f"{esc(period.get('from'))} to {esc(period.get('to'))}.</small></p>"
                + table(["Bot", "Run by", "What it does", "Requests", "Refused"],
                        [[b["bot"], b["owner"], "answers questions" if b["kind"] == "answer" else "collects training text",
                          b["requests"], b["blocked"]] for b in bots["bots"][:12]])
                + "".join(f"<p><small>{esc(f)}</small></p>" for f in (bots.get("findings") or [])[:4]))
    if traffic.get("rows_read"):
        out += (f'<h2>Visits from AI assistants</h2><div class="card"><div class="big">{esc(traffic.get("ai_visits"))}</div>'
                f'<p>visits out of {esc(traffic.get("all_visits"))} in the export read on {esc(traffic.get("date"))}. '
                "This is a floor: answers read without a click are not counted.</p></div>"
                + (table(["Month", "Visits from AI", "All visits"],
                         [[m["month"], m["ai_visits"], m["all_visits"]] for m in traffic["by_month"][-12:]])
                   if traffic.get("by_month") else ""))
    return out


def positions_part(ranks: dict) -> str:
    if not ranks.get("positions"):
        return ""

    def before(p: dict) -> Any:
        if not p["checked_before"]:
            return "new"
        return p["before"] if p["before"] is not None else "not found"

    return f"<h2>Search positions</h2><p><small>Saved {esc(ranks.get('saved_on'))}.</small></p>" + table(
        ["Keyword", "Where", "Now", "Before"],
        [[p["keyword"], p["engine"], p["now"] if p["now"] is not None else "not found", before(p)]
         for p in ranks["positions"][:30]])


def judged(snap: dict) -> bool:
    """False when every answer of a round is in a language Citebase cannot judge: then there is no share, not 0%."""
    return snap.get("judged") != 0


def share_cell(snap: dict) -> str:
    return pct(snap["recommendation_share"]) if judged(snap) else "Not judged"


def ai_part(name: str, snaps: list[dict], measure: dict | None, private_warnings: list[str]) -> str:
    out = ""
    if snaps:
        last = snaps[-1]
        says = (f'of the time, AI assistants recommended {esc(name)} in the latest round '
                f'({esc(last["snapshot"])}). Likely range {pct(last["rs_low"])} to {pct(last["rs_high"])}.'
                if judged(last) else f'The latest round ({esc(last["snapshot"])}) is in a language Citebase cannot judge yet.')
        left_out = last.get("unjudged") if judged(last) else 0
        if left_out:
            says += f' {left_out} answer{"" if left_out == 1 else "s"} in a language Citebase cannot judge yet left out.'
        measured = [s for s in snaps if judged(s)]
        breaks = tuple(i for i in range(1, len(measured)) if not hist.like_for_like.counted_alike(measured[i - 1], measured[i]))
        out += (f'<div class="card"><div class="big">{share_cell(last)}</div><p>{says}</p>'
                f'{spark([(s["snapshot"], s["recommendation_share"], s["rs_low"], s["rs_high"]) for s in measured], True, breaks)}</div>')
        out += "<h2>Every round</h2>" + table(
            ["Round", "Saved", "Recommended", "Named", "Linked"],
            [[s["snapshot"], s["saved_on"], share_cell(s), pct(s["mentioned_rate"]), pct(s["cited_rate"])]
             for s in snaps])
        if breaks:
            out += ("<p><small>The line starts anew where the answers were read another way: in full, or only at their start. "
                    "Full answers show more recommendations, so do not compare those rounds.</small></p>")
    rows = [(k, v) for k, v in (measure or {}).get("change", {}).items() if v]
    if rows:
        out += "<h2>Change since the start</h2><table><tr><th>Engine</th><th>Change</th><th>Verdict</th></tr>" + "".join(
            f'<tr><td>{esc(k)}</td><td>{pct(v.get("delta"))}</td><td>{verdict_cell(v.get("verdict", ""))}</td></tr>'
            for k, v in rows) + "</table>"
    careful = [w for w in (measure or {}).get("warnings") or [] if w not in private_warnings]
    if careful and out:
        out += "<h2>Be careful with</h2><ul>" + "".join(f"<li>{esc(w)}</li>" for w in careful) + "</ul>"
    return out


def changes_part(measure: dict | None) -> str:
    exps = (measure or {}).get("experiments") or []
    return "<h2>What you changed, and did it work?</h2>" + table(
        ["Change", "Verdict"], [[e.get("action"), (e.get("result") or {}).get("verdict", "too early")] for e in exps]) if exps else ""


def site_part(audits: list[dict]) -> str:
    if not audits:
        return ""
    last = audits[-1]
    audits = [a for a in audits if hist.same_scale(a, last)]  # one line never joins scores that were counted in two ways
    scores = [float(a.get("health_score") or 0) for a in audits]
    read = last.get("pages_checked")
    extent = f", from {read} page{'' if read == 1 else 's'}" if isinstance(read, int) else ""
    chart = spark([(a["date"], s, s, s) for a, s in zip(audits, scores)], False)
    out = (f'<h2>Website health</h2><div class="card"><div class="big">{esc(last.get("health_score"))}/100</div>'
           f'<p>Latest check on {esc(last["date"])}{extent}.</p>{chart}</div>')
    probs = last.get("problems") or []
    return out + ("<h2>Top problems to fix</h2>" + table(["Problem", "Detail"], [[p.get("check"), p.get("detail")] for p in probs[:8]])
                  if probs else "")


def steps_part(steps: list[dict] | None) -> str:
    if not steps:
        return ""
    return "<h2>What to do next</h2><table><tr><th>Step</th><th>Who</th><th>Time</th></tr>" + "".join(
        f'<tr><td><b>{esc(s["step"])}</b><br><small>{esc(s["why"])}</small></td><td>{esc(s["who"])}</td>'
        f'<td>{esc(s["effort"])}</td></tr>' for s in steps) + "</table>"


# The order on the page: results first, then what was done, then the detail behind it.
PAGE_ORDER = ("ai", "changes", "site", "rivals", "questions", "visits", "positions", "steps")


def draw(ready: dict, show: tuple[str, ...], mark: str = "") -> str:
    """The page with only the chosen parts. A part that was not chosen is never in the page, not merely hidden."""
    name = ready["name"]
    chosen = [f'<section data-part="{key}">{ready["parts"][key]}</section>' for key in PAGE_ORDER
              if key in show and ready["parts"].get(key)]
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<meta name="robots" content="noindex, nofollow">'
        '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;">'
        f'{mark}<title>{esc(name)}: AI visibility report</title><style>{CSS}</style></head><body>'
        f'<main><h1>{esc(name)}: AI visibility report</h1><p class="sub">Updated {esc(ready["updated"])}. Made with Citebase.</p>'
        + ("".join(chosen) or "<p>Nothing saved yet.</p>") + "</main></body></html>")


def render_prospect(name: str, snap: dict, dates: str, answers: int) -> str:
    title = f"How AI sees {name}"
    engines = [[hist.cl.engine_name(engine), metrics["prompts"], share_cell(metrics)]
               for engine, metrics in snap["by_engine"].items()]
    share = share_cell(snap)
    small_sample = ('<p><strong>Early snapshot.</strong> This check used a small question set.</p>'
                    if snap["prompts"] < hist.cl.MIN_PROMPTS else '')
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<meta name="robots" content="noindex, nofollow">'
        '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;">'
        f'<title>{esc(title)}</title><style>{CSS}</style></head><body><main><h1>{esc(title)}</h1>'
        f'<p class="sub">AI visibility audit · Checked {esc(dates)}</p>'
        f'<div class="card"><div class="big">{share}</div>'
        f'<p>Recommendation share across {snap["prompts"]} buying questions and {answers} AI answers.</p>'
        + (f'<p>Likely range {pct(snap["rs_low"])} to {pct(snap["rs_high"])}.</p>' if judged(snap)
           else '<p>These answers are in a language Citebase cannot judge yet.</p>') + f'{small_sample}</div>'
        '<h2>Results by AI assistant</h2>' + table(["Assistant", "Questions answered", "Recommendation share"], engines)
        + '<h2>What to do next</h2><p>Start with the buying questions where your brand rarely appears. '
        'Make the relevant product facts easy to find on your site, then recheck the same questions.</p>'
        '<p><small>This audit reflects the questions and assistants tested on these dates. '
        'AI answers vary. Recommendation share averages the recommendation rates across the buying questions.</small></p>'
        '</main></body></html>'
    )


async def prospect_page(data: dict) -> str:
    """The page for a prospect, exactly as it would be public."""
    snaps = await asyncio.to_thread(hist.snapshot_trend, data)
    current = next((s for s in reversed(snaps) if not s["older_metric"]), None)
    if not current:
        raise ValueError("Save a round with buying-question answers before creating a prospect audit.")
    name = (data["meta"].get("brand") or {}).get("name")
    if not name:
        raise ValueError("Save the brand's public name before creating a prospect audit.")
    runs, questions = hist.asked(data)
    buying = {q["prompt_id"] for q in questions if q["type"] in hist.cl.DISCOVERY_TYPES}
    rows = [r for r in runs if r["snapshot"] == current["snapshot"] and r["prompt_id"] in buying]
    first, last = hist.cl.round_dates(rows, current["snapshot"])
    dates = f"{first} to {last}" if first and last and first != last else str(first or last or current["saved_on"])
    return render_prospect(name, current, dates, len(rows))


async def make_prospect_report(data: dict) -> dict:
    page = await prospect_page(data)
    be = await stg.get_backend()
    store = await be.prospect_store()
    live = await sharing.same_prospect(store, data["slug"], page)
    if live:
        key, page = live
    else:
        page = sharing.with_id(page)
        key = f"prospect-{sharing.fingerprint(data['slug'], page)}.html"
        await store.set(key, page, content_type="text/html; charset=utf-8")
    url = await store.public_url(key)
    note = ("Anyone with the link can open the audit. " if url else "The audit was saved without a share link. ")
    note += HOW_TO_STOP
    return {"project": data["slug"], "share_url": url, "stored_key": key, "bytes": len(page.encode()), "shows": ["ai"],
            "snapshots": 1, "site_checks": 0, "note": note}


async def prepare(project: str) -> dict:
    """Everything a page could show, drawn part by part from one read of the project."""
    import insights  # local imports keep module load order simple
    import tools

    data = await hist.load_project(project)
    snaps = await asyncio.to_thread(hist.snapshot_trend, data)
    measure, skipped = None, None
    if snaps:
        try:
            measure = await asyncio.to_thread(hist.measure_loaded, data)
        except ValueError as err:
            skipped = str(err)  # still make the report, and tell the user why a section is missing
    brand = data["meta"].get("brand") or {}
    audit = data["audits"][-1] if data["audits"] else None
    steps = tools.next_steps(audit, measure, 5)["steps"] if (audit or measure) else None
    saved = await hist.latest_signals(data["slug"])
    latest = snaps[-1]["snapshot"] if snaps else None
    # Warnings about the wording of the questions are advice for the owner, never for the reader of a public page.
    private = hist.cl.panel_warnings(data["panel"], brand)
    name = brand.get("name") or "Your brand"
    parts = {
        "ai": ai_part(name, snaps, measure, private),
        "changes": changes_part(measure),
        "site": site_part(data["audits"]),
        "rivals": rivals_part(insights.citation_gap(data["runs"], data["panel"], data["meta"].get("brand"), latest) or {}),
        "questions": questions_part(insights.proof(data["runs"], data["panel"], latest, None) or {}),
        "visits": visits_part(saved["bots"][-1] if saved["bots"] else {}, saved["traffic"][-1] if saved["traffic"] else {}),
        "positions": positions_part(hist.ranks_view(saved["ranks"]) or {}),
        "steps": steps_part(steps),
    }
    return {"slug": data["slug"], "name": name, "updated": data["meta"].get("updated", ""), "parts": parts,
            "snapshots": len(snaps), "site_checks": len(data["audits"]), "skipped": skipped}


async def make_report(project: str, prospect: bool = False, show: list[str] | None = None) -> dict:
    if show is not None:
        sharing.choice(show)  # refuse a wrong choice before any reading
    if prospect:
        return await make_prospect_report(await hist.load_project(project))
    ready = await prepare(project)
    be = await stg.get_backend()
    made = await sharing.publish(be, ready["slug"], lambda shows, mark: draw(ready, shows, mark), show)
    url = await be.public_url(made["key"])
    shows = ", ".join(sharing.PARTS[key] for key in made["show"])
    note = f"The page shows: {shows}. " + (
        "The link works for anyone who has it (it is not listed anywhere). " if url else
        "No share link could be made, but the report is saved in your Apify key-value store 'citebase-projects' "
        "and you can open it there. ") + HOW_TO_STOP
    if ready["skipped"]:
        note += f" The measuring section was left out: {ready['skipped']}"
    return {"project": ready["slug"], "share_url": url, "stored_key": made["key"], "bytes": made["bytes"],
            "shows": list(made["show"]), "snapshots": ready["snapshots"], "site_checks": ready["site_checks"], "note": note}


async def refresh(project: str) -> str | None:
    """After an automatic check: update pages the person already shares. Returns the live link, or None."""
    slug = stg.clean_slug(project)
    be = await stg.get_backend()
    if not await be.keys(sharing.prefix(slug)):
        return None
    ready = await prepare(slug)
    key = await sharing.refresh(be, slug, lambda shows, mark: draw(ready, shows, mark))
    return await be.public_url(key) if key else None
