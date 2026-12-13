"""Run with python3 -B -m unittest discover -s scripts/bank-directory."""

import copy
import io
import json
import re
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import lunchflow
from aggregate import build, main, validate, write_resource
from directory_http import Collection, NoRedirect, read_public
from providers import banksync, banksync_page, bank_markets, enable_page, enable_markets, sophtron_page
from sources import COUNTRY_CODES, PROVIDERS, Export, clean_entry, collect


def export(*banks, checked="2025-01-02", complete=True):
    return Export(checked, complete, list(banks))


def sample():
    return build(None, {
        key: export({"name": "Example Bank", "country": "FR"}) for key in PROVIDERS
    })


class DirectoryTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)

    def file(self, provider, rows):
        path = self.root / (provider + ".json")
        path.write_text(json.dumps({"provider": provider, "checked": "2025-03-10",
                                    "total": len(rows), "institutions": rows}), encoding="utf-8")
        return path

    def test_country_list_matches_app_and_portal_territories(self):
        ui = Path(__file__).resolve().parents[2] / "openfinance-ui/src/utils"
        codes = re.findall(r"code:\s*'([A-Z]{2})'", (ui / "countryUtils.ts").read_text())
        extras = re.findall(r"'([A-Z]{2})',", (ui / "bank-discovery.ts").read_text())
        self.assertEqual(COUNTRY_CODES, set(codes + extras))

    def test_rejects_bad_data_and_deduplicates_names(self):
        row = {"country": "FR", "name": "Example Bank"}
        self.assertEqual(clean_entry("ENABLE_BANKING", {**row, "aliases": [row["name"]]}), row)
        for change in ({"country": "ZZ"}, {"country": "USA"}, {"name": "<script>"},
                       {"name": "🏦" * 61}, {"bic": "oops"}, {"beta": "no"}, {"region": "US_CA"},
                       {"domain": "https://example.test/"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                clean_entry("ENABLE_BANKING", {**row, **change})

    def test_enable_checked_markets_not_only_nonempty_ones(self):
        js = 'config:{countriesEEA:[{code:"FR",name:"France"},{code:"CZ",name:"Czechia"}]}'
        self.assertEqual(enable_markets(js), ["FR", "CZ"])
        self.assertEqual(enable_page('{"aspsps":[]}', "CZ"), [])
        raw = '{"aspsps":[{"country":"FR","name":"Bank","beta":true,"id":"private"}]}'
        self.assertEqual(enable_page(raw, "FR"), [{"country": "FR", "name": "Bank", "beta": True}])
        with self.assertRaises(ValueError):
            enable_page(raw, "CZ")
        with self.assertRaises(ValueError):
            enable_markets('countriesEEA:[]')

    def test_sophtron_checks_both_totals_and_keeps_only_banks(self):
        data = {"categories": [{"slug": "bank", "count": 1}], "total": 2,
                "records": [["secret", "Bank", "https://www.bank.test/key", "bank"],
                           ["x", "Insurer", "https://other.test", "insurance"]]}
        def parse():
            return sophtron_page("window.SOPHTRON_DIRECTORY=" + json.dumps(data) + ";")
        self.assertEqual(parse(), [{"name": "Bank", "domain": "www.bank.test"}])
        data["total"] = 3
        with self.assertRaises(ValueError):
            parse()
        data["records"].append(data["records"][0])
        with self.assertRaises(ValueError):
            parse()
        with self.assertRaises(ValueError):
            sophtron_page('alert("no")')

    def test_banksync_rejects_changed_totals_waitlist_entries_and_page_repeats(self):
        with patch("directory_http.read_public") as network:
            markets = 'countryAvailability:$R[12]={FR:"live",IS:"waitlist",LI:"off"}'
            self.assertEqual(bank_markets(markets)["IS"], "waitlist")
            rows = [{"id": str(i), "name": f"Bank {i}", "countryCode": "FR"} for i in range(101)]
            rows[1]["countryCode"] = "IS"
            rows[2]["countryCode"] = "LI"
            first = {"totalDocs": 101, "totalPages": 2, "page": 1,
                     "hasNextPage": True, "banks": rows[:100]}
            last = {**first, "banks": rows[100:], "page": 2, "hasNextPage": False}
            network.side_effect = [markets, json.dumps(first), json.dumps(last)]
            valid = banksync(Collection(self.root / "ok", 0))
            self.assertEqual(len(valid), 99)
            self.assertEqual(valid[-1], {"name": "Bank 100", "country": "FR"})
            with self.assertRaises(ValueError):
                banksync_page(json.dumps(first), 2)
            for i, bad in enumerate(({**last, "banks": [rows[0]]}, {**last, "totalDocs": 102},
                                     {**last, "banks": []}, {**last, "hasNextPage": True})):
                network.side_effect = [markets, json.dumps(first), json.dumps(bad)]
                with self.subTest(page=i), self.assertRaises(ValueError):
                    banksync(Collection(self.root / str(i), 0))

    def test_lunch_flow_import_has_no_remote_ids_or_invented_countries(self):
        provider = "LUNCH_FLOW"
        rows = [{"provider": "MX", "name": "Bank [39acca]", "id": "secret", "countries": ["CA", "US"]},
                {"provider": "GoCardless", "name": "Example", "id": "g", "countries": ["FR", "UK", "GB"]},
                {"provider": "Akahu", "name": "Portal", "id": "a", "countries": None}]
        f = self.file(provider, rows)
        output = collect(provider, self.root, {provider: f})
        self.assertEqual(output.banks, [{"name": "Bank", "region": "US_CA"},
                         {"name": "Example", "country": "FR"}, {"name": "Example", "country": "GB"},
                         {"name": "Portal", "region": "UNKNOWN"}])
        with self.assertRaisesRegex(ValueError, "duplicate"):
            collect(provider, self.root, {provider: self.file(provider, rows + [rows[0]])})

    def test_lunch_flow_joins_verified_portals_and_preserves_distinct_banks(self):
        banks = [{"name": "North Savings", "domain": "www.north.example", "country": "US"},
                 {"name": "South Bank", "domain": "south.example"},
                 {"name": "North Savings", "domain": "different.example", "country": "CA"}]
        rows = [
            {"name": "North Savings", "countries": ["US", "CA"], "server": "https://north.example/private"},
            {"name": "South Bank", "countries": ["US", "CA"], "server": "https://south.example/"},
            {"name": "Other", "countries": ["US", "CA"], "server": "https://north.example/"},
        ]
        base = {"name": "Example Bank", "country": "FR"}
        updates = {"SOPHTRON": export(base, *banks),
                   "LUNCH_FLOW": export(base, *lunchflow.listings(rows))}
        data = build(sample(), updates)
        self.assertEqual(data, build(data, updates))
        combined = [r for r in data["banks"] if len(r["listed"]) == 2]
        self.assertEqual([r["name"] for r in combined], ["North Savings", "South Bank"])
        self.assertEqual(combined[0]["country"], "US")
        self.assertNotIn("country", combined[1])
        self.assertNotIn("/private", json.dumps(data))
        self.assertNotIn("domain", next(r for r in data["banks"] if r["name"] == "Other"))
        rows.append({**rows[0], "server": "https://different.example"})
        ambiguous = build(sample(), {**updates, "LUNCH_FLOW": export(base, *lunchflow.listings(rows))})
        self.assertTrue(all(len(r["listed"]) == 1 for r in ambiguous["banks"]
                            if r["name"] == "North Savings"))
        with self.assertRaisesRegex(ValueError, "removals"):
            build(data, {"LUNCH_FLOW": export(base, *lunchflow.listings(rows))})
        with self.assertRaisesRegex(ValueError, "removals"):
            changed = [{**rows[0], "server": "https://new.example/"}, *rows[1:3]]
            build(data, {"LUNCH_FLOW": export(base, *lunchflow.listings(changed))})
        # A known bank may be listed by a second network with a country. Don't
        # duplicate it even if the global network now links to its homepage.
        refreshed = export(base, {"country": "US", "name": "North Savings"}, *lunchflow.listings(changed))
        latest = build(data, {"LUNCH_FLOW": refreshed})
        self.assertEqual(latest, data)
        for unsafe in ("https://key@bank.example", "file:///test", "https://[bad", None):
            self.assertIsNone(lunchflow.portal(unsafe))

    def test_first_release_locates_new_regional_listings_regardless_of_order(self):
        base = {"name": "Example Bank", "country": "FR"}
        us = {"name": "New Bank", "country": "US"}
        ca = {**us, "country": "CA"}
        regional = {"name": "New Bank", "region": "US_CA"}
        for provider, extra in [
            ("SIMPLEFIN_BRIDGE", {}),
            ("LUNCH_FLOW", {}),
            ("LUNCH_FLOW", {"domain": "example.test"}),
        ]:
            with self.subTest(provider=provider, extra=extra):
                portal = {**regional, **extra}
                updates = {provider: export(base, portal, us)}
                first = build(sample(), updates)
                self.assertEqual(len(first["banks"]), 2)
                self.assertEqual(first, build(first, updates))
                self.assertEqual(first, build(sample(), {provider: export(base, us, portal)}))
                ambiguous = build(sample(), {provider: export(base, portal, us, ca)})
                self.assertEqual(len(ambiguous["banks"]), 4)

    def test_simplefin_bulk_preserves_market_and_excludes_unsupported(self):
        provider = "SIMPLEFIN_BRIDGE"
        f = self.file(provider, [{"country": "CA", "name": "Bank"}, {"name": "Portal"},
                                {"name": "Old", "supported": False}])
        output = collect(provider, self.root, {provider: f})
        self.assertEqual(output.banks, [
            {"name": "Bank", "country": "CA"}, {"name": "Portal", "region": "US_CA"}
        ])
        with self.assertRaisesRegex(ValueError, "country"):
            invalid = self.file(provider, [{"name": "Test", "country": "GB"}])
            collect(provider, self.root, {provider: invalid})

    def test_single_lookup_or_missing_export_cannot_replace_whole_directory(self):
        for p in ("SIMPLEFIN_BRIDGE", "LUNCH_FLOW"):
            for bad in ({"total": 2}, {"total": True}, {"provider": "wrong"}, {"checked": "2099-12-01"},
                        {"complete": False}, {"hasNextPage": True}):
                row = {"country": "CA", "name": "Bank", "provider": "MX",
                       "countries": ["CA"], "id": "a"}
                f = self.file(p, [row])
                data = json.loads(f.read_text())
                f.write_text(json.dumps({**data, **bad}))
                with self.subTest(provider=p, error=bad), self.assertRaises(ValueError):
                    collect(p, self.root, {p: f})
            with self.assertRaises(ValueError):
                collect(p, self.root, {})

    def test_public_downloads_are_bounded_and_do_not_follow_redirects(self):
        for url in ("http://banksync.io/list", "https://fake.test/", "https://key@banksync.io",
                    "https://banksync.io:8080/", "https://www.lunchflow.app/api/public/institutions"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                read_public(url)
        self.assertIsNone(NoRedirect().redirect_request(None))
        with patch("directory_http.build_opener") as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.getheader.side_effect = lambda name, default = None: default
            response.read.return_value = b"ok"
            self.assertEqual(read_public("https://banksync.io/"), "ok")
            response.status = 206
            with self.assertRaises(ValueError):
                read_public("https://banksync.io/")

    def test_same_country_spelling_variants_merge_and_other_countries_do_not(self):
        prior = sample()
        old = copy.deepcopy(prior)
        update = export(
            {"country": "FR", "name": "Example Bank"},
            {"country": "FR", "name": "École-Nord", "beta": True},
            {"country": "FR", "name": "École-Nord", "beta": True},
        )
        other = export({"country": "FR", "name": "Example Bank"},
                       {"country": "FR", "name": "Ecole Nord"},
                       {"country": "BE", "name": "Ecole Nord"},
                       {"name": "Ecole Nord", "domain": "branch.test"})
        updates = {"SOPHTRON": other, "ENABLE_BANKING": update}
        result = build(prior, updates)
        self.assertEqual(prior, old)
        self.assertEqual(len(result["banks"]), 4)
        school = next(row for row in result["banks"] if row["name"] == "École-Nord")
        self.assertEqual(school["listed"], ["ENABLE_BANKING", "SOPHTRON"])
        self.assertTrue(school["beta"])
        self.assertEqual(school["directoryNames"]["SOPHTRON"], "Ecole Nord")
        self.assertEqual(result, build(result, updates))

    def test_switches_one_source_and_preserves_known_aliases_without_carrying_old_coverage(self):
        prior = sample()
        prior["banks"][0].update(aliases=["Alternative"], beta=True,
                                 directoryNames={"SOPHTRON": "Partial name"})
        update = {"SOPHTRON": export({"name": "Alternative", "country": "FR"})}
        changed = build(prior, update)
        self.assertEqual(changed["banks"][0]["directoryNames"], {"SOPHTRON": "Alternative"})
        self.assertEqual(changed["sources"]["BANKSYNC"], prior["sources"]["BANKSYNC"])
        new_bank = export({"country": "DE", "name": "Other"})
        changed = build(changed, {"ENABLE_BANKING": new_bank, "SOPHTRON": new_bank}, True)
        bank = changed["banks"][0]
        self.assertEqual(bank["listed"], ["LUNCH_FLOW", "BANKSYNC", "SIMPLEFIN_BRIDGE"])
        self.assertNotIn("beta", bank)
        self.assertNotIn("directoryNames", bank)

    def test_full_build_resolves_new_aliases_and_keeps_ambiguous_names_separate(self):
        old_name = {"country": "FR", "name": "Ancienne Banque"}
        canonical = {"country": "FR", "name": "Nouvelle Banque", "aliases": [old_name["name"]]}
        exports = {key: export(old_name) for key in PROVIDERS}
        exports["BANKSYNC"] = export(canonical)
        combined = build(None, exports)
        self.assertEqual(len(combined["banks"]), 1)
        self.assertEqual(combined["banks"][0]["name"], canonical["name"])
        self.assertEqual(combined["banks"][0]["directoryNames"]["ENABLE_BANKING"], old_name["name"])
        self.assertEqual(build(combined, exports), combined)
        exports["SIMPLEFIN_BRIDGE"] = export({**canonical, "name": "Autre Banque"})
        split = build(None, exports)
        self.assertEqual(len(split["banks"]), 3)
        self.assertEqual(split["banks"][0]["listed"], ["ENABLE_BANKING", "SOPHTRON", "LUNCH_FLOW"])

    def test_preserves_verified_market_only_for_an_unchanged_portal(self):
        portal = {"name": "Community Bank", "domain": "example.test"}
        bank = {"name": "Example Bank", "country": "FR"}
        prior = build(sample(), {"SOPHTRON": export(bank, {**portal, "country": "US"})})
        self.assertEqual(build(prior, {"SOPHTRON": export(bank, portal)}), prior)
        other = build(prior, {"BANKSYNC": export(bank, portal)})
        self.assertEqual(len(other["banks"]), 3)
        with self.assertRaisesRegex(ValueError, "removals"):
            build(prior, {"SOPHTRON": export(bank, {**portal, "domain": "changed.test"})})

    def test_refuses_rollback_downgrade_conflicts_and_unreviewed_removals(self):
        prior = sample()
        bank = prior["banks"][0]
        row = {"name": "Example Bank", "country": "FR"}
        bank["bic"] = "ABCDFFGG"
        for candidate in (export(row, checked="2024-12-01"), export(row, complete=False),
                          export({**row, "bic": "XYYYFFGG"}), export({"country": "DE", "name": "Other"}),
                          export(row, {**row, "search": "different"})):
            with self.subTest(candidate=candidate), self.assertRaises(ValueError):
                build(prior, {"SOPHTRON": candidate})

    def test_offline_verification_rejects_invalid_counts_or_private_fields(self):
        for field in ("version", "count", "extra", "name", "duplicate", "missing", "unknown"):
            snapshot = sample()
            row = snapshot["banks"][0]
            if field == "version":
                snapshot["version"] = True
            if field == "count":
                snapshot["sources"]["SOPHTRON"]["count"] += 1
            if field == "extra":
                row["token"] = "should-never-publish"
            if field == "name":
                row["name"] = ""
            if field == "duplicate":
                snapshot["banks"].append(row)
            if field == "missing":
                del snapshot["sources"]["BANKSYNC"]
            if field == "unknown":
                row["listed"].append("UNSUPPORTED")
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate(snapshot)

    def test_full_refresh_with_all_five_sources_and_repeat_from_cache(self):
        output = self.root / "release.json"
        lf = self.file("LUNCH_FLOW", [
            {"id": "redacted", "name": "Example", "provider": "GoCardless", "countries": ["FR"]}])
        sf = self.file("SIMPLEFIN_BRIDGE", [{"name": "Bridge Union", "country": "CA"}])
        public = [
            '<script src="/js/app.test.js"></script>',
            'countriesEEA:[{code:"FR",name:"France"}]',
            '{"aspsps":[{"country":"FR","name":"Example","beta":false}]}',
            'window.SOPHTRON_DIRECTORY={"categories":[{"slug":"bank","count":1}],"total":1,'
            '"records":[["private","Union","https://union.example/","bank"]]};',
            'countryAvailability:$R[12]={FR:"live"}',
            '{"totalDocs":1,"totalPages":1,"page":1,"hasNextPage":false,'
            '"banks":[{"id":"only","name":"Example","countryCode":"FR"}]}',
        ]
        argv = ["aggregate.py", "--output", str(output), "--refresh", "--cache", str(self.root),
                "--lunch-flow-export", str(lf), "--simplefin-export", str(sf)]
        with patch("sys.argv", argv), redirect_stdout(io.StringIO()), patch("directory_http.time.sleep"):
            with patch("directory_http.read_public", side_effect=public) as reads:
                main()
                self.assertEqual(reads.call_count, len(public))
            first = output.read_bytes()
            with patch("directory_http.read_public", side_effect=AssertionError("network")):
                main()
                self.assertEqual(first, output.read_bytes())
        data = json.loads(first)
        self.assertTrue(all(s["complete"] for s in data["sources"].values()))
        self.assertEqual(len(data["banks"]), 3)
        self.assertNotIn(b"redacted", first)
        self.assertNotIn(b"private", first)
        data["sources"]["LUNCH_FLOW"]["complete"] = False
        write_resource(data, output)
        strict = ["aggregate.py", "--check", "--output", str(output), "--require-complete"]
        with (patch("sys.argv", strict), redirect_stdout(io.StringIO()),
              self.assertRaisesRegex(ValueError, "LUNCH_FLOW")):
            main()

    def test_preview_or_failed_multi_provider_refresh_leaves_file_intact(self):
        output = self.root / "resource.json"
        write_resource(sample(), output)
        original = output.read_bytes()
        argv = ["aggregate.py", "--output", str(output)]
        with (patch("sys.argv", argv + ["--refresh"]), redirect_stderr(io.StringIO()),
              self.assertRaises(SystemExit)):
            main()
        self.assertEqual(original, output.read_bytes())
        argv += ["--provider", "BANKSYNC", "--provider", "SOPHTRON"]
        item = export({"name": "Example Bank", "country": "FR"}, checked="2025-02-04")
        with (patch("aggregate.collect", side_effect=[item, ValueError("incomplete")]),
              patch("sys.argv", argv), self.assertRaises(ValueError)):
            main()
        self.assertEqual(original, output.read_bytes())
        with patch("aggregate.collect", return_value=item), redirect_stdout(io.StringIO()):
            with patch("sys.argv", argv+["--check"]):
                main()
            self.assertEqual(original, output.read_bytes())
            with patch("sys.argv", argv):
                main()
        self.assertEqual(json.loads(output.read_text())["sources"]["SOPHTRON"]["checked"], "2025-02-04")


if __name__ == "__main__":
    unittest.main()
