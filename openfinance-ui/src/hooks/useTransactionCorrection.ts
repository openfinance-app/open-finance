import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';
import type {
  CorrectionAction,
  CorrectionChoice,
  Transaction,
  TransactionCorrection,
} from '@/types/transaction';
import { buildEncryptionHeaders } from '@/utils/encryption';
import { decimalField, equalDecimals, ExactDecimal } from '@/utils/exact-decimal';
import { isValidDecimalString } from '@/utils/money';

interface Edit {
  transaction?: Transaction;
  converted: boolean;
  amount?: string;
  date: string;
  receiptDate?: string;
}

interface Selection {
  action: CorrectionAction;
  review: TransactionCorrection;
  edit: string;
}

function purchasePayment(row: Transaction): boolean {
  return (
    row.type === 'EXPENSE' &&
    !row.transferId &&
    row.investmentQuantity == null &&
    !row.movementType &&
    !row.liabilityId &&
    !!(row.realEstateId || row.assetId)
  );
}

function choice(review: TransactionCorrection, action: CorrectionAction): CorrectionChoice {
  return {
    action,
    amount: decimalField(review, 'amount'),
    purchasePrice: review.purchasePrice == null ? undefined : decimalField(review, 'purchasePrice'),
    loanId: review.loanId ?? undefined,
    balance: review.balance == null ? undefined : decimalField(review, 'balance'),
    draw: review.draw == null ? undefined : decimalField(review, 'draw'),
  };
}

/** A decision is valid only for the values and dates the user saw. */
export function useTransactionCorrection({
  transaction,
  converted,
  amount,
  date,
  receiptDate,
}: Edit) {
  const [selection, setSelection] = useState<Selection>();
  const purchase = !!transaction && purchasePayment(transaction);
  const old = transaction && decimalField(transaction, 'amount');
  const current =
    amount && isValidDecimalString(amount)
      ? new ExactDecimal(amount).toDecimalPlaces(18)
      : undefined;
  const amountChanged = !!old && !!current && current.gt(0) && !current.eq(old);
  const datesChanged =
    date !== transaction?.date || receiptDate !== (transaction?.transferDate ?? undefined);
  const needed = (converted && (amountChanged || datesChanged)) || (purchase && amountChanged);
  const active = !!transaction && (converted || needed);
  const query = useQuery({
    queryKey: ['transactions', 'correction', transaction?.id],
    enabled: active,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const response = await apiClient.get<TransactionCorrection>(
        `/transactions/${transaction!.id}/correction`,
        {
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
  });
  const review = active ? query.data : undefined;
  const locked = converted && review?.kind === 'LOCKED';
  const expected = converted
    ? review?.kind === 'CONVERTED_DRAW' || locked
    : review?.kind === 'PURCHASE' || review?.kind === 'PAYMENT_ONLY';
  const unavailable = active && (query.isError || (!query.isFetching && !expected));
  const ready =
    needed && !!review && !locked && !unavailable && !query.isFetching && !!current && !!old;
  const stale =
    ready &&
    (!equalDecimals(decimalField(review, 'amount'), old) ||
      transaction?.currency !== review.currency);
  const change = current && old ? current.minus(old) : new ExactDecimal(0);
  const newPrice =
    review?.purchasePrice == null ? undefined : change.plus(decimalField(review, 'purchasePrice'));
  const debtDelta = converted ? change : change.negated();
  const newBalance =
    review?.balance == null ? undefined : debtDelta.plus(decimalField(review, 'balance'));
  const newDraw = review?.draw == null ? undefined : debtDelta.plus(decimalField(review, 'draw'));
  const outsideDates =
    !!review &&
    ((review.earliestDate && date < review.earliestDate) ||
      (review.latestDate && date > review.latestDate));
  const financingAllowed = !!(
    review &&
    newDraw &&
    newBalance &&
    newDraw.gt(0) &&
    newBalance.gte(0) &&
    newDraw.gte(decimalField(review, 'minDraw', '0')) &&
    newDraw.lte(decimalField(review, 'maxDraw')) &&
    !outsideDates
  );
  const edit = [transaction?.id, current?.toFixed(), date, receiptDate].join('|');
  // Do not resurrect a previous approval if the user later types the old amount again.
  if (selection && (selection.edit !== edit || selection.review !== review))
    setSelection(undefined);
  const selected = selection?.action;
  function select(action?: CorrectionAction): void {
    setSelection(review && action ? { action, edit, review } : undefined);
  }
  const action =
    (selected === 'FINANCING' && !financingAllowed) || (selected === 'PRICE' && !newPrice?.gt(0))
      ? undefined
      : selected;
  const correction = ready && !stale && action ? choice(review, action) : undefined;
  return {
    review,
    needed,
    locked,
    readOnly: converted && (locked || !expected),
    unavailable,
    stale,
    converted,
    fetching: active && query.isFetching,
    select,
    action,
    correction,
    refresh: () => {
      setSelection(undefined);
      void query.refetch();
    },
    blocked: needed && !correction,
    financingAllowed,
    priceAllowed: !!newPrice?.gt(0),
    price: newPrice?.toFixed(),
    balance: newBalance?.toFixed(),
    draw: newDraw?.toFixed(),
    current: current?.toFixed(),
  };
}
