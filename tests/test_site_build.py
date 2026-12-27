"""Build the public pages and their same-origin sign-in service."""
import gzip
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_site  # noqa: E402


class LandingElements(HTMLParser):
    def __init__(self, page):
        super().__init__()
        self.elements = []
        self.feed(page)

    def handle_starttag(self, tag, attrs):
        self.elements.append((tag, dict(attrs)))

    def attributes(self, tag):
        return [attrs for name, attrs in self.elements if name == tag]


class SiteBuildTests(unittest.TestCase):
    def test_existing_project_storage_recovery(self):
        subprocess.run(["node", "--test", "tests/browser/project_storage.test.cjs"], cwd=ROOT,
                       text=True, capture_output=True, check=True)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name)
        build_site.build("https://citebase.example/", self.out)

    def tearDown(self):
        self.tmp.cleanup()

    def test_writes_landing_dashboard_and_sign_in_identity(self):
        for rel in ("index.html", "landing.css", "landing.js", "favicon.svg", "app/index.html", "app/app.js", "app/core.js", "app/demo.js", "app/app.css",
                    "app/config.js", "app/session.js", "api/session.js", "api/actor.js", "oauth-client.json", "vercel.json"):
            self.assertTrue((self.out / rel).is_file(), rel)
        client = json.loads((self.out / "oauth-client.json").read_text())
        self.assertEqual(client["client_id"], "https://citebase.example/oauth-client.json")
        self.assertEqual(client["redirect_uris"], ["https://citebase.example/app/"])
        self.assertEqual(client["token_endpoint_auth_method"], "none")
        config = json.loads((self.out / "app/config.js").read_text().split("=", 1)[1].rstrip(";\n"))
        self.assertEqual(config["oauth"]["clientId"], client["client_id"])
        self.assertIs(config["oauth"]["session"], True)
        hosting = json.loads((self.out / "vercel.json").read_text())
        self.assertIn({"source": "/landing.html", "destination": "/", "permanent": True}, hosting.get("redirects", []))
        self.assertEqual(hosting["functions"]["api/actor.js"]["maxDuration"], 300)
        self.assertEqual(config["api"], "https://khadinakbar--citebase.apify.actor")

    def test_old_addresses_forward_pages_and_keep_answering_sign_in_calls(self):
        build_site.build("https://citebase.example/", self.out, moved_from=["old.example", "www.citebase.example"])
        rules = json.loads((self.out / "vercel.json").read_text())["redirects"]
        for host in ("old.example", "www.citebase.example"):
            answer = next(r for r in rules if r.get("has") == [{"type": "host", "value": host}, {"type": "query", "key": "state"}])
            self.assertEqual((answer["source"], answer["destination"], answer["permanent"]),
                             ("/api/:service(google|bing|github)/", "https://citebase.example/api/:service/", False))
            rule = next(r for r in rules if r.get("has") == [{"type": "host", "value": host}])
            self.assertEqual(rule["destination"], "https://citebase.example/$1")
            self.assertIs(rule["permanent"], False)  # a browser must not remember it before the move has proved itself
            path = re.compile(rule["source"])
            for page in ("/", "/app/", "/privacy/", "/apis"):
                self.assertTrue(path.fullmatch(page), page)
            for kept in ("/api/google/", "/oauth-client.json"):
                self.assertFalse(path.fullmatch(kept), kept)

    def test_the_assistant_link_names_apify_as_the_sign_in_service(self):
        resource = json.loads((self.out / "mcp-resource.json").read_text())
        self.assertEqual(resource["resource"], "https://citebase.example/mcp")
        self.assertEqual(resource["authorization_servers"], ["https://console-backend.apify.com"])
        hosting = json.loads((self.out / "vercel.json").read_text())
        routes = {r["source"]: r["destination"] for r in hosting["rewrites"]}
        self.assertEqual(routes["/mcp"], "/api/mcp")
        self.assertEqual(routes["/.well-known/oauth-protected-resource/mcp"], "/mcp-resource.json")
        self.assertEqual(hosting["functions"]["api/mcp.js"]["maxDuration"], 300)
        self.assertIn({"source": "/.well-known/oauth-authorization-server", "permanent": False,
                       "destination": "https://console-backend.apify.com/.well-known/oauth-authorization-server"},
                      hosting["redirects"])
        self.assertTrue(all(r["destination"].startswith("/") for r in hosting["rewrites"]))  # cookies stay here
        self.assertNotIn("trailingSlash", hosting)  # it would move /mcp to /mcp/
        add_slash = next(r for r in hosting["redirects"] if r["destination"] == "/$1/")
        for page, moves in (("/app", True), ("/privacy", True), ("/api/google", True), ("/mcp", False), ("/app/", False),
                            ("/app/core.js", False), ("/.well-known/oauth-protected-resource/mcp", False)):
            self.assertEqual(bool(re.fullmatch(add_slash["source"], page)), moves, page)
        self.assertIn("const SITE = 'https://citebase.example';", (self.out / "api/mcp.js").read_text())

    def test_an_address_cannot_forward_to_itself(self):
        for bad in ("citebase.example", "https://old.example", "old.example/app", ""):
            with self.assertRaises(SystemExit):
                build_site.build("https://citebase.example/", self.out, moved_from=[bad])

    def test_build_for_published_history_api_keeps_the_production_oauth_identity(self):
        build_site.build("https://citebase.example", self.out, history_only=True)
        config = json.loads((self.out / "app/config.js").read_text().split("=", 1)[1].rstrip(";\n"))
        self.assertIs(config["projectWork"], False)
        self.assertFalse((self.out / "api/actor.js").exists())
        self.assertNotIn("functions", json.loads((self.out / "vercel.json").read_text()))
        self.assertEqual(config["oauth"]["redirectUri"], "https://citebase.example/app/")

    def test_every_local_module_a_function_loads_is_shipped(self):
        build_site.build("https://citebase.example/", self.out)
        for fn in (self.out / "api").rglob("*.js"):
            for rel in re.findall(r"require\(['\"](\.{1,2}/[^'\"]+)['\"]\)", fn.read_text()):
                target = (fn.parent / rel).resolve()
                if not target.suffix:
                    target = target.with_suffix(".js")
                self.assertTrue(target.exists(), f"{fn.name} loads {rel}, which the build left out")

    def test_writes_privacy_and_terms_pages_for_google_review(self):
        for rel in ("privacy/index.html", "terms/index.html"):
            html = (self.out / rel).read_text()
            self.assertNotIn("__SITE__", html)
            self.assertIn("https://citebase.example/" + rel.split("/")[0] + "/", html)
        privacy = (self.out / "privacy/index.html").read_text()
        self.assertIn("Limited Use", privacy)
        self.assertIn("gmail", privacy.lower())
        landing = (self.out / "index.html").read_text()
        self.assertIn('href="privacy/"', landing)
        self.assertIn('href="terms/"', landing)

    def test_privacy_page_names_every_google_permission_the_code_asks_for(self):
        # Google compares the privacy page with the permissions on its consent screen.
        names = {"gmail.send": "Gmail (send only)", "webmasters.readonly": "Google Search Console (read only)",
                 "analytics.readonly": "Google Analytics (read only)", "business.manage": "Google Business Profile",
                 "drive.file": "Google Docs and Google Sheets"}
        code = "".join(path.read_text() for path in (self.out / "api").rglob("*.js"))
        self.assertEqual(set(re.findall(r"https://www\.googleapis\.com/auth/([a-z.]+)", code)), set(names))
        privacy = (self.out / "privacy/index.html").read_text()
        for name in names.values():
            self.assertIn(name, privacy)
        for promise in ("When you share something", "Search Console indexing results",  # Slack alerts
                        "that text is sent to them",  # Search Console terms the user chooses to track
                        "This does not delete reports already imported"):
            self.assertIn(promise, privacy)

    def test_privacy_and_terms_pages_keep_their_own_styles(self):
        css = (self.out / "landing.css").read_text()
        for rel in ("privacy/index.html", "terms/index.html"):
            self.assertIn('class="wrap legal"', (self.out / rel).read_text())
        for rule in (".legal h2 {", ".legal p {", ".legal ul {"):
            self.assertIn(rule, css)

    def test_landing_says_what_connecting_google_allows(self):
        landing = (self.out / "index.html").read_text()
        answer = landing.split("What can Citebase do with my Google account?")[1].split("</details>")[0]
        for word in ("Search Console", "Analytics", "Business Profile", "Gmail", 'href="privacy/"'):
            self.assertIn(word, answer)

    def test_pages_carry_a_strict_policy_and_no_inline_script(self):
        for rel in ("index.html", "app/index.html", "privacy/index.html", "terms/index.html"):
            html = (self.out / rel).read_text()
            self.assertIn("Content-Security-Policy", html)
            self.assertNotIn("unsafe-inline", html)
            self.assertNotIn("__SITE__", html)
            self.assertNotIn("<script>", html)  # scripts only by src
            self.assertNotIn(" style=", html)

    def test_landing_only_contacts_its_first_party_session_service(self):
        page = LandingElements((self.out / "index.html").read_text())
        self.assertEqual([script["src"] for script in page.attributes("script")], ["appearance.js", "app/session.js", "landing.js"])
        policy = next(meta["content"] for meta in page.attributes("meta")
                      if meta.get("http-equiv") == "Content-Security-Policy")
        directives = {parts[0]: parts[1:] for rule in policy.split(";") if (parts := rule.split())}
        self.assertEqual(directives["default-src"], ["'none'"])
        self.assertEqual(directives["script-src"], ["'self'"])
        self.assertEqual(directives["connect-src"], ["'self'"])
        auth_links = [link for link in page.attributes("a") if "data-account-link" in link]
        self.assertEqual([link["href"] for link in auth_links], ["/api/session/?start"] * 3)

        links = {link["href"] for link in page.attributes("a")}
        anchors = {attrs["id"] for _, attrs in page.elements if "id" in attrs}
        self.assertTrue({link[1:] for link in links if link.startswith("#")} <= anchors)
        self.assertTrue({"#workflow", "#connect", "/api/session/?start",
                         "app/?demo=1&tour=1#/p/acme-payroll/overview"} <= links)
        self.assertNotIn("app/", links)
        # The connector link is always visible; each assistant's steps sit in its own disclosure, Claude open first.
        clients = [attrs for attrs in page.attributes("details") if "client" in attrs.get("class", "")]
        self.assertEqual(len(clients), 5)
        self.assertEqual(["open" in attrs for attrs in clients], [True, False, False, False, False])
        self.assertIn('<code id="connector-address">https://citebase.example/mcp</code>',
                      (self.out / "index.html").read_text())
        self.assertIn("claude plugin install citebase@citebase", (self.out / "index.html").read_text())

    def test_shared_appearance_is_served_from_the_site_on_both_pages(self):
        for path, prefix in (("index.html", ""), ("app/index.html", "../")):
            page = LandingElements((self.out / path).read_text())
            self.assertIn(prefix + "appearance.css", [link["href"] for link in page.attributes("link")])
            self.assertIn(prefix + "appearance.js", [script["src"] for script in page.attributes("script")])
            # Light only: no light/dark switch on either page.
            self.assertFalse(any("data-theme-toggle" in button for button in page.attributes("button")))
            if not prefix:
                self.assertIn({"name": "color-scheme", "content": "light"}, page.attributes("meta"))
            policy = next(m["content"] for m in page.attributes("meta") if m.get("http-equiv") == "Content-Security-Policy")
            self.assertIn("font-src 'self'", policy.split("; "))
        for name in ("geist-latin.woff2", "manrope-latin.woff2"):
            self.assertEqual((self.out / "assets" / name).read_bytes()[:4], b"wOF2")
        self.assertIn('id="moon"', (self.out / "assets" / "icons.svg").read_text())

    def test_landing_readings_match_the_dashboard_samples(self):
        fixture = """
            global.window = {};
            require('./site/app/demo.js');
            const history = project => window.CB_DEMO.call('get_history', {project});
            console.log(JSON.stringify([history('northwind-cafe'), history('acme-payroll')]));
        """
        cafe, payroll = json.loads(subprocess.check_output(
            ["node", "-e", fixture], cwd=ROOT, text=True, timeout=10,
        ))
        page = (self.out / "index.html").read_text()
        latest = payroll["snapshots"][-1]
        self.assertIn(f'Recommended in {round(100 * latest["recommendation_share"])}% of answers', page)
        css = (self.out / "landing.css").read_text()
        for engine, label in (("chatgpt", "ChatGPT"), ("perplexity", "Perplexity"),
                              ("gemini", "Gemini"), ("google-aio", "Google AI Overviews")):
            share = round(100 * latest["by_engine"][engine]["recommendation_share"])
            self.assertIn(f'<dt>{label}</dt><dd>{share}%</dd>', page)
            self.assertIn(f'<span class="fill w{share}"></span></span><b>{share}%</b>', page)
            self.assertIn(f'.w{share} {{ width: {share}%; }}', css)
        # Every sample reading says it is a sample: the product window and the chat window.
        self.assertIn("<figcaption>Sample project: Acme Payroll</figcaption>", page)
        self.assertIn("<em>Sample</em>", page)

    def test_landing_pictures_are_built_with_size_and_alt(self):
        page = LandingElements((self.out / "index.html").read_text())
        images = page.attributes("img")
        pictures = [img for img in images if img["src"].startswith("assets/landing/")]
        self.assertEqual([img["src"] for img in pictures], ["assets/landing/dash.webp"])
        for img in pictures:
            self.assertTrue((self.out / img["src"]).is_file(), img["src"])
            self.assertLess((self.out / img["src"]).stat().st_size, 80 * 1024, img["src"])
            self.assertTrue(img.get("width") and img.get("height") and img.get("alt"), img["src"])

    def test_landing_is_light_only_and_the_hero_loads_without_waiting_for_a_scroll(self):
        page = LandingElements((self.out / "index.html").read_text())
        sources = [img["src"] for img in page.attributes("img")] + [s.get("srcset", "") for s in page.attributes("source")]
        self.assertEqual([src for src in sources if "dark" in src], [])
        self.assertEqual([p.name for p in (self.out / "assets/landing").iterdir() if "dark" in p.name], [])
        hero = [img for img in page.attributes("img") if img["src"] == "assets/landing/dash.webp"]
        self.assertEqual(len(hero), 1)
        self.assertNotEqual(hero[0].get("loading"), "lazy")
        self.assertIn("dataset.theme = 'light'", (self.out / "appearance.js").read_text())

    def test_dashboard_sets_no_inline_style_attribute(self):
        # The site's policy is style-src 'self': a style attribute is blocked and logs a console error.
        for path in (ROOT / "site/app").glob("*.js"):
            self.assertIsNone(re.search(r"\bh\([^)]*\bstyle\s*:", path.read_text()), path.name)

    def test_dashboard_never_uses_inner_html(self):
        for path in (ROOT / "site/app").glob("*.js"):
            js = path.read_text()
            self.assertNotIn("innerHTML", js, path.name)
            self.assertNotIn("eval(", js, path.name)
            if path.name == "session.js":
                self.assertEqual(re.findall(r"localStorage\.[^(]+\('([^']+)'", js), ["cb.session-event"] * 2)
            else:
                self.assertNotIn("localStorage", js, path.name)

    def test_no_prices_on_the_site(self):
        for path in (ROOT / "site").rglob("*"):
            if path.suffix in (".html", ".js", ".css"):
                self.assertIsNone(re.search(r"\$\s?\d", path.read_text()), f"price in {path.name}")

    def test_refuses_a_plain_http_site(self):
        for site in ("http://citebase.example", "http://localhost.elsewhere.test", "https://user@citebase.example",
                     "https://citebase.example/untrusted", "https://citebase.example?site=elsewhere"):
            with self.subTest(site=site), self.assertRaises(SystemExit):
                build_site.build(site, self.out)

    def test_tab_only_oauth_is_explicit_and_limited_to_loopback_hosts(self):
        with self.assertRaises(SystemExit):
            build_site.build("https://citebase.example", self.out, local_static=True)
        build_site.build("http://127.0.0.1:9876", self.out, local_static=True)
        self.assertFalse((self.out / "api/session.js").exists())
        self.assertFalse((self.out / "api/actor.js").exists())
        page = LandingElements((self.out / "index.html").read_text())
        self.assertEqual([link["href"] for link in page.attributes("a") if "data-account-link" in link], ["app/?signin=1"] * 3)

    def test_session_lifecycle(self):
        result = subprocess.run(["node", "--test", "tests/browser/site_session.test.cjs"], cwd=ROOT,
                                capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()


class DashboardBundleTests(unittest.TestCase):
    PARTS = ["sample", "setup", "results", "tools"]
    FIRST_LOAD_LIMIT = 300_000  # bytes of script, packed, before the first page can show

    def built(self, **options):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        build_site.build("https://citebase.example/", Path(folder.name), **options)
        return Path(folder.name)

    @staticmethod
    def parts(page):
        return dict(re.findall(r'<meta name="late-(\w+)" content="([^"]+)">', page))

    def test_built_page_loads_one_script_bundle_and_one_style_bundle(self):
        out = self.built()
        built = (out / "app/index.html").read_text()
        source = (ROOT / "site/app/index.html").read_text()
        scripts = re.findall(r'<script src="([^"]+)"', built)
        sheets = re.findall(r'<link rel="stylesheet" href="([^"]+)"', built)
        self.assertEqual(scripts[:3], ["boot.js", "../appearance.js", "config.js"])
        self.assertEqual(len(scripts), 4, scripts)
        self.assertRegex(scripts[3], r"^bundle\.[0-9a-f]{12}\.js$")
        self.assertEqual(sheets[0], "../appearance.css")
        self.assertEqual(len(sheets), 2, sheets)
        self.assertRegex(sheets[1], r"^bundle\.[0-9a-f]{12}\.css$")
        self.assertNotIn("<!--LATE", built)

        # Each script is in exactly one bundle, and each bundle keeps the page's order.
        parts = self.parts(built)
        self.assertEqual(list(parts), self.PARTS)
        first, *late = re.split(r"<!--LATE (\w+)-->", source)
        listed = {"": first, **dict(zip(late[::2], late[1::2]))}
        for part, name in {"": scripts[3], **parts}.items():
            bundle = (out / "app" / name).read_text()
            order = [file for file in re.findall(r'<script src="([a-z0-9-]+\.js)"', listed[part]) if file not in ("config.js", "boot.js")]
            places = [bundle.index((ROOT / "site/app" / file).read_text()) for file in order]
            self.assertEqual(places, sorted(places), "scripts keep the page's order")
            self.assertEqual(len(bundle), 2 + sum(len((ROOT / "site/app" / file).read_text()) for file in order) + 3 * (len(order) - 1) + 1 + (len(f';CB.late.came("{part}");\n') if part else 0), part)
            self.assertNotIn("window.__CB=", bundle)
            if part:
                self.assertTrue(bundle.endswith(f'\n;CB.late.came("{part}");\n'), "late.js waits for this last line")
                self.assertRegex(name, rf"^bundle\.{part}\.[0-9a-f]{{12}}\.js$")

        styles = (out / "app" / sheets[1]).read_text()
        self.assertNotIn("@import", styles)
        self.assertTrue(styles.rstrip().endswith((ROOT / "site/app/consistency.css").read_text().rstrip()))

    def test_the_first_page_needs_less_than_the_limit(self):
        out = self.built()
        page = (out / "app/index.html").read_text()
        first = [(out / "app" / name).resolve() for name in re.findall(r'<script src="([^"]+)"', page)]
        size = sum(len(gzip.compress(path.read_bytes(), 9)) for path in first)
        self.assertLessEqual(size, self.FIRST_LOAD_LIMIT,
                             "Projects and a project's Home load too much script. Move a file to a late part in site/app/index.html.")
        sample = size + sum(len(gzip.compress((out / "app" / self.parts(page)[part]).read_bytes(), 9)) for part in ("sample",))
        self.assertLessEqual(sample, self.FIRST_LOAD_LIMIT, "the sample projects (?demo=1) load too much script")

    def test_only_files_that_exist_are_kept_for_a_year(self):
        out = self.built()
        rules = json.loads((out / "vercel.json").read_text())["headers"]

        def kept(address):
            said = [header["value"] for rule in rules if re.fullmatch(rule["source"], address)
                    for header in rule["headers"] if header["key"] == "Cache-Control"]
            self.assertLessEqual(len(said), 1, address)
            return said[0] if said else ""
        names = [path.name for path in (out / "app").glob("bundle.*")]
        self.assertEqual(len(names), 6)
        for name in names:
            self.assertEqual(kept("/app/" + name), "public, max-age=31536000, immutable", name)
            self.assertEqual(kept("/app/" + name + ".map"), "no-store")
        for gone in ("bundle.000000000000.js", "bundle.tools.000000000000.js", "bundle.000000000000.css"):
            self.assertEqual(kept("/app/" + gone), "no-store")
        self.assertEqual(kept("/app/version.json"), "no-store")
        self.assertEqual(kept("/app/index.html"), "")
        self.assertTrue(all(len(rule["source"]) <= 4096 for rule in rules))

    def test_the_page_and_the_website_name_the_same_version(self):
        out = self.built()
        page = (out / "app/index.html").read_text()
        own = re.search(r'<meta name="version" content="([0-9a-f]{12})">', page).group(1)
        self.assertEqual(json.loads((out / "app/version.json").read_text()), {"version": own})
        again = re.search(r'<meta name="version" content="(\w+)">', (self.built() / "app/index.html").read_text()).group(1)
        self.assertEqual(own, again, "building the same files again is not a new version")
        other = re.search(r'<meta name="version" content="(\w+)">', (self.built(history_only=True) / "app/index.html").read_text()).group(1)
        self.assertNotEqual(own, other)

    def test_a_rebuild_leaves_no_old_bundle_behind(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            build_site.build("https://citebase.example/", out)
            (out / "app/bundle.000000000000.js").write_text("old")
            build_site.build("https://citebase.example/", out)
            self.assertFalse((out / "app/bundle.000000000000.js").exists())
            self.assertEqual(len(list((out / "app").glob("bundle.*.js"))), 5)


class KeptReleaseTests(unittest.TestCase):
    """A tab that was open before a release still finds its own files: the build adds those of the last two releases."""

    def repository(self, versions):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        repo = Path(folder.name)

        def git(*words):
            subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false",
                            "-c", "core.hooksPath=/dev/null", *words], cwd=repo, check=True, capture_output=True,
                           env={name: value for name, value in os.environ.items() if not name.startswith("GIT_")})
        git("init", "-q", "-b", "main")
        (repo / ".claude-plugin").mkdir()
        (repo / "scripts").mkdir()
        # A stand-in for the build script of each release: it writes the bundle its page asks for.
        (repo / "scripts/build_site.py").write_text(
            "import sys, pathlib\nout = pathlib.Path(sys.argv[sys.argv.index('--out') + 1]) / 'app'\nout.mkdir(parents=True)\n"
            "name = pathlib.Path('name.txt').read_text()\n(out / f'bundle.{name}.js').write_text(name)\n(out / 'index.html').write_text('x')\n")
        for number, version in enumerate(versions):
            (repo / ".claude-plugin/plugin.json").write_text(json.dumps({"version": version}))
            (repo / "name.txt").write_text(f"{number:012x}")
            git("add", "-A")
            git("commit", "-qm", f"{version} {number}")
        return repo

    def test_the_last_state_of_the_two_releases_before_this_one(self):
        repo = self.repository(["0.5.18", "0.5.19", "0.5.19", "0.5.20", "0.5.20", "0.5.21"])
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp)
            self.assertEqual(build_site.keep_releases(app, 2, repo), ["bundle.000000000004.js", "bundle.000000000002.js"])
            self.assertEqual(sorted(path.name for path in app.iterdir()), ["bundle.000000000002.js", "bundle.000000000004.js"])

    def test_a_version_that_is_not_committed_yet_counts_as_this_one(self):
        repo = self.repository(["0.5.19", "0.5.20", "0.5.21"])
        (repo / ".claude-plugin/plugin.json").write_text(json.dumps({"version": "0.5.22"}))
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(build_site.keep_releases(Path(tmp), 2, repo), ["bundle.000000000002.js", "bundle.000000000001.js"])

    def test_it_stops_when_the_earlier_releases_cannot_be_found(self):
        repo = self.repository(["0.5.20", "0.5.21"])
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(SystemExit, "earlier releases"):
            build_site.keep_releases(Path(tmp), 2, repo)


class ActivityFilterTests(unittest.TestCase):
    def test_config_lists_the_data_tools_the_connector_can_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            build_site.build("https://citebase.example/", out)
            config = json.loads((out / "app/config.js").read_text().removeprefix("window.__CB=").rstrip().rstrip(";"))
            tools = config["dataTools"]
            self.assertEqual(tools, sorted(set(tools)))
            for name in ("citebase", "ai-search-brand-monitor", "google-ai-overviews-scraper", "scrape-google-serp"):
                self.assertIn(name, tools)
            self.assertNotIn("vibeleads", tools)

    def test_activity_keeps_only_citebase_actors_and_survives_an_older_config(self):
        source = (ROOT / "site/app/pages.js").read_text()
        self.assertIn("a.username === OWNER && (!DATA_TOOLS || DATA_TOOLS.indexOf(a.name) >= 0)", source)
        self.assertIn("return runs.filter(function (r) { return isCitebaseActor(actorCache[r.actId]); })", source)


class FindingsWordingTests(unittest.TestCase):
    def test_every_site_check_has_a_plain_name_in_the_one_word_list(self):
        audit = "".join((ROOT / f"scripts/{name}.py").read_text() for name in ("site_checks", "site_blockers", "site_deep", "site_verdict"))
        names = [*re.findall(r'"(?:technical|on-page|ai-search)",\s*f?"([^"]+)"', audit), *re.findall(r'^(?:HIDDEN|ELSEWHERE|DEAD) = "([^"]+)"', audit, re.M)]
        self.assertGreater(len(names), 60)
        words = (ROOT / "site/app/audit-words.js").read_text()
        starts = [a or b for a, b in re.findall(r"^    \[(?:'([^']+)'|\"([^\"]+)\"),", words, re.M)]
        self.assertGreater(len(starts), 30)
        self.assertEqual([n for n in names if not n.startswith((*starts, "{family} structured data"))], [])

    def test_a_site_finding_shows_its_problem_and_never_the_audit_run_status(self):
        page = (ROOT / "site/app/work.js").read_text()
        self.assertIn("if (o.finding) return siteProblemRow(project,o);", page)
        self.assertNotIn("SITE_CHECK_NAMES", page)


class PlanLengthTests(unittest.TestCase):
    def test_a_long_plan_opens_short_and_uses_plain_site_check_names(self):
        plan = (ROOT / "site/app/plan.js").read_text()
        self.assertIn("const FIRST_ITEMS = 5, MORE_ITEMS = 10,", plan)
        self.assertIn("list.forEach((card, i) => { card.hidden = i >= shown; });", plan)
        self.assertIn("h('h4', {text:shortTitle || title})", plan)
        self.assertIn("const asked = section.items.filter(item => ANSWER.test(item.title));", plan)
        for name in ("plan.js", "focus.js"):
            self.assertIn("CB.siteCheckName ? CB.siteCheckName(title) : title", (ROOT / "site/app" / name).read_text())
        self.assertIn("CB.siteCheckName = function", (ROOT / "site/app/audit-words.js").read_text())


class ReportsGridTests(unittest.TestCase):
    def test_report_tiles_never_leave_one_alone_on_a_row(self):
        css = (ROOT / "site/app/home.css").read_text()
        self.assertNotIn("repeat(auto-fit, minmax(230px, 1fr))", css)
        self.assertIn(".report-grid > :first-child:nth-last-child(5) { grid-column: span 2; }", css)
        self.assertIn(".report-grid:has(> :first-child:nth-last-child(4))", css)


class ConnectionsTileTests(unittest.TestCase):
    def test_tiles_say_when_a_service_is_not_available_and_keep_button_names(self):
        page = (ROOT / "site/app/connections.js").read_text()
        self.assertIn("unavailable ? 'Not available yet' : ''", page)
        self.assertIn("button.setAttribute('aria-label', label); button.title = label;", page)
        self.assertNotIn("cn-pips", page)
        css = (ROOT / "site/app/connections.css").read_text()
        self.assertIn(".cn-page .cn-manage > :empty{display:none}", css)
        self.assertIn(".cn-card.is-unavailable .cn-manage{display:none}", css)
        self.assertIn(".cn-page .cn-manage .actions{margin:0}", css)

    def test_glance_stats_never_leave_one_alone_beside_three(self):
        css = (ROOT / "site/app/pages.css").read_text()
        self.assertIn(".c4-stats > :last-child:nth-child(odd) { grid-column: 1 / -1; }", css)


class PageScriptsTests(unittest.TestCase):
    def test_every_script_the_page_loads_exists(self):
        html = (ROOT / "site/app/index.html").read_text()
        for name in re.findall(r'<script src="([^"]+)"', html):
            if name != "config.js":  # written by the build
                self.assertTrue((ROOT / "site/app" / name).is_file(), name)
