"""Files a customer exports: every way of writing a number or a day gives the same totals, or a question. Never a guess."""
import asyncio
import os
import sys
import unittest

os.environ["CITEBASE_ALLOW_MEMORY"] = "1"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "connector"))
import customer_files as files  # noqa: E402
import history  # noqa: E402
import runner  # noqa: E402
import search_demand  # noqa: E402
import signals  # noqa: E402
import storage  # noqa: E402

# One month of visits, written by programs in different countries.
VISITS = {
    "English": 'Session source,Sessions,Key events,Total revenue,Date\nchatgpt.com,"1,204",12,"$1,199.90",11/03/2026\n'
               'google,"12,400",3,$0.50,11/25/2026\nperplexity.ai,8,1,19.90,11/25/2026\n',
    "British": 'Session source,Sessions,Key events,Total revenue,Date\nchatgpt.com,"1,204",12,"£1,199.90",03/11/2026\n'
               'google,"12,400",3,£0.50,25/11/2026\nperplexity.ai,8,1,19.90,25/11/2026\n',
    "German": 'Sitzung – Quelle;Sitzungen;Schlüsselereignisse;Gesamtumsatz;Datum\nchatgpt.com;1.204;12;1.199,90 €;03.11.2026\n'
              'google;12.400;3;0,50 €;25.11.2026\nperplexity.ai;8;1;19,90 €;25.11.2026\n',
    "French": 'Source de la session;Sessions;Événements clés;Revenu total;Date\nchatgpt.com;1\u202f204;12;1\u202f199,90\u00a0€;03/11/2026\n'
              'google;12\u202f400;3;0,50\u00a0€;25/11/2026\nperplexity.ai;8;1;19,90\u00a0€;25/11/2026\n',
    "Swiss": "Quelle\tSitzungen\tSchlüsselereignisse\tUmsatz\tDatum\nchatgpt.com\t1’204\t12\tCHF 1’199.90\t03.11.26\n"
             "google\t12’400\t3\tCHF 0.50\t25.11.26\nperplexity.ai\t8\t1\tCHF 19.90\t25.11.26\n",
    "Spanish": "Fuente de la sesión;Sesiones;Eventos clave;Ingresos totales;Mes\nchatgpt.com;1.204;12;1.199,90;nov. 2026\n"
               "google;12.400;3;0,50;noviembre 2026\nperplexity.ai;8;1;19,90;noviembre de 2026\n",
    "Italian": "Sorgente sessione;Sessioni;Eventi chiave;Entrate totali;Data\nchatgpt.com;1.204;12;1.199,90;3 nov 2026\n"
               "google;12.400;3;0,50;25 novembre 2026\nperplexity.ai;8;1;19,90;25-nov-26\n",
    "Dutch": "Sessiebron;Sessies;Belangrijke gebeurtenissen;Totale opbrengst;Datum\nchatgpt.com;1.204;12;€ 1.199,90;03-11-2026\n"
             "google;12.400;3;€ 0,50;25-11-2026\nperplexity.ai;8;1;€ 19,90;25-11-2026\n",
    "Portuguese": "Origem da sessão;Sessões;Eventos principais;Receita total;Mês\nchatgpt.com;1.204;12;R$ 1.199,90;2026-11\n"
                  "google;12.400;3;R$ 0,50;202611\nperplexity.ai;8;1;R$ 19,90;11/2026\n",
}
SEARCHES = {
    "English": 'Top queries,Clicks,Impressions,CTR,Position\nbest payroll software,12,"1,204",1.0%,8.3\nhow to run payroll,3,950,0.3%,14.6\n',
    "German": "Häufigste Suchanfragen;Klicks;Impressionen;CTR;Position\nbest payroll software;12;1.204;1,0 %;8,3\nhow to run payroll;3;950;0,3 %;14,6\n",
    "French": "Requêtes les plus fréquentes;Clics;Impressions;CTR;Position\nbest payroll software;12;1 204;1,0 %;8,3\nhow to run payroll;3;950;0,3 %;14,6\n",
    "Spanish": "Consultas principales;Clics;Impresiones;CTR;Posición\nbest payroll software;12;1.204;1,0%;8,3\nhow to run payroll;3;950;0,3%;14,6\n",
    "Italian": "Query più frequenti;Clic;Impressioni;CTR;Posizione\nbest payroll software;12;1.204;1,0%;8,3\nhow to run payroll;3;950;0,3%;14,6\n",
    "Dutch": "Populairste zoekopdrachten;Klikken;Vertoningen;CTR;Positie\nbest payroll software;12;1.204;1,0%;8,3\nhow to run payroll;3;950;0,3%;14,6\n",
    "Portuguese": "Principais consultas;Cliques;Impressões;CTR;Posição\nbest payroll software;12;1.204;1,0%;8,3\nhow to run payroll;3;950;0,3%;14,6\n",
}


def visits(text, style=None):
    return signals.summarise_traffic(signals.parse_traffic_csv(text), style)


def searches(text, style=None):
    return search_demand.summarise_search_demand(search_demand.parse_gsc_csv(text), ("acme",), style)


def table(heading, cells):
    return f"Source;Sessions;{heading}\n" + "".join(f"chatgpt.com;10;{c}\n" for c in cells)


class OneFilePerCountry(unittest.TestCase):
    def test_visits_give_the_same_totals_in_every_style(self):
        for name, text in VISITS.items():
            with self.subTest(name):
                out = visits(text)
                self.assertEqual((out["ai_visits"], out["all_visits"]), (1212, 13612))
                self.assertEqual(out["assistants"], [{"assistant": "ChatGPT", "visits": 1204, "conversions": 12.0, "revenue": 1199.9},
                                                     {"assistant": "Perplexity", "visits": 8, "conversions": 1.0, "revenue": 19.9}])
                self.assertEqual([(m["month"], m["all_visits"]) for m in out["by_month"]], [("2026-11", 13612)])

    def test_searches_give_the_same_totals_in_every_style(self):
        for name, text in SEARCHES.items():
            with self.subTest(name):
                out = searches(text)
                self.assertEqual((out["clicks"], out["impressions"]), (15, 2154))
                first = out["gaps"][0]
                self.assertEqual((first["query"], first["position"], first["ctr"]), ("best payroll software", 8.3, 0.01))

    def test_the_pages_tab_is_known_in_every_language(self):
        for heading in ("Top pages", "Häufigste Seiten", "Pages les plus populaires", "Páginas principales", "Pagine principali",
                        "Populairste pagina's", "Principais páginas"):
            self.assertEqual(searches(f"{heading};Clicks;Impressions\nhttps://acme.example/a;4;100\n")["kind"], "pages", heading)


class TwoWaysToRead(unittest.TestCase):
    def test_an_amount_that_can_be_read_both_ways_is_a_question_with_an_example(self):
        text = table("Revenue", ["1.204", "2.310"])
        with self.assertRaises(ValueError) as asked:
            visits(text)
        said = str(asked.exception)
        for part in ('"Revenue"', '"1.204" is 1204 or 1.204', '{"decimal": "comma"} for 1204', '{"decimal": "point"} for 1.204', "Nothing was saved"):
            self.assertIn(part, said)
        self.assertEqual(visits(text, {"decimal": "comma"})["assistants"][0]["revenue"], 3514.0)
        self.assertEqual(visits(text, {"decimal": "point"})["assistants"][0]["revenue"], 3.51)

    def test_the_other_columns_of_the_file_settle_an_amount(self):
        self.assertEqual(visits("Source;Sessions;Revenue\nchatgpt.com;1.500;1.204\n")["assistants"][0]["revenue"], 1204.0)
        self.assertEqual(visits('Source,Sessions,Revenue\nchatgpt.com,"1,500","1,204"\n')["assistants"][0]["revenue"], 1204.0)

    def test_a_visit_is_never_a_fraction_so_whole_thousands_need_no_question(self):
        out = visits("Source;Sessions\nchatgpt.com;1.204\ngoogle;2.310\n")
        self.assertEqual((out["ai_visits"], out["all_visits"]), (1204, 3514))
        self.assertEqual(out["read_as"]["number_example"], {"written": "1.204", "read": 1204.0})

    def test_a_position_and_a_click_rate_are_never_thousands(self):
        out = searches("Query;Clicks;Impressions;CTR;Position\nbest payroll tool;1;100;1.250%;8.345\n")
        self.assertEqual((out["top_questions"][0]["position"], out["top_questions"][0]["ctr"]), (8.3, 0.0125))

    def test_two_styles_in_one_column_are_refused(self):
        with self.assertRaisesRegex(ValueError, 'two ways: "8,5" and "1.5"'):
            visits(table("Revenue", ["8,5", "1.5"]))
        with self.assertRaisesRegex(ValueError, 'two ways: "25/11/2026" and "11/25/2026"'):
            visits(table("Date", ["25/11/2026", "11/25/2026"]))

    def test_days_that_can_be_read_both_ways_are_a_question(self):
        text = table("Date", ["03/11/2026", "04/11/2026"])
        with self.assertRaises(ValueError) as asked:
            visits(text)
        for part in ('"03/11/2026" is 3 November 2026 or 11 March 2026', '{"dates": "day first"} for 3 November', '{"dates": "month first"} for 11 March'):
            self.assertIn(part, str(asked.exception))
        self.assertEqual(visits(text, {"dates": "day first"})["by_month"][0]["month"], "2026-11")
        self.assertEqual([m["month"] for m in visits(text, {"dates": "month first"})["by_month"]], ["2026-03", "2026-04"])
        self.assertEqual(visits(table("Date", ["11/11/2026"]))["by_month"][0]["month"], "2026-11")

    def test_what_the_file_proves_beats_the_answer(self):
        self.assertEqual(visits(table("Date", ["25/11/2026", "03/11/2026"]), {"dates": "month first"})["by_month"][0]["ai_visits"], 20)

    def test_a_wrong_answer_is_refused_with_an_example(self):
        for bad in ("comma", {"decimal": ","}, {"dates": "dd/mm"}, {"number": "comma"}):
            with self.assertRaisesRegex(ValueError, "file_style.*for example"):
                visits(table("Revenue", ["1"]), bad)


class OneCell(unittest.TestCase):
    def test_every_way_of_writing_one_number(self):
        for text, number in (("1,234.56", 1234.56), ("1.234,56", 1234.56), ("1 234,56", 1234.56), ("1'234.50", 1234.5), ("€ 1.234,56", 1234.56),
                             ("1.234,56 €", 1234.56), ("US$1,234.56", 1234.56), ("USD 1,234.56", 1234.56), ("kr. 12,50", 12.5), ("12,50 zł", 12.5),
                             ("-€5.25", -5.25), ("€ -5.25", -5.25), ("(12.50)", -12.5), ("−3,5", -3.5), ("5,25-", -5.25), ("8,3%", 8.3),
                             ("1.234.567", 1234567), ("1,20,400.50", 120400.5), ("0,123", 0.123), (".5", 0.5), ("007", 7), (19.99, 19.99), (1.204, 1.204)):
            with self.subTest(text):
                found = files.shape(text)
                self.assertEqual(files.valued(found, found.decimal), number)

    def test_what_is_no_number_is_never_made_into_one(self):
        for text in ("n/a", "", None, True, "1.2K", "12 ms", "03.11.2026", "1.2.3", "abc12", "1,2,3", "9" * 400, "tel 030 1234", "."):
            found = files.shape(text)
            self.assertTrue(found is None or files.valued(found, None) is None, text)


class NothingLeftOutInSilence(unittest.TestCase):
    def test_every_row_counts_also_the_last_of_many(self):
        text = "source,sessions\n" + "google,1\n" * 6000 + "chatgpt.com,777\n"
        out = visits(text)
        self.assertEqual((out["ai_visits"], out["all_visits"], out["rows_read"]), (777, 6777, 6001))
        self.assertEqual(searches("query,clicks\n" + "a b c,1\n" * 6000)["clicks"], 6000)

    def test_a_file_over_the_limit_is_refused_with_its_real_size(self):
        with self.assertRaisesRegex(ValueError, r"Send at most 100,000 rows; this export has 100,001"):
            signals.summarise_traffic([{"source": "x", "sessions": 1}] * 100_001)

    def test_what_was_left_out_is_said(self):
        out = visits("Source;Sessions;Revenue;Date\nchatgpt.com;10;-2,50;2026-11-01\nchatgpt.com;;5;2026-11-01\n;40;;2026-11-01\ngoogle;1.2K;;2026-11-02\n"
                     "Source;Sessions;Revenue;Date\nchatgpt.com;5;gift;soon\nTotal;55;2,50;\n")
        said = out["read_as"]
        self.assertEqual(said["left_out"], {"no_count": 2, "no_source": 1, "totals_line": 1, "dates": 1, "revenue": 1})
        self.assertEqual((said["rows_in_file"], said["rows_read"], out["all_visits"], out["ai_visits"]), (6, 2, 15, 15))
        self.assertEqual(out["assistants"][0]["revenue"], -2.5)  # a refund is taken off
        for part in ("2 of 6 rows read", "2 rows without a count", "1 row without a source", "1 row with the file's own total",
                     "1 row whose date could not be read"):
            self.assertIn(part, said["note"])

    def test_a_search_for_total_is_kept_and_a_line_of_totals_is_not(self):
        rows = "query;clicks;impressions\npayroll;10;100\nbest payroll tool;5;50\n"
        self.assertEqual(searches(rows + "total;15;150\n")["clicks"], 15)
        self.assertEqual(searches(rows + "total;4;150\n")["clicks"], 19)

    def test_numbers_that_cannot_be_read_never_become_no_visits(self):
        with self.assertRaisesRegex(ValueError, '"Sessions", for example "many"'):
            visits("Source;Sessions\nchatgpt.com;many\n")

    def test_a_decimal_comma_that_breaks_the_columns_is_refused(self):
        with self.assertRaisesRegex(ValueError, "Line 3 has more cells than the heading line"):
            searches("query,clicks,impressions,position\npayroll,1,10,8\nbest payroll,1,10,8,3\n")
        self.assertEqual(searches("query,clicks,impressions\npayroll,1,10,,\n")["clicks"], 1)

    def test_two_columns_with_one_name_are_refused_only_when_they_differ(self):
        with self.assertRaisesRegex(ValueError, 'two columns called "Sessions"'):
            visits("Source,Sessions,Sessions\nchatgpt.com,1,2\n")
        self.assertEqual(visits("Source,Sessions,Sessions\nchatgpt.com,2,2\n")["ai_visits"], 2)

    def test_visits_and_users_are_never_mixed(self):
        out = visits("Source,Users,Sessions\nchatgpt.com,100,1\ngoogle,100,\n")
        self.assertEqual((out["all_visits"], out["read_as"]["left_out"]), (1, {"no_count": 1}))

    def test_the_preview_shows_how_the_first_rows_were_read(self):
        said = visits(VISITS["German"])["read_as"]
        self.assertEqual(said["first_rows"][0], {"source": "chatgpt.com", "visits": 1204.0, "month": "2026-11", "conversions": 12.0, "revenue": 1199.9})
        self.assertEqual((said["number_style"], said["date_style"], said["totals"]), ("decimal comma", "day first", {"visits": 13612, "ai_visits": 1212}))
        self.assertEqual(said["columns"]["visits"], "Sitzungen")
        self.assertEqual(said["note"], "3 of 3 rows read. 1.204 was read as 1204. 03.11.2026 was read as 2026-11.")


class ThroughTheTool(unittest.TestCase):
    def setUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)

    def save(self, **sent):
        return asyncio.run(runner.run_tool("save_results", {"project": "acme-site", **sent}))

    def test_a_question_saves_nothing_and_the_answer_finishes_it(self):
        text = table("Revenue", ["1.204"])
        with self.assertRaisesRegex(ValueError, "file_style"):
            self.save(traffic_csv=text)
        self.assertEqual(self.backend.data, {})
        self.assertEqual(self.save(traffic_csv=text, file_style={"decimal": "comma"})["ai_traffic"]["assistants"][0]["revenue"], 1204.0)

    def test_the_preview_is_shown_once_and_never_saved(self):
        out = self.save(traffic_csv=VISITS["German"], gsc_csv=SEARCHES["French"])
        self.assertIn("rows read", out["ai_traffic"]["read_as"]["note"])
        self.assertIn("rows read", out["search_demand"]["read_as"]["note"])
        self.assertIn("read_as.note", out["next"])
        self.assertNotIn("read_as", str(self.backend.data))
        self.assertNotIn("read_as", str(asyncio.run(history.history("acme-site"))))

    def test_the_total_line_of_google_analytics_is_left_out(self):
        text = "Session source,Sessions,Total revenue\nchatgpt.com,40,1.50\ngoogle,60,2.00\n,100,3.50,Grand total\n"
        saved = self.save(traffic_csv=text)["ai_traffic"]
        self.assertEqual((saved["assistants"][0]["visits"], saved["read_as"]["left_out"], saved["read_as"]["rows_read"]), (40, {"totals_line": 1}, 2))
        with self.assertRaisesRegex(ValueError, "more cells than the heading"):
            self.save(traffic_csv=text.replace("Grand total", "7"))

    def test_a_search_that_starts_with_a_number_sign_is_read(self):
        head = "# ----\n# Searches, 1 to 30 November\n# ----\n"
        text = head + "Top queries,Clicks,Impressions,CTR,Position\n#1 payroll software,8,100,8%,3\npayroll,1,50,2%,9\n# end of the first table\n"
        saved = self.save(gsc_csv=text)["search_demand"]
        self.assertEqual((saved["clicks"], saved["read_as"]["rows_read"], saved["read_as"]["rows_in_file"]), (9, 2, 2))
        short = "Top queries,Clicks,Impressions\n#1 plumber,5\nplumber,2,10\n"
        said = self.save(gsc_csv=short)["search_demand"]  # a row without a number is named, not dropped in silence
        self.assertEqual((said["clicks"], said["read_as"]["rows_in_file"], sum(said["read_as"]["left_out"].values())), (2, 2, 1))
        numbered = "#,Top queries,Clicks,Impressions\n1,payroll,3,50\n2,payslip,4,60\n"
        self.assertEqual(self.save(gsc_csv=numbered)["search_demand"]["clicks"], 7)

    def test_a_comparison_of_two_periods_is_refused_with_the_way_out(self):
        with self.assertRaisesRegex(ValueError, "choose one period"):
            self.save(gsc_csv="Top queries,Last 3 months Clicks,Previous 3 months Clicks\npayroll,8,6\n")

    def test_excels_own_first_line_is_skipped(self):
        for first in ("sep=;", '"sep=;"', "SEP=;"):
            self.assertEqual(self.save(gsc_csv=first + "\nTop queries;Clicks;Impressions\npayroll;8;60\n")["search_demand"]["clicks"], 8, first)

    def test_a_week_counts_in_its_month(self):
        text = "Session source,Sessions,Date\nchatgpt.com,40,2026-11-02 - 2026-11-08\nchatgpt.com,2,2026-11-30 - 2026-12-06\n"
        saved = self.save(traffic_csv=text)["ai_traffic"]
        self.assertEqual((saved["read_as"]["first_rows"][0]["month"], saved["read_as"]["left_out"]), ("2026-11", {"dates": 1}))

    def test_an_answer_without_a_file_is_refused(self):
        with self.assertRaisesRegex(ValueError, "together with that file"):
            self.save(brand={"name": "Acme"}, file_style={"decimal": "comma"})


if __name__ == "__main__":
    unittest.main()
