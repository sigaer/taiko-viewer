"""Synthetic checks only. No live DB or recorded credentials."""

from contextlib import redirect_stdout
import gzip
import io
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "da2_mapping", Path(__file__).resolve().parents[1] / "scripts/da2_mapping.py"
)
mapping = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mapping)
archived_tables, inspect = mapping.archived_tables, mapping.inspect


def fixture():
    return {
        "bind": [dict(row_id="1", id="0009", qq="onebot_v11:91023", source="wahlap")],
        "web_taiko_bindings": [
            dict(id="21", user_id="70", taiko_id="0009", source="wahlap", manual_account_id=None)
        ],
        "web_user_qq_bindings": [
            dict(id="91", user_id="70", qq_number="91023", status="active", verified_at="2026-01-02 03:04:05")
        ],
        "web_taiko_binding_revocations": [],
    }


class MappingTests(unittest.TestCase):
    def test_legacy_and_onebot(self):
        for qq in ("91023", "onebot_v11:91023"):
            tables = fixture()
            tables["bind"][0]["qq"] = qq
            result, exceptions = inspect(tables)
            self.assertEqual(result["verified_at_snapshot"], 1)
            self.assertFalse(exceptions)
            self.assertIn("web_data_sync_receipts", result["missing_tables"])

    def test_binary_key_and_qq_platform(self):
        tables = fixture()
        tables["bind"][0]["id"] = "9"
        self.assertEqual(inspect(tables)[0]["shared_exact"], 0)
        tables = fixture()
        tables["bind"][0]["qq"] = "qq_official:91023"
        self.assertEqual(inspect(tables)[0]["review"], 1)

    def test_review_or_conflict(self):
        for column, value, expected in (
            ("status", "removed", "review"),
            ("verified_at", None, "review"),
            ("verified_at", "0000-00-00 00:00:00", "review"),
            ("qq_number", "81023", "conflict"),
        ):
            tables = fixture()
            tables["web_user_qq_bindings"][0][column] = value
            self.assertEqual(inspect(tables)[0][expected], 1)
        tables = fixture()
        tables["bind"].append(dict(tables["bind"][0], row_id="2"))
        self.assertEqual(inspect(tables)[0]["review"], 1)
        self.assertEqual(inspect(tables)[0]["corroborated_multi_bot"], 1)
        tables = fixture()
        tables["web_taiko_bindings"][0]["manual_account_id"] = "8"
        self.assertEqual(inspect(tables)[0]["review"], 1)
        tables = fixture()
        tables["bind"][0]["source"] = "hiroba"
        self.assertEqual(inspect(tables)[0]["conflict"], 1)

    def test_keyword_and_confirmation_mismatch(self):
        tables = fixture()
        tables["web_taiko_bindings"][0]["taiko_id"] = tables["bind"][0]["id"] = "keyword"
        self.assertEqual(list(inspect(tables)[1].values()), ["review_legacy_keyword"])
        tables = fixture()
        tables["web_taiko_binding_confirmations"] = [
            dict(operation_id="c", binding_id="21", taiko_id="0009", user_id="71", source="wahlap")
        ]
        self.assertEqual(list(inspect(tables)[1].values()), ["conflict_confirmation"])

    def test_revoked_binding_and_unlinkable_exceptions(self):
        tables = fixture()
        tables["web_taiko_binding_revocations"] = [dict(operation_id="r", binding_id="21")]
        stats, cases = inspect(tables)
        self.assertEqual(stats["conflict"], 1)
        self.assertEqual(list(cases.values()), ["conflict_revoked_binding"])
        self.assertNotEqual(cases, inspect(tables)[1])
        self.assertNotIn("onebot_v11:91023", json.dumps([stats, cases]))

    def test_history_or_sync_never_confers_identity(self):
        tables = fixture()
        tables["web_user_qq_bindings"].clear()
        tables["web_data_sync_receipts"] = [dict(request_id="q", taiko_id="0009", user_id="70", log_id="1")]
        self.assertEqual(inspect(tables)[0]["sync_gaps"], 1)
        tables["web_data_sync_logs"] = [dict(id="1", user_id="70", taiko_id="0009")]
        stats, _ = inspect(tables, tables["bind"])
        self.assertEqual(stats["history_overlap"], 1)
        self.assertEqual(stats["sync_gaps"], 0)
        self.assertEqual(stats["verified_at_snapshot"], 0)

    def test_incomplete_or_duplicate_inputs_fail(self):
        with self.assertRaises(ValueError):
            inspect({})
        tables = fixture()
        tables["bind"] *= 2
        with self.assertRaises(ValueError):
            inspect(tables)

    def test_private_exceptions_are_opt_in_and_exclusive(self):
        data = fixture()
        data["web_user_qq_bindings"].clear()
        with tempfile.TemporaryDirectory() as d:
            archive, cases = Path(d) / "archive.sql", Path(d) / "cases"
            archive.write_bytes(b"placeholder")
            args = ["audit", str(archive), "--exceptions", str(cases)]
            output = io.StringIO()
            with patch.object(mapping, "archived_tables", return_value=data), patch.object(sys, "argv", args):
                with redirect_stdout(output):
                    mapping.main()
                with self.assertRaises(FileExistsError):
                    mapping.main()
            self.assertEqual(cases.stat().st_mode & 0o777, 0o600)
            self.assertEqual(len(json.loads(cases.read_text())["cases"]), 1)
            self.assertNotIn("cases", json.loads(output.getvalue()))
            self.assertNotIn("onebot_v11:91023", cases.read_text())

    def test_extended_dump_whitelist(self):
        sql = b"""CREATE TABLE `bind` (
  `id` varchar(25),
  `qq` varchar(25),
  `source` varchar(25),
  `row_id` bigint unsigned,
  `ignored` varchar(40)
) ENGINE=InnoDB;
INSERT INTO `bind` VALUES ('0009','12345','wahlap',7,'),('),('088','54321','hiroba',8,NULL);
INSERT INTO `web_user_sessions` VALUES ('ignored');
-- Dump completed on 2026-12-14 04:05:06
"""
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "test.sql.gz"
            f.write_bytes(gzip.compress(sql))
            result = archived_tables(f)
            self.assertEqual(set(result), {"bind"})
            self.assertEqual(len(result["bind"]), 2)
            self.assertEqual(result["bind"][0]["id"], "0009")
            self.assertNotIn("ignored", result["bind"][0])
            f.write_bytes(gzip.compress(sql.split(b"-- Dump completed")[0]))
            with self.assertRaises(ValueError):
                archived_tables(f)
            f.write_bytes(gzip.compress(sql.replace(b",8,NULL", b",8")))
            with self.assertRaises(ValueError):
                archived_tables(f)


def test_shared_source_scale():
    tables = {k: [] for k in mapping.COLUMNS}
    for i in range(587):
        value = str(100000 + i)
        tables["bind"].append(dict(row_id=value, id=value, qq=value, source="wahlap"))
        tables["web_taiko_bindings"].append(
            dict(id=value, user_id=value, taiko_id=value, source="wahlap", manual_account_id=None)
        )
        if i < 214:
            tables["web_user_qq_bindings"].append(
                dict(
                    id=value,
                    user_id=value,
                    qq_number=value,
                    status="active",
                    verified_at="2026-01-02 03:04:05",
                )
            )
        if i < 7:
            tables["web_taiko_binding_revocations"].append(dict(binding_id=value, operation_id=value))
    counts, exceptions = inspect(tables)
    assert (counts["shared_exact"], counts["verified_at_snapshot"], counts["conflict"], counts["review"]) == (
        587,
        207,
        7,
        373,
    )
    assert len(exceptions) == 380
