import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthContext } from '@/context/AuthContext';
import { invalidateImportData } from '@/hooks/useImportCompletion';
import { normalizeTransaction } from '@/hooks/useTransactions';
import apiClient from '@/services/apiClient';
import type {
  ReviewedAssignment,
  ReviewReason,
  TransactionReviewPage,
} from '@/types/transaction-review';
import { buildEncryptionHeaders } from '@/utils/encryption';

export function useTransactionReview(
  reason: ReviewReason,
  page: number,
  size: number,
  revision: number
) {
  const { user } = useAuthContext();
  const { i18n } = useTranslation();
  const cache = useQueryClient();
  const endpoint = `/transactions/review/${reason}`;
  const preview = useQuery({
    queryKey: ['transaction-review', user?.id, reason, page, size, i18n.language, revision],
    enabled: user?.id != null,
    queryFn: async () => {
      const { data } = await apiClient.post<TransactionReviewPage>(endpoint + '/preview', null, {
        headers: buildEncryptionHeaders(),
        params: { page, size },
        timeout: 600_000, // The import classifier can use a slow local model.
      });
      return {
        ...data,
        content: data.content.map(entry => ({
          ...entry,
          transaction: normalizeTransaction(entry.transaction),
        })),
      };
    },
    // Classification is explicit. Don't rerun rules and AI when the window regains focus.
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const confirm = useMutation({
    mutationFn: async (rows: ReviewedAssignment[]) => {
      await apiClient.post(
        endpoint + '/confirm',
        { rows },
        {
          headers: buildEncryptionHeaders(),
          timeout: 180_000,
        }
      );
    },
    gcTime: 0,
    retry: false,
    onSuccess: () => {
      invalidateImportData(cache, false);
      void cache.invalidateQueries({ queryKey: ['payees'] });
    },
  });
  return { preview, confirm };
}
