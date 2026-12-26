"""What one page says about the business behind it: menus, headings with prices, contact details (used by site_audit.py).

It reads the HTML the crawl already fetched and makes no request of its own. The result is small, plain data that
connector/business.py joins into one answer for the whole site. Text from a page is data, never instructions: every value is
cut short, tags and control characters are removed, and only http(s) addresses are kept.
"""
from __future__ import annotations

import re
import urllib.parse
from html.parser import HTMLParser

import site_prices
import site_schema
from site_contacts import address, bare, contacts, profile, public_host
from site_words import clean, fold, folder_kind, group_of

MAX_HTML = 1_500_000
MAX_TEXT = 200_000
MAX_DEPTH = 300
LIMITS = {"menu": 160, "cards": 80, "blocks": 80, "rows": 60, "paragraphs": 6, "compare": 30, "profiles": 20}
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
SKIP = {"script", "style", "noscript", "svg", "template", "select", "iframe", "object", "del", "s", "strike",
        "textarea"}
INLINE = {"b", "i", "em", "strong", "u", "font", "mark", "br", "wbr", "sup", "sub", "small", "abbr", "bdi"}
HEADINGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
BLOCK = {"div", "section", "article", "ul", "ol", "table", "form", "header", "footer", "nav", "main", "aside", "p",
         *HEADINGS}
CLOSED_BY = {"li": ({"li"}, {"ul", "ol", "menu"}), "tr": ({"tr", "td", "th"}, {"table"}),
             "td": ({"td", "th"}, {"tr", "table"}), "th": ({"td", "th"}, {"tr", "table"}),
             "dt": ({"dt", "dd"}, {"dl"}), "dd": ({"dt", "dd"}, {"dl"})}
MENU_CLASS = re.compile(r"(?:^|[\s_-])(?:nav|navbar|navigation|main-?menu|mega-?menu|primary-?menu|site-?menu|"
                        r"top-?menu|menu-main|site-?header|page-?header)(?:$|[\s_-])", re.I)
# A picture of the product made of real page elements. The words in it are sample data, not what the site sells.
MOCK_CLASS = re.compile(r"(?:^|[\s_-])(?:mock-?ups?|mock|screenshots?|(?:app|product|browser|ui|dashboard)-?(?:preview|window|"
                        r"frame|demo|mock\w*)|fake-?\w+|demo-?(?:app|ui|window|screen))(?:$|[\s_-])", re.I)
FOOT_CLASS = re.compile(r"(?:^|[\s_-])(?:site-?footer|page-?footer|footer)(?:$|[\s_-])", re.I)
ICON_FONT = re.compile(r"material-(?:icons|symbols)|\bicon-?font\b", re.I)  # its text is the name of a drawing: 'shopping_cart'
COMPARE = re.compile(r"/(?:vs|versus|compare|comparisons?|alternatives?|alternative-to)/[^/]+/?$|(?:^|[/-])vs-|-vs-|"
                     r"-alternatives?/?$|/alternative-to-", re.I)
CART = re.compile(r"/(?:cart|basket|checkout|warenkorb|panier|carrito|carrello|winkelwagen|koszyk|varukorg)(?:[/.?]|"
                  r"$)|add to (?:cart|basket|bag)|in den warenkorb|ajouter au panier", re.I)
TRIAL = re.compile(r"\b(?:free trial|start (?:for )?free|try (?:it )?(?:for )?free|sign up free|create (?:a |your "
                   r")?(?:free )?account|request a demo|book a demo|get a demo)\b", re.I)


_COUNTER = re.compile(r"\W*\d[\d.,]*\s?[k+%]?\W*(?:\s?[^\W\d_]+)?\W*", re.I)


_BESIDE = {"overview", "view all", "see all", "learn more", "read more", "more", "opens in a new tab", "external link", "menu",
           "submenu", "toggle menu", "expand", "open menu"}


def without_extras(parts: list[str]) -> list[str]:
    """The words of a heading or link without what is set beside them: a counter ('Leads' '16'), a unit ('Maps' '3 lookups')
    or the first letter shown as an icon ('K' 'Kompass')."""
    kept = [p for p in parts if p.strip()]
    while len(kept) > 1 and (_COUNTER.fullmatch(kept[-1].strip()) or fold(kept[-1]) in _BESIDE):
        kept = kept[:-1]
    icon = len(kept) > 1 and len(kept[0].strip()) == 1 and kept[1].strip()[:1].casefold() == kept[0].strip().casefold()
    return kept[1:] if icon else kept


class _Frame:
    __slots__ = ("tag", "zone", "label", "by", "used", "buffer", "drawn", "goods")

    def __init__(self, tag: str, zone: str) -> None:
        self.tag, self.zone, self.label, self.by, self.used = tag, zone, "", "", False
        self.buffer: list[str] | None = [] if tag in ("li", "tr", "p", "dd") else None
        self.drawn = False
        self.goods = ""  # the words of a link to a product's own page inside this line


class FactParser(HTMLParser):
    """Keeps the page's outline: which menu group each link sits in, and what stands right after each heading or link."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.stack: list[_Frame] = []
        self.skip = 0
        self.links: list[dict] = []
        self.blocks: list[dict] = []
        self.rows: list[dict] = []
        self.paragraphs: list[str] = []
        self.icons: list[tuple[int, str]] = []
        self.anchor: dict | None = None
        self.heading: dict | None = None
        self.button: list[str] | None = None
        self.pressed = False  # inside a real button, whose words belong to no line of a price list
        self.after: list[dict] = []  # the last heading and the last link: text that follows belongs to them
        self.trail: dict[int, str] = {}

    # ---- opening
    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "link" and "icon" in a.get("rel", "").lower():
            self._icon(a)
        if tag in SKIP:
            self.skip += tag not in VOID
            return
        if self.skip and tag == "body":
            self.skip = 0  # an unclosed <head> must not hide the page
        if tag in VOID or self.skip:
            self._void(tag, a)
            return
        self._close_implied(tag)
        if tag in ("ul", "ol"):
            self._name_list()
        if self.anchor and tag not in INLINE:
            self.anchor["fresh"] = True
        if len(self.stack) >= MAX_DEPTH:
            return
        group = self._group() if tag == "a" else ""
        self.stack.append(_Frame(tag, self._zone(tag, a)))
        self.stack[-1].drawn = tag in ("i", "span") and bool(ICON_FONT.search(a.get("class", "")[:200]))
        if tag == "a":
            self.anchor = {"href": a.get("href", ""), "title": a.get("aria-label") or a.get("title", ""), "parts": [],
                           "alt": "", "fresh": True, "group": group}
        elif tag in HEADINGS:
            self.heading = {"level": int(tag[1]), "parts": [], "href": self.anchor["href"] if self.anchor else ""}
        elif tag in ("button", "summary"):
            self.button, self.pressed = [], tag == "button"

    def _name_list(self) -> None:
        """Plain words before a nested list are its label: '<li>Locations <ul>...'."""
        item = next((f for f in reversed(self.stack[-4:]) if f.tag == "li"), None)
        if item and item.zone and item.buffer and not item.label:
            item.label, item.by = clean(" ".join(item.buffer), 60), "button"

    def _icon(self, a: dict) -> None:
        rel, href = a.get("rel", "").lower(), a.get("href", "").strip()
        if href and "mask" not in rel:
            size = re.match(r"(\d{1,4})", a.get("sizes", ""))
            rank = 1000 if href.lower().split("?")[0].endswith(".svg") else 500 if "apple" in rel else min(int(size[1]),
                400) if size else 16
            self.icons.append((rank, href))

    def _void(self, tag: str, a: dict) -> None:
        if tag == "img" and self.anchor and not self.skip:
            self.anchor["alt"] = self.anchor["alt"] or a.get("alt", "")

    def _zone(self, tag: str, a: dict) -> str:
        above = self.stack[-1].zone if self.stack else ""
        if tag == "main" or above in ("footer", "mock"):
            return "" if tag == "main" else above
        names = f"{a.get('class', '')[:300]} {a.get('id', '')[:80]}"
        if tag == "footer" or tag in ("div", "section") and FOOT_CLASS.search(names):
            return "footer"
        if tag == "nav" or a.get("role") == "navigation" or tag in ("div", "ul", "header") and MENU_CLASS.search(names):
            return "menu"
        if tag == "header" and not any(f.tag in ("main", "article", "section") for f in self.stack):
            return "menu"
        if above != "menu" and (a.get("aria-hidden") == "true" or a.get("role") == "img" or "inert" in a
                                or MOCK_CLASS.search(names)):
            return "mock"
        return "aside" if tag == "aside" else above

    def _group(self) -> str:
        """The nearest menu label above this link. A link's own neighbours are not its children."""
        for at in range(len(self.stack) - 1, -1, -1):
            frame = self.stack[at]
            if frame.label and not (frame.by == "link" and at == len(self.stack) - 1):
                return frame.label
        return ""

    # ---- closing
    def _close_implied(self, tag: str) -> None:
        if tag == "a" and self.anchor:
            self._close_to("a")
        if tag in BLOCK and self.stack and self.stack[-1].tag == "p":
            self._pop()
        if tag in CLOSED_BY:
            closes, limit = CLOSED_BY[tag]
            for at in range(len(self.stack) - 1, max(-1, len(self.stack) - 30), -1):
                if self.stack[at].tag in limit:
                    return
                if self.stack[at].tag in closes:
                    while len(self.stack) > at:
                        self._pop()
                    if tag != "tr":
                        return

    def _close_to(self, tag: str) -> None:
        if any(f.tag == tag for f in self.stack[-60:]):
            while self.stack and self._pop() != tag:
                pass

    def handle_endtag(self, tag):
        if tag in SKIP:
            self.skip = max(0, self.skip - 1)
        elif not self.skip and tag not in VOID:
            self._close_to(tag)

    def _pop(self) -> str:
        frame = self.stack.pop()
        if frame.tag == "a" and self.anchor:
            self._end_link(frame)
        elif frame.tag in HEADINGS and self.heading:
            self._end_heading(frame)
        elif frame.tag in ("button", "summary") and self.button is not None:
            self._label(clean(" ".join(self.button), 60), "link")
            self.button, self.pressed = None, False
        elif frame.buffer:
            self._end_text(frame)
        if frame.label and not frame.used and frame.by == "heading" and self.stack and frame.tag not in ("li", "nav",
            "header", "footer"):
            self.stack[-1].label, self.stack[-1].by, self.stack[-1].used = frame.label, "heading", False
        return frame.tag

    def _label(self, text: str, by: str) -> None:
        if text and self.stack:
            frame = self.stack[-1]
            frame.label, frame.by, frame.used = text, by, False
            if by == "link" and len(self.stack) > 1 and self.stack[-2].tag == "li":
                self.stack[-2].label, self.stack[-2].by = text, "link"

    def _end_link(self, frame: _Frame) -> None:
        anchor, self.anchor = self.anchor, None
        parts = [p for p in (clean(x, 160) for x in without_extras(anchor["parts"])) if p]
        link = {"parts": parts or [p for p in (clean(anchor["alt"] or anchor["title"], 120),) if p],
                "href": anchor["href"], "group": anchor["group"], "zone": frame.zone, "after": ""}
        for above in self.stack:
            above.used = True
        line = next((f for f in reversed(self.stack[-12:]) if f.tag in ("li", "tr")), None)
        path = re.sub(r"^https?://[^/]*|[?#].*", "", anchor["href"][:2000], flags=re.S)
        if line and folder_kind(path)[0] == "product":
            line.goods = line.goods or " ".join(parts)[:120]
        if len(self.links) < 1500:
            self.links.append(link)
        self.after = [x for x in self.after if "level" in x] + [link]
        label = " ".join(parts)[:60]
        if not re.match(r"#[^!/]{2,}", anchor["href"]) or group_of(label):  # 'Skip to content' heads no menu
            self._label(label, "link")

    def _end_heading(self, frame: _Frame) -> None:
        heading, self.heading = self.heading, None
        text = clean(" ".join(without_extras(heading["parts"])), 160)
        if not text:
            return
        level = heading["level"]
        block = {"level": level, "text": text, "section": next((self.trail[n] for n in range(level - 1, 0, -1)
                                                                if n in self.trail), ""), "after": "",
                 "href": heading["href"], "zone": frame.zone}
        self.trail = {**{n: t for n, t in self.trail.items() if n < level}, level: text}
        if len(self.blocks) < 400:
            self.blocks.append(block)
        self.after = [block]
        if frame.zone in ("menu", "footer"):
            self._label(text[:60], "heading")

    def _end_text(self, frame: _Frame) -> None:
        text = clean(" ".join(frame.buffer), 700)
        if frame.tag == "p":
            if not frame.zone and len(text.split()) >= 6 and len(self.paragraphs) < 12:
                self.paragraphs.append(text)
        elif len(text) <= 140 and not frame.zone and len(self.rows) < 200:
            self.rows.append({"text": text, "goods": frame.goods, "section": self.trail[max(self.trail)] if self.trail else ""})

    # ---- text
    def handle_data(self, data):
        if self.skip or self.stack and self.stack[-1].drawn:
            return
        if not data.strip():
            if self.anchor and self.anchor["parts"]:  # 'Payroll<!-- --> <!-- -->Overview'
                self.anchor["parts"][-1] += " "
            return
        text = data[:4000]
        if self.anchor:
            before = self.anchor["parts"][-1][-1:] if self.anchor["parts"] else ""
            glued = before.isalnum() and (text[0].isdigit() or text[0].isupper())
            badge = glued and self.stack and self.stack[-1].tag in INLINE  # 'Leads<b>16</b>', 'Payroll<small>New</small>'
            if self.anchor["fresh"] or badge or not self.anchor["parts"]:
                self.anchor["parts"].append(text)
                self.anchor["fresh"] = False
            elif len(self.anchor["parts"][-1]) < 400:
                self.anchor["parts"][-1] += " " + text if self.anchor["parts"][-1][-1:].isspace() or text[
                    :1].isspace() else text
        if self.button is not None and len(self.button) < 10:
            self.button.append(text)
        if self.heading:
            if len(self.heading["parts"]) < 30:
                self.heading["parts"].append(text)
        else:
            zone = self.stack[-1].zone if self.stack else ""
            for owner in self.after:
                if len(owner["after"]) < 260 and not (self.anchor and "level" not in owner) and zone == owner["zone"]:
                    owner["after"] = (owner["after"] + " " + text)[:400]
        frame = next((f for f in reversed(self.stack[-12:]) if f.buffer is not None), None)
        if frame and len(frame.buffer) < 60 and not (self.pressed and not frame.zone):
            frame.buffer.append(text)


# ---------------------------------------------------------------- links
def _title_and_more(parts: list[str]) -> tuple[str, str]:
    """A menu card's own name and the line under it: ['Payroll', 'Pay your team'] -> ('Payroll', 'Pay your team')."""
    if len(parts) > 1 and sum(len(p.split()) for p in parts) <= 3 and all(len(p) > 1
                                                                          for p in parts[:2]) and group_of(parts[0]) == "":
        return " ".join(parts), ""
    if parts and all(len(p) <= 2 for p in parts):
        return "".join(parts), ""  # letters animated one by one
    return (parts[0], " ".join(parts[1:])[:160]) if parts else ("", "")


def _sort_links(parser: FactParser, base: str, host: str) -> dict:
    out: dict[str, list] = {"menu": [], "cards": [], "compare": [], "profiles": []}
    seen: set[tuple[str, str]] = set()
    for link in parser.links:
        url = address(base, link["href"])
        if not url or link["zone"] == "mock":
            continue
        parts = urllib.parse.urlsplit(url)
        if bare(parts.netloc) != bare(host):
            found = profile(url)
            if found and not any(p["url"] == found["url"] for p in out["profiles"]):
                out["profiles"].append(found | {"zone": link["zone"]})
            continue
        name, more = _title_and_more(link["parts"])
        kind, below = folder_kind(parts.path)
        spot = "compare" if COMPARE.search(parts.path) else "menu" if link["zone"] in ("menu",
            "footer") else "cards" if kind and below else ""
        if not spot or not name or link["href"].strip().startswith("#") or (spot, url + name) in seen:
            continue
        seen.add((spot, url + name))
        out[spot].append({"name": name[:120], "more": more, "url": url, "group": link["group"], "folder": kind
                          if below else "", "zone": link["zone"],
                          "price": site_prices.read(clean(link["after"], 80))[0] or site_prices.read(more)[0]})
    return {k: v[:LIMITS[k]] for k, v in out.items()}


# ---------------------------------------------------------------- headings, rows and contact details
def _blocks(parser: FactParser, base: str, host: str) -> list[dict]:
    out = []
    for block in parser.blocks:
        if block["zone"] in ("menu", "footer", "mock"):
            continue
        after = clean(block["after"], 240)
        price, start, _ = site_prices.read(after)
        inside, at, _ = site_prices.read(block["text"])  # 'Pro, $79 a month' names the plan and its price in one line
        name = block["text"][:at].strip(" ,.:;–—-|(") if inside and at > 1 else block["text"]
        url = address(base, block["href"]) if block["href"] else ""
        out.append({"level": block["level"], "text": name, "section": block["section"], "after": after,
                    "price": inside or (price if 0 <= start <= 140 else ""),
                    "url": url if url and bare(urllib.parse.urlsplit(url).netloc) == bare(host) else ""})
    return out[:LIMITS["blocks"]]


def _rows(parser: FactParser) -> list[dict]:
    """Price-list lines such as 'Boiler repair €80'. The name is what stands before the price."""
    out = []
    for row in parser.rows:
        price, start, _ = site_prices.read(row["text"])
        name = row["text"][:start].strip(" .:–—-|…\t") if start > 1 else ""
        if len(row["goods"]) > 2 and row["goods"] in name:
            name = row["goods"]  # 'New Out of stock Ceylon tea 80 g' where only 'Ceylon tea 80 g' links to its page
        if price and name and len(name) <= 80:
            out.append({"name": name, "price": price, "section": row["section"]})
    return out[:LIMITS["rows"]]


def _icon(parser: FactParser, base: str) -> str:
    urls = [address(base, href) for _, href in sorted(parser.icons, key=lambda i: -i[0])]
    return next((u for u in urls if u.startswith("https://") and public_host(urllib.parse.urlsplit(u).hostname)), "")


def page_facts(parser, final_url: str, host: str, html: str) -> dict:
    """The facts of one page. `parser` is site_audit.PageParser after feed(); the outline is read in a pass of its own."""
    outline = FactParser()
    outline.feed(html[:MAX_HTML])
    outline.close()
    while outline.stack:
        outline._pop()
    text = " ".join(parser.text)[:MAX_TEXT]
    links = _sort_links(outline, final_url, host)
    buttons = " ".join(" ".join(link["parts"]) for link in outline.links)[:20000]
    meta = parser.meta
    return {"business": {
        "site_name": clean(meta.get("og:site_name"), 120), "app_name": clean(meta.get("application-name")
                                                                             or meta.get("apple-mobile-web-app-title"),
                                                                             120),
        "og_title": clean(meta.get("og:title"), 200), "og_description": clean(meta.get("og:description"), 500),
                         "og_type": clean(meta.get("og:type"), 40),
        "price": site_prices.shown(meta.get("product:price:amount") or meta.get("og:price:amount") or "",
                                   meta.get("product:price:currency") or meta.get("og:price:currency") or ""),
        "icon": _icon(outline, final_url), "paragraphs": outline.paragraphs[:LIMITS["paragraphs"]], **links,
                         "blocks": _blocks(outline, final_url, host), "rows": _rows(outline),
        "schema": site_schema.read(parser.jsonld), **contacts(parser, text), "text": clean(text[:12000], 6000),
        "cart": bool(CART.search(buttons) or any(CART.search(link["href"] or "") for link in outline.links)
                     or CART.search(text)), "trial": bool(TRIAL.search(buttons))}}


def link_group(link: dict) -> str:
    """What the menu around a link holds. 'Service' at the foot of a page is where customers get help, not what is sold."""
    if link["zone"] == "footer" and fold(link["group"]) in ("service", "services client"):
        return ""
    if link["zone"] == "menu" and fold(link["group"]) in ("menu", "carte"):  # the button that opens a phone's menu
        return ""
    return group_of(link["group"])
