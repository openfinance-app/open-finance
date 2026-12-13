# Bank discovery and directory releases

Open-Finance ships [one searchable resource](../../openfinance-ui/public/bank-directory.json) with each release. An installation receives the new directory on upgrade. Normal builds and startup do not contact providers to refresh it.

## What happens during a search

The dialog first searches local names, aliases and available BICs. Records from the ledger can supply a logo or a BIC. Only provider listings establish support. A local match stays on the installation unless the user selects **Check other providers**. That action looks up the selected name only where a relevant partial directory lacks a listing. It accepts exact names or reviewed aliases, keeps North American regional results labelled and excludes other countries and branches.

If there are no matches or the local file is unavailable, the browser waits 500 ms after typing stops. A valid search triggers one signed-in request per directory to `POST /api/v1/bank-connections/discovery/{directory}`. The [discovery service](../../src/main/java/org/openfinance/service/bank/BankDiscoveryService.java) calls each provider independently. “Public” below means that no upstream account is required. All requests to Open-Finance still require a signed-in user and an unlocked bank vault.

| Directory | Source for release builds | Live lookup on a miss |
| --- | --- | --- |
| [Enable Banking](https://enablebanking.com/docs/api/widgets/) | Read all countries in the public picker and collect personal account information service (AIS) listings for each. Keep beta status and record empty responses. | With an existing application, use the [signed worldwide list](https://enablebanking.com/docs/api/reference) for personal AIS. The public picker requires a country, so it can check only the user's preferred country. |
| [Sophtron](https://sophtron.com/supported-institutions/category/bank/index.html) | Read the published data file as JSON. Validate the overall count, the Bank category count and unique institution identifiers. | Use the user's signed institution search when possible. Otherwise search the public Bank category on the server. |
| [Lunch Flow](https://www.lunchflow.app/coverage) | Import the approved bulk list across all networks. Check record totals and network-specific IDs. | Search the public institution directory by name. |
| [BankSync](https://banksync.io/banks) | Check every page, total, unique ID and market status. Exclude waitlisted and disabled countries. | Use the public bank search and the same live-country filter. |
| [SimpleFIN Bridge](https://beta-bridge.simplefin.org/search-institutions) | Import the approved bulk list of supported institutions. | Submit the public name search and parse only supported results. Check the returned count and exclude the separate unsupported table. |

Lunch Flow, BankSync and SimpleFIN Bridge use the same connection protocol. Each has its own coverage. The Bridge's [account API](https://beta-bridge.simplefin.org/info/developers) and Lunch Flow's [personal API](https://www.lunchflow.app/docs/api/personal-api-overview) describe connected accounts. A token for one of those accounts cannot establish coverage of an entire directory.

Public country lists, Sophtron's Bank category and BankSync market status can be reused for an hour. Signed lookups use only the current user's eligible connection. The app cancels obsolete requests, keeps successful results available during failures, and accepts up to 100 matches per provider. Results may continue arriving after a user selects a bank. An incomplete search or a provider failure is not proof that a bank is unsupported. See [bank discovery privacy](../../docs/SECURITY.md#bank-discovery).

## Current coverage

The resource's `sources` field records each observation date, the number of searchable provider listings after merging, and whether the entire stated source was verified. One entry may have several providers. Listing counts include branches and portals. An individual account can still be ineligible.

| Provider | Evidence for the December 13, 2026 directory |
| --- | --- |
| Enable Banking | All 31 personal AIS markets checked. 29 returned records. Czechia and the United Kingdom returned empty lists. |
| Sophtron | All 18,825 Bank records checked out of 51,579 records in the public file. |
| BankSync | 119 pages and 11,889 distinct records checked. 20 records in waitlisted markets excluded. |
| Lunch Flow | **Partial.** Verified listings from MX, Finicity, GoCardless, Finverse, Pluggy, SnapTrade and Akahu. Individual searches can stop at 5,000 records. There is no verified bulk total in these results. |
| SimpleFIN Bridge | **Partial.** Verified supported listings from individual results. The count on a search page describes that search only. |

Use an approved export with independent totals for the two partial sources. Neither search results nor a marketing estimate certify completeness. The release tool never enumerates search terms.

## Refreshing the resource

Run from the repository root with Python 3.10 or later. No third-party Python packages are needed.

1. Check the existing resource offline and run the collector tests.

```sh
python3 -B scripts/bank-directory/aggregate.py --check
python3 -B -m unittest discover -s scripts/bank-directory
```

2. Preview an independent refresh. Repeat `--provider` to select more than one directory. Remove `--check` to write the verified change.

```sh
python3 -B scripts/bank-directory/aggregate.py \
  --provider ENABLE_BANKING --provider SOPHTRON --provider BANKSYNC --check
```

3. For an all-provider release, ensure the two approved exports are present before running the collection. Verify permission to distribute the results, any attribution and the date of the exports. Keep source files outside the public directory. The local `scripts/bank-directory/exports/` folder is ignored by Git.

```sh
python3 -B scripts/bank-directory/aggregate.py --refresh \
  --lunch-flow-export scripts/bank-directory/exports/lunch-flow.json \
  --simplefin-export scripts/bank-directory/exports/simplefin-bridge.json \
  --check
```

4. Review the counts and removals. Repeat the command without `--check` to update the file. A full refresh requires all five inputs. To update just one approved file, use `--provider LUNCH_FLOW` with `--lunch-flow-export`, or `--provider SIMPLEFIN_BRIDGE` with `--simplefin-export`.
5. Check the final resource. The strict check fails while any directory is partial.

```sh
python3 -B scripts/bank-directory/aggregate.py --check --require-complete
git diff -- openfinance-ui/public/bank-directory.json
cd openfinance-ui
npm test -- --run src/utils/bank-discovery.test.ts src/components/bank/BankDiscovery.test.tsx
```

The public collectors use fixed HTTPS destinations and stop on a bad page or an HTTP error. They store validated pages in `.cache/YYYY-MM-DD/PROVIDER/`. Rerunning on the same day reuses those pages. Use a fresh `--cache` directory if the provider updated its data midway. A failed batch leaves the release file intact. To inspect removals, copy the resource to a temporary file and point `--output` to that file with `--allow-removals`. Apply that flag to the release resource only after reviewing the diff.

## Approved export inputs

These are the inputs the Open-Finance importers accept. Provider-supplied exports may need conversion. Preserve the source's full record total before filtering and its actual observation date. Do not compute a supposed provider total from the number of rows downloaded by a search.

[Lunch Flow importer](lunchflow.py) expects the provider's institution ID, network, name and country codes. The optional server address is used only for matching a sign-in domain.

```json
{
  "provider": "LUNCH_FLOW",
  "checked": "2026-12-13",
  "total": 2,
  "institutions": [
    {"id": "sample-a", "provider": "MX", "name": "Example Union", "countries": ["US", "CA"], "server": "https://union.example/"},
    {"id": "sample-b", "provider": "GoCardless", "name": "Example Bank", "countries": ["FR"]}
  ]
}
```

[SimpleFIN Bridge importer](simplefin.py) accepts institution names, an optional US or Canadian country and an optional boolean support flag. An omitted flag means the source contains supported records only.

```json
{
  "provider": "SIMPLEFIN_BRIDGE",
  "checked": "2026-12-13",
  "total": 2,
  "institutions": [
    {"name": "Example Union", "country": "CA"},
    {"name": "Former Bank", "supported": false}
  ]
}
```

## Matching rules

- Group equivalent names within a market. Keep provider-specific setup names and reviewed aliases. Distinct countries, branches or sign-in portals remain separate.
- A North American listing without a single verified country stays regional. When a provider lists the same bank regionally and for a specific country, the importer checks both records before merging. Conflicting markets stay separate. A matching name and sign-in host can also link a Lunch Flow listing to a Sophtron portal.
- The December release used [FDIC](https://banks.data.fdic.gov/bankfind-suite/bulkData/bulkDataDownload) and [NCUA](https://ncua.gov/analysis/credit-union-corporate-call-report-data/quarterly-data) records to help identify US institutions. Only provider records establish support.
- Publish public labels, bare domains, BICs and coverage details. Never publish credentials, institution IDs, setup tokens or raw URLs. Enable Banking and Sophtron verify the selected institution during setup. The SimpleFIN service determines which accounts a token shares.
