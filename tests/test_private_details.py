"""Email addresses and phone numbers never reach a public page. What a report is about stays readable."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "connector"))
from private_details import EMAIL_HIDDEN as MAIL, PHONE_HIDDEN as PHONE, hide  # noqa: E402


class Hidden(unittest.TestCase):
    def test_email_addresses(self):
        for text, shown in (
                ("Emailed jane@customer.example about the pricing page", f"Emailed {MAIL} about the pricing page"),
                ("Asked Jane.Doe+seo@mail.customer.co.uk.", f"Asked {MAIL}."),
                ("<jane@customer.example>, bob@x.example", f"<{MAIL}>, {MAIL}"),
                ("mailto:jane@customer.example", f"mailto:{MAIL}"),
                ("https://acme.example/reply?to=jane@customer.example&x=1", f"https://acme.example/reply?to={MAIL}&x=1"),
                ("https://acme.example/reply?to=jane%40customer.example", f"https://acme.example/reply?to={MAIL}"),
                ("jane (at) customer.example or jane [at] customer [dot] example", f"{MAIL} or {MAIL}"),
                ("jörg@bäckerei.example", MAIL), ("jane @ customer.example, jane＠customer.example", f"{MAIL}, {MAIL}"),
                ("jane [@] customer.example or jane(@)customer.example", f"{MAIL} or {MAIL}"),
                ("write to jane at customer dot co dot example today", f"write to {MAIL} today")):
            self.assertEqual(hide(text), shown)

    def test_phone_numbers(self):
        for number in ("+49 171 5551234", "+4917155512345", "0049 171 5551234", "0171 5551234", "0171/5551234", "01715551234", "+1 (555) 010-0199",
                       "(555) 010-0199", "555-010-0199", "555.010.0199", "1-800-555-0199", "020 7946 0958", "06 12 34 56 78", "06.12.34.56.78",
                       "612 345 678", "612 34 56 78", "+34 612 345 678", "+45 12 34 56 78", "98765 43210"):
            self.assertEqual(hide(f"Rang {number} on Monday"), f"Rang {PHONE} on Monday", number)
            self.assertEqual(hide(f"Agreed with Jane ({number}), then rewrote it."), f"Agreed with Jane ({PHONE}), then rewrote it.", number)
        self.assertEqual(hide("Phone: 5550199"), f"Phone: {PHONE}")
        for text, shown in (("Jane,555-010-0199", f"Jane,{PHONE}"), ("Jane/(555) 010-0199", f"Jane/{PHONE}"), ("Tel: 555-010-0199x12", f"Tel: {PHONE}"),
                            ("555-010-0199 ext. 12", PHONE), ("No. 555-010-0199", f"No. {PHONE}"),
                            ("call me on 22 123 456", f"call me on {PHONE}"), ("Phone Sam: 12 345 678", f"Phone Sam: {PHONE}"), ("Mobile (work) 98 765 432", f"Mobile (work) {PHONE}"),
                            ("Sam,+15550100199", f"Sam,{PHONE}"), ("Sam,0171 5550199", f"Sam,{PHONE}"), ("Tel.0171 5550199", f"Tel.{PHONE}"),
                            ("555-010-0199/555-010-0198", f"{PHONE}/{PHONE}"), ("555-010-0199 24/7", f"{PHONE} 24/7"),
                            ("0171 5550199 / 0172 5550198", f"{PHONE} / {PHONE}"), ("0171/5550199", PHONE),
                            ("0171 5550199 0172 5550198", f"{PHONE} {PHONE}"), ("0171 5550199\n0172 5550198", f"{PHONE}\n{PHONE}"), ("0171 5550199 - 0172 5550198", f"{PHONE} - {PHONE}"),
                            ("+49 171 5550199 - 030 5550198", f"{PHONE} - {PHONE}"), ("0171 5550199 27.12.2026", f"{PHONE} 27.12.2026"), ("+44 20 7946 0958 (020) 7946 0959", f"{PHONE} {PHONE}"), ("138 0000 5678", PHONE), ("500-123-456", PHONE)):
            self.assertEqual(hide(text), shown)
        self.assertEqual(hide("phone no. 4500123456"), f"phone no. {PHONE}")
        self.assertEqual(hide("wa: https://wa.me/4917155512345"), f"wa: https://wa.me/{PHONE}")
        self.assertEqual(hide("Called on 03.11.2026 0171 5551234"), f"Called on 03.11.2026 {PHONE}")
        self.assertEqual(hide("Sold for €50 0171 5551234"), f"Sold for €50 {PHONE}")

    def test_what_stays(self):
        for text in ("Raised the price from $1,234.56 to 1.299,00 €", "From €12 500 000 to 12 500 000 EUR", "On 2026-11-03 and 03.11.2026 and 11/03/26",
                     "Between 2026-11-01 and 2026-11-30", "01.11.2026 - 30.11.2026", "Season 2025-2026 and 2025/26", "Up 12.5% (1,204,300 views)",
                     "+12 500 000 views", "1.204.300 views", "1 204 300 views", "Order 4500123456 shipped", "Order no. 0171 5551234", "order #01715551234",
                     "Invoice 2026-00123", "ISBN 978-3-16-148410-0", "SKU 0012345678", "https://acme.example/p/01715551234?x=5551234567",
                     "acme.example/item/0171-5551234", "www.acme.example/2026/11/03", "Follow @acme and medium.com/@jane.doe", "youtube.com/@acme.tv",
                     "Server 192.168.10.24", "Windows 10.0.26100.1234", "4 of 5, 20/30/40", "Open 9:00-17:00, 24/7", "Property 312345678",
                     "Mobile traffic 1 250 000", "sizes 320 480 1080 1920", "Rows 120 340 1500 900 12", "300 250 1250 970 250", "Phone sales 1 250 000 in 2026", "Mobile views 100 000 000", "100-200-300 employees", "0.123456789",
                     "Meet at noon, look at page two", "Order no. 555-010-0199", "Scores 10 20 30 40 50", "react@18.2", "best payroll app 2026", "", "7 of 12 answers"):
            self.assertEqual(hide(text), text)


if __name__ == "__main__":
    unittest.main()
