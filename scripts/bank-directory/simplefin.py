"""Only supported institutions from an approved SimpleFIN Bridge export."""
from __future__ import annotations

import json
from pathlib import Path


def collect(path: Path):
    # The Bridge's public search is a lookup service. Never enumerate it for releases.
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    rows = data["institutions"]
    if (data.get("provider") != "SIMPLEFIN_BRIDGE" or data.get("complete", True) is not True or
            data.get("hasNextPage", False) is not False or type(data["total"]) is not int or
            not isinstance(rows, list) or not rows or len(rows) != data["total"]):
        raise ValueError("invalid or truncated SimpleFIN Bridge export")
    banks = []
    for row in rows:
        item = {"name": row["name"]}
        if row.get("supported") is False:
            continue
        if row.get("supported", True) is not True:
            raise ValueError("invalid SimpleFIN support status")
        if row.get("country"):
            if row["country"] not in ("US", "CA"):
                raise ValueError("unexpected SimpleFIN Bridge country")
            item["country"] = row["country"]
        else:
            item["region"] = "US_CA"
        banks.append(item)
    return data["checked"], banks
