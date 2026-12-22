"""Explicit Japanese arcade listing evidence; no inference from NAC alone."""
from __future__ import annotations

from collections import defaultdict
import hashlib
from html.parser import HTMLParser
import re
import unicodedata
from urllib.request import Request, urlopen

CATEGORIES = ("pops", "kids", "anime", "vocaloid", "game", "variety", "classic", "namco")
BASE = "https://taiko.namco-ch.net/taiko/songlist/"


def title_key(value):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(value or "")))


class SongTable(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.rows, self.row, self.cell = [], None, None
        self.title, self.cells, self.icons, self.skip, self.icon = [], [], [], [], None
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "tr":
            self.row, self.title, self.cells, self.icons = True, [], [], []
        elif self.row and tag in ("th", "td"):
            self.cell, self.skip = tag, []
            if tag == "td":
                self.cells.append([])
        elif self.cell == "th" and tag in ("span", "p", "rt"):
            self.skip.append(tag)
            if tag == "span" and any(k.startswith("ico") for k in attrs.get("class", "").split()):
                self.icon = []

    def handle_data(self, data):
        if self.cell == "th":
            if not self.skip:
                self.title.append(data)
            if self.icon is not None:
                self.icon.append(data)
        elif self.cell == "td":
            self.cells[-1].append(data)

    def handle_endtag(self, tag):
        if tag == "span" and self.icon is not None:
            self.icons.append("".join(self.icon).strip())
            self.icon = None
        if self.skip and tag == self.skip[-1]:
            self.skip.pop()
        if tag in ("td", "th"):
            self.cell = None
        elif tag == "tr" and self.row:
            title = " ".join("".join(self.title).split())
            values = ["".join(c).strip() for c in self.cells]
            if title and len(values) >= 6:
                levels = [int(v) if re.fullmatch(r"[1-9]|10", v) else None for v in values[1:6]]
                if any(levels):
                    self.rows.append({"title": title, "levels": levels, "unlock": self.icons[:]})
            self.row = None


def match_listing(songs, pages):
    """Match only unique normalized Japanese names and the full five-star vector."""
    official = defaultdict(list)
    for page in pages:
        for row in page["rows"]:
            record = {**row, "source": page["url"]}
            official[title_key(row["title"])].append(record)
    local_names = defaultdict(list)
    for song in songs:
        local_names[title_key(song.get("song_name_jp"))].append(song)
    matches = []
    for key, local in sorted(local_names.items()):
        if not key or len(local) != 1:
            continue
        candidates = official.get(key, [])
        unique = {(tuple(c["levels"]), tuple(c["unlock"])) for c in candidates}
        if len(unique) != 1:
            continue
        song = local[0]
        levels = []
        for i in range(1, 6):
            raw = song.get(f"level_{i}")
            levels.append(int(raw) if str(raw).isdigit() and 1 <= int(raw) <= 10 else None)
        row = candidates[0]
        if levels != row["levels"]:
            continue
        matches.append({"songId": song["id"], "title": row["title"], "levels": levels,
                        "unlock": row["unlock"], "source": row["source"],
                        "matchBasis": "unique_nfkc_japanese_title_and_five_difficulty_levels"})
    return sorted(matches, key=lambda r: r["songId"])


def fetch_listing(songs, as_of, work):
    pages, sources = [], []
    for category in CATEGORIES:
        url = BASE + category + ".php"
        request = Request(url, headers={"User-Agent": "TaikoForum-DojoOffline/1.0", "Accept-Language": "ja-JP,ja;q=0.9",
                                        "Cookie": "actLangJa=1"})
        with urlopen(request, timeout=15) as response:
            if response.url != url:
                raise ValueError("official listing redirected outside the Japanese listing")
            data = response.read(2 * 1024 * 1024 + 1)
        if len(data) > 2 * 1024 * 1024:
            raise ValueError("official listing size limit")
        html = data.decode("utf-8")
        if not re.search(r'<html\s+lang="ja"', html):
            raise ValueError("Japanese official listing language missing")
        parsed = SongTable(html).rows
        if not parsed or len(parsed) > 2000:
            raise ValueError("official song table missing or too large")
        (work / (category + ".html")).write_bytes(data)
        pages.append({"url": url, "rows": parsed})
        sources.append({"url": url, "sha256": hashlib.sha256(data).hexdigest(), "rows": len(parsed)})
    return {"schemaVersion": "dojo-jp-availability-v1", "region": "jp", "platform": "nijiiro_arcade",
            "asOf": as_of, "sources": sources, "songs": match_listing(songs, pages),
            "semantics": "Japanese official listing snapshot, not a live machine/card unlock check"}


def candidate_availability(song, listed, difficulty, as_of):
    if listed is None:
        return "jp_listing_unconfirmed"
    if song.get("shelf_status") not in (0, "0") or "NAC" not in song.get("version", []):
        return "not_active_arcade_catalog"
    from datetime import date, datetime
    if song.get("open_day"):
        try:
            if datetime.strptime(song["open_day"], "%m/%d/%Y").date() > date.fromisoformat(as_of):
                return "future_open_date"
        except ValueError:
            return "open_date_unrecognized"
    for marker in listed["unlock"]:
        if "おに裏" in marker and difficulty != "edit":
            continue
        return "unlock_required_or_uncertain"
    return None
