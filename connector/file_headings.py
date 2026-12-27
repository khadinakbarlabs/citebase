"""The column headings Google and other tools write in a customer's own export, in the main languages.

English, German, French, Spanish, Italian, Dutch and Portuguese. A heading is compared without accents, capitals and
punctuation, so "Sitzung – Quelle/Medium" and "sitzung quelle medium" are one. Within a list the first match wins.
"""
from __future__ import annotations

import re
import unicodedata
from functools import lru_cache


@lru_cache(maxsize=4096)
def plain(heading: str) -> str:
    text = unicodedata.normalize("NFKD", heading)
    text = "".join(c for c in text if not unicodedata.combining(c)).lower().replace("ß", "ss")
    return " ".join(re.findall(r"[^\W_]+", text))


def names(*headings: str) -> tuple[str, ...]:
    return tuple(dict.fromkeys(plain(h) for h in headings))


SOURCE = names(
    "source", "session source", "session source / medium", "referrer", "page referrer", "source / medium",
    "first user source", "channel", "referring site", "session manual source",
    # German
    "Sitzung – Quelle", "Sitzungsquelle", "Quelle der Sitzung", "Sitzung – Quelle/Medium", "Quelle", "Quelle/Medium",
    "Verweis-URL", "Seitenverweis", "Verweisende Website", "Erster Nutzer – Quelle", "Kanal",
    # French
    "Source de la session", "Source/Support de la session", "Session source/support", "Source/Support",
    "URL de provenance", "URL de provenance de la page", "Site référent", "Canal",
    # Spanish
    "Fuente de la sesión", "Fuente/medio de la sesión", "Fuente de sesión", "Fuente", "Fuente/medio", "URL de referencia",
    "Página de referencia", "Sitio de referencia",
    # Italian
    "Sorgente sessione", "Sorgente della sessione", "Sorgente/mezzo sessione", "Sorgente/mezzo della sessione",
    "Sorgente", "Sorgente/Mezzo", "Referrer pagina", "Canale",
    # Dutch
    "Sessiebron", "Sessiebron/-medium", "Sessiebron/medium", "Bron van sessie", "Bron", "Bron/medium", "Verwijzende site",
    "Paginaverwijzer", "Kanaal",
    # Portuguese
    "Origem da sessão", "Origem/mídia da sessão", "Origem/meio da sessão", "Origem", "Origem/mídia", "Origem/meio",
    "Referenciador da página", "Site de referência")

# Order matters: visits come before people, and people before clicks and page views.
VISITS = names(
    "sessions", "Sitzungen", "Sesiones", "Sessioni", "Sessies", "Sessões",
    "visits", "Besuche", "Visites", "Visitas", "Visite", "Bezoeken",
    "users", "Nutzer", "Utilisateurs", "Usuarios", "Utenti", "Gebruikers", "Usuários", "Utilizadores",
    "total users", "Nutzer insgesamt", "Gesamtzahl der Nutzer", "Nombre total d'utilisateurs", "Total d'utilisateurs",
    "Usuarios totales", "Total de usuarios", "Utenti totali", "Totaal aantal gebruikers", "Total de usuários",
    "active users", "Aktive Nutzer", "Utilisateurs actifs", "Usuarios activos", "Utenti attivi", "Actieve gebruikers",
    "Usuários ativos", "Utilizadores ativos",
    "clicks", "Klicks", "Clics", "Clic", "Klikken", "Cliques",
    "engaged sessions", "Sitzungen mit Interaktionen", "Sessions avec engagement", "Sesiones con interacción",
    "Sessioni con coinvolgimento", "Betrokken sessies", "Sessões engajadas",
    "views", "Aufrufe", "Vues", "Vistas", "Visualizzazioni", "Weergaven", "Visualizações")

CONVERSIONS = names(
    "conversions", "key events", "purchases", "goal completions", "leads", "signups", "sign-ups",
    "Schlüsselereignisse", "Wichtige Ereignisse", "Käufe", "Événements clés", "Achats", "Conversiones", "Eventos clave",
    "Compras", "Conversioni", "Eventi chiave", "Acquisti", "Conversies", "Belangrijke gebeurtenissen", "Aankopen",
    "Conversões", "Eventos principais", "Eventos-chave")

REVENUE = names(
    "revenue", "total revenue", "purchase revenue", "Umsatz", "Gesamtumsatz", "Kaufumsatz", "Umsatz aus Käufen",
    "Revenu", "Revenus", "Revenu total", "Revenus d'achat", "Chiffre d'affaires", "Ingresos", "Ingresos totales",
    "Total de ingresos", "Ingresos por compras", "Entrate", "Entrate totali", "Totale entrate", "Entrate da acquisti",
    "Ricavi", "Opbrengst", "Totale opbrengst", "Totale inkomsten", "Aankoopopbrengst", "Omzet", "Receita",
    "Receita total", "Receita de compra")

DATE = names(
    "date", "month", "day", "week", "period", "year month", "Datum", "Monat", "Tag", "Woche", "Zeitraum", "Jahr Monat",
    "Mois", "Jour", "Semaine", "Période", "Fecha", "Mes", "Día", "Semana", "Período", "Data", "Mese", "Giorno",
    "Settimana", "Periodo", "Maand", "Dag", "Week", "Periode", "Mês", "Dia", "yearmonth")

QUERY = names(
    "top queries", "query", "queries", "search query", "search queries", "keyword",
    "Häufigste Suchanfragen", "Die häufigsten Suchanfragen", "Top-Suchanfragen", "Suchanfragen", "Suchanfrage",
    "Requêtes les plus fréquentes", "Principales requêtes", "Requêtes", "Requête",
    "Consultas principales", "Principales consultas", "Consultas más frecuentes", "Consultas", "Consulta",
    "Query più frequenti", "Query principali", "Query di ricerca",
    "Populairste zoekopdrachten", "Meest voorkomende zoekopdrachten", "Belangrijkste zoekopdrachten", "Zoekopdrachten",
    "Zoekopdracht",
    "Principais consultas", "Consultas mais frequentes", "Consultas mais populares")

# A heading in other words still names the column when it holds one of these.
QUERY_WORDS = frozenset(names("query", "queries", "Suchanfragen", "Requêtes", "Consultas", "Zoekopdrachten"))
PAGE_WORDS = frozenset(names("pages", "Seiten", "Páginas", "Pagine"))

PAGE = names(
    "top pages", "page", "pages", "url", "Häufigste Seiten", "Die häufigsten Seiten", "Beliebteste Seiten",
    "Top-Seiten", "Seiten", "Seite", "Pages les plus populaires", "Principales pages", "Pages les plus fréquentes",
    "Páginas principales", "Principales páginas", "Páginas", "Página", "Pagine principali", "Pagine più visitate",
    "Pagine più frequenti", "Pagine", "Pagina", "Populairste pagina's", "Belangrijkste pagina's", "Pagina's",
    "Principais páginas", "Páginas mais acessadas")

CLICKS = names("clicks", "click", "Klicks", "Clics", "Clic", "Klikken", "Cliques")
IMPRESSIONS = names("impressions", "impression", "Impressionen", "Impresiones", "Impressioni", "Vertoningen", "Impressões")
CLICK_RATE = names("ctr", "click-through rate", "Klickrate", "Taux de clics", "Porcentaje de clics", "Percentuale di clic",
                   "Klikfrequentie", "Taxa de cliques")
POSITION = names("position", "avg. position", "average position", "Durchschnittliche Position", "Position moyenne",
                 "Posición", "Posición media", "Posizione", "Posizione media", "Positie", "Gemiddelde positie", "Posição",
                 "Posição média")

# The first cell of a totals line some tools add under the table.
TOTALS = names("total", "totals", "grand total", "Gesamt", "Gesamtsumme", "Gesamtwert", "Summe", "Insgesamt", "Total général",
               "Totaux", "Totales", "Suma total", "Totale", "Totali", "Totale complessivo", "Totaal", "Eindtotaal", "Totais",
               "Total geral")

# How a month starts in the seven languages, without accents. "jui" alone could be June or July in French.
MONTHS = {name: number for number, starts in enumerate((
    "jan gen ene", "feb fev", "mar mrz maa mrt", "apr avr abr", "may mai mag mei", "jun giu juin", "jul lug juil",
    "aug ago aou", "sep set", "oct okt ott out", "nov", "dec dez dic"), 1) for name in starts.split()}


def month_number(word: str) -> int | None:
    """3 for 'März', 'mars', 'marzo' or 'Mar.'; None for a word that is no month."""
    word = plain(word)
    if len(word) < 3 or len(word) > 10:
        return None
    return MONTHS.get(word[:4]) or MONTHS.get(word[:3])
