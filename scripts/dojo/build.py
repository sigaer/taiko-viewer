#!/usr/bin/env python3
"""Build reproducible condition models from explicitly selected read-only files."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import json
from pathlib import Path
import os
import tempfile

from conditions import MODEL_VERSION, compare_gold, issue, normalize_conditions
from snapshot import page_evidence

COURSES = {f"level{i}": course for i, course in enumerate(("easy", "normal", "hard", "oni", "edit"), 1)}
MAX_INPUT_BYTES = 8 * 1024 * 1024
MAX_PROFILES = 512


def load_json(path: Path) -> dict:
    if path.stat().st_size > MAX_INPUT_BYTES:
        raise ValueError(f"input exceeds 8 MiB: {path.name}")
    with path.open(encoding="utf-8") as handle:
        data = json.load(handle)
    if not isinstance(data, dict):
        raise ValueError(f"expected object: {path.name}")
    return data


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            value.update(chunk)
    return value.hexdigest()


def catalog(path: Path) -> dict:
    if path.stat().st_size > MAX_INPUT_BYTES:
        raise ValueError("constants CSV exceeds 8 MiB")
    result = {}
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            key = int(row["id"]), row["difficulty"]
            notes = int(row["totalNotes"])
            if key in result or notes <= 0:
                raise ValueError(f"duplicate chart or invalid note count: {key}")
            result[key] = notes
    return result


def chart_audit(songs: list[dict], charts: dict) -> list[dict]:
    problems = []
    for index, song in enumerate(songs, 1):
        song_id = song.get("id")
        if type(song_id) is not int or song_id <= 0:
            problems.append(issue("unresolved_song_id", songIndex=index, sourceId=song_id))
            continue
        key = song_id, COURSES.get(song.get("difficulty"))
        if key not in charts:
            problems.append(issue("constants_missing", songIndex=index))
        elif charts[key] != song.get("noteCount"):
            problems.append(issue("note_count_mismatch", songIndex=index,
                                  sourceNotes=song.get("noteCount"), constantsNotes=charts[key]))
    return problems


def build(songs_dir: Path, viewer_data: Path) -> tuple[dict, dict]:
    paths = [songs_dir / "grade_dojo_nijiiro_history_simple.json"]
    snapshot_pages = {}
    for year in ("2025", "2026"):
        paths.extend((songs_dir / f"grade_dojo_nijiiro_{year}_simple.json",
                      viewer_data / f"grade_dojo_nijiiro_{year}.json"))
    constants_path = songs_dir / "constants_id_v2.csv"
    paths.append(constants_path)
    # Fingerprints are captured both sides of the build. Concurrent daily updates
    # must never produce a mixed-generation model with misleading provenance.
    fingerprints = {p: digest(p) for p in paths}
    history = load_json(paths[0])
    versions = {key: (value, paths[0].name, f"/versions/{key}/grades")
                for key, value in history["versions"].items()}
    for year in ("2025", "2026"):
        name = f"grade_dojo_nijiiro_{year}_simple.json"
        versions[year] = load_json(songs_dir / name), name, "/grades"
        snapshot_pages[year] = {g["slug"]: g for g in load_json(
            viewer_data / f"grade_dojo_nijiiro_{year}.json")["grades"]}
    charts = catalog(constants_path)
    profiles, audit_entries, identities = [], [], set()
    for year, (version, source, pointer) in sorted(versions.items()):
        region = version.get("region", "jp" if year == "2026" else "unspecified")
        region_basis = "source_metadata" if "region" in version else (
            "2026_extractor_default_jp" if year == "2026" else "not_recorded")
        for index, grade in enumerate(version["grades"]):
            if len(profiles) >= MAX_PROFILES:
                raise ValueError("profile count exceeds 512")
            identity = f'nijiiro:{year}:{region}:{grade["grade"]}'
            if identity in identities:
                raise ValueError(f"duplicate profile: {identity}")
            identities.add(identity)
            songs = grade.get("songs", [])
            notes = [s.get("noteCount") for s in songs]
            page = snapshot_pages.get(year, {}).get(grade["grade"], {})
            evidence = page_evidence(page)
            tiers = {tier: normalize_conditions(grade.get("conditions", {}).get(tier), notes,
                                                evidence.get(tier)) for tier in ("pass", "gold")}
            joins = chart_audit(songs, charts)
            comparison = compare_gold(tiers["pass"], tiers["gold"])
            profile = {
                "id": identity, "series": "nijiiro", "year": year,
                "region": region, "regionBasis": region_basis, "grade": grade["grade"],
                "source": {"file": source, "pointer": f"{pointer}/{index}",
                           "url": grade.get("sourceUrl") or page.get("sourceUrl"),
                           "snapshotFile": f"grade_dojo_nijiiro_{year}.json" if page else None},
                "songs": [{"songIndex": slot, "sourceId": s.get("id"), "title": s.get("title"),
                           "difficulty": COURSES.get(s.get("difficulty")), "notes": s.get("noteCount")}
                          for slot, s in enumerate(songs, 1)],
                "tiers": tiers, "snapshotEvidence": evidence,
                "goldComparison": comparison,
                "chartJoin": {"ready": len(songs) == 3 and not joins, "issues": joins},
                "conditionTemplateReady": all(t["status"] == "snapshot_consistent" for t in tiers.values())
                    and comparison["status"] == "consistent_under_modeled_scopes",
            }
            profiles.append(profile)
            for tier, model in tiers.items():
                audit_entries.extend({"profileId": identity, "tier": tier, **p} for p in model["issues"])
            audit_entries.extend({"profileId": identity, "area": "chartJoin", **p} for p in joins)
            audit_entries.extend({"profileId": identity, "area": "goldComparison", **p}
                                 for p in comparison["issues"])
    if any(digest(p) != fingerprints[p] for p in paths):
        raise ValueError("source files changed during build; retry with a stable snapshot")
    manifest = [{"file": p.name, "role": "snapshot" if p.parent == viewer_data else "structured",
                 "sha256": fingerprints[p]} for p in paths]
    model = {"modelVersion": MODEL_VERSION, "sourceManifest": manifest,
             "semantics": {
                 "scope": {"course_total": "sum over three songs", "song": "one indexed song",
                           "course_gauge": "source gauge requirement; gauge dynamics are not modeled"},
                 "judgmentFeatures": "integer constraint bounds only; excludes gauge, hits and drumroll",
                 "snapshotConsistent": "matches local snapshot, not independent official verification",
                 "legacyScalar": "provisional course-total convention; source scope may have been compressed",
                 "region": "default/unspecified do not establish JP or CN availability",
                 "conditionTemplateReady": "local table values and scopes agree; not random-course readiness",
             }, "profiles": profiles}
    by_year = {}
    for year in sorted(versions):
        rows = [p for p in profiles if p["year"] == year]
        by_year[year] = {"profiles": len(rows), "conditionTemplatesReady": sum(p["conditionTemplateReady"] for p in rows),
                         "chartsJoined": sum(p["chartJoin"]["ready"] for p in rows),
                         "tierStatuses": dict(Counter(t["status"] for p in rows for t in p["tiers"].values()))}
    # Historical comparisons require matching region metadata and scope family.
    groups = defaultdict(list)
    for p in profiles:
        for tier, t in p["tiers"].items():
            if t["features"] and t["status"] == "snapshot_consistent":
                groups[(p["grade"], p["region"], tier, t["features"]["signature"])].append(p)
    distributions = []
    for (grade, region, tier, signature), rows in sorted(groups.items()):
        ratios = [p["tiers"][tier]["features"]["judgment"]["minimumGoodRatio"] for p in rows]
        ratios = [v for v in ratios if v is not None]
        distributions.append({"grade": grade, "region": region, "tier": tier, "signature": signature,
                              "sampleCount": len(rows), "years": sorted(p["year"] for p in rows),
                              "minimumGoodRatioRange": [min(ratios), max(ratios)] if ratios else None})
    audit = {"modelVersion": MODEL_VERSION, "sourceManifest": manifest,
             "summary": {"profiles": len(profiles), "tiers": 2 * len(profiles), "constantCharts": len(charts),
                         "conditionTemplatesReady": sum(p["conditionTemplateReady"] for p in profiles),
                         "chartsJoined": sum(p["chartJoin"]["ready"] for p in profiles),
                         "issueCounts": dict(sorted(Counter(p["code"] for p in audit_entries).items())),
                         "errorCount": sum(p["severity"] == "error" for p in audit_entries)},
             "byYear": by_year, "comparableGroups": distributions, "issues": audit_entries}
    return model, audit


def save(path: Path, value: dict, check: bool):
    # One generated record per line keeps a profile change reviewable without
    # expanding 133 small models into tens of thousands of formatting lines.
    compact = lambda item: json.dumps(item, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    lines = []
    for key, item in value.items():
        if isinstance(item, list):
            lines.append(f'  {compact(key)}: [\n' + ",\n".join("    " + compact(row) for row in item) + "\n  ]")
        else:
            lines.append(f"  {compact(key)}: {compact(item)}")
    body = ("{\n" + ",\n".join(lines) + "\n}\n").encode()
    if check:
        if not path.exists() or digest(path) != hashlib.sha256(body).hexdigest():
            raise ValueError(f"generated output differs: {path.name}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(body)
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--songs-dir", required=True, type=Path)
    parser.add_argument("--viewer-data", type=Path,
                        default=Path(__file__).resolve().parents[2] / "taiko_viewer/assets/data")
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    model, audit = build(args.songs_dir.resolve(), args.viewer_data.resolve())
    save(args.output_dir / "conditions-v1.json", model, args.check)
    save(args.output_dir / "audit-v1.json", audit, args.check)
    print(json.dumps(audit["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
