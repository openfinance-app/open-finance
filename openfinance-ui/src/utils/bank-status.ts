import type { BankAccount, BankConnection } from '@/types/bank';

export function hasBankCurrency(account: BankAccount): boolean {
  return /^[A-Z]{3}$/.test(account.currency) && account.currency !== 'XXX';
}

export function hasCurrencyProblem(account: BankAccount): boolean {
  const problem = account.sync?.problem;
  return (
    problem === 'CURRENCY_UNKNOWN' ||
    problem === 'MULTIPLE_CURRENCIES' ||
    problem === 'CURRENCY_CONFLICT'
  );
}

export function canLinkBankAccount(account: BankAccount): boolean {
  return (
    !account.accountId &&
    account.sync?.problem !== 'MULTIPLE_CURRENCIES' &&
    account.sync?.problem !== 'CURRENCY_CONFLICT'
  );
}

export type BankSyncStatus =
  | 'ready'
  | 'paused'
  | 'authorizing'
  | 'verification'
  | 'polling'
  | 'attention'
  | 'reconnect'
  | 'locked'
  | 'unavailable'
  | 'unknown';

/** The overview reports expired consent and distinguishes full and single-account syncs. */
export function bankSyncStatus(bank: BankConnection, account?: BankAccount): BankSyncStatus {
  if (bank.problem === 'LOCKED' || bank.problem === 'CONFIGURATION') return 'locked';
  if (bank.authorizing) return 'authorizing';
  if (
    bank.problem === 'EXPIRED' ||
    bank.problem === 'AUTHORIZATION' ||
    bank.problem?.startsWith('CONSENT_')
  )
    return 'reconnect';
  if (account?.unavailable || account?.sync?.problem === 'MISSING_ACCOUNT') return 'unavailable';
  if (bank.paused) return 'paused';
  if (bank.challenge) return 'verification';
  if (
    bank.polling &&
    (!account || !bank.syncingAccountKey || bank.syncingAccountKey === account.key)
  )
    return 'polling';
  if (account?.sync?.problem) return 'attention';
  if (!account && bank.accounts.some(row => row.accountId && hasCurrencyProblem(row)))
    return 'attention';
  // A full sync may have lost just one mapping. Keep its known healthy siblings green.
  if (account && bank.problem === 'MISSING_ACCOUNT' && bank.accounts.some(row => row.unavailable))
    return 'ready';
  return bank.problem ? 'attention' : 'ready';
}
