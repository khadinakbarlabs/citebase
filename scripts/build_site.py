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
import datetime as dt
import hashlib
import json
import re
import shutil
from pathlib import Path
from urllib.parse import urlsplit

import glossary_page  # it adds connector/ to the import path
import fix_rules
from kept_releases import keep_releases

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "site"
API = "https://khadinakbar--citebase.apify.actor"
AUTHORIZE = "https://console.apify.com/authorize/oauth"
APIFY_SIGN_IN = "https://console-backend.apify.com"
TOKEN = APIFY_SIGN_IN + "/oauth/apps/token"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; "
       "connect-src 'self' {api} {token_source}https://api.apify.com; base-uri 'none'; form-action 'none'")
GITHUB_FILES = ("api/github.js", "api/_lib/github-auth.js", "api/_lib/github-changes.js", "api/_lib/github-publish.js")
SHOPIFY_API = ("api/shopify.js", "api/_lib/shopify-auth.js", "api/_lib/shopify-admin.js")
# Pages open at an address that ends in a slash, because their own links are relative. Vercel's `trailingSlash` would
# also turn /mcp into /mcp/, which AI assistants treat as another address, so the same two rules are written here.
LLMS_SITE = "https://citebase.dev"  # the address site/llms.txt is written with; build() puts the site's own in
SLASHES = [{"source": r"/((?!mcp$|\.well-known/)(?:[^/]+/)*[^/.]+)", "destination": "/$1/", "permanent": True},
           {"source": r"/((?!\.well-known/)(?:[^/]+/)*[^/]+\.\w+)/", "destination": "/$1", "permanent": True}]
HEADERS = {"headers": [{"source": "/(.*)", "headers": [
    {"key": "X-Content-Type-Options", "value": "nosniff"}, {"key": "Referrer-Policy", "value": "no-referrer"},
    {"key": "X-Frame-Options", "value": "DENY"},
    {"key": "Permissions-Policy", "value": "camera=(), microphone=(), geolocation=()"}]}]}


# Files of their own: boot.js has to run without the bundle, and config.js is written for each site.
PAGE_SCRIPT = re.compile(r'<script src="(?!(?:config|boot)\.js")([a-z0-9-]+\.js)"></script>\n?')
# The scripts between these lines of the page are one part that is fetched when it is first needed (site/app/late.js).
LATE_PARTS = re.compile(r"<!--LATE (\w+)-->\n(.*?)(?=<!--LATE |<!--END-->)", re.S)
PAGE_SHEET = re.compile(r'<link rel="stylesheet" href="([a-z0-9-]+\.css)">\n?')
SHEET_IMPORT = re.compile(r'@import url\("([a-z0-9-]+\.css)"\);\n?')


# The website's own functions and the parts they load. api/mcp.js is written with the site's address in it, see build().
FUNCTIONS = (*GITHUB_FILES, *SHOPIFY_API,
             "api/_lib/access.js",
             "api/_lib/balance.js",
             "api/_lib/bing-webmaster.js",
             "api/_lib/connect-return.js",
             "api/_lib/draft-text.js",
             "api/_lib/google-analytics.js",
             "api/_lib/google-business.js",
             "api/_lib/google-busy.js",
             "api/_lib/google-doc-text.js",
             "api/_lib/google-docs.js",
             "api/_lib/google-indexing.js",
             "api/_lib/google-mail.js",
             "api/_lib/google-months.js",
             "api/_lib/google-reporting.js",
             "api/_lib/google-sheets.js",
             "api/_lib/live-page.js",
             "api/_lib/mail-send.js",
             "api/_lib/outlook-mail.js",
             "api/_lib/outlook-replies.js",
             "api/_lib/problem-count.js",
             "api/_lib/reply-words.js",
             "api/_lib/settings.js",
             "api/_lib/slack-alerts.js",
             "api/_lib/webflow-content.js",
             "api/_lib/wordpress-publish.js",
             "api/_lib/wordpress-site.js",
             "api/actor.js",
             "api/bing.js",
             "api/google.js",
             "api/microsoft.js",
             "api/problem.js",
             "api/slack.js",
             "api/webflow.js",
             "api/wordpress.js")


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


def content_hash(*texts: str) -> str:
    return hashlib.sha256("\n".join(texts).encode()).hexdigest()[:12]


def bundle_headers(names: list[str]) -> list[dict]:
    """A bundle that exists is kept by browsers for a year. A name that does not exist is never kept: an answer
    "not found" that was kept for a year would lock a person out until they clear their browser."""
    known = "|".join(re.escape(name.removeprefix("bundle.")) for name in sorted(names))
    return [{"source": source, "headers": [{"key": "Cache-Control", "value": value}]} for source, value in (
        (rf"/app/bundle\.({known})", "public, max-age=31536000, immutable"),
        (rf"/app/bundle\.((?!(?:{known})$).*)", "no-store"),
        ("/app/version.json", "no-store"))]


def bundle_dashboard(page: str, app_dir: Path) -> tuple[str, dict[str, str]]:
    """Pack the dashboard's own stylesheets into one file, and its scripts into one for the first page and one for
    each late part.

    The page lists about a hundred small files; a browser fetches the scripts one after another, so the dashboard
    stayed blank for a long time on a slow connection. The bundles keep the page's order, carry a content hash in
    their name and are cached for good, so a return visit asks the server for nothing but the page itself.
    Files outside app/ (appearance.css, appearance.js) stay as they are, and so does config.js: it is written per
    site, so leaving it out keeps the bundle the same for every site. The page names the file of each late part in a
    <meta> line, where late.js finds it.
    """
    late = {part: PAGE_SCRIPT.findall(lines) for part, lines in LATE_PARTS.findall(page)}
    page = LATE_PARTS.sub("", page).replace("<!--END-->\n", "")
    scripts = PAGE_SCRIPT.findall(page)
    sheets = PAGE_SHEET.findall(page)
    if not scripts or not sheets or not late or not all(late.values()):
        raise SystemExit("site/app/index.html lists no dashboard scripts or stylesheets to bundle")

    def sheet_text(name: str) -> str:
        text = (app_dir / name).read_text()
        # An @import only works at the top of a stylesheet, so a bundled sheet carries the imported file inline.
        return SHEET_IMPORT.sub(lambda found: "" if found.group(1) in sheets else sheet_text(found.group(1)), text)

    # The leading semicolon keeps one file's top-level "use strict" from switching the whole bundle to strict mode.
    def script_text(files: list[str]) -> str:
        return ";\n" + "\n;\n".join((app_dir / name).read_text() for name in files) + "\n"

    # late.js takes a part for good only when its last line has run.
    def late_end(part: str) -> str:
        return f';CB.late.came("{part}");\n'

    bundles = {"js": script_text(scripts), "css": "\n".join(sheet_text(name) for name in sheets) + "\n",
               **{f"{part}.js": script_text(files) + late_end(part) for part, files in late.items()}}
    names: dict[str, str] = {}
    for kind, text in bundles.items():
        part, _, ending = kind.rpartition(".")
        names[kind] = ".".join(filter(None, ("bundle", part, content_hash(text), ending)))
        (app_dir / names[kind]).write_text(text)
    first_script, first_sheet = f'<script src="{scripts[0]}"></script>', f'<link rel="stylesheet" href="{sheets[0]}">'
    page = page.replace(first_script, "<!--BUNDLE-JS-->", 1).replace(first_sheet, "<!--BUNDLE-CSS-->", 1)
    page = PAGE_SHEET.sub("", PAGE_SCRIPT.sub("", page))
    page = page.replace("<!--BUNDLE-JS-->", f'<script src="{names["js"]}"></script>')
    page = page.replace("<!--BUNDLE-CSS-->", f'<link rel="stylesheet" href="{names["css"]}">')
    named = "".join(f'<meta name="late-{part}" content="{names[part + ".js"]}">\n' for part in late)
    page = page.replace("</head>", named + "</head>", 1)
    return page, names


def assistant_link(site: str) -> tuple[dict, list[dict], list[dict]]:
    """What an AI assistant needs to connect to <site>/mcp: who signs people in, and the routes around it.

    Apify signs people in, so its own sign-in service is named here and assistants work with it directly.
    """
    resource = {"resource": f"{site}/mcp", "authorization_servers": [APIFY_SIGN_IN], "resource_name": "Citebase",
                "scopes_supported": ["full_api_access"], "bearer_methods_supported": ["header"],
                "resource_documentation": f"{site}/#connect"}
    known = "/.well-known/oauth-"
    rewrites = [{"source": "/mcp", "destination": "/api/mcp"}, {"source": "/mcp/", "destination": "/api/mcp"},
                {"source": known + "protected-resource", "destination": "/mcp-resource.json"},
                {"source": known + "protected-resource/mcp", "destination": "/mcp-resource.json"}]
    headers = [{"source": known + "(.*)", "headers": [{"key": "Access-Control-Allow-Origin", "value": "*"}]}]
    return resource, rewrites, headers


def sign_in_service() -> dict:
    """Older assistants look for the sign-in service on the link's own address. A redirect, so no cookie goes along."""
    path = "/.well-known/oauth-authorization-server"
    return {"source": path, "destination": APIFY_SIGN_IN + path, "permanent": False}


def forwards(hosts: list[str], site: str) -> list[dict]:
    """Send pages opened on an earlier address to the same page on this one.

    Google, Bing and GitHub still send people back to the address registered with them, so a sign-in answer (it
    carries `state`) moves on too. Other /api/ calls and the sign-in identity stay where they are. The forward is
    temporary: browsers remember a permanent one, which would make going back very hard.
    """
    rules = []
    for host in hosts:
        if not re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,63}", host) or host == urlsplit(site).hostname:
            raise SystemExit("--moved-from must be another plain host name, e.g. old.example")
        old = {"type": "host", "value": host}
        rules.append({"source": "/api/:service(google|bing|github)/", "has": [old, {"type": "query", "key": "state"}],
                      "destination": site + "/api/:service/", "permanent": False})
        rules.append({"source": r"/((?!api/|oauth-client\.json).*)", "has": [old],
                      "destination": site + "/$1", "permanent": False})
    return rules


def build(site: str, out: Path, client_id: str | None = None, api: str = API, *, history_only: bool = False,
          local_static: bool = False, moved_from: list[str] | tuple[str, ...] = (), earlier: int = 0) -> list[str]:
    site = site.rstrip("/")
    address = urlsplit(site)
    loopback = address.hostname in ("127.0.0.1", "localhost", "::1")
    if (not address.hostname or address.username is not None or address.password is not None
            or address.path or address.query or address.fragment
            or (address.scheme != "https" and not (loopback and address.scheme == "http"))):
        raise SystemExit("--site must be an https origin (or a loopback http origin for local tests)")
    if local_static and not loopback:
        raise SystemExit("--local-static is limited to loopback development sites")
    forwarding = forwards(list(moved_from), site)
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
    config["siteSteps"] = [[rule[0], rule[1]] for rule in fix_rules.STEP_RULES]  # titles the plan gives its to-dos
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
    (out / "glossary").mkdir(exist_ok=True)
    glossary = glossary_page.fill((SRC / "glossary.html").read_text(), dt.date.today())
    write("glossary/index.html", glossary.replace("__SITE__", site))
    copy("landing.css")
    copy("landing.js")
    copy("favicon.svg")
    copy("appearance.css")
    copy("appearance.js")
    # IndexNow key files (32 hex characters + .txt) must open at the site root to prove the site is ours.
    for key_file in sorted(SRC.glob("*.txt")):
        if re.fullmatch(r"[0-9a-f]{32}\.txt", key_file.name):
            copy(key_file.name)
    # For AI assistants: what Citebase is and how to connect, and the description of the server's routes it links to.
    write("llms.txt", (SRC / "llms.txt").read_text().replace(LLMS_SITE, site))
    write("openapi.json", (ROOT / ".actor" / "web_server_openapi.json").read_text())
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
    page, made = bundle_dashboard(page, out / "app")
    bundles = [*made.values(), *(keep_releases(out / "app", earlier, ROOT) if earlier else [])]
    written.extend(f"app/{name}" for name in bundles)
    page = page.replace("<!--CSP-->", f'<meta http-equiv="Content-Security-Policy" content="{policy}">')
    # What an open tab compares with to learn that a newer version is live (site/app/new-version.js).
    version = content_hash(page, *((out / name).read_text() for name in ("app/config.js", "app/boot.js", "appearance.js", "appearance.css")))
    write("app/index.html", page.replace("</head>", f'<meta name="version" content="{version}">\n</head>', 1))
    write("app/version.json", json.dumps({"version": version}) + "\n")
    function = SRC / "api" / "session.js"
    if not local_static:
        (out / "api").mkdir(exist_ok=True)
        public_settings = {"origin": site, "clientId": public_id, "redirectUri": redirect}
        write("api/session.js", function.read_text().replace("/* CITEBASE_OAUTH */ null", json.dumps(public_settings)))
    elif (out / "api/session.js").exists():
        (out / "api/session.js").unlink()
    hosting = dict(HEADERS)
    hosting["headers"] = [*HEADERS["headers"], *bundle_headers(bundles)]
    hosting["redirects"] = [*forwarding, *SLASHES, {"source": "/landing.html", "destination": "/", "permanent": True}]
    if not local_static and not history_only:
        (out / "api" / "_lib").mkdir(parents=True, exist_ok=True)
        for name in FUNCTIONS:
            copy(name)
        relay = (SRC / "api" / "mcp.js").read_text()
        if "const SITE = 'https://citebase.dev';" not in relay:
            raise SystemExit("site/api/mcp.js lost its SITE line")
        write("api/mcp.js", relay.replace("const SITE = 'https://citebase.dev';", f"const SITE = '{site}';"))
        resource, hosting["rewrites"], known_headers = assistant_link(site)
        hosting["headers"] = [*hosting["headers"], *known_headers]
        hosting["redirects"] = [*hosting["redirects"], sign_in_service()]
        write("mcp-resource.json", json.dumps(resource, indent=1) + "\n")
        hosting["functions"] = {name: {"maxDuration": 300} for name in ("api/mcp.js", "api/actor.js", "api/google.js", "api/microsoft.js", "api/bing.js", "api/slack.js", "api/webflow.js", "api/github.js", "api/shopify.js", "api/wordpress.js")}
        # Longer than the sign-in waits for Apify's answer to a renewal (GRANT_WAIT_MS): a lost answer ends the sign-in.
        hosting["functions"]["api/session.js"] = {"maxDuration": 60}
    else:
        for name in ("api/mcp.js", "mcp-resource.json", *FUNCTIONS):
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
    ap.add_argument("--moved-from", action="append", default=[], metavar="HOST",
                    help="Earlier host name that forwards its pages to --site. Repeat for more than one.")
    ap.add_argument("--keep-releases", type=int, default=0, metavar="N",
                    help="Also add the dashboard bundles of the last N releases, from git, for tabs that are still open. Use 2 for a deployment.")
    a = ap.parse_args()
    made = build(a.site, Path(a.out), a.client_id, a.api, history_only=a.history_only, local_static=a.local_static,
                 moved_from=a.moved_from, earlier=a.keep_releases)
    print("wrote", ", ".join(made), "to", a.out)
