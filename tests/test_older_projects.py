"""Projects saved before a website check counted pages keep their words, their keywords and their to-dos (0.5.20)."""
import json
import pathlib
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "connector"), str(ROOT / "scripts"), str(ROOT / "tests")]
import fix_rules
import history
import site_titles
import site_todos
import work_onboarding as onboarding
from business_sites import PIGEON, serve
import tools

SCRIPT = ("const vm=require('vm'),fs=require('fs');const window={CB:{},__CB:{siteSteps:JSON.parse(process.argv[2])}};"
          "for(const f of ['audit-words.js','site-findings.js'])vm.runInNewContext(fs.readFileSync(process.argv[1]+'/site/app/'+f,'utf8'),{window,URL});"
          "const F=window.CB.siteFindings,W=window.CB.auditWords,data=JSON.parse(process.argv[3]);console.log(JSON.stringify((%s)(F,W,data)))")
STEPS = [[r[0], r[1]] for r in fix_rules.STEP_RULES]


def dashboard(code, data):
    out = subprocess.run(["node", "-e", SCRIPT % code, str(ROOT), json.dumps(STEPS), json.dumps(data)], capture_output=True, text=True)
    if out.returncode:
        raise AssertionError(out.stderr)
    return json.loads(out.stdout)


class OlderCheckTests(unittest.TestCase):
    def shown(self, **more):
        problem = {"check": "Title tag present", "level": "fail", "detail": "7 pages without a title", "example_urls": [f"https://oat.example/{i}" for i in range(3)], **more}
        audit = history.clean_audit({"site": "https://oat.example", "health_score": 70, "pages_checked": 9, "problems": [problem]})
        return dashboard("(F,W,d)=>F.list(d)[0].where", audit)

    def test_a_check_that_never_said_how_many_pages_is_not_called_the_whole_site(self):
        self.assertEqual("7 pages", self.shown())
        self.assertEqual("7 pages", self.shown(pages="many"))

    def test_a_check_that_says_so_is_believed(self):
        self.assertEqual("Whole site", self.shown(pages=None))
        self.assertEqual("22 pages", self.shown(pages=22))


class KeywordTests(unittest.TestCase):
    def test_what_a_person_typed_is_never_cut_or_unticked(self):
        rows = [onboarding.candidate("term", f"old search {i}", "site", "") for i in range(20)]
        state = {**onboarding.initial({}, []), "terms": rows, "stage": "terms"}
        chosen = onboarding.choose(state, {"step": "terms", "manage": True, "terms": ["old search 1", "my own typed search", "another typed one"]}, [])
        read = onboarding.tidy_terms(chosen)["terms"]
        self.assertEqual(["old search 1", "my own typed search", "another typed one"], [r["term"] for r in read if r["selected"]])

    def test_of_two_equal_rows_the_ticked_one_stays(self):
        rows = [{**onboarding.candidate("term", "Rye bread", "site", ""), "selected": False}, onboarding.candidate("term", "rye bread", "user", "")]
        self.assertEqual([("rye bread", True)], [(r["term"], r["selected"]) for r in onboarding.tidy_terms({"terms": rows})["terms"]])


class ToDoTests(unittest.TestCase):
    CHECK = "Title tag present"

    def test_the_service_knows_every_title_a_to_do_was_saved_under(self):
        words = dashboard("(F,W,d)=>W.all.map(w=>[w[0],w[1],w[3]||''])", None)
        self.assertEqual(words, [list(row) for row in site_titles.TITLES], "copy the words of audit-words.js to connector/site_titles.py")
        for prefix, plain, older in words:
            step = fix_rules.rule_for(prefix)
            for title in filter(None, (plain, older, step and step[1])):
                todo = {"title": title, "finding_id": "next-step/x", "status": "done"}
                with self.subTest(check=prefix, title=title):
                    self.assertTrue(site_todos.covers(todo, prefix))

    def test_the_dashboard_knows_the_steps_of_the_plan(self):
        pairs = [[p, r[1]] for p, r in ((w, fix_rules.rule_for(w)) for w in dashboard("(F,W,d)=>W.all.map(w=>w[0])", None)) if r]
        self.assertEqual([], dashboard("(F,W,d)=>d.filter(([c,t])=>!F.todoFor(c,[{title:t}]))", pairs))

    def test_a_to_do_of_one_check_never_answers_for_another(self):
        product = {"title": "Some business details for search engines are incomplete", "status": "done",
                   "finding_id": site_todos.finding_id("Product structured data has its required fields")}
        optional = {"title": fix_rules.rule_for("hreflang return links")[1], "status": "skipped", "finding_id": site_todos.finding_id("hreflang x-default")}
        for todo, other in ((product, "Article structured data has its required fields"), (optional, "hreflang return links")):
            with self.subTest(other=other):
                self.assertFalse(site_todos.covers(todo, other))
                self.assertFalse(dashboard("(F,W,d)=>!!F.todoFor(d[0],[d[1]])", [other, todo]))

    def test_an_id_with_older_limits_is_still_the_same_check(self):
        todo = {"title": "x", "finding_id": "audit/title-length-30-60-chars"}
        self.assertTrue(site_todos.covers(todo, "Title length 15-110 chars"))
        self.assertTrue(dashboard("(F,W,d)=>!!F.todoFor(d[0],[d[1]])", ["Title length 15-110 chars", todo]))

    def test_the_optional_language_page_has_its_own_step(self):
        self.assertNotEqual(site_todos.title("hreflang x-default"), site_todos.title("hreflang return links"))

    def grouped(self, todos):
        rows = [{"id": i, "channel": "technical", "title": self.CHECK, "page": f"https://oat.example/{i}"} for i in ("h1", "h2")]
        audit = {"score_version": 2, "problems": [{"check": self.CHECK, "level": "fail", "pages": 2, "example_urls": [r["page"] for r in rows]}]}
        return dashboard("(F,W,d)=>(F.grouped(d[0],d[1],null,d[2])[0].todo||{}).id||null", [rows, audit, todos])

    def test_an_open_to_do_wins_and_one_finished_page_is_not_the_whole_problem(self):
        done = {"id": "one", "finding_id": "h1", "title": "x", "status": "done"}
        self.assertEqual("all", self.grouped([done, {"id": "all", "finding_id": "audit/title-tag-present", "title": "y", "status": "open"}]))
        self.assertIsNone(self.grouped([done]))
        self.assertEqual("one", self.grouped([{**done, "status": "open"}]))


class ForwardedTests(unittest.TestCase):
    def test_the_note_names_the_page_a_visitor_lands_on(self):
        with serve("mall.example", {"/stores/oat": PIGEON["/"], "/": PIGEON["/"]}, moved={"oat.example": "https://mall.example/stores/oat"}):
            out = tools.run_audit("https://oat.example/", 3)
        self.assertEqual(["https://mall.example/stores/oat"], [n["to"] for n in out["notes"] if n["kind"] == "forwarded"])


if __name__ == "__main__":
    unittest.main()
