import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';
import type { PendingTransactionEdit } from '@/types/transaction';
import { buildEncryptionHeaders } from '@/utils/encryption';

const endpoint = '/transactions/ai-edits';

function byTransaction(
  edits: PendingTransactionEdit[]
): ReadonlyMap<number, PendingTransactionEdit> {
  return new Map(edits.map(edit => [edit.transactionId, edit]));
}

export function usePendingTransactionEdits() {
  return useQuery({
    queryKey: ['transactions', 'ai-edits'],
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<PendingTransactionEdit[]>(endpoint, {
          headers: buildEncryptionHeaders(),
          signal,
        })
      ).data,
    select: byTransaction,
    // Another tab can submit a suggestion while this tab is in the background.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
}

export type EditDecision = 'approve' | 'discard';
type EditRequest = { decision: EditDecision } & ({ id: number } | { ids: number[] });

export function useReviewTransactionEdits() {
  const cache = useQueryClient();

  return useMutation({
    mutationFn: async (request: EditRequest): Promise<void> => {
      const config = { headers: buildEncryptionHeaders() };
      if ('ids' in request) {
        await apiClient.post(
          `${endpoint}/${request.decision}`,
          { ids: request.ids },
          {
            ...config,
            timeout: 180_000,
          }
        );
        return;
      }
      const url = `${endpoint}/${request.id}`;
      if (request.decision === 'approve') await apiClient.post(`${url}/approve`, null, config);
      else await apiClient.delete(url, config);
    },
    retry: false,
    gcTime: 0,
    onSettled: async (_, error, { decision }) => {
      if (!error && decision === 'approve') {
        for (const key of [
          'accounts',
          'budgets',
          'budgetAlerts',
          'payees',
          'categories',
          'transaction-tags',
          'transaction-tags-popular',
          'bank-connections',
          'notifications',
          'history',
          'session-history-exists',
        ]) {
          void cache.invalidateQueries({ queryKey: [key] });
        }
      }
      // A stale suggestion also needs a fresh comparison before any further action.
      void cache.invalidateQueries({ queryKey: ['dashboard'] });
      await cache.invalidateQueries({ queryKey: ['transactions'] });
    },
  });
}
