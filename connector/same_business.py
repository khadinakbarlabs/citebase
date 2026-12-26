"""Is this save about the business that a project already belongs to?

'Acme / Co' and 'Acme & Co' both become the project name 'acme-co'. Before a save goes into a project that is there, the
website and the name that were sent are compared with the saved ones. The website decides when both sides have one; a name
alone is only doubted when the project was not called by its exact name. In doubt the save goes on: only what clearly
belongs to somebody else is refused. Pure text rules, no network.
"""
from __future__ import annotations

import difflib

import tools  # noqa: F401  (puts scripts/ on the path)
import brand_scope as scope

ALIKE = 0.8  # the same bound as for project names that look like a misspelling


def _addresses(brand: dict, *more) -> list[tuple[str, str]]:
    given = [brand.get("site"), brand.get("domain"), *more]
    return [address for address in map(scope.split_address, given) if address[0]]


def _names(brand: dict) -> list[str]:
    aliases = brand.get("aliases") if isinstance(brand.get("aliases"), (list, tuple)) else []
    return [key for key in (scope.key(name) for name in (brand.get("name"), *aliases) if not scope.split_address(name)[0]) if key]


def _root(host: str) -> str:
    """The part of a host that is one owner's: oat.example for shop.oat.example, all of oat.myshopify.com."""
    builder = next((b for b in scope._BUILDERS if host.endswith("." + b)), None)
    parts = host.split(".")
    keep = builder.count(".") + 2 if builder else 3 if len(parts) > 2 and len(parts[-1]) == 2 and parts[-2] in scope._SECOND_LEVEL else 2
    return ".".join(parts[-keep:])


def _same_place(one: tuple[str, str], two: tuple[str, str]) -> bool | None:
    """Do two addresses belong to one owner? None when a website that many share is all that is known."""
    (host, path), (other, there) = one, two
    if scope.is_shared(host) and host == other:
        if not path or not there:
            return None
        return path == there or path.startswith(there + "/") or there.startswith(path + "/")
    return _root(host) == _root(other)


def _alike(one: list[str], two: list[str]) -> bool:
    return any(a == b or min(len(a), len(b)) >= 3 and (a in b or b in a) or difflib.SequenceMatcher(None, a, b).ratio() >= ALIKE
               for a in one for b in two)


def _somebody_else(saved: dict, sent: dict, sites: tuple, by_exact_name: bool) -> bool:
    ours, theirs = _addresses(saved), _addresses(sent, *sites)
    names, called = _names(saved), _names(sent)
    if ours and theirs:
        # An old address among the other names speaks for the same business. It never speaks against it.
        old, new = ([(host, "") for host in scope.other_domains(brand)] for brand in (saved, sent))
        places = [_same_place(a, b) for a in [*ours, *old] for b in [*theirs, *new]]
        if True in places:
            return False
        if None not in places:
            # oat.example and oat.co.uk with the same name: one business with a website per country.
            ours, theirs = ({scope.label(host) for host, _ in side if not scope.is_shared(host)} - {""} for side in (ours, theirs))
            # A site check sends no name: then the same word in both addresses is all there is to go by.
            return not (ours & theirs and (not called or _alike(names, called)))
    elif by_exact_name and not theirs:
        return False  # somebody corrects the name of the project they mean
    return bool(names and called) and not _alike(names, called)


def _shown(name, addresses) -> str:
    name, address = str(name or "").strip(), (addresses or [("", "")])[0]
    return f"{name} ({''.join(address)})" if name and address[0] else name or "".join(address) or "another business"


def check(slug: str, project: str, saved: dict | None, sent: dict | None = None, *sites) -> None:
    """Raises ValueError when what was sent belongs to somebody else than the saved project. `project`: the name as the
    caller wrote it. `sites`: addresses a site check asked for or ended on. A caller who means the same business says so
    with `replaces`: the website or the name the project has now."""
    saved, sent = saved or {}, sent or {}
    if not _somebody_else(saved, sent, sites, project == slug):
        return
    ours = _addresses(saved)
    if (said := sent.get("replaces")) and (scope.key(said) in _names(saved)
                                           or any(_same_place(scope.split_address(said), a) for a in ours if scope.split_address(said)[0])):
        return
    now = "".join(ours[0]) if ours else saved.get("name")
    raise ValueError(
        f"Nothing was saved: the project '{slug}' already belongs to {_shown(saved.get('name'), ours)}, and this is about "
        f"{_shown(sent.get('name'), _addresses(sent, *sites))}. Choose another project name for it, for example '{slug[:38].rstrip('-')}-2'. "
        f"If it is the same business with a new website or name, ask the user, then save the new details with brand.replaces set to '{now}'.")


def after(saved: dict, sent: dict, kept: dict) -> dict:
    """The brand to keep. A new website that comes as one address does not stay beside the other half of the old one."""
    theirs = _addresses({k: sent.get(k) for k in ("site", "domain")})
    if not theirs or not saved:
        return kept
    return {k: v for k, v in kept.items() if k not in ("site", "domain") or sent.get(k)
            or any(_same_place(scope.split_address(v), a) is not False for a in theirs)}
