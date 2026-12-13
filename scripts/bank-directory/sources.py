"""Bank-directory records shared by the five release collectors."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import lunchflow
import providers
import simplefin
from directory_http import Collection

PROVIDERS = ("ENABLE_BANKING", "SOPHTRON", "LUNCH_FLOW", "BANKSYNC", "SIMPLEFIN_BRIDGE")
# Match the country picker. A code the browser rejects would disable the entire directory.
COUNTRY_CODES = frozenset("""
AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW
BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG
ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HN HR HT HU ID IE IL
IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT
LU LV LY MA MC MD ME MG MH MK ML MM MN MR MT MU MV MW MX MY MZ NA NE NG NI NL
NO NP NR NZ OM PA PE PG PH PK PL PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI
SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG
US UY UZ VC VE VN VU WS YE ZA ZM ZW
BM FK GG HK IM JE MO VA
""".split())


@dataclass(frozen=True)
class Export:
    checked: str
    complete: bool
    banks: list[dict]


def check_date(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("checked must be a YYYY-MM-DD date")
    if date.fromisoformat(value) > date.today():
        raise ValueError("future checked date")
    return value


def label(value: str) -> str:
    # Browser string limits count UTF-16 code units.
    if not isinstance(value, str) or not value.strip() or len(value.encode("utf-16-le")) > 240:
        raise ValueError("expected a name of 1–120 characters")
    if re.search(r"[\x00-\x1f\x7f<>\u202a-\u202e\u2066-\u2069]|://", value):
        raise ValueError("invalid name")
    return " ".join(value.split())


def clean_entry(provider: str, raw: dict) -> dict:
    """Only allow discovery fields. In particular never distribute login IDs, tokens or URLs."""
    result = {"name": label(raw.get("name"))}
    if raw.get("country"):
        country = raw["country"].strip().upper()
        if country not in COUNTRY_CODES:
            raise ValueError("unsupported bank country")
        result["country"] = country
    if raw.get("bic"):
        bic = raw["bic"].strip().upper()
        if not re.fullmatch(r"[A-Z0-9]{8}(?:[A-Z0-9]{3})?", bic):
            raise ValueError("invalid bic")
        result["bic"] = bic
    if raw.get("domain"):
        domain = raw["domain"].strip().lower()
        if len(domain) > 253 or not re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z0-9-]+", domain):
            raise ValueError("invalid bank domain")
        result["domain"] = domain
    if raw.get("region"):
        if (raw["region"] not in ("US_CA", "UNKNOWN") or "country" in result or
                provider not in ("SIMPLEFIN_BRIDGE", "LUNCH_FLOW")):
            raise ValueError("invalid multi-country listing")
        result["region"] = raw["region"]
    if "country" not in result and (not ("domain" in result or "region" in result)
                                    or provider == "ENABLE_BANKING"):
        raise ValueError("missing country, region or disambiguating bank domain")
    if raw.get("search"):
        result["search"] = label(raw["search"])
    if raw.get("aliases"):
        values = raw["aliases"]
        if not isinstance(values, list):
            raise ValueError("expected aliases as a list")
        aliases = sorted({label(item) for item in values} - {result["name"]})
        if aliases:
            result["aliases"] = aliases
    if provider == "ENABLE_BANKING":
        beta = raw.get("beta", False)
        if not isinstance(beta, bool):
            raise ValueError("expected boolean beta")
        if beta:
            result["beta"] = True
    return result


def bank_groups(provider: str, rows):
    """Keep the group search when its verified login choices are still listed."""
    names = {(row.get("country"), row["name"]) for row in rows}
    if provider == "SOPHTRON":
        if {"Bank of America (CA)", "Bank of America (all states other than CA)"} <= {
                row["name"] for row in rows}:
            yield {"name": "Bank of America", "country": "US"}
    if provider in ("ENABLE_BANKING", "BANKSYNC", "LUNCH_FLOW"):
        for group in ("Banque Populaire", "Crédit Agricole", "Caisse d'Epargne"):
            branches = [name for country, name in names if country == "FR"
                        and name.casefold().startswith(group.casefold() + " ")]
            if len(branches) > 1 and ("FR", group) not in names:
                yield {"country": "FR", "name": group}


def collect(provider: str, cache_root: Path, files: dict[str, Path]) -> Export:
    checked = date.today().isoformat()
    if provider in ("LUNCH_FLOW", "SIMPLEFIN_BRIDGE"):
        if not files.get(provider):
            raise ValueError(f"{provider}: missing approved bulk file")
        parse = lunchflow.collect if provider == "LUNCH_FLOW" else simplefin.collect
        checked, rows = parse(files[provider])
    else:
        collect_public = {
            "SOPHTRON": providers.sophtron,
            "ENABLE_BANKING": providers.enable_banking,
            "BANKSYNC": providers.banksync,
        }[provider]
        rows = collect_public(Collection(cache_root / checked / provider, 1.5))
    if not rows:
        raise ValueError(f"{provider}: no active banks")
    groups = list(bank_groups(provider, rows))
    return Export(check_date(checked), True, [clean_entry(provider, row) for row in rows + groups])
