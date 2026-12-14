"""Historical exports may omit generated columns. Parse only the explicit allowlist."""

from pathlib import Path
import sys
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from da2_mapping import archived_tables, _taggers


def read(path, columns):
    path.write_text(
        """CREATE TABLE `goals` (
  `id` int,
  `calculated` int GENERATED ALWAYS,
  `score` float,
  `private` text
);
INSERT INTO `goals` ("""
        + columns
        + """) VALUES (4.25e+1,'ignored','00047');
-- Dump completed on 2026-01-01
"""
    )
    return archived_tables(path, {"goals": "id score"})


def test_reordered_columns(tmp_path):
    assert read(tmp_path / "dump.sql", "`score`, `private`, `id`") == {
        "goals": [dict(id="00047", score="4.25e+1")]
    }


@pytest.mark.parametrize(
    "columns",
    [
        "`score`,`private`,`private`",
        "`score`,`new`,`id`",
        "`score`,`score`,`id`",
        "`id`,`calculated`,`private`",
    ],
)
def test_bad_columns(tmp_path, columns):
    with pytest.raises(ValueError):
        read(tmp_path / "dump.sql", columns)


def test_tags():
    tag, qq = _taggers()
    assert qq("onebot_v11:12345") == qq("12345")
    assert tag("source", "12345") != qq("12345")
    assert _taggers()[0]("source", "12345") != tag("source", "12345")
