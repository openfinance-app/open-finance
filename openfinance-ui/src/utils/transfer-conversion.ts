import type {
  Transaction,
  TransactionRequest,
  TransferConversionRequest,
} from '@/types/transaction';
import type { Account } from '@/types/account';
import { decimalField, equalDecimals } from '@/utils/exact-decimal';

/** Only a standalone posting on an editable ledger can be paired. */
export function canConvertToTransfer(entry: Transaction, accounts: Account[]): boolean {
  return (
    !entry.isDeleted &&
    !accounts.find(account => account.id === entry.accountId)?.liabilityConvertedAt &&
    !entry.transferId &&
    entry.type !== 'TRANSFER' &&
    entry.toAccountId == null &&
    entry.splitParentId == null &&
    !entry.hasSplits &&
    !entry.splits?.length &&
    entry.assetId == null &&
    entry.realEstateId == null &&
    entry.liabilityId == null &&
    entry.trancheId == null &&
    entry.investmentQuantity == null &&
    entry.movementType == null &&
    entry.principalAmount == null
  );
}

/** A simple conversion must never re-book the statement using today's exchange rates. */
export function transferConversion(
  original: Transaction,
  draft: TransactionRequest,
  other: Account,
  otherAmount?: string
): TransferConversionRequest {
  const request: TransferConversionRequest = {
    otherAccountId: other.id,
    otherCurrency: other.currency,
    updatedAt: original.updatedAt,
  };
  if (otherAmount != null) request.otherAmount = otherAmount;
  const changed =
    draft.date !== original.date ||
    draft.currency !== original.currency ||
    !equalDecimals(draft.amount, decimalField(original, 'amount')) ||
    (draft.originalCurrency ?? '') !== (original.originalCurrency ?? '') ||
    (draft.originalAmount != null &&
      !equalDecimals(draft.originalAmount, decimalField(original, 'originalAmount'))) ||
    (draft.description ?? '') !== (original.description ?? '') ||
    (draft.notes ?? '') !== (original.notes ?? '') ||
    (draft.payee ?? '') !== (original.payee ?? '') ||
    (draft.paymentMethod ?? null) !== (original.paymentMethod ?? null) ||
    JSON.stringify(draft.tags ?? []) !== JSON.stringify(original.tags ?? []);
  if (changed) {
    request.changes = {
      ...draft,
      type: original.type,
      categoryId: undefined,
      toAccountId: undefined,
      payee: draft.payee ?? '',
    };
  }
  return request;
}
