#!/usr/bin/env python3
"""Extract song-title relations from title_wikitable.json.

This script focuses on title rows whose conditions are song-specific clear/full combo
requirements and outputs a reusable JSON mapping.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import tempfile
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from title_relation_ids import enrich_relations

ROOT_DIR = Path(__file__).resolve().parents[3]
TITLE_CATALOG_DEFAULT = ROOT_DIR / "data" / "title_catalog_cache.json"
SONG_CATALOG_DEFAULT = ROOT_DIR / "songs" / "song_data.json"

ANCHOR_RE = re.compile(r"<a\s+([^>]*?)>(.*?)</a>", re.IGNORECASE | re.DOTALL)
TAG_RE = re.compile(r"<[^>]+>")
ATTR_RE = re.compile(
    r'([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*"([^"]*)"|([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*\'([^\']*)\''
)

GENERIC_PHRASES = (
    "一局内",
    "1プレイ内",
    "所有曲子",
    "曲を全て",
    "全部选择",
    "系列",
    "专辑",
    "选项",
    "双人模式",
    "同时",
    "歌曲",
    "特定の曲",
    "1プレイ中",
    "オプション",
    "通关所有曲目",
)
NON_SONG_CANDIDATES = {
    "IA曲", "GUMI曲", "公式の初音ミク曲", "東方Projectアレンジ楽曲", "アイドルマスターの楽曲",
}
EXCLUDED_TITLE_NAMES = {
    "765の達人",
    "876の達人",
    "ガッガッガッ",
    "あふれるパッション",
    "Seafood Seeker",
    "セッションマスター",
}
MANUAL_RELATION_OVERRIDES = (
    {
        "song_name": "Purple Rose Fusion",
        "title_name": "紫薔薇の融合",
        "requirement_type": "full_combo",
        "difficulty_scope": "oni",
        "condition_text": "手动补充：Purple Rose Fusion 魔王全连",
        "source_row_index": 2666,
    },
    {
        "song_name": "4+1のそれぞれの未来(裏)",
        "title_name": "出会った仲間と共に乗り越えて行ける",
        "requirement_type": "full_combo",
        "difficulty_scope": "inner_oni",
        "condition_text": "手动修正：4+1のそれぞれの未来(裏) 里谱全连",
        "source_row_index": 523,
    },
)


@dataclass
class Anchor:
    href: str
    title: str
    text: str


def parse_attrs(raw: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    for match in ATTR_RE.finditer(raw):
        if match.group(1):
            attrs[match.group(1).lower()] = match.group(2)
        elif match.group(3):
            attrs[match.group(3).lower()] = match.group(4)
    return attrs


def html_to_text(value: str) -> str:
    text = TAG_RE.sub("", value)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def plain_text(value: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(str(value or ""))).strip()


def extract_anchors(value: str) -> list[Anchor]:
    anchors: list[Anchor] = []
    for match in ANCHOR_RE.finditer(value):
        attrs = parse_attrs(match.group(1))
        anchors.append(
            Anchor(
                href=attrs.get("href", "").strip(),
                title=html.unescape(attrs.get("title", "").strip()),
                text=html_to_text(match.group(2)),
            )
        )
    return anchors


def is_song_anchor(anchor: Anchor) -> bool:
    href = anchor.href
    if not href.startswith("http"):
        return False
    if "/taiko/" not in href and "/taiko-fumen/" not in href:
        return False
    if "/taiko-fumen/" in href and (
        "/作品/" in href
        or "%E4%BD%9C%E5%93%81/" in href
        or "/新AC/" in href
        or "%E6%96%B0AC/" in href
    ):
        return False
    if "index.php?title=" in href:
        return False
    title = anchor.title
    if "页面不存在" in title:
        return False
    return bool(anchor.text or title)


def detect_requirement_type(condition_text: str) -> str | None:
    if "全良" in condition_text or "ドンダフルコンボ" in condition_text:
        return "all_perfect"
    if "全连" in condition_text or "フルコンボ" in condition_text:
        return "full_combo"
    if "过关" in condition_text or "通关" in condition_text or "クリア" in condition_text:
        return "clear"
    return None


def detect_difficulty(condition_text: str) -> str:
    # A song name such as 《KOKODOKO? 或许是DOKKA岛呢!》 is not a difficulty connector.
    condition_text = re.sub(r"《[^》]+》", "", condition_text)
    has_oni = bool(re.search(r"魔王|難易度おに|おにで|おに譜面", condition_text))
    has_inner_oni = bool(
        re.search(r"魔王[（(]隐藏[)）]|魔王[（(]裏[)）]|[（(]裏[)）]|裏譜面|里谱|隠し譜面", condition_text)
    )
    if has_oni and has_inner_oni and re.search(r"或|/|／|または|おに.*裏|裏.*おに", condition_text):
        return "oni_or_inner_oni"
    if has_inner_oni:
        return "inner_oni"
    if has_oni:
        return "oni"
    if "困难" in condition_text or "むずかしい" in condition_text:
        return "hard"
    if "普通" in condition_text or "一般" in condition_text or "ふつう" in condition_text:
        return "normal"
    if "简单" in condition_text or "かんたん" in condition_text:
        return "easy"
    return "unspecified"


def cleanup_song_name(name: str) -> str:
    value = html.unescape(name).strip()
    value = re.sub(r"\s+", " ", value)
    value = value.strip(" \t\r\n，:：;；\"《》")
    return value


def cleanup_condition_song_name(name: str) -> str:
    value = html.unescape(name).strip()
    value = re.sub(r"\s+", " ", value)
    value = value.replace("》《", "|")
    return value.strip(" \t\r\n")


def split_song_blob(blob: str) -> list[str]:
    value = blob
    value = value.replace("以及", "|").replace("和", "|").replace("及", "|").replace("与", "|")
    value = value.replace("、", "|").replace(",", "|").replace("，", "|").replace("/", "|")
    parts = [cleanup_song_name(part) for part in value.split("|")]
    return [part for part in parts if part]


def is_generic_candidate(name: str) -> bool:
    return name in NON_SONG_CANDIDATES or any(phrase in name for phrase in GENERIC_PHRASES)


def extract_plain_song_names(condition_text: str, requirement_type: str) -> list[str]:
    # Quoted song names are authoritative boundaries; punctuation inside belongs to the name.
    quoted = extract_api_song_names(condition_text)
    if quoted:
        return quoted
    names: list[str] = []

    if requirement_type == "full_combo":
        # Patterns like: "全连魔王难度的てんぢく2000"
        for match in re.finditer(r"全连[^的]{0,24}的([^，。,；;]+)", condition_text):
            names.extend(split_song_blob(match.group(1)))

        # Patterns like: "将魔王难度的A、B、C全连"
        for match in re.finditer(r"的(.+?)全连", condition_text):
            names.extend(split_song_blob(match.group(1)))

        # Patterns like: "全连チェインクロニクル 最終決戦メドレー"
        match = re.search(r"全连\s*([^，。,；;]+)$", condition_text)
        if match:
            names.extend(split_song_blob(match.group(1)))

        # Patterns like: "天狗囃子を難易度おにでフルコンボ"
        for match in re.finditer(r"([^，。,；;()（）]+?)を[^，。,；;]{0,24}フルコンボ", condition_text):
            names.extend(split_song_blob(match.group(1)))

    if requirement_type == "clear":
        # Patterns like: "DIMENSIONS过关"
        for match in re.finditer(r"([^，。,；;]+?)过关", condition_text):
            names.extend(split_song_blob(match.group(1)))

        # Patterns like: "ダーク・エクス・マキナ♡を難易度おにでクリア"
        for match in re.finditer(r"([^，。,；;()（）]+?)を[^，。,；;]{0,24}クリア", condition_text):
            names.extend(split_song_blob(match.group(1)))

    cleaned = []
    for name in names:
        song = cleanup_song_name(name)
        if not song:
            continue
        if is_generic_candidate(song):
            continue
        cleaned.append(song)
    return cleaned


def extract_api_song_names(condition_text: str) -> list[str]:
    names: list[str] = []
    for match in re.findall(r"《([^》]+)》", condition_text):
        song_name = cleanup_condition_song_name(match)
        if not song_name or is_generic_candidate(song_name):
            continue
        names.append(song_name)
    return unique_keep_order(names)


def unique_keep_order(values: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        if value in seen:
            continue
        seen.add(value)
        result.append(value)
    return result


# These two official subtitles are hidden. The Wiki omits the middle dot in
# the first title and does not cover the time-limited play requirement.
HIDDEN_SONG_TITLES = {
    (218, "超・破壊エクスタシー", 2): ("Doom Noiz", "full_combo", "oni", "在魔王难度下，全连歌曲《Doom Noiz》"),
    (1085, "カオスタイムの闇人", 44): ("†††Chaos Time the DARK†††", "event_play", "unspecified",
                                    "在愚人节期间游玩歌曲《†††カオスタイム the DARK†††》"),
}


def build_api_relations(payload: dict[str, Any]) -> list[dict[str, Any]]:
    titles = payload.get("titles") or payload.get("list") or []
    if not isinstance(titles, list):
        return []

    relations: list[dict[str, Any]] = []
    for item in titles:
        if not isinstance(item, dict):
            continue
        title_name = plain_text(item.get("name") or "")
        condition_text = plain_text(item.get("subtitle") or "")
        if title_name in EXCLUDED_TITLE_NAMES:
            continue
        if not title_name or re.fullmatch(r"[?？\s]*", condition_text):
            title_id = item.get("id", item.get("uid"))
            rule = HIDDEN_SONG_TITLES.get((title_id, title_name, item.get("rarity")))
            if rule:
                song, requirement, scope, description = rule
                relations.append(dict(song_name=song, title_name=title_name, requirement_type=requirement,
                                      difficulty_scope=scope, condition_text=description,
                                      source_row_index=-1, source_title_id=title_id, reviewed_hidden=True))
            continue
        requirement_type = detect_requirement_type(condition_text)
        if requirement_type is None:
            continue
        song_names = extract_api_song_names(condition_text)
        if not song_names:
            song_names = extract_plain_song_names(condition_text, requirement_type)
        if not song_names:
            continue
        difficulty = detect_difficulty(condition_text)
        try:
            source_row_index = int(item.get("sort_no"))
        except Exception:
            source_row_index = -1
        for song_name in song_names:
            relations.append(
                {
                    "song_name": song_name,
                    "title_name": title_name,
                    "requirement_type": requirement_type,
                    "difficulty_scope": difficulty,
                    "condition_text": condition_text,
                    "source_row_index": source_row_index,
                    "source_title_id": item.get("id", item.get("uid")),
                }
            )
    return relations


def build_available_title_names(api_payload: dict[str, Any] | None) -> set[str]:
    if not isinstance(api_payload, dict):
        return set()
    titles = api_payload.get("titles") or api_payload.get("list") or []
    if not isinstance(titles, list):
        return set()
    names = set()
    for item in titles:
        if not isinstance(item, dict):
            continue
        title_name = plain_text(item.get("name") or "")
        if title_name:
            names.add(title_name)
    return names


def merge_relation_rows(
    base_rows: list[dict[str, Any]],
    api_rows: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    api_group_keys = {
        (
            str(item.get("title_name") or "").strip(),
            str(item.get("requirement_type") or "").strip(),
            str(item.get("difficulty_scope") or "unspecified").strip() or "unspecified",
        )
        for item in api_rows
        if isinstance(item, dict)
    }

    merged_rows = [
        item
        for item in base_rows
        if (
            str(item.get("title_name") or "").strip(),
            str(item.get("requirement_type") or "").strip(),
            str(item.get("difficulty_scope") or "unspecified").strip() or "unspecified",
        )
        not in api_group_keys
    ]
    merged_rows.extend(api_rows)
    return merged_rows


def apply_manual_relation_overrides(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    result = list(rows)
    for override in MANUAL_RELATION_OVERRIDES:
        has_matching_title = any(
            str(item.get("title_name") or "").strip() == override["title_name"] for item in result
        )
        if not has_matching_title:
            continue
        result = [
            item
            for item in result
            if not (
                str(item.get("title_name") or "").strip() == override["title_name"]
                and str(item.get("requirement_type") or "").strip() == override["requirement_type"]
            )
        ]
        result.append(dict(override))
    return result


def build_relations(
    payload: dict[str, Any],
    api_payload: dict[str, Any] | None = None,
    song_catalog: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    rows = payload.get("rows", [])
    relations: list[dict[str, Any]] = []

    for row_index, row in enumerate(rows):
        cells = row.get("cells", [])
        if len(cells) < 3:
            continue
        title_name = html_to_text(cells[1].get("html", ""))
        condition_html = cells[2].get("html", "")
        condition_text = html_to_text(condition_html)
        if title_name in EXCLUDED_TITLE_NAMES:
            continue
        if not title_name or not condition_text:
            continue

        requirement_type = detect_requirement_type(condition_text)
        if requirement_type is None:
            continue

        song_names: list[str] = []
        anchors = [a for a in extract_anchors(condition_html) if is_song_anchor(a)]
        if anchors:
            for anchor in anchors:
                primary = cleanup_song_name(anchor.title) if anchor.title else ""
                fallback = cleanup_song_name(anchor.text)
                selected = primary or fallback
                if selected and not is_generic_candidate(selected):
                    song_names.append(selected)
        else:
            song_names.extend(extract_plain_song_names(condition_text, requirement_type))

        song_names = unique_keep_order(song_names)
        if not song_names:
            continue

        difficulty = detect_difficulty(condition_text)
        for song_name in song_names:
            relations.append(
                {
                    "song_name": song_name,
                    "title_name": title_name,
                    "requirement_type": requirement_type,
                    "difficulty_scope": difficulty,
                    "condition_text": condition_text,
                    "source_row_index": row_index,
                }
            )

    merged_rows = relations
    if isinstance(api_payload, dict):
        merged_rows = merge_relation_rows(merged_rows, build_api_relations(api_payload))
    merged_rows = apply_manual_relation_overrides(merged_rows)
    available_title_names = build_available_title_names(api_payload)
    if available_title_names:
        merged_rows = [
            item
            for item in merged_rows
            if str(item.get("title_name") or "").strip() in available_title_names
        ]
    merged_rows = [
        item
        for item in merged_rows
        if str(item.get("title_name") or "").strip() not in EXCLUDED_TITLE_NAMES
    ]

    deduped: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str, str, str]] = set()
    for item in merged_rows:
        key = (
            item["song_name"],
            item["title_name"],
            item["requirement_type"],
            item["condition_text"],
        )
        if key in seen_keys:
            continue
        seen_keys.add(key)
        deduped.append(item)

    deduped, title_bindings = enrich_relations(
        deduped, song_catalog or [],
        (api_payload or {}).get("titles") or (api_payload or {}).get("list") or [],
        detect_requirement_type, detect_difficulty,
    )
    by_song: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_title: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_song_id: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in deduped:
        identity = {key: item[key] for key in ("song_ids", "title_ids", "song_match", "song_match_method")}
        by_song[item["song_name"]].append(
            {
                **identity,
                "title_name": item["title_name"],
                "requirement_type": item["requirement_type"],
                "difficulty_scope": item["difficulty_scope"],
                "condition_text": item["condition_text"],
                "source_row_index": item["source_row_index"],
            }
        )
        by_title[item["title_name"]].append(
            {
                **identity,
                "song_name": item["song_name"],
                "requirement_type": item["requirement_type"],
                "difficulty_scope": item["difficulty_scope"],
                "condition_text": item["condition_text"],
                "source_row_index": item["source_row_index"],
            }
        )
        for song_id in item["song_ids"]:
            by_song_id[str(song_id)].append(dict(item))

    return {
        "schema_version": 2,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "stats": {
            "rows_total": len(rows),
            "api_relations_total": len(build_api_relations(api_payload)) if isinstance(api_payload, dict) else 0,
            "relations_total": len(deduped),
            "songs_total": len(by_song),
            "titles_total": len(by_title),
            "matched_relations_total": sum(row["song_match"] == "matched" for row in deduped),
            "ambiguous_relations_total": sum(row["song_match"] == "ambiguous" for row in deduped),
            "unmatched_relations_total": sum(row["song_match"] == "unmatched" for row in deduped),
            "song_ids_total": len(by_song_id),
            "complete_title_bindings_total": sum(row["complete"] and bool(row["song_ids"]) for row in title_bindings),
        },
        "relations": sorted(
            deduped,
            key=lambda item: (
                int(item.get("source_row_index", -1) or -1),
                str(item.get("title_name") or "").casefold(),
                str(item.get("song_name") or "").casefold(),
            ),
        ),
        "by_song": dict(sorted(by_song.items(), key=lambda item: item[0].lower())),
        "by_title": dict(sorted(by_title.items(), key=lambda item: item[0].lower())),
        "by_song_id": dict(sorted(by_song_id.items(), key=lambda item: int(item[0]))),
        "title_bindings": title_bindings,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract song-title mappings from title_wikitable JSON.")
    parser.add_argument(
        "--input",
        default="assets/data/title_wikitable.json",
        help="Path to source table JSON.",
    )
    parser.add_argument(
        "--output",
        default="assets/data/title_song_relations.json",
        help="Path to output relation JSON.",
    )
    parser.add_argument(
        "--songs", default=str(SONG_CATALOG_DEFAULT),
        help="Song catalog used to resolve stable song IDs (required).",
    )
    parser.add_argument(
        "--title-catalog",
        default=str(TITLE_CATALOG_DEFAULT),
        help="Path to cached title catalog JSON from all/title.",
    )
    args = parser.parse_args()

    input_path = Path(args.input)
    output_path = Path(args.output)
    title_catalog_path = Path(args.title_catalog)

    payload = json.loads(input_path.read_text(encoding="utf-8"))
    api_payload: dict[str, Any] | None = None
    if title_catalog_path.exists():
        api_payload = json.loads(title_catalog_path.read_text(encoding="utf-8"))
    song_catalog = json.loads(Path(args.songs).read_text(encoding="utf-8"))
    if not isinstance(song_catalog, list) or not song_catalog:
        raise ValueError("Song catalog must be a nonempty list")
    if not api_payload or not (api_payload.get("titles") or api_payload.get("list")):
        raise ValueError("Official title catalog is required for ID resolution")
    result = build_relations(payload, api_payload=api_payload, song_catalog=song_catalog)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output_path.parent, delete=False) as target:
            temporary_path = Path(target.name)
            json.dump(result, target, ensure_ascii=False, indent=2)
            target.write("\n")
            target.flush()
            os.fsync(target.fileno())
        temporary_path.chmod(0o644)
        os.replace(temporary_path, output_path)
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)

    print(
        f"done: rows={result['stats']['rows_total']} api={result['stats'].get('api_relations_total', 0)} "
        f"relations={result['stats']['relations_total']} songs={result['stats']['songs_total']} "
        f"titles={result['stats']['titles_total']}"
    )
    print(f"output: {output_path}")


if __name__ == "__main__":
    main()
