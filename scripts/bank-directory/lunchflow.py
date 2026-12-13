"""Convert an approved Lunch Flow institution export into bank listings."""
from __future__ import annotations

import json
import re
from pathlib import Path
from urllib.parse import urlsplit


def portal(url):
    """Keep only a public domain for matching. A malformed URL is not evidence."""
    if not isinstance(url, str):
        return None
    try:
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https") or parts.username is not None:
            return None
        host = parts.hostname or ""
    except ValueError:
        return None
    if len(host) <= 253 and re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z0-9-]+", host):
        return host
    return None


def listings(rows):
    for row in rows:
        # Some North American portals carry a trailing internal disambiguator.
        name = re.sub(r" \[[\da-fA-F]{6,}\]$", "", row["name"]).strip()
        countries = row["countries"]
        if countries is not None and not isinstance(countries, list):
            raise ValueError("invalid Lunch Flow markets")
        codes = sorted({"GB" if code == "UK" else code for code in countries or []})
        if not codes:
            yield {"name": name, "region": "UNKNOWN"}
        elif codes == ["CA", "US"]:
            # Both markets are routinely returned for the same portal. Never
            # convert this into two independent country-level support claims.
            entry = {"name": name, "region": "US_CA"}
            host = portal(row.get("server"))
            if host:
                entry["domain"] = host
            yield entry
        else:
            for country in codes:
                yield {"name": name, "country": country}


def collect(path: Path):
    # Require the total from the bulk source. A coverage search alone has none.
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    rows = data["institutions"]
    if (data.get("provider") != "LUNCH_FLOW" or data.get("complete", True) is not True or
            data.get("hasNextPage", False) is not False or type(data["total"]) is not int or
            not isinstance(rows, list) or not rows or len(rows) != data["total"]):
        raise ValueError("invalid or truncated Lunch Flow export")
    keys = {(row["provider"], row["id"]) for row in rows}
    if len(keys) != len(rows) or any(not network or not key for network, key in keys):
        raise ValueError("missing or duplicate Lunch Flow identifier")
    return data["checked"], list(listings(rows))
