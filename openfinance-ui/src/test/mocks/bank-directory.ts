import type { BankDirectory } from '@/utils/bank-discovery';

const source = { checked: '2026-01-27', complete: false, count: 1 };

export const directory: BankDirectory = {
  version: 1,
  sources: {
    ENABLE_BANKING: { ...source, count: 2 },
    SOPHTRON: { ...source, count: 3 },
    LUNCH_FLOW: { ...source, count: 2 },
    BANKSYNC: { ...source, count: 2 },
    SIMPLEFIN_BRIDGE: source,
  },
  banks: [
    { country: 'GB', name: 'Chase', listed: ['BANKSYNC'] },
    {
      country: 'US',
      name: 'Chase',
      listed: ['SOPHTRON', 'LUNCH_FLOW', 'BANKSYNC', 'SIMPLEFIN_BRIDGE'],
      aliases: ['JPMorgan Chase', 'Chase Bank'],
    },
    {
      country: 'FR',
      name: 'Société Générale',
      listed: ['ENABLE_BANKING', 'LUNCH_FLOW'],
      beta: true,
    },
    {
      country: 'FR',
      name: 'BoursoBank',
      listed: ['ENABLE_BANKING'],
      aliases: ['Boursorama', 'Boursorama Banque'],
      directoryNames: { ENABLE_BANKING: 'Boursorama Banque' },
    },
    {
      country: 'US',
      name: 'Navy Federal Credit Union',
      listed: ['SOPHTRON'],
      directoryNames: { SOPHTRON: 'Navy Federal' },
    },
    { name: 'Community Union', domain: 'community.example', listed: ['SOPHTRON'] },
  ],
};
