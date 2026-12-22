"""Shareable one-page report built from a saved project.

Self-contained HTML (no scripts, no external files). Every value from the project is HTML-escaped. The page is saved
in the user's own store; the link is whatever that store can give (a link that only people holding it can open).
"""
from __future__ import annotations

import asyncio
import hashlib
import html
from typing import Any

import history as hist
import storage as stg

REPORT_KEY_SUFFIX = "report.html"
W, H, PAD = 560, 140, 28

CSS = """
:root{--bg:#fbfaf7;--ink:#1b1b18;--mute:#6b6a63;--line:#e4e1d8;--acc:#1f6f5c;--bad:#b3402a;--card:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--ink:#f1efe8;--mute:#a09e94;--line:#2c2b27;--acc:#58c2a6;--bad:#ef8a73;--card:#1e1e1b}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:32px 16px 64px}h1{font-size:1.7rem;margin:0 0 4px}h2{font-size:1.1rem;margin:32px 0 8px}
.sub{color:var(--mute);margin:0 0 24px}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px}
.big{font-size:2.4rem;font-weight:700;color:var(--acc);line-height:1}table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--mute);font-weight:600;font-size:.85rem}
.up{color:var(--acc)}.down{color:var(--bad)}svg{width:100%;height:auto}small{color:var(--mute)}
"""


def pct(x: Any) -> str:
    return "n/a" if x is None else f"{100 * float(x):.1f}%"


def esc(x: Any) -> str:
    return html.escape("" if x is None else str(x), quote=True)


def spark(points: list[tuple[str, float, float, float]], unit_pct: bool) -> str:
    """Inline SVG line: points are (label, value, low, high). The range is drawn as a soft band."""
    if len(points) < 2:
        return ""
    hi = max(max(p[3] for p in points), 1e-9)
    xs = [PAD + i * (W - 2 * PAD) / (len(points) - 1) for i in range(len(points))]

    def y(v: float) -> float:
        return H - PAD - (v / hi) * (H - 2 * PAD)

    band = " ".join(f"{x:.1f},{y(p[3]):.1f}" for x, p in zip(xs, points)) + " " + \
        " ".join(f"{x:.1f},{y(p[2]):.1f}" for x, p in reversed(list(zip(xs, points))))
    line = " ".join(f"{x:.1f},{y(p[1]):.1f}" for x, p in zip(xs, points))
    dots = "".join(f'<circle cx="{x:.1f}" cy="{y(p[1]):.1f}" r="3.5" fill="var(--acc)"/>' for x, p in zip(xs, points))
    labels = "".join(f'<text x="{x:.1f}" y="{H - 6}" font-size="10" fill="var(--mute)" text-anchor="middle">{esc(str(p[0])[:10])}</text>'
                     for x, p in zip(xs, points))
    top = f"{100 * hi:.0f}%" if unit_pct else f"{hi:.0f}"
    return (f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="Trend chart"><polygon points="{band}" fill="var(--acc)" opacity=".15"/>'
            f'<polyline points="{line}" fill="none" stroke="var(--acc)" stroke-width="2.5"/>{dots}{labels}'
            f'<text x="4" y="14" font-size="10" fill="var(--mute)">{top}</text></svg>')


def verdict_cell(verdict: str) -> str:
    cls = "up" if verdict == "improved" else ("down" if verdict == "worsened" else "")
    return f'<span class="{cls}">{esc(verdict)}</span>'


def table(headers: list[str], rows: list[list[Any]]) -> str:
    """An HTML table with every cell escaped."""
    head = "".join(f"<th>{esc(h)}</th>" for h in headers)
    body = "".join("<tr>" + "".join(f"<td>{esc(c)}</td>" for c in row) + "</tr>" for row in rows)
    return f"<table><tr>{head}</tr>{body}</table>"


def extra_sections(extras: dict) -> list[str]:
    """Sections for what the project knows beyond the headline: where AI cites rivals, each question's result,
    which AI bots read the site, visits AI sent, and search positions."""
    parts: list[str] = []
    gap = extras.get("citation_gap") or {}
    if gap.get("sites"):
        parts.append("<h2>Sites AI cites for rivals, not for you</h2>" + table(
            ["Site", "Answers for rivals without you", "Rivals named"],
            [[s["site"], s["answers_for_rivals_without_you"], ", ".join(s["rivals_named"])] for s in gap["sites"][:10]])
            + f"<p><small>{esc(gap.get('note'))}</small></p>")
    proof = extras.get("proof") or {}
    if proof.get("questions"):
        rows = [[q["question"], q["type"], f"{q['recommended']} of {q['answers']}"] for q in proof["questions"][:60]]
        links = "".join(f'<li><a href="{esc(s["open"])}" rel="noopener">{esc(s["dataset_id"])}</a></li>'
                        for s in proof.get("raw_answers") or [])
        parts.append(f"<h2>Each question, round {esc(proof.get('round'))}</h2>"
                     + table(["Question", "Kind", "Recommended"], rows)
                     + f"<p><small>{esc(proof.get('how_to_check'))}</small></p>" + (f"<ul>{links}</ul>" if links else ""))
    bots = extras.get("ai_bot_visits") or {}
    if bots.get("bots"):
        parts.append(f"<h2>AI bots that read the site</h2><p><small>From the site's own log, "
                     f"{esc((bots.get('period') or {}).get('from'))} to {esc((bots.get('period') or {}).get('to'))}.</small></p>"
                     + table(["Bot", "Run by", "What it does", "Requests", "Refused"],
                             [[b["bot"], b["owner"], "answers questions" if b["kind"] == "answer" else "collects training text",
                               b["requests"], b["blocked"]] for b in bots["bots"][:12]])
                     + "".join(f"<p><small>{esc(f)}</small></p>" for f in (bots.get("findings") or [])[:4]))
    traffic = extras.get("ai_traffic") or {}
    if traffic.get("rows_read"):
        parts.append(f'<h2>Visits from AI assistants</h2><div class="card"><div class="big">{esc(traffic.get("ai_visits"))}</div>'
                     f'<p>visits out of {esc(traffic.get("all_visits"))} in the export read on {esc(traffic.get("date"))}. '
                     "This is a floor: answers read without a click are not counted.</p></div>"
                     + (table(["Month", "Visits from AI", "All visits"],
                              [[m["month"], m["ai_visits"], m["all_visits"]] for m in traffic["by_month"][-12:]])
                        if traffic.get("by_month") else ""))
    ranks = extras.get("ranks") or {}
    if ranks.get("positions"):
        def before(p: dict) -> Any:
            if not p["checked_before"]:
                return "new"
            return p["before"] if p["before"] is not None else "not found"
        parts.append(f"<h2>Search positions</h2><p><small>Saved {esc(ranks.get('saved_on'))}.</small></p>" + table(
            ["Keyword", "Where", "Now", "Before"],
            [[p["keyword"], p["engine"], p["now"] if p["now"] is not None else "not found", before(p)]
             for p in ranks["positions"][:30]]))
    return parts


def render_html(project: str, data: dict, snaps: list[dict], measure: dict | None, steps: list[dict] | None,
                extras: dict | None = None) -> str:
    brand = data["meta"].get("brand", {})
    name = brand.get("name") or project
    parts = [f"<main><h1>{esc(name)}: AI visibility report</h1>",
             f'<p class="sub">Project {esc(project)}. Updated {esc(data["meta"].get("updated", ""))}. '
             f'{len(data["panel"])} test questions. Made with Citebase.</p>']
    if snaps:
        last = snaps[-1]
        parts.append(f'<div class="card"><div class="big">{pct(last["recommendation_share"])}</div>'
                     f'<p>of the time, AI assistants recommended {esc(name)} in the latest round '
                     f'({esc(last["snapshot"])}). Likely range {pct(last["rs_low"])} to {pct(last["rs_high"])}.</p>'
                     f'{spark([(s["snapshot"], s["recommendation_share"], s["rs_low"], s["rs_high"]) for s in snaps], True)}</div>')
        parts.append("<h2>Every round</h2><table><tr><th>Round</th><th>Saved</th><th>Recommended</th><th>Named</th><th>Linked</th></tr>" +
                     "".join(f'<tr><td>{esc(s["snapshot"])}</td><td>{esc(s["saved_on"])}</td><td>{pct(s["recommendation_share"])}</td>'
                             f'<td>{pct(s["mentioned_rate"])}</td><td>{pct(s["cited_rate"])}</td></tr>' for s in snaps) + "</table>")
    if measure:
        rows = [(k, v) for k, v in measure.get("change", {}).items() if v]
        if rows:
            parts.append("<h2>Change since the start</h2><table><tr><th>Engine</th><th>Change</th><th>Verdict</th></tr>" +
                         "".join(f'<tr><td>{esc(k)}</td><td>{pct(v.get("delta"))}</td><td>{verdict_cell(v.get("verdict", ""))}</td></tr>'
                                 for k, v in rows) + "</table>")
        exps = measure.get("experiments") or []
        if exps:
            parts.append("<h2>What you changed, and did it work?</h2><table><tr><th>Change</th><th>Verdict</th></tr>" +
                         "".join(f'<tr><td>{esc(e.get("action"))}</td><td>{esc((e.get("result") or {}).get("verdict", "too early"))}</td></tr>'
                                 for e in exps) + "</table>")
        if measure.get("warnings"):
            parts.append("<h2>Be careful with</h2><ul>" + "".join(f"<li>{esc(w)}</li>" for w in measure["warnings"]) + "</ul>")
    audits = data["audits"]
    if audits:
        pts = [(a["date"], float(a.get("health_score") or 0), float(a.get("health_score") or 0), float(a.get("health_score") or 0))
               for a in audits]
        read = audits[-1].get("pages_checked")
        extent = f", from {read} page{'' if read == 1 else 's'}" if isinstance(read, int) else ""
        parts.append(f'<h2>Website health</h2><div class="card"><div class="big">{esc(audits[-1].get("health_score"))}/100</div>'
                     f'<p>Latest check on {esc(audits[-1]["date"])}{extent}.</p>{spark(pts, False)}</div>')
        probs = audits[-1].get("problems") or []
        if probs:
            parts.append("<h2>Top problems to fix</h2><table><tr><th>Problem</th><th>Detail</th></tr>" +
                         "".join(f'<tr><td>{esc(p.get("check"))}</td><td>{esc(p.get("detail"))}</td></tr>' for p in probs[:8]) + "</table>")
    parts += extra_sections(extras or {})
    if steps:
        parts.append("<h2>What to do next</h2><table><tr><th>Step</th><th>Who</th><th>Time</th></tr>" +
                     "".join(f'<tr><td><b>{esc(s["step"])}</b><br><small>{esc(s["why"])}</small></td><td>{esc(s["who"])}</td>'
                             f'<td>{esc(s["effort"])}</td></tr>' for s in steps) + "</table>")
    if not snaps and not audits and not any((extras or {}).values()):
        parts.append("<p>Nothing saved yet.</p>")
    parts.append("</main>")
    return (f'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<meta name="robots" content="noindex"><title>{esc(name)}: AI visibility report</title><style>{CSS}</style></head><body>' +
            "".join(parts) + "</body></html>")


def render_prospect(name: str, snap: dict, dates: str, answers: int) -> str:
    title = f"How AI sees {name}"
    engines = [[hist.cl.engine_name(engine), metrics["prompts"], pct(metrics["recommendation_share"])]
               for engine, metrics in snap["by_engine"].items()]
    share = pct(snap["recommendation_share"])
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
        f'<p>Likely range {pct(snap["rs_low"])} to {pct(snap["rs_high"])}.</p>{small_sample}</div>'
        '<h2>Results by AI assistant</h2>' + table(["Assistant", "Questions answered", "Recommendation share"], engines)
        + '<h2>What to do next</h2><p>Start with the buying questions where your brand rarely appears. '
        'Make the relevant product facts easy to find on your site, then recheck the same questions.</p>'
        '<p><small>This audit reflects the questions and assistants tested on these dates. '
        'AI answers vary. Recommendation share averages the recommendation rates across the buying questions.</small></p>'
        '</main></body></html>'
    )


async def make_prospect_report(data: dict) -> dict:
    snaps = await asyncio.to_thread(hist.snapshot_trend, data)
    current = next((s for s in reversed(snaps) if not s["older_metric"]), None)
    if not current:
        raise ValueError("Save a round with buying-question answers before creating a prospect audit.")
    name = (data["meta"].get("brand") or {}).get("name")
    if not name:
        raise ValueError("Save the brand's public name before creating a prospect audit.")
    buying = {q["prompt_id"] for q in data["panel"] if q["type"] in hist.cl.DISCOVERY_TYPES}
    rows = [r for r in data["runs"] if r["snapshot"] == current["snapshot"] and r["prompt_id"] in buying]
    first, last = hist.cl.round_dates(rows, current["snapshot"])
    dates = f"{first} to {last}" if first and last and first != last else str(first or last or current["saved_on"])
    page = render_prospect(name, current, dates, len(rows))
    digest = hashlib.sha256((data["slug"] + "\n" + page).encode()).hexdigest()[:24]
    key = f"prospect-{digest}.html"
    be = await stg.get_backend()
    store = await be.prospect_store()
    await store.set(key, page, content_type="text/html; charset=utf-8")
    url = await store.public_url(key)
    note = ("Anyone with the link can open the audit. " if url else "The audit was saved without a share link. ")
    note += f"To stop sharing, delete the '{key}' record from '{stg.PROSPECT_STORE}' in your Apify account."
    return {"project": data["slug"], "share_url": url, "stored_key": key, "bytes": len(page.encode()),
            "snapshots": 1, "site_checks": 0, "note": note}


async def make_report(project: str, prospect: bool = False) -> dict:
    import tools  # local import keeps module load order simple

    data = await hist.load_project(project)
    if prospect:
        return await make_prospect_report(data)
    snaps = await asyncio.to_thread(hist.snapshot_trend, data)
    measure, skipped = None, None
    if snaps and data["runs"]:
        try:
            measure = await asyncio.to_thread(hist.measure_loaded, data)
        except ValueError as err:
            skipped = str(err)  # still make the report, and tell the user why a section is missing
    audit = data["audits"][-1] if data["audits"] else None
    steps = tools.next_steps(audit, measure, 5)["steps"] if (audit or measure) else None
    import insights  # local import, like tools above
    saved = await hist.latest_signals(data["slug"])
    latest = snaps[-1]["snapshot"] if snaps else None
    extras = {"citation_gap": insights.citation_gap(data["runs"], data["panel"], data["meta"].get("brand"), latest),
              "proof": insights.proof(data["runs"], data["panel"], latest, (data["meta"].get("imports") or {}).get(latest or "")),
              "ai_bot_visits": saved["bots"][-1] if saved["bots"] else None,
              "ai_traffic": saved["traffic"][-1] if saved["traffic"] else None,
              "ranks": hist.ranks_view(saved["ranks"])}
    page = render_html(data["slug"], data, snaps, measure, steps, extras)
    be = await stg.get_backend()
    key = stg.key(data["slug"], REPORT_KEY_SUFFIX)
    await be.set(key, page, content_type="text/html; charset=utf-8")
    url = await be.public_url(key)
    how_to_stop = f"To stop sharing, delete the '{key}' record in your Apify key-value store 'citebase-projects'."
    note = ("The link works for anyone who has it (it is not listed anywhere). " if url else
            "No share link could be made, but the report is saved in your Apify key-value store 'citebase-projects' "
            "and you can open it there. ") + how_to_stop
    if skipped:
        note += f" The measuring section was left out: {skipped}"
    return {"project": data["slug"], "share_url": url, "stored_key": key, "bytes": len(page),
            "snapshots": len(snaps), "site_checks": len(data["audits"]), "note": note}
