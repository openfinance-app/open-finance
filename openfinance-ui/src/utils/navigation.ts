import { parseISO } from 'date-fns';
import { getToday } from '@/utils/date';
/**
 * URL builders for cross-view deep links (dashboard cards → filtered views).
 * Target pages consume these params on mount and strip them (see pages).
 */
import type { DateRange } from '@/components/ui/PeriodSelector';
import { toLocalISODate } from '@/utils/date';

export type TransactionTypeFilter = 'INCOME' | 'EXPENSE' | 'TRANSFER';

export interface TransactionsLinkParams {
  recordId?: number;
  accountId?: number;
  assetId?: number;
  realEstateId?: number;
  liabilityId?: number;
  highlight?: number;
  categoryId?: number;
  categoryIds?: number[];
  includeSubcategories?: boolean;
  payee?: string;
  payeeExact?: boolean;
  noCategory?: boolean;
  type?: TransactionTypeFilter;
  excludeTransfers?: boolean;
  dateRange?: DateRange;
}

export function buildTransactionsLink(params: TransactionsLinkParams): string {
  const sp = new URLSearchParams();
  for (const key of ['recordId', 'assetId', 'realEstateId', 'liabilityId', 'highlight'] as const) {
    if (params[key] != null) sp.set(key, String(params[key]));
  }
  if (params.accountId != null) sp.set('accountId', String(params.accountId));
  if (params.categoryId != null) sp.set('categoryId', String(params.categoryId));
  if (params.categoryIds?.length) sp.set('categoryIds', params.categoryIds.join(','));
  if (params.includeSubcategories) sp.set('includeSubcategories', 'true');
  if (params.payee) sp.set('payee', params.payee);
  if (params.payeeExact) sp.set('payeeExact', 'true');
  if (params.noCategory) sp.set('noCategory', '1');
  if (params.type) sp.set('type', params.type);
  if (params.excludeTransfers) sp.set('excludeTransfers', 'true');
  if (params.dateRange?.from) sp.set('dateFrom', params.dateRange.from);
  if (params.dateRange?.to) sp.set('dateTo', params.dateRange.to);
  const qs = sp.toString();
  return qs ? `/transactions?${qs}` : '/transactions';
}

/** `{from: today − (days − 1), to: today}` as ISO yyyy-MM-dd — matches the dashboard period semantics. */
export function periodToDateRange(days: number, date = getToday()): DateRange {
  const today = parseISO(date);
  const start = new Date(today);
  start.setDate(today.getDate() - (days - 1));
  return { from: toLocalISODate(start), to: toLocalISODate(today) };
}
