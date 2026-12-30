import { useQuery } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';
import type { TradeQuote } from '@/types/transaction';
import { buildEncryptionHeaders } from '@/utils/encryption';

/** Fetch the two holdings' limits and dated prices together. Never refetch on a keystroke. */
export function useTradeQuote(transferId?: string, date?: string, receiptDate?: string) {
  return useQuery({
    queryKey: ['transactions', 'trade-quote', transferId, date, receiptDate],
    enabled: !!transferId && date !== '' && receiptDate !== '',
    queryFn: async ({ signal }): Promise<TradeQuote | null> => {
      const response = await apiClient.get<TradeQuote>(
        `/transactions/transfers/${encodeURIComponent(transferId!)}/pricing`,
        { params: { date, receiptDate }, headers: buildEncryptionHeaders(), signal }
      );
      // A converted property is still priced by its original ownership contract.
      if (response.status === 204) return null;
      if (!response.data?.rate || !response.data.source) throw new Error('Missing trade quote');
      return response.data;
    },
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
}
