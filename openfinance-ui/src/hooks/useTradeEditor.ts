import { useState } from 'react';
import { useTradeQuote } from '@/hooks/useTradeQuote';
import type { Transaction } from '@/types/transaction';
import {
  tradePair,
  tradePreview,
  updateDraft,
  type TradeField,
  type TradeDraft,
  type TradeMode,
} from '@/utils/trade-editor';
import type { TransferTrade } from '@/utils/transfer-trade';

export function useTradeEditor(
  transaction: Transaction | undefined,
  trade: TransferTrade | undefined,
  date: string,
  receiptDate?: string
) {
  const pair = tradePair(transaction, trade);
  const [draft, setDraft] = useState<TradeDraft>();
  const query = useTradeQuote(pair ? transaction?.transferId : undefined, date, receiptDate);
  const quote = query.data;
  if (!pair || !quote) {
    return {
      loading: query.isLoading,
      error: query.isError || (!!trade && quote === null),
      retry: query.refetch,
      editor: undefined,
      pendingEdit: !!draft?.fixed,
    };
  }
  const preview = tradePreview(pair, quote, draft);
  const { current } = preview;
  return {
    loading: false,
    error: false,
    retry: query.refetch,
    pendingEdit: false,
    editor: {
      ...preview,
      pair,
      quote,
      change: (key: TradeField, value: string) => setDraft(updateDraft(current, key, value)),
      select: (mode: TradeMode) => setDraft({ ...current, mode }),
      applyEstimate: () => setDraft({ ...current, fixed: 'SENT', applyEstimate: true }),
      reset: () => setDraft(undefined),
    },
  };
}

export type TradeEditor = NonNullable<ReturnType<typeof useTradeEditor>['editor']>;
