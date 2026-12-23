import type { Account } from '@/types/account';
import type { TransactionSplitRequest, TransactionType } from '@/types/transaction';
import { ExactDecimal, distributeExact, equalDecimals } from '@/utils/exact-decimal';

export function opposite(line: TransactionSplitRequest, type: TransactionType) {
  return line.direction != null && line.direction !== type;
}

export function isMixed(lines: TransactionSplitRequest[], type: TransactionType) {
  return lines.some(line => line.toAccountId != null || opposite(line, type));
}

/** In the direction of the statement. A refund or an incoming transfer offsets a debit. */
export function splitNet(lines: TransactionSplitRequest[], type: TransactionType): string {
  return lines
    .reduce(
      (total, line) =>
        opposite(line, type) ? total.minus(line.amount || 0) : total.plus(line.amount || 0),
      new ExactDecimal(0)
    )
    .toFixed();
}

export function splitError(
  lines: TransactionSplitRequest[],
  type: TransactionType,
  total: number | string,
  accountId: number | undefined,
  currency: string,
  accounts: Account[],
  linked: boolean
) {
  if (lines.length < 2 || !equalDecimals(splitNet(lines, type), total)) return 'splitTotalMismatch';
  if (lines.some(line => !new ExactDecimal(line.amount || 0).gt(0))) return 'positiveSplits';
  if (linked && isMixed(lines, type)) return 'mixedInstrument';
  if (lines.every(line => line.toAccountId != null)) return 'externalLineRequired';
  for (const line of lines) {
    if (line.toAccountId == null) continue;
    const target = accounts.find(item => item.id === line.toAccountId);
    if (!target || target.id === accountId) return 'splitAccount';
    if (target.currency !== currency && !new ExactDecimal(line.transferAmount || 0).gt(0))
      return 'splitCurrency';
  }
  return undefined;
}

/** Adjust only the rounding residue. Never redistribute a payment across opposite signs. */
export function convertedSplitAmounts(
  total: number | string,
  rows: TransactionSplitRequest[],
  type: TransactionType,
  scale: number
): string[] {
  const values = rows.map(row => row.amount);
  if (!isMixed(rows, type)) return distributeExact(total, values, scale);
  const difference = new ExactDecimal(total).minus(splitNet(rows, type));
  const result = values.map(value => new ExactDecimal(value));
  const order = rows
    .map((row, i) => ({ row, i }))
    .sort(
      (a, b) =>
        Number(a.row.toAccountId != null) - Number(b.row.toAccountId != null) ||
        result[b.i].comparedTo(result[a.i])
    );
  for (const { row, i } of order) {
    const adjusted = result[i].plus(opposite(row, type) ? difference.negated() : difference);
    if (!adjusted.gt(0)) continue;
    result[i] = adjusted;
    break;
  }
  return result.map(value => value.toFixed());
}

export function sameSplitPosting(a: TransactionSplitRequest, b: TransactionSplitRequest) {
  return (
    (a.direction ?? null) === (b.direction ?? null) &&
    (a.toAccountId ?? null) === (b.toAccountId ?? null) &&
    (a.transferTransactionId ?? null) === (b.transferTransactionId ?? null) &&
    equalDecimals(a.transferAmount ?? 0, b.transferAmount ?? 0)
  );
}
