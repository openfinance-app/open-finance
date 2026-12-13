import { useEffect, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { ImportSessionResponse } from '@/types/import';

// Confirmation is asynchronous. Refresh the ledger only after the commit is visible.
export function useImportCompletion(session?: ImportSessionResponse) {
  const cache = useQueryClient();
  const completed = useRef<number | null>(null);
  useEffect(() => {
    if (session?.status !== 'COMPLETED') {
      completed.current = null;
      return;
    }
    if (completed.current === session.id) return;
    completed.current = session.id;
    invalidateImportData(cache);
  }, [session?.id, session?.status, cache]);
}

export function invalidateImportData(cache: QueryClient, refreshBank = true) {
  for (const key of [
    'history',
    'session-history-exists',
    'transactions',
    'transaction-tags',
    'transaction-tags-popular',
    'accounts',
    'notifications',
    'dashboard',
    'categories',
    'budgets',
    'transaction-rules',
    'budgetAlerts',
    ...(refreshBank ? ['bank-connections'] : []),
    'transaction-summary',
  ]) {
    void cache.invalidateQueries({ queryKey: [key] });
  }
}
