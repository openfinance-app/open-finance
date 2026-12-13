import { isValidDecimalString } from '@/utils/money';

export interface BankOpening {
  date: string;
  currency: string;
  reported: string;
  reportedAt?: string;
  net: string;
  estimate: string;
  saved: string;
  correction: boolean;
}

/** The original estimate and the user's saved choice are independent of later syncs. */
export function readBankOpening(metadata?: string): BankOpening | null {
  if (!metadata) return null;
  try {
    const parsed: unknown = JSON.parse(metadata);
    if (!parsed || typeof parsed !== 'object' || !('bankOpening' in parsed)) return null;
    const data = parsed.bankOpening;
    if (!data || typeof data !== 'object' || !('fileCurrency' in parsed)) return null;
    const { date, reported, reportedAt, net, estimate, priorCount } = data as Record<
      string,
      unknown
    >;
    const saved = 'bankOpeningBalance' in parsed ? parsed.bankOpeningBalance : estimate;
    const amount = (value: unknown): value is string =>
      typeof value === 'string' && isValidDecimalString(value);
    if (
      typeof date !== 'string' ||
      typeof parsed.fileCurrency !== 'string' ||
      !amount(reported) ||
      !amount(net) ||
      !amount(estimate) ||
      !amount(saved)
    )
      return null;
    return {
      date,
      currency: parsed.fileCurrency,
      reported,
      reportedAt: typeof reportedAt === 'string' ? reportedAt : undefined,
      net,
      estimate,
      saved,
      correction: typeof priorCount === 'number' && priorCount > 0,
    };
  } catch {
    return null;
  }
}
