/**
 * Account management hooks
 * Task 2.2.12: Create account service hooks
 *
 * Provides React Query hooks for account CRUD operations
 */
import { usePortfolioTotals } from '@/hooks/usePortfolioTotals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';
import type {
  Account,
  AccountRequest,
  InterestRateVariation,
  InterestRateVariationRequest,
  InterestEstimate,
  AccountFilters,
} from '@/types/account';
import { buildEncryptionHeaders } from '@/utils/encryption';

const ACCOUNT_RELATED_QUERIES = [
  'assets',
  'realEstate',
  'liabilities',
  'assetFinancing',
  'notifications',
  'networth',
];

interface PaginatedResponse<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
}

/**
 * Balance history point for account charts
 */
export interface BalanceHistoryPoint {
  date: string;
  balance: number;
  currency?: string;
  balanceInBaseCurrency?: number;
  baseCurrency?: string;
  exchangeRate?: number;
  isConverted?: boolean;
  balanceInSecondaryCurrency?: number;
  secondaryCurrency?: string;
  secondaryExchangeRate?: number;
}

/**
 * Fetch all accounts for the current user
 * @param filter Optional filter: "all", "active", or "closed" (default: "active")
 */
export function useAccounts(filter: 'all' | 'active' | 'closed' = 'active', enabled = true) {
  return useQuery<Account[]>({
    queryKey: ['accounts', filter],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<Account[]>('/accounts', {
        params: { filter },
        signal,
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    refetchOnMount: 'always',
  });
}

function accountSearchParams(filters?: AccountFilters) {
  const params = new URLSearchParams();
  if (filters?.recordId) params.set('recordId', String(filters.recordId));
  if (filters?.keyword) params.append('keyword', filters.keyword);
  if (filters?.keyword && filters?.keywordRegex) params.append('keywordRegex', 'true');
  if (filters?.type) params.append('type', filters.type);
  if (filters?.currency) params.append('currency', filters.currency);
  if (filters?.isActive !== undefined) params.append('isActive', filters.isActive.toString());
  if (filters?.balanceMin !== undefined) params.append('balanceMin', filters.balanceMin.toString());
  if (filters?.balanceMax !== undefined) params.append('balanceMax', filters.balanceMax.toString());
  if (filters?.balanceExact !== undefined)
    params.append('balanceExact', filters.balanceExact.toString());
  if (filters?.amountCurrencyMode) params.append('amountCurrencyMode', filters.amountCurrencyMode);
  if (filters?.institution) params.append('institution', filters.institution);
  if (filters?.lowBalance) params.append('lowBalance', 'true');
  if (filters?.capital) params.set('lockedCapital', String(filters.capital === 'locked'));
  return params;
}

export function useAccountTotals(filters?: AccountFilters, enabled = true) {
  return usePortfolioTotals('accounts', accountSearchParams(filters), enabled);
}

/**
 * Fetch accounts with filters and pagination
 * Uses the /accounts/search endpoint for proper pagination support
 */
export function useAccountsSearch(filters?: AccountFilters, fetchAll = false, enabled = true) {
  return useQuery<PaginatedResponse<Account>>({
    enabled,
    queryKey: fetchAll
      ? ['accounts', 'search', filters, 'all-pages']
      : ['accounts', 'search', filters],
    queryFn: async ({ signal }) => {
      const params = accountSearchParams(filters);
      if (filters?.page !== undefined) params.append('page', filters.page.toString());
      if (fetchAll) params.set('page', '0');
      if (filters?.size) params.append('size', filters.size.toString());
      // Add sorting (default to name ascending)
      if (filters?.sort) {
        params.append('sort', filters.sort);
      } else {
        params.append('sort', 'name,asc');
      }

      const response = await apiClient.get<PaginatedResponse<Account>>(
        `/accounts/search?${params.toString()}`,
        {
          headers: buildEncryptionHeaders(),
          signal,
        }
      );
      if (!fetchAll || response.data.totalPages <= 1) return response.data;
      const content = [...response.data.content];
      for (let page = 1; page < response.data.totalPages; page++) {
        params.set('page', String(page));
        const next = await apiClient.get<PaginatedResponse<Account>>(`/accounts/search?${params}`, {
          headers: buildEncryptionHeaders(),
          signal,
        });
        content.push(...next.data.content);
      }
      return { ...response.data, content };
    },
  });
}

/**
 * Fetch a single account by ID
 */
export function useAccount(accountId: number | null) {
  return useQuery<Account>({
    queryKey: ['accounts', accountId],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID is required');

      const response = await apiClient.get<Account>(`/accounts/${accountId}`, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    enabled: !!accountId,
  });
}

/**
 * Fetch account balance history for charts
 * @param accountId The account ID
 * @param period Time period: "1M", "3M", "6M", "1Y", "ALL"
 */
export function useAccountBalanceHistory(accountId: number | null, period: string = '3M') {
  return useQuery<BalanceHistoryPoint[]>({
    queryKey: ['accounts', accountId, 'balance-history', period],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID is required');

      const response = await apiClient.get<BalanceHistoryPoint[]>(
        `/accounts/${accountId}/balance-history`,
        {
          params: { period },
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
    enabled: !!accountId,
  });
}

/**
 * Create a new account
 */
export function useCreateAccount() {
  const queryClient = useQueryClient();

  return useMutation<Account, Error, AccountRequest>({
    mutationFn: async (accountData: AccountRequest) => {
      const response = await apiClient.post<Account>('/accounts', accountData, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    onSuccess: async () => {
      // Wait for rows and totals to use the same refreshed account data.
      await queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // Invalidate dashboard queries that depend on account data
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ACCOUNT_RELATED_QUERIES) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

/**
 * Update an existing account
 */
export function useUpdateAccount() {
  const queryClient = useQueryClient();

  return useMutation<Account, Error, { id: number; data: AccountRequest }>({
    mutationFn: async ({ id, data }) => {
      const response = await apiClient.put<Account>(`/accounts/${id}`, data, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    onSuccess: (_, variables) => {
      // Invalidate both list and individual account queries
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['accounts', variables.id] });
      // Invalidate dashboard queries that depend on account data
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ACCOUNT_RELATED_QUERIES) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

/**
 * Remove a mistaken account that has no transactions, with Operation History support.
 */
export function useDeleteAccount() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, number>({
    mutationFn: async (accountId: number) => {
      await apiClient.delete(`/accounts/${accountId}`, {
        headers: buildEncryptionHeaders(),
      });
    },
    onSuccess: () => {
      // Invalidate accounts query to refetch the list
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // Invalidate dashboard queries that depend on account data
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ACCOUNT_RELATED_QUERIES) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

/**
 * Hide a closed account from active views while retaining its balance.
 * This preserves all historical data including transactions
 */
export function useCloseAccount() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, number>({
    mutationFn: async (accountId: number) => {
      await apiClient.post(`/accounts/${accountId}/close`);
    },
    onSuccess: () => {
      // Invalidate accounts query to refetch the list
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // Invalidate dashboard queries that depend on account data
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ACCOUNT_RELATED_QUERIES) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

/**
 * Reopen a closed account (sets isActive = true)
 * This makes the account active again
 */
export function useReopenAccount() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, number>({
    mutationFn: async (accountId: number) => {
      await apiClient.post(`/accounts/${accountId}/reopen`);
    },
    onSuccess: () => {
      // Invalidate accounts query to refetch the list
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // Invalidate dashboard queries that depend on account data
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ACCOUNT_RELATED_QUERIES) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

/**
 * Permanently delete an account and all associated transactions
 * WARNING: This is a destructive operation that cannot be undone
 */
export function usePermanentDeleteAccount() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, number>({
    mutationFn: async (accountId: number) => {
      await apiClient.delete(`/accounts/${accountId}/permanent`, {
        headers: buildEncryptionHeaders(),
      });
    },
    onSuccess: () => {
      // Purging transactions can also affect the other side of a transfer, reports and budgets.
      void queryClient.invalidateQueries();
    },
  });
}

/**
 * Fetch interest rate variations for an account
 */
export function useInterestRateVariations(accountId: number | null) {
  return useQuery<InterestRateVariation[]>({
    queryKey: ['accounts', accountId, 'interest-variations'],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID is required');

      const response = await apiClient.get<InterestRateVariation[]>(
        `/accounts/${accountId}/interest-variations`,
        {
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
    enabled: !!accountId,
  });
}

/**
 * Create an interest rate variation
 */
export function useCreateVariation() {
  const queryClient = useQueryClient();

  return useMutation<
    InterestRateVariation,
    Error,
    { accountId: number; data: InterestRateVariationRequest }
  >({
    mutationFn: async ({ accountId, data }) => {
      const response = await apiClient.post<InterestRateVariation>(
        `/accounts/${accountId}/interest-variations`,
        data,
        {
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['dashboard', 'estimated-interest'] });
      queryClient.invalidateQueries({
        queryKey: ['accounts', variables.accountId, 'interest-variations'],
      });
      queryClient.invalidateQueries({
        queryKey: ['accounts', variables.accountId, 'interest-estimate'],
      });
    },
  });
}

/**
 * Delete an interest rate variation
 */
export function useDeleteVariation() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, { accountId: number; variationId: number }>({
    mutationFn: async ({ accountId, variationId }) => {
      await apiClient.delete(`/accounts/${accountId}/interest-variations/${variationId}`, {
        headers: buildEncryptionHeaders(),
      });
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['dashboard', 'estimated-interest'] });
      queryClient.invalidateQueries({
        queryKey: ['accounts', variables.accountId, 'interest-variations'],
      });
      queryClient.invalidateQueries({
        queryKey: ['accounts', variables.accountId, 'interest-estimate'],
      });
    },
  });
}

/** Fetch the current calendar-year projection, year-to-date and lifetime net interest. */
export function useInterestEstimate(accountId: number | null) {
  return useQuery<InterestEstimate>({
    queryKey: ['accounts', accountId, 'interest-estimate'],
    queryFn: async () => {
      if (!accountId) throw new Error('Account ID is required');

      const response = await apiClient.get<InterestEstimate>(
        `/accounts/${accountId}/interest-estimate`,
        { headers: buildEncryptionHeaders() }
      );
      return response.data;
    },
    enabled: !!accountId,
  });
}

export function useUpdateVariation() {
  const queryClient = useQueryClient();
  return useMutation<
    InterestRateVariation,
    Error,
    { accountId: number; variationId: number; data: InterestRateVariationRequest }
  >({
    mutationFn: async ({ accountId, variationId, data }) => {
      const response = await apiClient.put<InterestRateVariation>(
        `/accounts/${accountId}/interest-variations/${variationId}`,
        data,
        { headers: buildEncryptionHeaders() }
      );
      return response.data;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['dashboard', 'estimated-interest'] });
      queryClient.invalidateQueries({ queryKey: ['accounts', variables.accountId] });
    },
  });
}
