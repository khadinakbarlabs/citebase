"""Which part of a web address is the brand's own: the whole website, or one page on a site many businesses share.

`apify.com/maker/tool` belongs to its maker, not to Apify. Without this, an answer that names or links the host counts
as an answer about the brand. A general word in front (`store.`, `blog.`) is not a name either. Pure text rules, no
network. Used by the scoring (wording.py), the import (importer.py) and the question checks (citation_loop.py).
"""
from __future__ import annotations

from functools import lru_cache
import re
from urllib.parse import parse_qsl, urlsplit

REMEMBERED = 32768  # addresses kept in memory, so a long list of links is taken apart once
MIN_LABEL = 4  # a shorter address word would match ordinary text
# Hosts where one address is one business.
SHARED_HOSTS = frozenset({
    "apify.com", "github.com", "etsy.com", "facebook.com", "instagram.com", "linkedin.com", "medium.com", "notion.site",
    "sites.google.com", "linktr.ee", "gumroad.com", "patreon.com", "ko-fi.com", "fiverr.com", "upwork.com", "yelp.com",
    "tripadvisor.com", "producthunt.com", "huggingface.co", "gitlab.com", "bitbucket.org", "about.me", "carrd.co",
    "behance.net", "dribbble.com", "youtube.com", "tiktok.com", "x.com", "twitter.com", "pinterest.com", "reddit.com",
    "threads.net", "apps.apple.com", "itunes.apple.com", "play.google.com", "chromewebstore.google.com", "addons.mozilla.org",
    "marketplace.visualstudio.com", "apps.shopify.com", "wordpress.org", "npmjs.com", "pypi.org", "hub.docker.com",
    "walmart.com", "aliexpress.com", "alibaba.com", "udemy.com", "skillshare.com", "booking.com", "airbnb.com",
    "g2.com", "capterra.com", "trustpilot.com", "crunchbase.com", "kickstarter.com", "indiegogo.com", "zapier.com",
    "maps.google.com", "goo.gl", "daraz.pk", "noon.com"})
_SHARED_ANYWHERE = re.compile(r"^(?:[a-z-]+\.)?(?:amazon|ebay|etsy|aliexpress)\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$")
# Services that give each customer their own word in front: "brand.myshopify.com" is the brand's whole website.
_BUILDERS = ("myshopify.com", "vercel.app", "netlify.app", "github.io", "gitlab.io", "pages.dev", "workers.dev", "web.app",
             "firebaseapp.com", "herokuapp.com", "onrender.com", "fly.dev", "lovable.app", "replit.app", "bubbleapps.io",
             "wixsite.com", "wordpress.com", "blogspot.com", "webflow.io", "framer.website", "framer.app", "carrd.co",
             "notion.site", "substack.com", "gumroad.com", "squarespace.com", "weebly.com", "square.site", "bigcartel.com",
             "ghost.io", "tumblr.com", "hashnode.dev", "readthedocs.io", "gitbook.io", "etsy.com", "medium.com")
_SECOND_LEVEL = {"co", "com", "org", "net", "gov", "ac", "edu", "gen", "or", "ne", "go", "gob", "web", "biz", "ltd", "plc"}
_UNDER_SHARED = tuple("." + host for host in SHARED_HOSTS)
_UNDER_BUILDER = tuple("." + host for host in _BUILDERS)
# Words that say what a part of a website is, never whose it is.
GENERAL_WORDS = frozenset(
    """www www2 web site home app apps my get go try use join hello the shop shops store stores buy checkout cart order
    orders blog blogs news press media magazine learn academy docs doc help support status dev developer developers api
    demo beta staging test preview portal account accounts login signin auth admin dashboard panel cloud online mail
    email webmail m mobile amp en us uk gb eu de fr es it nl pt br ca au in pk ae sa global intl international agency
    company business studio team careers jobs events community forum members pro free plus open live download downloads
    book booking bookings pay payments pricing info about contact landing pages page start welcome tools service
    services product products solutions software marketplace market""".split())
# On shared hosts, the part after "?" that says which app, page or video an address is about.
_WHICH_ONE = ("id", "itemname", "v")
# Words in a shared host's address that say nothing about whose page it is.
_NOBODYS_PAGE = GENERAL_WORDS | {"details", "detail", "items", "item", "watch", "profile", "profile.php", "channel", "index"}
# The same shared site for phones, or for one country or language: uk.linkedin.com, m.facebook.com, de-de.facebook.com.
_SAME_SITE = re.compile(r"^(?:m|mobile|touch|[a-z]{2}(?:-[a-z]{2})?)\.")
# A first folder that is a part or a language of a website, not one business on it.
_SITE_FOLDER = re.compile(r"^(?:[a-z]{2}(?:[-_][a-z]{2})?|index\.\w+|default\.\w+)$")


def key(name) -> str:
    """'Mail Otter' and 'mail-otter' as one comparable word."""
    return re.sub(r"[\W_]+", "", str(name or "").lower())


def split_address(value) -> tuple[str, str]:
    """(host, path) of a web address, without 'www.' or a closing slash. ('', '') when it is none. The query is left out,
    except the part that names one app or page on a shared host: play.google.com/store/apps/details?id=com.your.app."""
    return _split(str(value or "").strip())


@lru_cache(maxsize=REMEMBERED)  # every report asks about the same thousands of links again
def _split(text: str) -> tuple[str, str]:
    if not text or re.search(r"\s", text):
        return "", ""
    try:
        parts = urlsplit(text if re.match(r"^[a-z][a-z0-9+.-]*://", text, re.I) else "//" + text)
        host = (parts.hostname or "").rstrip(".").removeprefix("www.")
    except ValueError:
        return "", ""
    if "xn--" in host:
        try:
            host = host.encode("ascii").decode("idna")  # one spelling for müller.de and xn--mller-kva.de
        except UnicodeError:
            return "", ""
    if _SAME_SITE.match(host) and _shared_front(host) and is_shared(host.split(".", 1)[1]):
        host = host.split(".", 1)[1]
    if not re.fullmatch(r"(?:(?:[^\W_]|-)+\.)+[^\W\d_](?:[^\W_]|-)+", host):
        return "", ""
    path = re.sub(r"/{2,}", "/", parts.path).rstrip("/").lower()
    if parts.query and is_shared(host):
        asked = {name.lower(): value.lower() for name, value in parse_qsl(parts.query)}
        path += next((f"?{name}={asked[name]}" for name in _WHICH_ONE if asked.get(name)), "")
    return host, path


def is_shared(host: str) -> bool:
    return host in SHARED_HOSTS or bool(_SHARED_ANYWHERE.match(host)) or (
        host.endswith(_UNDER_SHARED) and _shared_front(host))


def _shared_front(host: str) -> bool:
    """False where the word in front is one customer's own: northpine.etsy.com."""
    return not host.endswith(_UNDER_BUILDER)


def label(host: str) -> str:
    """The word of an address that can be a brand's name: 'northpine' for store.northpine.example. '' when there is
    none, or when it is a general word."""
    builder = next((b for b in _BUILDERS if host.endswith("." + b)), None)
    if builder:
        words = [w for w in host[:-len(builder) - 1].split(".") if key(w) not in GENERAL_WORDS]
        return _usable(words[-1] if words else "")
    parts = host.split(".")
    end = 2 if len(parts) > 2 and len(parts[-1]) == 2 and parts[-2] in _SECOND_LEVEL else 1
    names = parts[:-end]
    if not names:
        return ""
    front = names[0]
    return _usable(front if len(names) == 1 or key(front) not in GENERAL_WORDS and len(front) >= MIN_LABEL else names[-1])


def _usable(word: str) -> str:
    word = key(word)
    return word if len(word) >= MIN_LABEL and word not in GENERAL_WORDS else ""


def _aliases(brand: dict) -> list:
    return list(brand["aliases"]) if isinstance(brand.get("aliases"), (list, tuple)) else []


def _given_names(brand: dict) -> list[str]:
    return [k for k in map(key, (n for n in (brand.get("name"), *_aliases(brand)) if not split_address(n)[0])) if k]


def other_domains(brand: dict | None) -> list[str]:
    """Whole domains among the brand's other names, such as an old address that forwards to the website. A page on another
    website, or a website many businesses share, is never one."""
    found = [split_address(name) for name in _aliases(brand if isinstance(brand, dict) else {})]
    return [host for host, path in found if host and not path and not is_shared(host)]


def _is_named_after(host: str, names: list[str]) -> bool:
    """True when the website carries the brand's own name: 'Mail Otter' on getmailotter.com."""
    word = label(host) or key(host.split(".")[0])
    return any(len(n) >= 3 and (n in word or word in n) for n in names)


def own(brand: dict | None) -> tuple[str, str | None]:
    """(host, folder) that belong to the brand. Folder '' is the whole website. None means the host is shared and the
    brand's own page on it is not known, so no link to that host can be called theirs."""
    brand = brand if isinstance(brand, dict) else {}
    addresses = [split_address(v) for v in (brand.get("site"), brand.get("domain"))]
    host, path = next((a for a in addresses if a[0] and a[1]), next((a for a in addresses if a[0]), ("", "")))
    if not host:
        return "", ""
    names, folders = _given_names(brand), path.split("/")[1:]
    if is_shared(host):
        if any(f not in _NOBODYS_PAGE and not (len(folders) == 1 and _SITE_FOLDER.match(f)) for f in folders):
            return host, path
        return host, "" if not names or any(n == label(host) for n in names) else None
    while folders and _SITE_FOLDER.match(folders[0]):
        folders = folders[1:]  # /us-en/home is the home page in one language
    if not folders or folders[0] in GENERAL_WORDS or not names or _is_named_after(host, names):
        return _whole(host, addresses[1][0]), ""
    return host, path


def _whole(host: str, domain: str) -> str:
    """A domain that leads to a part of itself (shop., us.) is the brand's as a whole. The word in front of a website
    builder's address (oat.myshopify.com) is all that is theirs."""
    return domain if domain and host.endswith("." + domain) and _shared_front(host) and not is_shared(domain) else host


def address_terms(brand: dict | None) -> list[str]:
    """What an answer can write that is this brand's address: the address, and its main word when that is theirs."""
    host, folder = own(brand)
    if not host or folder is None:
        return []
    if folder:
        return [host + folder]
    return [term for term in (host, label(host)) if term]


def is_own_link(url, brand: dict | None) -> bool:
    """True when a link leads to the brand's own website, or into its own folder on a shared one."""
    return own_links(brand)(url)


def own_links(brand: dict | None):
    """The same question for many links of one brand: a function that answers it for one link."""
    (host, folder), others = own(brand), other_domains(brand)

    def is_own(url) -> bool:
        link_host, link_path = split_address(url)
        if any(link_host == other or link_host.endswith("." + other) for other in others):
            return True
        if not host or folder is None or not link_host:
            return False
        if folder:
            return link_host == host and (link_path == folder or link_path.startswith(folder + "/"))
        return link_host == host or link_host.endswith("." + host)
    return is_own
