/**
 * Recurring Transaction Management Hooks
 * Task 12.2.11: Create useRecurringTransactions hook
 *
 * React Query hooks for managing recurring transactions
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';
import { buildEncryptionHeaders } from '@/utils/encryption';
import type {
  RecurringTransaction,
  RecurringTransactionRequest,
  RecurringTransactionFilters,
  ProcessingResult,
} from '@/types/recurringTransaction';

/**
 * Fetch all recurring transactions with optional filters
 */
export function useRecurringTransactions(filters?: RecurringTransactionFilters) {
  return useQuery<RecurringTransaction[]>({
    queryKey: ['recurringTransactions', filters],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filters?.accountId) params.append('accountId', filters.accountId.toString());
      if (filters?.type) params.append('type', filters.type);
      if (filters?.frequency) params.append('frequency', filters.frequency);

      // Determine endpoint based on filters
      let endpoint = '/recurring-transactions';
      if (filters?.isActive !== undefined) {
        endpoint = filters.isActive ? '/recurring-transactions/active' : '/recurring-transactions';
      }

      const response = await apiClient.get<RecurringTransaction[]>(
        params.toString() ? `${endpoint}?${params.toString()}` : endpoint,
        {
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
  });
}

function scheduleParams({
  type,
  frequency,
  isActive,
  accountId,
  search,
  searchRegex,
}: RecurringTransactionFilters) {
  const params = new URLSearchParams();
  if (type) params.append('type', type);
  if (frequency) params.append('frequency', frequency);
  if (isActive !== undefined) params.append('isActive', String(isActive));
  if (accountId) params.append('accountId', String(accountId));
  if (search) params.append('search', search);
  if (search && searchRegex) params.append('searchRegex', 'true');

  return params;
}

export interface RecurringTransactionCounts {
  active: number;
  paused: number;
  ended: number;
  due: number;
}

export function useRecurringTransactionCounts(
  filters: RecurringTransactionFilters = {},
  enabled = true
) {
  const params = scheduleParams(filters).toString();
  return useQuery({
    queryKey: ['recurringTransactions', 'counts', params],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<RecurringTransactionCounts>(
        '/recurring-transactions/counts' + (params ? '?' + params : ''),
        { headers: buildEncryptionHeaders(), signal }
      );
      return response.data;
    },
  });
}

export function useRecurringTransactionsPaged(filters: RecurringTransactionFilters = {}) {
  const { page = 0, size = 20, sort = 'nextOccurrence,asc' } = filters;
  return useQuery({
    queryKey: ['recurringTransactions', 'paged', filters],
    queryFn: async ({ signal }) => {
      const params = scheduleParams(filters);
      params.append('page', String(page));
      params.append('size', String(size));
      params.append('sort', sort);
      const response = await apiClient.get<{
        content: RecurringTransaction[];
        totalElements: number;
        totalPages: number;
        number: number;
        size: number;
      }>(`/recurring-transactions/paged?${params.toString()}`, {
        signal,
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
  });
}

/**
 * Fetch active recurring transactions only
 */
export function useActiveRecurringTransactions(
  filters?: Omit<RecurringTransactionFilters, 'isActive'>
) {
  return useRecurringTransactions({ ...filters, isActive: true });
}

/**
 * Fetch due recurring transactions (preview)
 */
export function useDueRecurringTransactions() {
  return useQuery<RecurringTransaction[]>({
    queryKey: ['recurringTransactions', 'due'],
    queryFn: async () => {
      const response = await apiClient.get<RecurringTransaction[]>('/recurring-transactions/due', {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
  });
}

/**
 * Fetch a single recurring transaction by ID
 */
export function useRecurringTransaction(id: number | null) {
  return useQuery<RecurringTransaction>({
    queryKey: ['recurringTransactions', id],
    queryFn: async () => {
      if (!id) throw new Error('Recurring transaction ID is required');

      const response = await apiClient.get<RecurringTransaction>(`/recurring-transactions/${id}`, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    enabled: !!id,
  });
}

/**
 * Create a new recurring transaction
 */
export function useCreateRecurringTransaction() {
  const queryClient = useQueryClient();

  return useMutation<RecurringTransaction, Error, RecurringTransactionRequest>({
    mutationFn: async (data: RecurringTransactionRequest) => {
      const response = await apiClient.post<RecurringTransaction>('/recurring-transactions', data, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['history'] });
      queryClient.invalidateQueries({ queryKey: ['session-history-exists'] });
      // Invalidate all recurring transaction queries
      queryClient.invalidateQueries({ queryKey: ['recurringTransactions'] });
      // Also invalidate dashboard as it may show upcoming recurring transactions
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

/**
 * Update an existing recurring transaction
 */
export function useUpdateRecurringTransaction() {
  const queryClient = useQueryClient();

  return useMutation<
    RecurringTransaction,
    Error,
    { id: number; data: RecurringTransactionRequest }
  >({
    mutationFn: async ({ id, data }) => {
      const response = await apiClient.put<RecurringTransaction>(
        `/recurring-transactions/${id}`,
        data,
        {
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recurringTransactions'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

/**
 * Delete a recurring transaction
 */
export function useDeleteRecurringTransaction() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, number>({
    mutationFn: async (id: number) => {
      await apiClient.delete(`/recurring-transactions/${id}`, {
        headers: buildEncryptionHeaders(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recurringTransactions'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

/**
 * Pause a recurring transaction
 */
export function usePauseRecurringTransaction() {
  const queryClient = useQueryClient();

  return useMutation<RecurringTransaction, Error, number>({
    mutationFn: async (id: number) => {
      const response = await apiClient.post<RecurringTransaction>(
        `/recurring-transactions/${id}/pause`,
        {},
        {
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recurringTransactions'] }),
  });
}

/**
 * Resume a paused recurring transaction
 */
export function useResumeRecurringTransaction() {
  const queryClient = useQueryClient();

  return useMutation<RecurringTransaction, Error, number>({
    mutationFn: async (id: number) => {
      const response = await apiClient.post<RecurringTransaction>(
        `/recurring-transactions/${id}/resume`,
        {},
        {
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recurringTransactions'] }),
  });
}

/**
 * Process due recurring transactions for the authenticated user.
 */
export function useProcessRecurringTransactions() {
  const queryClient = useQueryClient();

  return useMutation<ProcessingResult, Error, void>({
    mutationFn: async () => {
      const response = await apiClient.post<ProcessingResult>(
        '/recurring-transactions/process',
        {},
        {
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
    onSuccess: () => {
      // Invalidate transactions and recurring transactions after processing
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['recurringTransactions'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
      queryClient.invalidateQueries({ queryKey: ['categories', 'tree'] });
      queryClient.invalidateQueries({ queryKey: ['history'] });
      queryClient.invalidateQueries({ queryKey: ['session-history-exists'] });
    },
  });
}

/**
 * Combined hook for all recurring transaction operations
 */
export function useRecurringTransactionOperations() {
  const create = useCreateRecurringTransaction();
  const update = useUpdateRecurringTransaction();
  const deleteRt = useDeleteRecurringTransaction();
  const pause = usePauseRecurringTransaction();
  const resume = useResumeRecurringTransaction();
  const process = useProcessRecurringTransactions();

  return {
    create,
    update,
    delete: deleteRt,
    pause,
    resume,
    process,
    isLoading:
      create.isPending ||
      update.isPending ||
      deleteRt.isPending ||
      pause.isPending ||
      resume.isPending ||
      process.isPending,
  };
}
