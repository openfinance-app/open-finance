import type { AccountType } from '@/types/account';

export type BankProvider = 'ENABLE_BANKING' | 'SOPHTRON' | 'SIMPLEFIN';
export const BANK_ACCOUNT_TYPES = [
  'CHECKING',
  'SAVINGS',
  'LOCKED_SAVINGS',
  'OTHER',
] as const satisfies readonly AccountType[];
export type BankAccountType = (typeof BANK_ACCOUNT_TYPES)[number];

export interface ReviewCategory {
  id?: number;
  path?: string;
}

export interface PostedChanges {
  payee?: string;
  description?: string;
  notes?: string;
  tags?: string;
  category?: ReviewCategory;
  booking?: {
    date: string;
    amount: string;
    splits: {
      category: ReviewCategory;
      amount: string;
      description: string;
      tags: string;
    }[];
  };
}

export interface PostedReviewRow {
  id: number;
  accountId: number;
  updatedAt: string;
  confirm: boolean;
  changes?: PostedChanges;
}

export interface BankSetup {
  provider: BankProvider;
  clientId?: string;
  secret?: string;
  country?: string;
  search?: string;
  institutionId?: string;
  redirectUri?: string;
  username?: string;
  password?: string;
  pin?: string;
}

export interface BankInstitution {
  id: string;
  name: string;
}

export interface BankChallenge {
  kind: 'QUESTIONS' | 'METHOD' | 'CODE' | 'PHONE' | 'CAPTCHA';
  prompts: string[];
}

export interface BankAccount {
  key: string;
  name: string;
  currency: string;
  currencyConfirmedManually?: boolean;
  type: BankAccountType;
  balance: string | null;
  balanceAt: string | null;
  accountId: number | null;
  since: string | null;
  earliest: string | null;
  ledgerBalance: string | null;
  difference: string | null;
  unavailable: boolean;
  canReviewOpening?: boolean;
  sync?: {
    time: string;
    count: number;
    problem: string | null;
  } | null;
  institution?: {
    id: number | null;
    name: string;
    country: string | null;
    ambiguous: boolean;
  } | null;
}

export interface BankConnection {
  id: number;
  provider: BankProvider;
  name: string | null;
  daily: boolean;
  paused: boolean;
  autoAdd: boolean;
  lastSync: string | null;
  lastCount: number;
  problem: string | null;
  validUntil: string | null;
  authorizing: boolean;
  polling: boolean;
  syncingAccountKey?: string | null;
  challenge: BankChallenge | null;
  accounts: BankAccount[];
}

export interface BankReview {
  id: number;
  accountId: number;
  name: string;
  count: number;
  importing: boolean;
}

export interface BankOverview {
  configured: boolean;
  connections: BankConnection[];
  reviews: BankReview[];
  unconfirmedByAccount: Record<string, number>;
}

export interface BankSelection {
  key: string;
  confirmedCurrency?: string;
  accountId?: number;
  institutionId?: number;
  skipInstitution?: boolean;
  name?: string;
  type?: BankAccountType;
  since: string;
}

export interface BankResult {
  id: number;
  redirectUrl: string | null;
}
