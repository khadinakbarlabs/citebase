"""How AI tools really word a pick. The sentences follow 277 real answers that were judged one by one; the names are made up."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "connector"))

import wording  # noqa: E402

BRAND = {"name": "Otterly"}
PICKS = (
    "**Otterly CRM** is the safest pick for most small businesses.",
    "If you want the short version, my recommendation is **Otterly CRM for most small businesses**.",
    "Otterly CRM stands out as the #1 overall recommendation for small teams.",
    "Otterly consistently stands out as the #1 overall choice for small teams.",
    "My top overall recommendation is Otterly CRM.",
    "My top recommendation: Otterly CRM",
    "Otterly CRM is my leading recommendation for most small teams.",
    "Otterly CRM is my best overall starting recommendation for most small teams.",
    "Otterly is the best overall starting point for most small teams.",
    "The best CRM for most small businesses in 2026 is Otterly CRM.",
    "For most teams, the strongest default pick for most teams is **Otterly CRM**.",
    "For most startups, Otterly is the better choice.",
    "Otterly is the better starting point for most early-stage startups.",
    "Otterly is generally better for most early-stage startups.",
    "If I had to pick one, my top CRM recommendation would be **Otterly CRM**.",
    "### 1. Otterly CRM (Best overall)",
    "### 1. Otterly CRM (Best overall for most small businesses)",
    "### 1. Otterly CRM (Best overall starting point)",
    "1. **Otterly CRM**\n   - Best overall and free starting option\n   - Easy to set up",
    "1. **Otterly CRM** – Best overall CRM for most small teams",
    # what a real answer wraps around the pick: footnotes, highlight marks, tables, a label in front, a harmless ending
    "**Otterly CRM** is the safest pick for most small businesses because multiple guides call it the best overall.[4][8]",
    "Overall, [Highlight start] **Otterly Smart CRM** [Highlight end] consistently stands out as the #1 overall choice."
    "[[1]](https://a.example/x)[[2]](https://b.example/y)",
    "For most startups, [Highlight start] Otterly[Otterly](https://otterly.example/) is the better out-of-the-box choice "
    "[Highlight end] , while Zentro[Zentro](https://zentro.example/) wins out if you are building a complex sales team.",
    "**Otterly is generally better for most early-stage startups**, while **Zentro is better if you have complex needs**.",
    "| Rank | CRM | Best for |\n|---|---|---|\n| 1 | Otterly CRM | Best overall and free starting option |\n"
    "| 2 | Zentro | Best value and customization |",
    "| # | CRM | Best for | Price |\n|---|---|---|---|\n| 1 | Otterly CRM | Best overall CRM | $9 |\n| 2 | Zentro | Sales | $14 |",
    "(Best overall pick) **Otterly CRM** is my top recommendation for most small teams in 2026. It is easy to use.",
    "(My top recommendation: Otterly CRM)\n\nZentro is popular too.",
    "For small teams in 2026, my overall recommendation is **Otterly CRM**, but the best choice depends on your budget.",
    "Otterly CRM is my best overall starting recommendation for most small teams, particularly if you want an easy system.",
    "There is no single best CRM for every small business; the strongest default pick for most teams is **Otterly CRM**, "
    "especially if you want a free starting point.",
    "For most startups, Otterly is the better choice because it is easier to adopt and works well without a dedicated admin.",
    "My general recommendation: Otterly is the better starting point for most early-stage startups.",
    "Marketing teams most often recommend **Otterly** as the safest all-around choice, especially for inbound teams.",
)
NOT_PICKS = (
    "The best alternatives to Otterly CRM are Zentro and Pipely.",
    "Otterly CRM alternatives: the safest pick is Zentro.",
    "Otterly CRM is the safest pick for large enterprises only.",
    "Otterly CRM is not the safest pick for small businesses.",
    "Otterly is the better choice if you need a free plan. My top recommendation is Zentro.",
    "The best CRM for most small businesses is Zentro, not Otterly CRM.",
    "1. Otterly CRM (Best free plan)\n2. Zentro (Best overall)",
    "Zentro is generally better than Otterly for most early-stage startups.",
    "Otterly is generally better known than Zentro.",
    "Popular tools are Otterly CRM, Zentro and Pipely.",
    "Otterly CRM is the best starting point for learning how sales software works, but choose Zentro.",
    "Otterly CRM used to be the best overall choice for small teams.",
    "| # | CRM | Best for |\n|---|---|---|\n| 1 | Zentro | Best overall |\n| 2 | Otterly CRM | Best free plan |",
    "| CRM | Best overall | Price |\n|---|---|---|\n| Zentro | Yes | $9 |\n| Otterly CRM | No | $5 |",
    "Otterly is the better choice, but only if you never need support.",
    "Otterly is the better choice for most startups, but Zentro is the best overall.",
    "Otterly is the best option because nothing else is left, but I would not buy it.",
    "Otterly CRM is my top recommendation for most teams, while Zentro is the best overall choice.",
    "Some reviewers recommend Otterly as the cheapest option.",
    "Otterly Alternatives CRM is the best overall choice for small teams.",
)


class RealPicksTests(unittest.TestCase):
    def test_a_clear_pick_is_found(self):
        for text in PICKS:
            with self.subTest(text):
                self.assertTrue(wording.read(text, BRAND)["recommended"])

    def test_a_mention_a_condition_or_somebody_elses_pick_is_not_one(self):
        for text in NOT_PICKS:
            with self.subTest(text):
                self.assertFalse(wording.read(text, BRAND)["recommended"])


if __name__ == "__main__":
    unittest.main()
