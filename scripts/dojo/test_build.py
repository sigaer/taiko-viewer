from __future__ import annotations

import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from build import build, catalog, digest, save


class BuildTests(unittest.TestCase):
    def fixture(self, root: Path):
        songs_dir, viewer = root / "songs", root / "viewer"
        songs_dir.mkdir()
        viewer.mkdir()
        grade = {"grade": "初段", "songs": [
            {"id": i, "title": f"song {i}", "difficulty": "level4", "noteCount": 100}
            for i in range(1, 4)], "conditions": {
                "pass": {"soulGaugePercent": 99, "okCountLessThan": 30, "badCountLessThan": 5},
                "gold": {"soulGaugePercent": 100, "okCountLessThan": 20, "badCountLessThan": 3}}}
        def write(path, data):
            path.write_text(json.dumps(data), encoding="utf-8")
        write(songs_dir / "grade_dojo_nijiiro_history_simple.json",
              {"versions": {"2023": {"region": "cn", "grades": [grade]}}})
        html = '<table><tr><td></td><td>条件1</td></tr><tr><td>合格条件</td><td>魂ゲージ99%以上</td><td>可30未満</td><td>不可5未満</td></tr><tr><td>金合格条件</td><td>魂ゲージ100%</td><td>可20未満</td><td>不可3未満</td></tr></table>'
        for year in ("2025", "2026"):
            write(songs_dir / f"grade_dojo_nijiiro_{year}_simple.json", {"grades": [grade]})
            write(viewer / f"grade_dojo_nijiiro_{year}.json", {"grades": [
                {"slug": "初段", "sections": [{"blocks": [{"html": html}]}]}]})
        with (songs_dir / "constants_id_v2.csv").open("w", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(["id", "difficulty", "totalNotes"])
            writer.writerows((i, "oni", 100) for i in range(1, 4))
        return songs_dir, viewer

    def test_reproducible_build_and_read_only_sources(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            songs_dir, viewer = self.fixture(root)
            fingerprints = {p: digest(p) for folder in (songs_dir, viewer) for p in folder.iterdir()}
            model, audit = build(songs_dir, viewer)
            again, repeated = build(songs_dir, viewer)
            self.assertTrue(model == again and audit == repeated, "model must be deterministic")
            self.assertTrue(all(digest(p) == value for p, value in fingerprints.items()), "inputs were modified")
            self.assertEqual(audit["summary"]["profiles"], 3)
            self.assertEqual(audit["summary"]["conditionTemplatesReady"], 2)
            self.assertEqual(audit["summary"]["chartsJoined"], 3)
            self.assertEqual([p["region"] for p in model["profiles"]], ["cn", "unspecified", "jp"])
            self.assertFalse(model["profiles"][0]["conditionTemplateReady"])

    def test_output_check_detects_changes_without_overwrite(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "model.json"
            save(path, {"profiles": [{"id": 1}], "value": "原始"}, check=False)
            fingerprint = digest(path)
            save(path, {"profiles": [{"id": 1}], "value": "原始"}, check=True)
            with self.assertRaisesRegex(ValueError, "output differs"):
                save(path, {"profiles": [{"id": 2}]}, check=True)
            self.assertEqual(digest(path), fingerprint)
            self.assertEqual(json.loads(path.read_text())["profiles"][0]["id"], 1)

    def test_duplicate_chart_identity_is_rejected(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "constants.csv"
            path.write_text("id,difficulty,totalNotes\n1,oni,100\n1,oni,200\n")
            with self.assertRaisesRegex(ValueError, "duplicate chart"):
                catalog(path)


if __name__ == "__main__":
    unittest.main()
