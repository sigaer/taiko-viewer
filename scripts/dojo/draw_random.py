#!/usr/bin/env python3
"""Single request-time random course draw from prepared chart portraits."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from build import load_json
from random_dan import draw_from_catalog


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", type=Path, required=True)
    parser.add_argument("--template-id")
    parser.add_argument("--grade", choices=("初段", "三段", "五段", "七段", "八段", "九段", "玄人", "達人"))
    parser.add_argument("--seed")
    parser.add_argument("--max-attempts", type=int)
    args = parser.parse_args()
    if bool(args.template_id) == bool(args.grade):
        parser.error("specify exactly one of template-id or grade")
    template_id = args.template_id or f"nijiiro:history:{args.grade}"
    result = draw_from_catalog(load_json(args.catalog), template_id, args.seed, args.max_attempts)
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
