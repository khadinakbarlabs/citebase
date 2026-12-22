"""Build the Citebase website, dashboard and same-origin Vercel sign-in function.

  python3 scripts/build_site.py --site https://citebase.example [--out site-build] [--client-id ID]

The dashboard signs the visitor in with Apify (OAuth with PKCE) and reads the projects Citebase saved in the
visitor's own Apify account, by calling Citebase's `/run` endpoint (`get_history`) with the visitor's token.
The sign-in function seals credentials in an HttpOnly cookie using CITEBASE_SESSION_KEY at runtime.
Apify reads oauth-client.json from the site. Pass --client-id for a client registered by hand.
For a loopback static server without Vercel functions, --local-static keeps sign-in in the current tab.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "site"
API = "https://khadinakbar--citebase.apify.actor"
AUTHORIZE = "https://console.apify.com/authorize/oauth"
TOKEN = "https://console-backend.apify.com/oauth/apps/token"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; "
       "connect-src 'self' {api} {token_source}https://api.apify.com; base-uri 'none'; form-action 'none'")
GITHUB_FILES = ("api/github.js", "api/_lib/github-auth.js", "api/_lib/github-changes.js", "api/_lib/github-publish.js")
SHOPIFY_API = ("api/shopify.js", "api/_lib/shopify-auth.js", "api/_lib/shopify-admin.js")
HEADERS = {"trailingSlash": True, "headers": [{"source": "/(.*)", "headers": [
    {"key": "X-Content-Type-Options", "value": "nosniff"}, {"key": "Referrer-Policy", "value": "no-referrer"},
    {"key": "X-Frame-Options", "value": "DENY"},
    {"key": "Permissions-Policy", "value": "camera=(), microphone=(), geolocation=()"}]}]}


BUNDLE_CACHE = {"source": "/app/bundle.(.*)", "headers": [
    {"key": "Cache-Control", "value": "public, max-age=31536000, immutable"}]}
PAGE_SCRIPT = re.compile(r'<script src="(?!config\.js")([a-z0-9-]+\.js)"></script>\n?')
PAGE_SHEET = re.compile(r'<link rel="stylesheet" href="([a-z0-9-]+\.css)">\n?')
SHEET_IMPORT = re.compile(r'@import url\("([a-z0-9-]+\.css)"\);\n?')


def data_tools() -> list[str]:
    """Names of the Actors Citebase itself can run, read from the connector's own code.

    The Activity page uses this to show Citebase's checks and leave out the visitor's unrelated Apify runs.
    """
    names: set[str] = set()
    for source in sorted((ROOT / "connector").glob("*.py")):
        names.update(re.findall(r"khadinakbar/([a-z0-9][a-z0-9-]+)", source.read_text()))
    if "citebase" not in names:
        raise SystemExit("connector/ no longer names khadinakbar/citebase; the Activity filter would hide every run")
    return sorted(names)


def bundle_dashboard(page: str, app_dir: Path) -> tuple[str, dict[str, str]]:
    """Pack the dashboard's own scripts and stylesheets into one file each.

    The page lists about a hundred small files; a browser fetches the scripts one after another, so the dashboard
    stayed blank for a long time on a slow connection. The bundles keep the page's order, carry a content hash in
    their name and are cached for good, so a return visit asks the server for nothing but the page itself.
    Files outside app/ (appearance.css, appearance.js) stay as they are, and so does config.js: it is written per
    site, so leaving it out keeps the bundle the same for every site.
    """
    scripts = PAGE_SCRIPT.findall(page)
    sheets = PAGE_SHEET.findall(page)
    if not scripts or not sheets:
        raise SystemExit("site/app/index.html lists no dashboard scripts or stylesheets to bundle")

    def sheet_text(name: str) -> str:
        text = (app_dir / name).read_text()
        # An @import only works at the top of a stylesheet, so a bundled sheet carries the imported file inline.
        return SHEET_IMPORT.sub(lambda found: "" if found.group(1) in sheets else sheet_text(found.group(1)), text)

    # The leading semicolon keeps one file's top-level "use strict" from switching the whole bundle to strict mode.
    bundles = {
        "js": ";\n" + "\n;\n".join((app_dir / name).read_text() for name in scripts) + "\n",
        "css": "\n".join(sheet_text(name) for name in sheets) + "\n",
    }
    names: dict[str, str] = {}
    for kind, text in bundles.items():
        names[kind] = f"bundle.{hashlib.sha256(text.encode()).hexdigest()[:12]}.{kind}"
        (app_dir / names[kind]).write_text(text)
    first_script, first_sheet = f'<script src="{scripts[0]}"></script>', f'<link rel="stylesheet" href="{sheets[0]}">'
    page = page.replace(first_script, "<!--BUNDLE-JS-->", 1).replace(first_sheet, "<!--BUNDLE-CSS-->", 1)
    page = PAGE_SHEET.sub("", PAGE_SCRIPT.sub("", page))
    page = page.replace("<!--BUNDLE-JS-->", f'<script src="{names["js"]}"></script>')
    page = page.replace("<!--BUNDLE-CSS-->", f'<link rel="stylesheet" href="{names["css"]}">')
    return page, names


def build(site: str, out: Path, client_id: str | None = None, api: str = API, *, history_only: bool = False,
          local_static: bool = False) -> list[str]:
    site = site.rstrip("/")
    address = urlsplit(site)
    loopback = address.hostname in ("127.0.0.1", "localhost", "::1")
    if (not address.hostname or address.username is not None or address.password is not None
            or address.path or address.query or address.fragment
            or (address.scheme != "https" and not (loopback and address.scheme == "http"))):
        raise SystemExit("--site must be an https origin (or a loopback http origin for local tests)")
    if local_static and not loopback:
        raise SystemExit("--local-static is limited to loopback development sites")
    redirect = site + "/app/"
    client = {
        "client_id": f"{site}/oauth-client.json",
        "client_name": "Citebase dashboard",
        "client_uri": site,
        "logo_uri": f"{site}/favicon.svg",
        "redirect_uris": [redirect],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
        "scope": "full_api_access",
    }
    public_id = client_id or client["client_id"]
    config = {"api": api, "oauth": {"authorize": AUTHORIZE, "token": TOKEN, "clientId": public_id,
                                    "redirectUri": redirect, "scope": "full_api_access", "session": not local_static}}
    config["dataTools"] = data_tools()
    if history_only:
        config["projectWork"] = False
    (out / "app").mkdir(parents=True, exist_ok=True)
    written: list[str] = []

    def write(rel: str, text: str) -> None:
        (out / rel).write_text(text)
        written.append(rel)

    def copy(rel: str) -> None:
        shutil.copyfile(SRC / rel, out / rel)
        written.append(rel)

    auth_start = "app/?signin=1" if local_static else "/api/session/?start"
    write("index.html", (SRC / "landing.html").read_text().replace("__SITE__", site).replace("__AUTH_START__", auth_start))
    for legal in ("privacy", "terms"):
        (out / legal).mkdir(exist_ok=True)
        write(f"{legal}/index.html", (SRC / f"{legal}.html").read_text().replace("__SITE__", site))
    copy("landing.css")
    copy("landing.js")
    copy("favicon.svg")
    copy("appearance.css")
    copy("appearance.js")
    # IndexNow key files (32 hex characters + .txt) must open at the site root to prove the site is ours.
    for key_file in sorted(SRC.glob("*.txt")):
        if re.fullmatch(r"[0-9a-f]{32}\.txt", key_file.name):
            copy(key_file.name)
    (out / "assets").mkdir(exist_ok=True)
    for name in ("geist-latin.woff2", "manrope-latin.woff2", "icons.svg",
                 "geist-license.txt", "manrope-license.txt", "lucide-license.txt"):
        copy(f"assets/{name}")
    # Pictures on the landing page: crops of the sample dashboard.
    (out / "assets" / "landing").mkdir(exist_ok=True)
    for picture in sorted((SRC / "assets" / "landing").glob("*.webp")):
        copy(f"assets/landing/{picture.name}")
    page =(SRC / "app" / "index.html").read_text()
    if "<!--CSP-->" not in page:
        raise SystemExit("site/app/index.html lost its <!--CSP--> marker")
    policy = CSP.format(api=api, token_source="https://console-backend.apify.com " if local_static else "")
    for stale in (out / "app").glob("bundle.*"):
        stale.unlink()
    for asset in sorted((SRC / "app").iterdir()):
        if asset.suffix in (".css", ".js"):
            copy(f"app/{asset.name}")
    write("app/config.js", "window.__CB=" + json.dumps(config, indent=1) + ";\n")
    page, bundles = bundle_dashboard(page, out / "app")
    written.extend(f"app/{name}" for name in bundles.values())
    write("app/index.html", page.replace("<!--CSP-->", f'<meta http-equiv="Content-Security-Policy" content="{policy}">'))
    function = SRC / "api" / "session.js"
    if not local_static:
        (out / "api").mkdir(exist_ok=True)
        public_settings = {"origin": site, "clientId": public_id, "redirectUri": redirect}
        write("api/session.js", function.read_text().replace("/* CITEBASE_OAUTH */ null", json.dumps(public_settings)))
    elif (out / "api/session.js").exists():
        (out / "api/session.js").unlink()
    hosting = dict(HEADERS)
    hosting["headers"] = [*HEADERS["headers"], BUNDLE_CACHE]
    hosting["redirects"] = [{"source": "/landing.html", "destination": "/", "permanent": True}]
    if not local_static and not history_only:
        (out / "api" / "_lib").mkdir(parents=True, exist_ok=True)
        for name in ("api/_lib/balance.js", "api/_lib/settings.js", "api/_lib/google-reporting.js", "api/_lib/google-indexing.js", "api/_lib/google-mail.js",
                     "api/_lib/google-months.js", "api/_lib/google-sheets.js", "api/_lib/google-docs.js", "api/_lib/google-business.js", "api/_lib/outlook-mail.js", "api/actor.js", "api/google.js", "api/microsoft.js", "api/bing.js", "api/_lib/bing-webmaster.js", "api/_lib/slack-alerts.js", "api/slack.js",
                     "api/webflow.js", "api/_lib/webflow-content.js", *GITHUB_FILES, *SHOPIFY_API, "api/wordpress.js", "api/_lib/wordpress-publish.js", "api/_lib/wordpress-site.js"):
            copy(name)
        hosting["functions"] = {name: {"maxDuration": 300} for name in ("api/actor.js", "api/google.js", "api/microsoft.js", "api/bing.js", "api/slack.js", "api/webflow.js", "api/github.js", "api/shopify.js", "api/wordpress.js")}
    else:
        for name in ("api/actor.js", "api/google.js", "api/microsoft.js", "api/_lib/balance.js", "api/_lib/settings.js", "api/_lib/google-reporting.js",
                     "api/_lib/google-indexing.js", "api/_lib/google-mail.js", "api/_lib/google-months.js", "api/_lib/google-sheets.js", "api/_lib/google-docs.js", "api/_lib/google-business.js", "api/_lib/outlook-mail.js", "api/bing.js", "api/_lib/bing-webmaster.js", "api/_lib/slack-alerts.js", "api/slack.js",
                     "api/webflow.js", "api/_lib/webflow-content.js", *GITHUB_FILES, *SHOPIFY_API, "api/wordpress.js", "api/_lib/wordpress-publish.js", "api/_lib/wordpress-site.js"):
            (out / name).unlink(missing_ok=True)
    write("oauth-client.json", json.dumps(client, indent=1) + "\n")
    write("vercel.json", json.dumps(hosting, indent=1) + "\n")
    return written


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Build the Citebase landing page and dashboard.")
    ap.add_argument("--site", required=True, help="public address of the site, e.g. https://citebase.example")
    ap.add_argument("--out", default="site-build")
    ap.add_argument("--client-id", default=None)
    ap.add_argument("--api", default=API)
    ap.add_argument("--local-static", action="store_true", help="Use tab-only OAuth on a loopback static file server.")
    ap.add_argument("--history-only", action="store_true", help="Use the published project history API for signed-in accounts until the Actor supports project_work.")
    a = ap.parse_args()
    made = build(a.site, Path(a.out), a.client_id, a.api, history_only=a.history_only, local_static=a.local_static)
    print("wrote", ", ".join(made), "to", a.out)
