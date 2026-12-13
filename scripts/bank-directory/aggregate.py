#!/usr/bin/env python3
"""Build or verify the release's local bank search resource using Python 3.10+."""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import unicodedata
from collections import Counter
from pathlib import Path

from sources import PROVIDERS, Export, check_date, clean_entry, collect, label

RESOURCE = Path(__file__).resolve().parents[2] / "openfinance-ui/public/bank-directory.json"
BANK_FIELDS = {"name", "country", "region", "domain", "aliases", "bic", "beta", "listed", "directoryNames"}


def identity(row: dict, name: str | None = None) -> tuple[str, str]:
    # An unlocated portal is distinct from a bank in a known country, even for
    # identical names. Do not infer identity from a prefix, a logo or a region.
    text = unicodedata.normalize("NFKD", (name or row["name"]).casefold())
    folded = "".join(c for c in text if not unicodedata.combining(c))
    return row.get("country") or row.get("region") or row["domain"], " ".join(
        folded.replace("’", "'").replace("-", " ").split()
    )


def validate(snapshot: dict) -> None:
    if (set(snapshot) != {"version", "sources", "banks"} or
            type(snapshot["version"]) is not int or snapshot["version"] != 1):
        raise ValueError("invalid directory version or fields")
    if set(snapshot["sources"]) != set(PROVIDERS):
        raise ValueError("missing or unexpected provider")
    counts = Counter()
    seen = set()
    for bank in snapshot["banks"]:
        listed = bank["listed"]
        if not listed or listed != [key for key in PROVIDERS if key in listed]:
            raise ValueError("missing, duplicate or unrecognized provider listing")
        public = {key: value for key, value in bank.items() if key not in ("listed", "directoryNames")}
        if bank.keys() - BANK_FIELDS or clean_entry(listed[0], public) != public:
            raise ValueError("invalid bank metadata")
        for provider, query in bank.get("directoryNames", {}).items():
            if provider not in listed or label(query) != query:
                raise ValueError("invalid provider search name")
        key = identity(bank)
        if key in seen:
            raise ValueError("duplicate bank")
        seen.add(key)
        counts.update(listed)
    for provider, source in snapshot["sources"].items():
        check_date(source["checked"])
        if (set(source) != {"count", "checked", "complete"} or
                not isinstance(source["complete"], bool) or type(source["count"]) is not int or
                not counts[provider] or source["count"] != counts[provider]):
            raise ValueError(f"{provider}: invalid source or count")


def add_entry(bank: dict, provider: str, entry: dict) -> None:
    for field in ("bic", "domain"):
        if field in entry:
            if field in bank and bank[field] != entry[field]:
                raise ValueError(f"{provider}: conflicting {field} for {bank['name']}")
            bank[field] = entry[field]
    aliases = set(bank.get("aliases", [])) | set(entry.get("aliases", []))
    if bank["name"].casefold() != entry["name"].casefold():
        aliases.add(entry["name"])
    aliases.discard(bank["name"])
    if aliases:
        bank["aliases"] = sorted(aliases)
    query = entry.get("search", entry["name"])
    if provider in bank["listed"]:
        if provider in ("LUNCH_FLOW", "BANKSYNC", "SIMPLEFIN_BRIDGE"):
            return  # Alternate names share the same token setup.
        if (provider == "SOPHTRON" and entry.get("domain") and
                entry["domain"] == bank.get("domain") and "search" not in entry):
            return  # Reviewed aliases at the same login portal.
        prior = bank.get("directoryNames", {}).get(provider, bank["name"])
        different_beta = provider == "ENABLE_BANKING" and bool(bank.get("beta")) != bool(entry.get("beta"))
        if identity(bank, prior) != identity(bank, query) or different_beta:
            raise ValueError(f"{provider}: conflicting duplicate for {bank['name']}")
        return
    if query.casefold() != bank["name"].casefold():
        bank.setdefault("directoryNames", {})[provider] = query
    if entry.get("beta"):
        bank["beta"] = True
    bank["listed"].append(provider)


def bank_label(entry: dict) -> dict:
    row = {field: entry[field] for field in ("name", "country", "region", "aliases") if field in entry}
    row["listed"] = []
    return row


def lunch_flow_portals(banks: dict, listings: list[dict], located: set) -> dict:
    """Resolve a regional listing against current, independently located records."""
    hosts = {}
    for row in listings:
        if row.get("region") == "US_CA" and "domain" in row:
            hosts.setdefault(identity(row)[1], set()).add(row["domain"].removeprefix("www."))
    candidates = {}
    for key, bank in banks.items():
        if bank.get("country") not in (None, "US", "CA"):
            continue
        domain = bank.get("domain", "").removeprefix("www.")
        for label in [bank["name"], *bank.get("aliases", [])]:
            name = identity(bank, label)[1]
            if len(hosts.get(name, ())) != 1:
                continue
            # A second Lunch Flow network can give the same reviewed bank a
            # specific market even if its web address differs from Sophtron's.
            if key in located or ("SOPHTRON" in bank["listed"] and domain in hosts[name]):
                candidates.setdefault(name, set()).add(key)
    # Keep a negative lookup too. A changed or conflicting host supersedes the
    # prior release's name match and requires a fresh review of its market.
    return {name: candidates.get(name, set()) for name in hosts}


def build(previous: dict | None, exports: dict[str, Export], allow_removals=False) -> dict:
    if previous is not None:
        validate(previous)
    old = previous["banks"] if previous else []
    sources = previous["sources"].copy() if previous else {}
    new = {}
    aliases = {}
    verified_markets = {}
    market_names = {}

    def resolve_alias(key):
        owners = aliases.get(key, ())
        return next(iter(owners)) if key not in new and len(owners) == 1 else key

    for bank in old:
        key = identity(bank)
        # Keep reviewed spellings for the same identity, never an old coverage claim.
        row = bank_label(bank)
        remaining = [provider for provider in bank["listed"] if provider not in exports]
        if remaining:
            row.update(bank)
            if "ENABLE_BANKING" not in remaining:
                row.pop("beta", None)
            names = {p: v for p, v in bank.get("directoryNames", {}).items() if p in remaining}
            row.pop("directoryNames", None)
            if names:
                row["directoryNames"] = names
        row["listed"] = remaining
        new[key] = row
        for alias in bank.get("aliases", []):
            aliases.setdefault(identity(bank, alias), set()).add(key)
        if "country" in bank:
            for provider in bank["listed"]:
                for name in [bank["name"], *bank.get("aliases", [])]:
                    market_names.setdefault((provider, identity(bank, name)[1]), set()).add(key)
        # Some directories only identify a portal by name and domain. Preserve a
        # reviewed country for that provider only while both values still match.
        if "domain" in bank and "country" in bank:
            for provider in bank["listed"]:
                for name in [bank["name"], *bank.get("aliases", [])]:
                    portal = (provider, bank["domain"], identity(bank, name)[1])
                    verified_markets.setdefault(portal, set()).add(key)

    # Read aliases before adding any listings so even a new directory can join
    # a former name from one source to the current name in a later source.
    for provider in PROVIDERS:
        if provider not in exports:
            continue
        for entry in exports[provider].banks:
            if not entry.get("aliases"):
                continue
            key = resolve_alias(identity(entry))
            new.setdefault(key, bank_label(entry))
            for alias in entry["aliases"]:
                aliases.setdefault(identity(entry, alias), set()).add(key)

    for provider in PROVIDERS:
        if provider not in exports:
            continue
        export = exports[provider]
        prior = sources.get(provider)
        if prior and export.checked < prior["checked"]:
            raise ValueError(f"{provider}: older than the bundled source")
        if prior and prior["complete"] and not export.complete:
            raise ValueError(f"{provider}: cannot replace a complete source with a partial one")
        # A first release can include both a North American portal and a
        # country-specific record. Resolve the country first, regardless of
        # input order, so a second build never changes the same data.
        located = set()
        if provider in ("LUNCH_FLOW", "SIMPLEFIN_BRIDGE"):
            for entry in export.banks:
                if entry.get("country") not in ("US", "CA"):
                    continue
                key = resolve_alias(identity(entry))
                new.setdefault(key, bank_label(entry))
                located.add(key)
                market_names.setdefault((provider, identity(entry)[1]), set()).add(key)
        portals = lunch_flow_portals(new, export.banks, located) if provider == "LUNCH_FLOW" else {}
        for entry in export.banks:
            key = identity(entry)
            if "country" not in entry:
                verified = verified_markets.get((provider, *key), set())
                # Preserve a previously verified market for an exact regional
                # label from that same provider. Never infer one from a new alias.
                if entry.get("region") == "US_CA":
                    verified = {k for k in market_names.get((provider, key[1]), ())
                                if k[0] in ("US", "CA")}
                    if provider == "LUNCH_FLOW":
                        # The portal is only a comparison key. Never publish an
                        # unconfirmed URL or narrow a listing by its name alone.
                        entry = {k: v for k, v in entry.items() if k != "domain"}
                        verified = portals.get(key[1], verified)
                if len(verified) == 1:
                    key = next(iter(verified))
            key = resolve_alias(key)
            if key not in new:
                new[key] = bank_label(entry)
            add_entry(new[key], provider, entry)
        removed = sum(provider in row["listed"] and provider not in new[identity(row)]["listed"]
                      for row in old)
        if removed and not allow_removals:
            raise ValueError(f"{provider}: {removed} removals. Review before using --allow-removals")
        sources[provider] = {
            "checked": export.checked,
            "complete": export.complete,
            "count": sum(provider in row["listed"] for row in new.values()),
        }
    banks = [row for row in new.values() if row["listed"]]
    for row in banks:
        row["listed"].sort(key=PROVIDERS.index)
    banks.sort(key=lambda row: (row["name"].casefold(), identity(row)))
    result = {"version": 1, "sources": sources, "banks": banks}
    validate(result)
    return result


def write_resource(snapshot: dict, path: Path) -> None:
    # One row per line makes additions and removals reviewable in a Git diff.
    def encode(row):
        return json.dumps(row, ensure_ascii=False, sort_keys=True)

    banks = ",\n".join("    " + encode(row) for row in snapshot["banks"])
    sources = ",\n".join(f'    "{key}": {encode(snapshot["sources"][key])}' for key in PROVIDERS)
    content = '{\n  "version": 1,\n  "sources": {\n' + sources + '\n  },\n  "banks": [\n' + banks + '\n  ]\n}\n'
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8") as file:
        tmp = Path(file.name)
        try:
            file.write(content)
            file.close()
            tmp.chmod(0o644)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=RESOURCE)
    parser.add_argument("--cache", type=Path, default=Path(__file__).parent / ".cache")
    parser.add_argument("--lunch-flow-export", type=Path)
    parser.add_argument("--simplefin-export", type=Path)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--refresh", action="store_true", help="collect all five providers")
    group.add_argument("--provider", choices=PROVIDERS, action="append", help="refresh a provider")
    parser.add_argument("--check", action="store_true", help="validate without writing")
    parser.add_argument("--require-complete", action="store_true", help="reject partial coverage")
    parser.add_argument("--allow-removals", action="store_true", help="accept reviewed deletions")
    args = parser.parse_args()
    selected = PROVIDERS if args.refresh else tuple(dict.fromkeys(args.provider or []))
    files = {"LUNCH_FLOW": args.lunch_flow_export, "SIMPLEFIN_BRIDGE": args.simplefin_export}
    for provider, file in files.items():
        if provider in selected and (file is None or not file.is_file()):
            parser.error(f"{provider} needs its approved institution export")
        if file is not None and provider not in selected:
            parser.error(f"select {provider} to use its export")
    previous = json.loads(args.output.read_text("utf-8")) if args.output.exists() else None
    if selected:
        exports = {key: collect(key, args.cache, files) for key in selected}
        snapshot = build(previous, exports, args.allow_removals)
    else:
        if not args.check:
            parser.error("supply --provider, --refresh or --check")
        if previous is None:
            raise ValueError("directory file is missing")
        validate(previous)
        snapshot = previous
    print(f"{len(snapshot['banks'])} directory entries")
    for provider in PROVIDERS:
        source = snapshot["sources"][provider]
        status = "complete" if source["complete"] else "partial"
        print(f"{provider}: {source['count']} ({status}, checked {source['checked']})")
    incomplete = [key for key, source in snapshot["sources"].items() if not source["complete"]]
    if (args.refresh or args.require_complete) and incomplete:
        raise ValueError("partial coverage for " + ", ".join(incomplete))
    if selected and not args.check and snapshot != previous:
        write_resource(snapshot, args.output)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        sys.exit(f"Directory unchanged: {error}")
