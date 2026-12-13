"""Public bank coverage sources used when preparing an OpenFinance release."""
from __future__ import annotations

import json
import re
from urllib.parse import urlsplit

ENABLE = "https://auth.enablebanking.com/api/aspsps?sandbox=false&country={}&psu_type=personal&service=AIS"
BANKSYNC = "https://banksync.io/api/banks?page={}&limit=100"
SOPHTRON = "https://sophtron.com/supported-institutions/assets/institutions-data.js"


def enable_markets(page):
    match = re.search(r'countriesEEA:\[([^\]]+)\]', page)
    if not match:
        raise ValueError("Enable Banking market list missing")
    codes = re.findall(r'code:"([A-Z]{2})"', match[1])
    if not codes or len(set(codes)) != len(codes) or len(codes) != match[1].count("code:"):
        raise ValueError("unrecognized Enable Banking markets")
    return codes


def _app(page):
    match = re.search(r'src="(/js/app\.[a-zA-Z0-9_-]+\.js)"', page)
    if not match:
        raise ValueError("Enable Banking market resource missing")
    return match[1]


def enable_page(body, code):
    rows = json.loads(body)["aspsps"]
    if not isinstance(rows, list) or any(row["country"] != code for row in rows):
        raise ValueError(f"unexpected Enable Banking country for {code}")
    return [{"country": code, "name": row["name"], "beta": row["beta"]} for row in rows]


def enable_banking(cache):
    path = cache.page("market-index", "https://enablebanking.com/open-banking-apis", _app)
    codes = cache.page("markets", "https://enablebanking.com" + path, enable_markets)
    rows = []
    for code in codes:
        banks = cache.page(code, ENABLE.format(code), lambda body: enable_page(body, code))
        if not banks:
            print(f"Enable Banking reported zero personal AIS listings for {code}")
        rows.extend(banks)
    return rows


def bank_markets(html):
    match = re.search(r'countryAvailability:[^{}]*\{([^{}]+)\}', html)
    if not match:
        raise ValueError("missing BankSync availability by country")
    markets = dict(re.findall(r'([A-Z]{2}):"(live|waitlist|off)"', match[1]))
    if not markets or len(markets) != match[1].count(":"):
        raise ValueError("unknown BankSync availability")
    return markets


def banksync_page(body, page):
    data = json.loads(body)
    total = data["totalDocs"]
    pages = (total + 99) // 100
    if (page != data["page"] or data["totalPages"] != pages or
            data["hasNextPage"] is not (page < pages) or
            len(data["banks"]) != min(100, total - 100 * (page - 1))):
        raise ValueError("inconsistent BankSync pagination")
    return {"total": total, "banks": [
        {"id": row["id"], "name": row["name"], "country": row["countryCode"]}
        for row in data["banks"]
    ]}


def banksync(cache):
    markets = cache.page("markets", "https://banksync.io/banks", bank_markets)
    banks = {}
    number = 1
    total = None
    while total is None or len(banks) < total:
        data = cache.page(str(number), BANKSYNC.format(number),
                          lambda body: banksync_page(body, number))
        if total is not None and data["total"] != total:
            raise ValueError("BankSync total changed during import")
        total = data["total"]
        for bank in data["banks"]:
            if bank["id"] in banks:
                raise ValueError("repeated BankSync record")
            if bank["country"] not in markets:
                raise ValueError("unrecognized BankSync market")
            banks[bank["id"]] = bank
        number += 1
    rows = []
    for bank in banks.values():
        if markets[bank["country"]] != "live":
            continue
        # Some labels include a legacy web address. It is not a bank name.
        name = re.split(r" - https?://", bank["name"], flags=re.I)[0].strip()
        rows.append({"name": name, "country": bank["country"]})
    print(f"BankSync: checked {len(banks)} unique rows, {len(banks) - len(rows)} not live")
    return rows


def sophtron_page(body):
    # This is static public data. Parse JSON only, never evaluate provider code.
    prefix = "window.SOPHTRON_DIRECTORY="
    if not body.startswith(prefix):
        raise ValueError("unknown Sophtron directory format")
    data = json.loads(body[len(prefix):].strip().removesuffix(";"))
    total, = [c["count"] for c in data["categories"] if c["slug"] == "bank"]
    if not total or len(data["records"]) != data["total"]:
        raise ValueError("incomplete Sophtron directory")
    banks = []
    seen = set()
    for record in data["records"]:
        key, name, url, category = record[:4]
        if category != "bank":
            continue
        if key in seen:
            raise ValueError("repeated Sophtron institution")
        seen.add(key)
        banks.append({"name": name, "domain": urlsplit(url).hostname})
    if len(banks) != total:
        raise ValueError("incomplete Sophtron Bank category")
    return banks


def sophtron(cache):
    return cache.page("bank", SOPHTRON, sophtron_page)
