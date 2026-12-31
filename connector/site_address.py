"""The web address of the Citebase dashboard, in one place."""

SITE = "https://citebase.dev"
# Addresses the dashboard used before. A page still open there may finish its work.
EARLIER_SITES = ("https://citebase-iota.vercel.app",)


def project_home(slug: str) -> str:
    """The link to a saved project in the dashboard, for an assistant to show."""
    return f"{SITE}/app/#/p/{slug}/home"
