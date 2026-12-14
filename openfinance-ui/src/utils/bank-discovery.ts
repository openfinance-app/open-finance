import { z } from 'zod';
import type { BankInstitution, BankProvider } from '@/types/bank';
import type { Institution } from '@/types/institution';
import { ALL_COUNTRIES } from '@/utils/countryUtils';
import { normalizeSearchText } from '@/utils/searchMatch';

// SimpleFIN is the protocol. Its three services have different bank directories.
export const services = {
  ENABLE_BANKING: {
    name: 'Enable Banking',
    provider: 'ENABLE_BANKING',
    setup: 'https://enablebanking.com/docs/api/quick-start/',
  },
  SOPHTRON: {
    name: 'Sophtron',
    provider: 'SOPHTRON',
    setup: 'https://sophtron.com/Manage/Developer',
  },
  LUNCH_FLOW: {
    name: 'Lunch Flow',
    provider: 'SIMPLEFIN',
    setup: 'https://www.lunchflow.app/docs/guides/destinations/simplefin-bridge',
  },
  BANKSYNC: {
    name: 'BankSync',
    provider: 'SIMPLEFIN',
    setup: 'https://banksync.io/docs/integrations/simplefin-setup',
  },
  SIMPLEFIN_BRIDGE: {
    name: 'SimpleFIN Bridge',
    provider: 'SIMPLEFIN',
    setup: 'https://beta-bridge.simplefin.org/simplefin/create',
  },
} as const satisfies Record<string, { name: string; provider: BankProvider; setup: string }>;

export type BankService = keyof typeof services;

export const serviceKeys = Object.keys(services) as BankService[];
const serviceKey = z.enum(serviceKeys);
const name = z.string().trim().min(1).max(120);

const countryCodes = new Set([
  ...ALL_COUNTRIES.map(country => country.code),
  'BM',
  'FK',
  'GG',
  'HK',
  'IM',
  'JE',
  'MO',
  'VA',
]);
const countryCode = z.string().refine(code => countryCodes.has(code));
const region = z.enum(['US_CA', 'UNKNOWN']);
const bankDomain = z
  .string()
  .max(253)
  .regex(/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/);
const listing = z
  .object({
    name,
    country: countryCode.optional(),
    region: region.optional(),
    domain: bankDomain.optional(),
    bic: z
      .string()
      .regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/)
      .optional(),
    aliases: z.array(name).optional(),
    listed: z.array(serviceKey).min(1),
    directoryNames: z.partialRecord(serviceKey, name).optional(),
    beta: z.boolean().optional(),
  })
  .refine(
    row => !!row.country || (!!(row.domain || row.region) && !row.listed.includes('ENABLE_BANKING'))
  );

export const bankDirectory = z.object({
  version: z.literal(1),
  sources: z.record(
    serviceKey,
    z.object({
      checked: z.iso.date(),
      complete: z.boolean(),
      count: z.number().int().positive(),
    })
  ),
  banks: z.array(listing).min(1),
});

export type BankDirectory = z.infer<typeof bankDirectory>;
export type DiscoveredBank = z.infer<typeof listing> & {
  logo?: string;
  sources?: BankDirectory['sources'];
};

export const liveDirectory = z.object({
  banks: z
    .array(
      z
        .object({
          name,
          country: countryCode.nullish(),
          region: region.nullish(),
          domain: bankDomain.nullish(),
          beta: z.boolean().optional(),
        })
        .refine(row => !!(row.country || row.domain || row.region))
    )
    .max(100),
  limited: z.boolean(),
});

export type LiveDirectory = z.infer<typeof liveDirectory>;

// Only send a plausible bank name after the user has stopped typing.
export function liveSearchTerm(value: string): string {
  const query = value.trim();
  return query.length <= 100 &&
    /^[\p{L}\p{M}\p{Nd} .,'’&/+()_#\-[\]–—]+$/u.test(query) &&
    !query.includes('//') &&
    !/\d{9,}|[A-Za-z0-9+/]{40,}|^aHR0c/.test(query) &&
    /\p{L}/u.test(query) &&
    searchKey(query).length >= 2
    ? query
    : '';
}

export function directoryName(service: BankService, bank: DiscoveredBank): string {
  return bank.directoryNames?.[service] ?? bank.name;
}

// Local listings can omit a provider whose bundled source is still partial.
// Check only relevant gaps, and only after the user asks at the provider step.
export function missingDirectories(bank?: DiscoveredBank): BankService[] {
  if (!bank?.sources || !liveSearchTerm(bank.name)) return [];
  const northAmerica = bank.region === 'US_CA' || bank.country === 'US' || bank.country === 'CA';
  if (!bank.country && !northAmerica) return [];
  return serviceKeys.filter(
    key =>
      !bank.listed.includes(key) &&
      !bank.sources?.[key].complete &&
      (key !== 'SIMPLEFIN_BRIDGE' || northAmerica)
  );
}

export function additionalListings(bank: DiscoveredBank, matches: BankMatch[]): DiscoveredBank[] {
  const names = [bank.name, ...(bank.aliases ?? [])].map(normalizeSearchText);
  return matches
    .map(row => row.bank)
    .filter(candidate => {
      if (!names.includes(normalizeSearchText(candidate.name))) return false;
      if (candidate.domain && bank.domain && candidate.domain !== bank.domain) return false;
      if (candidate.country) return candidate.country === bank.country;
      // Keep a regional result explicitly labelled on the choice and setup screens.
      return (
        candidate.region === 'US_CA' &&
        (bank.region === 'US_CA' || bank.country === 'US' || bank.country === 'CA')
      );
    });
}

function searchKey(value: string): string {
  return normalizeSearchText(value).replace(/[^\p{L}\p{N}]/gu, '');
}

interface IndexedBank {
  id: string;
  bank: DiscoveredBank;
  name: string;
  bic?: string;
  aliases: { value: string; key: string }[];
}

// Institutions in the ledger can supply artwork and BICs, never coverage.
// Normalize once per directory, not once per keystroke.
export function indexBanks(directory: BankDirectory, institutions: Institution[]): IndexedBank[] {
  const local = new Map<string, Institution>();
  for (const institution of institutions) {
    if (institution.country) {
      local.set(institution.country.toUpperCase() + searchKey(institution.name), institution);
    }
  }
  return directory.banks.map((row, id) => {
    const name = searchKey(row.name);
    const aliases = (row.aliases ?? []).map(value => ({ value, key: searchKey(value) }));
    const institution = row.country
      ? (local.get(row.country + name) ??
        aliases.map(alias => local.get(row.country + alias.key)).find(Boolean))
      : undefined;
    const bic = row.bic ?? institution?.bic;
    return {
      id: String(id),
      bank: { ...row, sources: directory.sources, bic, logo: institution?.logo },
      name,
      bic: bic && searchKey(bic),
      aliases,
    };
  });
}

export interface BankMatch {
  id: string;
  bank: DiscoveredBank;
  matchedAlias?: string;
}

// Ordering hints for large directories where an alphabetical list starts with
// obscure portals. Only real, country-matched listings can become suggestions.
const suggestedOrder: Record<string, string[]> = {
  FR: ['BNP Paribas', 'Société Générale', 'Crédit Agricole', 'BoursoBank', 'LCL'],
  US: ['Chase', 'Bank of America', 'Wells Fargo', 'Citi', 'Capital One'],
  CA: ['Royal Bank of Canada', 'TD Canada Trust', 'Scotiabank', 'BMO', 'CIBC'],
  GB: ['Barclays', 'HSBC', 'Lloyds Bank', 'NatWest', 'Monzo'],
  AU: ['CommBank', 'Westpac', 'ANZ', 'National Australia Bank', 'Macquarie Bank Limited'],
  NZ: ['ANZ', 'ASB', 'BNZ', 'Kiwibank', 'Westpac'],
};

export function suggestedBanks(index: IndexedBank[], preferredCountry?: string): BankMatch[] {
  const country = preferredCountry?.trim().toUpperCase();
  const local = country ? index.filter(row => row.bank.country === country) : [];
  const order = country && local.length ? (suggestedOrder[country] ?? []).map(searchKey) : [];
  const rank = (row: IndexedBank) => {
    const position = order.indexOf(row.name);
    return position < 0 ? order.length : position;
  };
  // Keep the search index in its original order. Without a local listing, show
  // country-labelled examples, never infer a country from the interface language.
  const candidates = local.length ? local : index.filter(row => row.bank.country);
  return candidates
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        Number(!!b.bank.logo) - Number(!!a.bank.logo) ||
        b.bank.listed.length - a.bank.listed.length
    )
    .slice(0, 4);
}

// Each provider can finish independently. Never promote a countryless result
// to a specific country or merge unrelated sign-in portals on a name alone.
export function mergeLiveMatches(
  results: { service: BankService; data: LiveDirectory }[],
  term: string,
  preferredCountry?: string
): BankMatch[] {
  const matches = new Map<string, BankMatch>();
  for (const { service, data } of results) {
    for (const row of data.banks) {
      if (service === 'ENABLE_BANKING' && !row.country) continue;
      const location =
        row.country ?? row.domain ?? (row.region === 'UNKNOWN' ? service : row.region);
      const id =
        'live-' +
        location +
        '-' +
        normalizeSearchText(row.name)
          .replace(/’/g, "'")
          .replace(/[\s-]+/g, ' ');
      let match = matches.get(id);
      if (!match) {
        match = {
          id,
          bank: {
            name: row.name,
            country: row.country ?? undefined,
            domain: row.domain ?? undefined,
            region: row.region ?? undefined,
            listed: [],
          },
        };
        matches.set(id, match);
      }
      const bank = match.bank;
      if (!bank.listed.includes(service)) bank.listed.push(service);
      if (service === 'ENABLE_BANKING' && row.beta) bank.beta = true;
      if (row.name !== bank.name) (bank.directoryNames ??= {})[service] = row.name;
    }
  }
  const key = searchKey(term);
  const rank = ({ bank }: BankMatch) => {
    const text = searchKey(bank.name);
    return (
      (text === key ? 0 : text.startsWith(key) ? 2 : 4) +
      (preferredCountry && bank.country === preferredCountry ? 0 : 1)
    );
  };
  return [...matches.values()].sort(
    (a, b) => rank(a) - rank(b) || a.bank.name.localeCompare(b.bank.name)
  );
}

export function findBanks(
  index: IndexedBank[],
  search: string,
  preferredCountry?: string
): BankMatch[] {
  const key = searchKey(search);
  if (!key) return [];
  // Local banks win ties within each rank. Never hide a foreign namesake.
  const groups: BankMatch[][] = Array.from({ length: 6 }, () => []);
  const country = preferredCountry?.toUpperCase();
  for (const { id, bank, name, bic, aliases } of index) {
    const alias =
      aliases.find(item => item.key === key) ??
      aliases.find(item => item.key.startsWith(key)) ??
      aliases.find(item => item.key.includes(key));
    const exact = name === key || bic === key || alias?.key === key;
    const prefix = name.startsWith(key) || bic?.startsWith(key) || alias?.key.startsWith(key);
    if (!alias && !name.includes(key) && !bic?.includes(key)) continue;
    const rank = exact ? 0 : prefix ? 2 : 4;
    const matchedAlias = !name.includes(key) && !bic?.includes(key) ? alias?.value : undefined;
    groups[rank + (country && country === bank.country ? 0 : 1)].push({ id, bank, matchedAlias });
  }
  return groups.flat();
}

// Only the authenticated provider response can supply an institution ID. Never
// silently select a branch, a commercial portal, or one of several namesakes.
export function exactInstitution(rows: BankInstitution[], target: string, alias?: string): string {
  const names = [target, ...(alias ? [alias] : [])].map(normalizeSearchText);
  const matches = rows.filter(row => names.includes(normalizeSearchText(row.name)));
  return matches.length === 1 ? matches[0].id : '';
}
