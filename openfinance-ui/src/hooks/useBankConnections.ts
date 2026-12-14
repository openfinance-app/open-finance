import { useEffect, useMemo, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useAuthContext } from '@/context/AuthContext';
import { useSecurityConfig } from '@/hooks/useSecurityConfig';
import { invalidateImportData } from '@/hooks/useImportCompletion';
import { bankService } from '@/services/bankService';
import type { BankOverview, BankProvider } from '@/types/bank';
import { bankSyncStatus, type BankSyncStatus } from '@/utils/bank-status';

export const bankKey = ['bank-connections'] as const;

export function useBankConnections() {
  const { user } = useAuthContext();
  const cache = useQueryClient();
  const last = useRef<BankOverview | undefined>(undefined);
  const security = useSecurityConfig();
  const demo = security.data?.liveDemoEnabled === true;
  const query = useQuery<BankOverview>({
    queryKey: [...bankKey, user?.id],
    queryFn: ({ signal }) => bankService.overview(signal),
    enabled: !!user && !!security.data && !demo,
    refetchInterval: query => {
      const current = query.state.data;
      if (
        current?.connections.some(bank => bank.polling) ||
        current?.reviews.some(review => review.importing)
      )
        return 4000;
      return current?.connections.some(bank => bank.daily && !bank.paused) ? 60_000 : false;
    },
    retry: false,
  });
  // Only current mappings identify connected accounts. Reviews can outlive a link.
  const linked = useMemo(() => {
    const links = new Map<number, { provider: BankProvider; status: BankSyncStatus }>();
    if (!demo) {
      for (const bank of query.data?.connections ?? []) {
        for (const account of bank.accounts) {
          if (account.accountId == null) continue;
          links.set(account.accountId, {
            provider: bank.provider,
            status:
              query.isRefetchError || security.isError ? 'unknown' : bankSyncStatus(bank, account),
          });
        }
      }
    }
    return links;
  }, [demo, query.data?.connections, query.isRefetchError, security.isError]);

  // A background job may finish after the sync request, or between two polls.
  useEffect(() => {
    const current = query.data;
    const previous = last.current;
    last.current = current;
    if (!current || !previous) return;
    const finished = previous.reviews.some(
      row => row.importing && !current.reviews.some(item => item.id === row.id)
    );
    const newPostings = Object.entries(current.unconfirmedByAccount ?? {}).some(
      ([id, count]) => count > (previous.unconfirmedByAccount?.[id] ?? 0)
    );
    const synced = current.connections.some(bank => {
      if (!bank.autoAdd) return false;
      const before = previous.connections.find(row => row.id === bank.id);
      if (bank.lastSync && bank.lastSync !== before?.lastSync) return true;
      return bank.accounts.some(
        account =>
          account.sync &&
          !account.sync.problem &&
          account.sync.time !== before?.accounts.find(row => row.key === account.key)?.sync?.time
      );
    });
    if (finished || newPostings || synced) invalidateImportData(cache, false);
  }, [cache, query.data]);
  return {
    ...query,
    demo,
    linked,
    unavailable: security.isError,
    retryOverview: () => (security.isError ? security.refetch() : query.refetch()),
  };
}

export function useConfirmBankSync() {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: bankService.confirm,
    retry: false,
    onSuccess: () => {
      for (const key of [
        'transactions',
        'dashboard',
        'bank-connections',
        'history',
        'session-history-exists',
      ]) {
        void cache.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

// Discard provider inputs and raw HTTP errors as soon as the action finishes.
// No setup token, bank password or MFA response belongs in the shared query cache.
export function useBankAction<T = void>(refresh = true) {
  const cache = useQueryClient();
  const action = useMutation<T, Error, { execute?: () => Promise<T> }>({
    gcTime: 0,
    retry: false,
    mutationFn: async request => {
      const execute = request.execute;
      delete request.execute;
      if (!execute) throw new Error('PROVIDER');
      try {
        return await execute();
      } catch (error) {
        const code = isAxiosError<{ error?: string }>(error) ? error.response?.data?.error : null;
        throw new Error(code && /^[A-Z_]+$/.test(code) ? code : 'PROVIDER');
      }
    },
    onSettled: async () => {
      if (!refresh) return;
      // The first GET on a consent redirect can overlap the POST. Fetch the
      // committed connection even if that initial query is still in flight.
      await cache.cancelQueries({ queryKey: bankKey });
      await Promise.all([
        cache.invalidateQueries({ queryKey: bankKey }),
        cache.invalidateQueries({ queryKey: ['accounts'] }),
      ]);
    },
  });
  return {
    ...action,
    run: (execute: () => Promise<T>, onSuccess?: (value: T) => void) =>
      action.mutate({ execute }, { onSuccess }),
  };
}
