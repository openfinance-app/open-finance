import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { directory } from '@/test/mocks/bank-directory';
import {
  additionalListings,
  bankDirectory,
  directoryName,
  exactInstitution,
  findBanks,
  indexBanks,
  liveDirectory,
  liveSearchTerm,
  mergeLiveMatches,
  missingDirectories,
  serviceKeys,
  suggestedBanks,
} from '@/utils/bank-discovery';
import { ALL_COUNTRIES } from '@/utils/countryUtils';

describe('bank discovery', () => {
  it('ships a valid, dated resource with unique banks and accurate per-provider totals', () => {
    const data = bankDirectory.parse(
      JSON.parse(readFileSync(join(__dirname, '../../public/bank-directory.json'), 'utf8'))
    );
    const countries = new Set([
      ...ALL_COUNTRIES.map(row => row.code),
      'BM',
      'FK',
      'GG',
      'HK',
      'IM',
      'JE',
      'MO',
      'VA',
    ]);
    const unique = new Set(
      data.banks.map(row =>
        [row.country ?? row.domain ?? row.region, row.name.toLowerCase()].join(':')
      )
    );
    expect(unique.size).toEqual(data.banks.length);
    expect(
      data.banks.filter(row =>
        row.country ? !countries.has(row.country) : !row.domain && !row.region
      )
    ).toEqual([]);
    expect(data.banks.filter(row => row.beta && !row.listed.includes('ENABLE_BANKING'))).toEqual(
      []
    );
    for (const service of serviceKeys) {
      expect(data.banks.filter(row => row.listed.includes(service))).toHaveLength(
        data.sources[service].count
      );
    }
    expect(
      bankDirectory.safeParse({ ...data, banks: [{ name: 'Extra', listed: [] }] }).success
    ).toBe(false);
    expect(
      bankDirectory.safeParse({ ...data, banks: [{ name: 'Extra', listed: ['SIMPLEFIN'] }] })
        .success
    ).toBe(false);
  });

  it('only suggests existing country-labelled listings and leaves search order intact', () => {
    const index = indexBanks(directory, []);
    const initial = index.map(row => row.id);
    expect(suggestedBanks(index, 'fr').map(row => row.bank.name)).toEqual([
      'Société Générale',
      'BoursoBank',
    ]);
    expect(suggestedBanks(index, 'GB').map(row => row.bank)).toMatchObject([directory.banks[0]]);
    for (const country of [undefined, 'ZZ']) {
      const suggestions = suggestedBanks(index, country);
      expect(suggestions).toHaveLength(4);
      expect(suggestions.every(row => row.bank.country && row.bank.listed.length > 0)).toBe(true);
    }
    expect(index.map(row => row.id)).toEqual(initial);
  });

  it('enriches listed banks locally without guessing coverage from a name, country or BIC', () => {
    const banks = indexBanks(directory, [
      {
        id: 1,
        isSystem: true,
        name: 'Societe Generale',
        country: 'FR',
        bic: 'SOGEFRPP',
        logo: '/logos/sg.png',
      },
      { id: 2, isSystem: true, name: 'Boursorama', country: 'FR', bic: 'BOUSFRPP' },
      { id: 3, isSystem: false, name: 'My Credit Union', country: 'fr', bic: 'LOCALFR' },
      { id: 4, isSystem: false, name: 'Chase', country: 'GB', bic: 'LOCALGB1' },
    ]);
    expect(findBanks(banks, 'societe generalE')).toMatchObject([
      { bank: { name: 'Société Générale', logo: '/logos/sg.png' } },
    ]);
    expect(findBanks(banks, 'soge-frpp')).toHaveLength(1);
    expect(findBanks(banks, 'Boursorama')).toMatchObject([
      { bank: { name: 'BoursoBank', bic: 'BOUSFRPP' }, matchedAlias: 'Boursorama' },
    ]);
    expect(findBanks(banks, 'localfr')).toEqual([]);
    expect(findBanks(banks, 'localgb')).toMatchObject([
      { bank: { country: 'GB', listed: ['BANKSYNC'] } },
    ]);
    expect(findBanks(banks, 'chase', 'US')[0].bank.bic).toBeUndefined();
  });

  it('ranks exact and prefix matches before substrings, using the home country only for ties', () => {
    const banks = indexBanks(
      {
        ...directory,
        banks: [
          ...directory.banks,
          { name: 'First Chase', country: 'GB', listed: ['BANKSYNC'] },
          { name: 'Chase Mutual', country: 'US', listed: ['SOPHTRON'] },
        ],
      },
      []
    );
    for (const term of ['', ' ', '-?']) expect(findBanks(banks, term)).toEqual([]);
    expect(findBanks(banks, 'chase', 'us').map(({ bank }) => [bank.name, bank.country])).toEqual([
      ['Chase', 'US'],
      ['Chase', 'GB'],
      ['Chase Mutual', 'US'],
      ['First Chase', 'GB'],
    ]);
    expect(findBanks(banks, 'Chase', 'GB')[0].bank.listed).toEqual(['BANKSYNC']);
    expect(findBanks(banks, 'JP Morgan')[0].bank.country).toEqual('US');
    expect(findBanks(banks, 'morgan')[0].matchedAlias).toBe('JPMorgan Chase');
    expect(findBanks(banks, 'community')[0].bank.domain).toBe('community.example');
  });

  it('only sends plausible names and never forwards tokens, long numbers or links', () => {
    for (const term of [
      'a',
      ' ',
      ' - ',
      '1234',
      '123456789 Savings',
      'https://bank.invalid',
      'x@y.com',
      'aHR0cHM6Ly9leGFtcGxl',
      'X'.repeat(40),
      'A '.repeat(60),
    ])
      expect(liveSearchTerm(term)).toBe('');
    expect(liveSearchTerm('  Société #1 & Banque  ')).toBe('Société #1 & Banque');
    expect(liveSearchTerm('大新銀行')).toBe('大新銀行');
  });

  it('merges verified live names within a market and preserves ambiguous countries and portals', () => {
    const bank = { name: 'Épargne', country: 'FR' };
    const matches = mergeLiveMatches(
      [
        {
          service: 'ENABLE_BANKING',
          data: {
            banks: [
              { ...bank, beta: true },
              { ...bank, country: 'BE' },
              { name: 'Bad', region: 'UNKNOWN' },
            ],
            limited: false,
          },
        },
        {
          service: 'LUNCH_FLOW',
          data: {
            banks: [
              { ...bank, name: 'Epargne' },
              { ...bank, name: 'Epargne' },
              { name: 'Épargne', region: 'US_CA' },
            ],
            limited: true,
          },
        },
        {
          service: 'SOPHTRON',
          data: {
            banks: [
              { name: 'Épargne', domain: 'one.example' },
              { name: 'Épargne', domain: 'two.example' },
            ],
            limited: false,
          },
        },
      ],
      'epargne',
      'FR'
    );
    expect(matches).toHaveLength(5);
    expect(matches[0].bank).toMatchObject({
      ...bank,
      listed: ['ENABLE_BANKING', 'LUNCH_FLOW'],
      beta: true,
    });
    expect(directoryName('LUNCH_FLOW', matches[0].bank)).toBe('Epargne');
    expect(matches.slice(1).every(row => row.bank.listed.length === 1)).toBe(true);
    expect(liveDirectory.safeParse({ banks: [{ name: 'Invalid' }], limited: false }).success).toBe(
      false
    );
    expect(
      liveDirectory.safeParse({
        banks: [{ name: 'Invalid', domain: 'https://invalid.test/a' }],
        limited: false,
      }).success
    ).toBe(false);
    expect(liveDirectory.safeParse({ banks: Array(101).fill(bank), limited: false }).success).toBe(
      false
    );
  });

  it('checks partial sources only where a bank and market can be matched', () => {
    const item = indexBanks(directory, []).find(
      row => row.bank.name === 'Navy Federal Credit Union'
    )!.bank;
    expect(missingDirectories(item)).toContain('SIMPLEFIN_BRIDGE');
    expect(missingDirectories({ ...item, country: 'IE' })).not.toContain('SIMPLEFIN_BRIDGE');
    expect(missingDirectories({ ...item, country: undefined })).toEqual([]);
    const matches = mergeLiveMatches(
      [
        {
          service: 'SIMPLEFIN_BRIDGE',
          data: { banks: [{ name: item.name, region: 'US_CA' }], limited: false },
        },
        {
          service: 'LUNCH_FLOW',
          data: {
            banks: [
              { name: item.name, country: 'CA' },
              { name: item.name, region: 'UNKNOWN' },
            ],
            limited: false,
          },
        },
      ],
      item.name
    );
    const extra = additionalListings(item, matches);
    expect(extra).toHaveLength(1);
    expect(extra[0].region).toBe('US_CA');
    expect(extra[0].country).toBeUndefined();
    expect(additionalListings({ ...item, country: 'IE' }, matches)).toEqual([]);
  });

  it('keeps provider search names separate from the bank’s display name', () => {
    const [match] = findBanks(indexBanks(directory, []), 'Navy');
    expect(directoryName('SOPHTRON', match.bank)).toBe('Navy Federal');
    expect(match.bank.name).toBe('Navy Federal Credit Union');
  });

  it('selects only one exact authenticated result, never a branch or one of several namesakes', () => {
    const exact = { id: 'verified', name: 'Société Générale' };
    const branch = { id: 'business', name: 'Société Générale Entreprises' };
    expect(exactInstitution([exact, branch], 'societe generale')).toBe('verified');
    expect(exactInstitution([branch], exact.name)).toBe('');
    expect(exactInstitution([exact, { ...exact, id: 'second' }], exact.name)).toBe('');
    const portal = { id: 'portal', name: 'Chase Bank' };
    expect(exactInstitution([portal], 'Chase', 'Chase Bank')).toBe('portal');
    expect(exactInstitution([portal, { id: 'other', name: 'Chase' }], 'Chase', 'Chase Bank')).toBe(
      ''
    );
  });
});
