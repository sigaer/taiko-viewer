"""Read scope evidence from the checked-in condition table, preserving cell identity.

Translated 2025 snapshots are evidence for an audit, not an authority for fixing
the structured data. Any value disagreement is reported by the normalizer.
"""
from __future__ import annotations

from dataclasses import dataclass
from html.parser import HTMLParser
import re


@dataclass(eq=False)
class Cell:
    text: str = ""
    rowspan: int = 1
    colspan: int = 1


class Table(HTMLParser):
    def __init__(self, html: str):
        super().__init__()
        self.rows: list[list[Cell]] = []
        self.row: list[Cell] | None = None
        self.cell: Cell | None = None
        self.feed(html)

    def handle_starttag(self, tag: str, attrs: list):
        if tag == "tr":
            self.row = []
        elif tag in {"td", "th"} and self.row is not None:
            attrs = dict(attrs)
            self.cell = Cell(rowspan=int(attrs.get("rowspan", 1)), colspan=int(attrs.get("colspan", 1)))
            self.row.append(self.cell)

    def handle_data(self, data: str):
        if self.cell is not None:
            self.cell.text += data

    def handle_endtag(self, tag: str):
        if tag in {"td", "th"}:
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None

    def expanded(self) -> list[list[Cell]]:
        carried: dict[int, tuple[Cell, int]] = {}
        result = []
        for cells in self.rows:
            row: dict[int, Cell] = {}
            for column, (cell, remaining) in list(carried.items()):
                row[column] = cell
                if remaining == 1:
                    del carried[column]
                else:
                    carried[column] = cell, remaining - 1
            column = 0
            for cell in cells:
                while column in row:
                    column += 1
                for offset in range(cell.colspan):
                    row[column + offset] = cell
                    if cell.rowspan > 1:
                        carried[column + offset] = cell, cell.rowspan - 1
                column += cell.colspan
            result.append([row.get(i, Cell()) for i in range(max(row, default=-1) + 1)])
        return result


def parse_metric(text: str) -> tuple[str, int] | None:
    text = re.sub(r"\s+", "", text)
    patterns = (
        (r"(?:魂ゲージ|魂槽)(\d+)%?(?:以上)?", "soulGaugePercent", False),
        (r"良(\d+)以上", "goodCountAtLeast", False),
        (r"不可(\d+)(未満|以下|分以下)", "badCountLessThan", True),
        (r"可(\d+)(未満|以下|分以下)", "okCountLessThan", True),
        (r"(?:連打数|连打数)(\d+)打(?:以上)?", "drumrollCountAtLeast", False),
        (r"(?:たたけた数|打击数|击打数)(\d+)以上", "hitCountAtLeast", False),
    )
    for pattern, field, upper in patterns:
        match = re.fullmatch(pattern, text)
        if match:
            value = int(match[1])
            if upper and match[2] != "未満":
                value += 1
            return field, value
    return None


def page_evidence(page: dict) -> dict:
    candidates = [b["html"] for section in page.get("sections", []) for b in section.get("blocks", [])
                  if "条件1" in b.get("html", "") and "<table" in b["html"]]
    if len(candidates) != 1:
        return {}
    groups: dict[str, list[list[Cell]]] = {"pass": [], "gold": []}
    for row in Table(candidates[0]).expanded():
        if not row:
            continue
        label = re.sub(r"\s+", "", row[0].text)
        tier = {"合格条件": "pass", "金合格条件": "gold"}.get(label)
        if tier:
            groups[tier].append(row[1:])
    result = {}
    for tier, rows in groups.items():
        # More rows can represent regional alternatives. Do not flatten them.
        if len(rows) not in (1, 3):
            continue
        metrics: dict[str, list[tuple[int, Cell, int]]] = {}
        unsupported = set()
        for index, row in enumerate(rows):
            seen = set()
            for cell in row:
                if id(cell) in seen:
                    continue
                seen.add(id(cell))
                parsed = parse_metric(cell.text)
                if parsed:
                    field, value = parsed
                    metrics.setdefault(field, []).append((index, cell, value))
                elif cell.text.strip():
                    unsupported.add(cell.text.strip())
        evidence = {}
        if unsupported:
            evidence["_issues"] = [{"code": "snapshot_unparsed_cells", "severity": "warning",
                                    "texts": sorted(unsupported)}]
        for field, entries in metrics.items():
            cells = {id(cell) for _, cell, _ in entries}
            if len(cells) == 1 and len(entries) == len(rows):
                scope = "course_gauge" if field == "soulGaugePercent" else "course_total"
                values = [entries[0][2]]
            elif len(rows) == 3 and len(entries) == 3 and len(cells) == 3:
                scope, values = "song", [v for _, _, v in entries]
            else:
                continue
            evidence[field] = {"scope": scope, "values": values,
                               "texts": list(dict.fromkeys(cell.text.strip() for _, cell, _ in entries))}
        result[tier] = evidence
    return result
