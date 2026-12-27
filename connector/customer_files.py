"""One reader for the tables people export and hand over: visits from their analytics, searches from Search Console.

Excel and Google write the same number as 1,234.56 or 1.234,56 or 1 234,56, and the same day as 03/11/2026 or 11/03/2026.
The style is worked out from the whole column. A column that can be read both ways is never guessed: the refusal is a
question with one example from the file, and the answer comes back as `file_style`.

Pure functions: no network, no storage. Only the few rows of the preview leave this module.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import re
import unicodedata
from typing import Any, NamedTuple, Optional

import file_headings as headings

MAX_CHARS = 1_500_000
MAX_ROWS = 100_000
MAX_NUMBER = 1e12
PREVIEW_ROWS = 3
YEARS = range(2000, 2101)
NOTHING_SAVED = " Nothing was saved."
SEPARATOR = {"comma": ",", "point": "."}
OTHER = {",": ".", ".": ","}
STYLE_NAME = {",": "decimal comma", ".": "decimal point"}
DAY_FIRST, MONTH_FIRST = "day first", "month first"

# What a column holds decides what "1.204" can mean in it. A visit is never a fraction, a position is never 1,204 and a
# click rate never passes 100%. An amount can be both, so only an amount is ever asked about.
COUNT, PLACE, RATE, AMOUNT = "count", "place", "rate", "amount"

EMPTY_CELLS = {"", "-", "--", "–", "—", "n/a", "(not set)"}
CURRENCY_WORDS = {"kr", "zł", "kč", "fr", "rs", "lei", "ft"}
GROUPED = re.compile(r"(\d{1,3}(?:([ '])\d{3})(?:\2\d{3})*)(?:([.,])(\d+))?")
THOUSANDS = {".": re.compile(r"\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?"), ",": re.compile(r"\d{1,3}(?:\.\d{3})+(?:,\d+)?")}


SEP_LINE = re.compile(r'"?sep=([,;\t])"?', re.IGNORECASE)
NUMBER_CELL = re.compile(r"[\d.,' ]*\d[\d.,' ]*%?")
NUMBERED = re.compile(r"\s*#\s*[,;\t]")  # a heading that calls its first column #


def style_of(value: Any) -> dict[str, str]:
    """The answer to an earlier question, checked."""
    if value in (None, {}):
        return {}
    example = 'for example {"decimal": "comma", "dates": "day first"}'
    if not isinstance(value, dict) or set(value) - {"decimal", "dates"}:
        raise ValueError(f"file_style takes decimal and dates, {example}.")
    if value.get("decimal") is not None and value["decimal"] not in tuple(SEPARATOR):
        raise ValueError(f"file_style.decimal is 'comma' when the file writes 8,3 or 'point' when it writes 8.3, {example}.")
    if value.get("dates") is not None and value["dates"] not in (DAY_FIRST, MONTH_FIRST):
        raise ValueError(f"file_style.dates is 'day first' or 'month first', {example}.")
    return {k: v for k, v in value.items() if v}


# ---------------------------------------------------------------- the table
def read_table(text: Any, what: str) -> list[dict]:
    """Rows of a pasted export (comma, semicolon or tab). Blank lines, repeated heading lines and comment lines are skipped.
    Under the heading a line with # is only a comment when it has fewer cells than the heading: people search for #1 too."""
    if not isinstance(text, str) or not text.strip():
        raise ValueError(f"Paste the {what} as text (CSV), with a header row.")
    if len(text) > MAX_CHARS:
        raise ValueError(f"That export is too long (limit {MAX_CHARS:,} characters, this one has {len(text):,}). Export fewer rows.")
    lines = [ln for ln in text.lstrip("\ufeff").splitlines() if ln.strip()]
    told = SEP_LINE.fullmatch(lines[0].strip()) if lines else None  # Excel's own first line
    first = next((n for n, ln in enumerate(lines) if not (n == 0 and told) and (not ln.lstrip().startswith("#") or NUMBERED.match(ln))), len(lines))
    lines = lines[first:]
    if len(lines) < 2:
        raise ValueError("The export needs a header row and at least one row of data.")
    delimiter = told[1] if told else max(("\t", ",", ";"), key=lambda d: lines[0].count(d))
    try:
        table = [[c.strip() for c in cells] for cells in csv.reader(io.StringIO("\n".join(lines)), delimiter=delimiter)]
    except (csv.Error, OverflowError):
        raise ValueError("That export could not be read as a table. A cell may be far too long, or the quoting is "
                         "broken. Export it again as plain CSV.") from None
    head, rows = _unique(table[0]), []
    for number, cells in enumerate(table[1:], 2):
        if cells == table[0] or (cells[0].startswith("#") and len(cells) < len(head) and not any(map(NUMBER_CELL.fullmatch, cells[1:]))):
            continue
        if len(cells) == len(head) + 1 and not cells[0] and headings.plain(cells[-1]) in headings.TOTALS:
            cells = [cells[-1], *cells[1:-1]]  # Google Analytics writes the name of its total line behind the last column
        if any(cells[len(head):]):
            raise ValueError(f"Line {number} has more cells than the heading line, so its numbers would land in the wrong "
                             "columns. This happens when a comma is used inside numbers and also between columns. Save the "
                             "file with semicolons or tabs between the columns and send it again." + NOTHING_SAVED)
        rows.append(dict(zip(head, [*cells, *[""] * (len(head) - len(cells))])))
    if not rows:
        raise ValueError("The export needs a header row and at least one row of data.")
    return rows


def _unique(head: list[str]) -> list[str]:
    """A second column with the same heading gets a name of its own, so it can never take the first one's place."""
    out: list[str] = []
    for name in head:
        number, own = 1, name
        while own in out:
            number += 1
            own = f"{name} ({number})"
        out.append(own)
    return out


class Column(NamedTuple):
    heading: str      # as the file writes it; "" when the file has no such column
    cells: list       # one per row, None where the row has no such cell


class Table:
    """Rows from a file or a list, with the columns found by their heading in any of the languages."""

    def __init__(self, rows: list[dict]):
        if len(rows) > MAX_ROWS:
            raise ValueError(f"Send at most {MAX_ROWS:,} rows; this export has {len(rows):,}. Export by month instead of by "
                             "day." + NOTHING_SAVED)
        self.rows = [{headings.plain(str(k)): v for k, v in reversed(row.items())} for row in rows if isinstance(row, dict)]
        self.spelled = {headings.plain(str(k)): str(k) for row in reversed(rows) if isinstance(row, dict) for k in row}
        self.filled = {k for row in self.rows for k, v in row.items() if v is not None and str(v).strip()}

    def column(self, wanted: tuple[str, ...], words: frozenset[str] = frozenset()) -> Column:
        """The first wanted heading that holds anything. A row that lacks it may use the next one it does have."""
        order = [k for k in wanted if k in self.filled] or sorted(k for k in self.filled if words & set(k.split()))
        if not order:
            return Column("", [None] * len(self.rows))
        self._one_of_a_kind(order[0])
        return Column(self.spelled[order[0]], [next((row[k] for k in order if k in row), None) for row in self.rows])

    def _one_of_a_kind(self, key: str) -> None:
        twin = key + " 2"
        if self.spelled.get(twin) == self.spelled[key] + " (2)" and any(row.get(twin) != row.get(key) for row in self.rows):
            raise ValueError(f'The file has two columns called "{self.spelled[key]}" with different values. Keep the right one '
                             "and send the file again." + NOTHING_SAVED)


# ---------------------------------------------------------------- numbers
class Shape(NamedTuple):
    digits: str            # the number with its separators, without sign, currency and percent sign
    sign: int
    decimal: Optional[str]  # the decimal sign this cell proves, None when it proves nothing
    open: Optional[str]     # the one separator of a cell such as 1.204 that can be read both ways
    exact: Optional[float] = None  # a value that came as a number, not as text


def _currency(word: str) -> bool:
    return (any(unicodedata.category(c) == "Sc" for c in word) or word.lower().rstrip(".") in CURRENCY_WORDS
            or bool(re.fullmatch(r"[A-Z]{3}", word)))


def shape(value: Any) -> Shape | None:
    """How a cell is written, or None when it is not a number."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return Shape("", 1, None, None, float(value)) if value == value and abs(value) < MAX_NUMBER else None
    text = re.sub(r"[’ʼ´`]", "'", unicodedata.normalize("NFKC", str(value))).strip()
    text = " ".join(text.replace("−", "-").replace("–", "-").split())
    sign = 1
    if text.startswith("(") and text.endswith(")"):
        sign, text = -1, text[1:-1].strip()
    text = text.removesuffix("%").strip()
    start = re.match(r"(-?)\s*([^\d\s.,'()\-]{1,4}\.?)?\s*(-?)\s*(?=[\d.,])", text)
    if start and (not start[2] or _currency(start[2])):
        sign, text = -sign if start[1] or start[3] else sign, text[start.end():]
    end = re.search(r"(?<=[\d.,])\s*([^\d\s.,'()\-]{1,4}\.?)$", text)
    if end and _currency(end[1]):
        text = text[:end.start()]
    if text.endswith("-"):
        sign, text = -sign, text[:-1].strip()
    if grouped := GROUPED.fullmatch(text):
        return Shape(re.sub("[ ']", "", text), sign, grouped[3], None)
    if re.fullmatch(r"\d+", text):
        return Shape(text, sign, None, None)
    if single := re.fullmatch(r"(\d*)([.,])(\d*)", text):
        head, sep, tail = single.groups()
        if not head and not tail:
            return None
        both_ways = len(tail) == 3 and 1 <= len(head) <= 3 and head[0] != "0"
        return Shape(text, sign, None if both_ways else sep, sep if both_ways else None)
    return next((Shape(text, sign, decimal, None) for decimal, pattern in THOUSANDS.items() if pattern.fullmatch(text)), None)


def valued(cell: Shape, decimal: str | None) -> float | None:
    if cell.exact is not None:
        return cell.exact
    decimal = decimal or cell.decimal or "."
    try:
        number = cell.sign * float(cell.digits.replace(OTHER[decimal], "").replace(decimal, "."))
    except (ValueError, OverflowError):
        return None
    return number if abs(number) < MAX_NUMBER else None


class Numbers(NamedTuple):
    values: list                # a number, or None where there is none
    decimal: Optional[str]      # the decimal sign of the column, None when it holds whole numbers only
    example: Optional[tuple]    # (as written, as read)
    unreadable: Optional[str]   # the first cell that holds something else than a number
    unread: int                 # how many of those


def _shapes(column: Column) -> list[Shape | None]:
    return [shape(cell) for cell in column.cells]


def decimal_of(column: Column, shapes: list[Shape | None], kind: str) -> str | None:
    """The decimal sign the column proves by itself. None: nothing proves one, or (an amount) it can be read both ways."""
    proved: dict[str, Any] = {}
    for cell, found in zip(column.cells, shapes):
        if found and found.decimal:
            proved.setdefault(found.decimal, cell)
    either: dict[str, Any] = {}
    for cell, found in zip(column.cells, shapes):
        if found and found.open:
            either.setdefault(found.open, cell)
    if len(proved) > 1 or (not proved and len(either) > 1):
        one, two = (proved if len(proved) > 1 else either).values()
        raise ValueError(f'The column "{column.heading}" writes numbers in two ways: "{one}" and "{two}". Write them all the '
                         "same way and send the file again." + NOTHING_SAVED)
    if proved:
        return next(iter(proved))
    if either and kind != AMOUNT:
        sep = next(iter(either))
        return OTHER[sep] if kind == COUNT else sep
    return None


def read_numbers(column: Column, kind: str, told: str | None = None, file_says: str | None = None) -> Numbers:
    """The whole column as numbers. `told` is the person's answer ('comma' or 'point'), `file_says` the decimal sign of the file's other columns."""
    shapes = _shapes(column)
    decimal = decimal_of(column, shapes, kind)
    open_cell = next((c for c, s in zip(column.cells, shapes) if s and s.open), None)
    if open_cell is not None and decimal is None:
        decimal = SEPARATOR.get(told or "") or file_says
        if decimal is None:
            raise ValueError(_which_number(column.heading, str(open_cell).strip()))
    values = [valued(s, decimal) if s else None for s in shapes]
    odd = [str(c).strip() for c, v in zip(column.cells, values) if v is None and str(c if c is not None else "").strip().lower() not in EMPTY_CELLS]
    told_apart = [(str(c).strip(), v) for c, v, s in zip(column.cells, values, shapes) if v is not None and s.exact is None and not s.digits.isdigit()]
    return Numbers(values, decimal, told_apart[0] if told_apart else None, odd[0][:40] if odd else None, len(odd))


def read_all(columns: dict[str, Column], kinds: dict[str, str], told: str | None = None) -> dict[str, Numbers]:
    """Every number column of one file. A file is written by one program, so what its counts and positions prove about the
    decimal sign also settles an amount that could be read both ways."""
    proved = {d for name, c in columns.items() if (d := decimal_of(c, _shapes(c), kinds[name]))}
    file_says = next(iter(proved)) if len(proved) == 1 else None
    return {name: read_numbers(c, kinds[name], told, file_says) for name, c in columns.items()}


def _which_number(heading: str, cell: str) -> str:
    comma, point = (valued(shape(cell), sep) for sep in (",", "."))
    return (f'The column "{heading}" can be read in two ways: "{cell}" is {written(comma)} or {written(point)}. Ask the user which '
            f'one is right, then send the same file again with file_style {{"decimal": "comma"}} for {written(comma)} or '
            f'{{"decimal": "point"}} for {written(point)}.' + NOTHING_SAVED)


def written(number: float) -> str:
    return f"{number:.3f}".rstrip("0").rstrip(".") if number != int(number) else f"{int(number)}"


# ---------------------------------------------------------------- dates
class Dates(NamedTuple):
    months: list                # 'YYYY-MM', or '' where it cannot be read
    style: Optional[str]        # 'day first', 'month first', or None when the file leaves no doubt by itself
    example: Optional[tuple]
    unread: int


def _year(text: str) -> int:
    return int(text) + (2000 if len(text) == 2 else 0)


def _iso(year: int, month: int, day: int = 1) -> str | None:
    try:
        return dt.date(year, month, day).strftime("%Y-%m") if year in YEARS else None
    except ValueError:
        return None


def _date(value: Any):
    """'2026-11', or (first, second, year, separator) for a date such as 03/11/2026, or None."""
    text = re.sub(r"(?<=\d)[T ]\d{1,2}:\d{2}.*$", "", " ".join(unicodedata.normalize("NFKC", str(value if value is not None else "")).split()))
    if span := re.fullmatch(r"(\d{4}-\d{2}-\d{2}) ?(?:-|–|to|/) ?(\d{4}-\d{2}-\d{2})", text):  # one week: its month, when that is one month
        start, end = _date(span[1]), _date(span[2])
        return start if start == end else None
    if m := re.fullmatch(r"(\d{4})()(\d{2})(\d{2})?", text) or re.fullmatch(r"(\d{4})([-/.])(\d{1,2})(?:\2(\d{1,2}))?", text):
        return _iso(int(m[1]), int(m[3]), int(m[4] or 1))
    if m := re.fullmatch(r"(\d{1,2})[/.-](\d{4})", text):
        return _iso(int(m[2]), int(m[1]))
    if m := re.fullmatch(r"(\d{1,2})([/.-])\s?(\d{1,2})\2\s?(\d{4}|\d{2})", text):
        return int(m[1]), int(m[3]), _year(m[4]), m[2]
    # A month in words: Nov 2026, 3. November 2026, November 3, 2026, 3-Nov-26, Nov-26, 3 de noviembre de 2026.
    m = (re.fullmatch(r"(?P<day>\d{1,2})(?:st|nd|rd|th|er|\.|º)?[ -](?:de |di )?(?P<name>[^\W\d_]+)\.?,?[ -](?:de |di )?(?P<year>\d{4}|\d{2})", text, re.I)
         or re.fullmatch(r"(?P<name>[^\W\d_]+)\.? (?P<day>\d{1,2})(?:st|nd|rd|th)?,? (?P<year>\d{4})", text, re.I)
         or re.fullmatch(r"(?P<name>[^\W\d_]+)\.?(?: de | di | )(?P<year>\d{4})", text, re.I)
         or re.fullmatch(r"(?P<name>[^\W\d_]+)\.?-(?P<year>\d{4}|\d{2})", text, re.I))
    month = headings.month_number(m["name"]) if m else None
    return _iso(_year(m["year"]), month, int(m.groupdict().get("day") or 1)) if month else None


def read_dates(column: Column, told: str | None = None) -> Dates:
    """The month of every row. Which number is the day comes from the whole column: a 25 can only be a day."""
    read = [_date(cell) for cell in column.cells]
    pairs = [(cell, r) for cell, r in zip(column.cells, read) if isinstance(r, tuple)]
    proved: dict[str, Any] = {}
    for cell, (first, second, _year_, sep) in pairs:
        if first > 12 >= second or (sep == "." and second <= 12):
            proved.setdefault(DAY_FIRST, cell)
        elif second > 12 >= first:
            proved.setdefault(MONTH_FIRST, cell)
    if len(proved) > 1:
        raise ValueError(f'The column "{column.heading}" writes dates in two ways: "{proved[DAY_FIRST]}" and '
                         f'"{proved[MONTH_FIRST]}". Write them all the same way and send the file again.' + NOTHING_SAVED)
    doubtful = next(((cell, r) for cell, r in pairs if r[0] != r[1] and 1 <= min(r[:2]) and max(r[:2]) <= 12 and r[2] in YEARS), None)
    style = next(iter(proved), None) or (told if pairs else None)
    if doubtful and not style:
        raise ValueError(_which_date(column.heading, *doubtful))
    months = [r if isinstance(r, str) else "" if r is None else
              _iso(r[2], *((r[0], r[1]) if style == MONTH_FIRST else (r[1], r[0]))) or "" for r in read]
    unread = sum(1 for cell, m in zip(column.cells, months) if not m and str(cell if cell is not None else "").strip())
    example = next(((str(c).strip(), m) for c, m in zip(column.cells, months) if m), None)
    return Dates(months, style, example, unread)


def _which_date(heading: str, cell: str, pair: tuple) -> str:
    first, second, year, _sep = pair
    day, month = (dt.date(year, second, first), dt.date(year, first, second))
    return (f'The column "{heading}" can be read in two ways: "{str(cell).strip()}" is {day.day} {day:%B %Y} or {month.day} '
            f'{month:%B %Y}. Ask the user which one is right, then send the same file again with file_style '
            f'{{"dates": "day first"}} for {day.day} {day:%B} or {{"dates": "month first"}} for {month.day} {month:%B}.' + NOTHING_SAVED)


# ---------------------------------------------------------------- the preview
def preview(table: Table, columns: dict[str, Column], numbers: dict[str, Numbers], dates: Dates | None, left_out: dict[str, int],
            rows_read: int, first_rows: list[dict], totals: dict) -> dict:
    """How the file was read, for the person to check before trusting the totals. It is never saved."""
    styled = next((n for n in numbers.values() if n.decimal), None) or next((n for n in numbers.values() if n.example), None)
    left_out = {name: count for name, count in left_out.items() if count}
    out = {"rows_in_file": len(table.rows), "rows_read": rows_read,
           "columns": {name: c.heading for name, c in columns.items() if c.heading},
           "number_style": STYLE_NAME.get(styled.decimal, "whole numbers") if styled else "whole numbers",
           "number_example": {"written": styled.example[0], "read": styled.example[1]} if styled and styled.example else None,
           "date_style": dates.style if dates else None,
           "date_example": {"written": dates.example[0], "read": dates.example[1]} if dates and dates.example else None,
           "first_rows": first_rows, "totals": totals, "left_out": left_out}
    return {**out, "note": _note(out)}


LEFT_OUT = {"no_source": "{} without a source", "no_search": "{} without a search or a page", "no_count": "{} without a count Citebase can read",
            "totals_line": "{} with the file's own total", "conversions": "{} whose conversions could not be read",
            "revenue": "{} whose amount could not be read", "position": "{} whose position could not be read",
            "dates": "{} whose date could not be read"}
STILL_COUNTED = ("conversions", "revenue", "position", "dates")


def _note(out: dict) -> str:
    said = [f"{out['rows_read']:,} of {out['rows_in_file']:,} rows read."]
    if out["number_example"]:
        said.append(f"{out['number_example']['written']} was read as {written(out['number_example']['read'])}.")
    if out["date_example"]:
        said.append(f"{out['date_example']['written']} was read as {out['date_example']['read']}.")

    def rows(names):
        return ", ".join(LEFT_OUT[k].format(f"{n:,} row{'' if n == 1 else 's'}") for k, n in out["left_out"].items() if k in names)

    if gone := rows(set(LEFT_OUT) - set(STILL_COUNTED)):
        said.append(f"Left out: {gone}.")
    if partly := rows(STILL_COUNTED):
        said.append(f"Counted, but not complete: {partly}.")
    return " ".join(said)
