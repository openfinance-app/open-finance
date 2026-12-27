/**
 * Transaction management hooks
 * Task 3.2.18: Create transaction service hooks
 *
 * Provides React Query hooks for transaction CRUD operations
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';
import type {
  Transaction,
  TransactionRequest,
  TransactionFilters,
  TransactionSummary,
  Category,
  TransferConversionRequest,
  TransferUpdateRequest,
  CategoryTreeNode,
} from '@/types/transaction';
import { buildEncryptionHeaders } from '@/utils/encryption';

interface PaginatedResponse<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
}

type TransactionTags = Transaction['tags'] | string | null | undefined;

const normalizeTransactionTags = (tags: TransactionTags): string[] | undefined => {
  if (!tags) return undefined;
  if (Array.isArray(tags)) return tags;
  if (typeof tags === 'string') {
    const parsed = tags
      .split(',')
      .map(tag => tag.trim())
      .filter(tag => tag.length > 0);
    return parsed.length > 0 ? parsed : undefined;
  }
  return undefined;
};

export const normalizeTransaction = (transaction: Transaction): Transaction => ({
  ...transaction,
  tags: normalizeTransactionTags(transaction.tags),
});

/** Retrieve the booked source amount, including for transfers between different currencies. */
export async function getTransferSource(transferId: string): Promise<Transaction> {
  const response = await apiClient.get<Transaction>(`/transactions/transfers/${transferId}`, {
    headers: buildEncryptionHeaders(),
  });
  return normalizeTransaction(response.data);
}

const normalizeTransactionsResponse = (
  data: PaginatedResponse<Transaction> | Transaction[]
): PaginatedResponse<Transaction> => {
  if (Array.isArray(data)) {
    const normalized = data.map(normalizeTransaction);
    return {
      content: normalized,
      totalElements: normalized.length,
      totalPages: 1,
      number: 0,
      size: normalized.length,
    };
  }

  return {
    ...data,
    content: data.content.map(normalizeTransaction),
  };
};

function transactionSearchParams(filters?: TransactionFilters, paginated = true): URLSearchParams {
  const params = new URLSearchParams();
  if (filters?.importSessionId) params.append('importSessionId', String(filters.importSessionId));
  if (filters?.bankSynced) params.append('bankSynced', 'true');
  if (filters?.bankReviewPending) params.append('bankReviewPending', 'true');
  if (filters?.aiReviewPending) params.append('aiReviewPending', 'true');
  if (filters?.accountId) params.append('accountId', filters.accountId.toString());
  if (filters?.type) params.append('type', filters.type);
  if (filters?.excludeTransfers) params.append('excludeTransfers', 'true');
  if (filters?.categoryId) params.append('categoryId', filters.categoryId.toString());
  if (filters?.noCategory) params.append('noCategory', 'true');
  if (filters?.payee) params.append('payee', filters.payee);
  if (filters?.noPayee) params.append('noPayee', 'true');
  if (filters?.dateFrom) params.append('dateFrom', filters.dateFrom);
  if (filters?.dateTo) params.append('dateTo', filters.dateTo);
  if (filters?.recordId) params.set('recordId', String(filters.recordId));
  if (filters?.keyword) params.append('keyword', filters.keyword);
  if (filters?.keyword && filters?.keywordRegex) params.append('keywordRegex', 'true');
  if (filters?.minAmount !== undefined) params.append('amountMin', filters.minAmount.toString());
  if (filters?.maxAmount !== undefined) params.append('amountMax', filters.maxAmount.toString());
  if (filters?.exactAmount !== undefined)
    params.append('amountExact', filters.exactAmount.toString());
  if (filters?.amountCurrencyMode) params.append('amountCurrencyMode', filters.amountCurrencyMode);
  if (paginated && filters?.page !== undefined) params.append('page', filters.page.toString());
  if (paginated && filters?.size) params.append('size', filters.size.toString());
  if (filters?.realEstateId) params.append('realEstateId', filters.realEstateId.toString());
  if (filters?.assetId) params.append('assetId', filters.assetId.toString());
  if (filters?.liabilityId) params.append('liabilityId', filters.liabilityId.toString());
  // Add sorting (default to date descending for newest first)
  if (paginated && filters?.sort) {
    params.append('sort', filters.sort);
  } else if (paginated) {
    params.append('sort', 'date,desc');
  }

  if (filters?.includeSubcategories) params.append('includeSubcategories', 'true');
  if (filters?.payeeExact) params.append('payeeExact', 'true');
  if (filters?.tag) params.append('tag', filters.tag);
  return params;
}

// Another tab can change the pending set while a cached review is closed.
const reviewRefresh = { staleTime: 0, refetchOnWindowFocus: true } as const;

/** Summary covers the same filters as the list, independently of its current page. */
export function useTransactionSummary(filters?: TransactionFilters) {
  const params = transactionSearchParams(filters, false).toString();
  return useQuery<TransactionSummary>({
    queryKey: ['transactions', 'summary', params],
    ...(filters?.aiReviewPending && reviewRefresh),
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<TransactionSummary>(`/transactions/summary?${params}`, {
        headers: buildEncryptionHeaders(),
        signal,
      });
      return response.data;
    },
  });
}

/**
 * Fetch transactions with filters and pagination
 * Uses the /transactions/search endpoint for proper pagination support
 */
export function useTransactions(filters?: TransactionFilters) {
  return useQuery<PaginatedResponse<Transaction>>({
    queryKey: ['transactions', filters],
    // Review must start from the latest ledger revision, including changes in another tab.
    refetchOnMount: filters?.bankReviewPending ? 'always' : true,
    ...(filters?.aiReviewPending && reviewRefresh),
    queryFn: async ({ signal }) => {
      const endpoint = `/transactions/search?${transactionSearchParams(filters)}`;

      const response = await apiClient.get<PaginatedResponse<Transaction> | Transaction[]>(
        endpoint,
        {
          headers: buildEncryptionHeaders(),
          signal,
        }
      );
      return normalizeTransactionsResponse(response.data);
    },
  });
}

/**
 * Fetch a single transaction by ID
 */
export function useTransaction(transactionId: number | null) {
  return useQuery<Transaction>({
    queryKey: ['transactions', 'detail', transactionId],
    queryFn: async () => {
      if (!transactionId) throw new Error('Transaction ID is required');

      const response = await apiClient.get<Transaction>(`/transactions/${transactionId}`, {
        headers: buildEncryptionHeaders(),
      });
      return normalizeTransaction(response.data);
    },
    enabled: !!transactionId,
  });
}

/**
 * Create a new transaction (INCOME or EXPENSE)
 */
export function useCreateTransaction() {
  const queryClient = useQueryClient();

  return useMutation<Transaction, Error, TransactionRequest>({
    mutationFn: async (transactionData: TransactionRequest) => {
      const response = await apiClient.post<Transaction>('/transactions', transactionData, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['history'] });
      queryClient.invalidateQueries({ queryKey: ['session-history-exists'] });
      // Invalidate transactions and accounts queries
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // Invalidate all dashboard queries to refresh cash flow, net worth, etc.
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ['assets', 'realEstate', 'liabilities', 'assetFinancing']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      // Invalidate budget queries so spent amounts reflect new transactions
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
      queryClient.invalidateQueries({ queryKey: ['categories', 'tree'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags-popular'] });
    },
  });
}

/**
 * Create a transfer between accounts
 */
export function useCreateTransfer() {
  const queryClient = useQueryClient();

  return useMutation<Transaction, Error, TransactionRequest>({
    mutationFn: async (transferData: TransactionRequest) => {
      const response = await apiClient.post<Transaction>('/transactions/transfer', transferData, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['history'] });
      queryClient.invalidateQueries({ queryKey: ['session-history-exists'] });
      // Invalidate transactions and accounts queries
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // Invalidate all dashboard queries to refresh cash flow, net worth, etc.
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ['assets', 'realEstate', 'liabilities', 'assetFinancing']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      // Invalidate budget queries so spent amounts reflect new transactions
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
      queryClient.invalidateQueries({ queryKey: ['categories', 'tree'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags-popular'] });
    },
  });
}

/**
 * Update an existing transaction
 */
export function useUpdateTransaction() {
  const queryClient = useQueryClient();

  return useMutation<
    Transaction,
    Error,
    { id: number; data: TransactionRequest | TransferConversionRequest }
  >({
    mutationFn: async ({ id, data }) => {
      const config = { headers: buildEncryptionHeaders() };
      const response =
        'otherAccountId' in data
          ? await apiClient.post<Transaction>(
              `/transactions/${id}/convert-to-transfer`,
              data,
              config
            )
          : await apiClient.put<Transaction>(`/transactions/${id}`, data, config);
      return normalizeTransaction(response.data);
    },
    onSuccess: (_, variables) => {
      // Invalidate queries
      queryClient.invalidateQueries({ queryKey: ['history'] });
      queryClient.invalidateQueries({ queryKey: ['session-history-exists'] });
      queryClient.invalidateQueries({ queryKey: ['bank-connections'] });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['transactions', variables.id] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // Invalidate all dashboard queries to refresh cash flow, net worth, etc.
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ['assets', 'realEstate', 'liabilities', 'assetFinancing']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      // Invalidate budget queries so spent amounts reflect updated transactions
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
      queryClient.invalidateQueries({ queryKey: ['categories', 'tree'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags-popular'] });
    },
  });
}

/**
 * Update an existing transfer transaction atomically.
 * Both sides (source EXPENSE and destination INCOME) are updated together.
 */
export function useUpdateTransfer() {
  const queryClient = useQueryClient();

  return useMutation<Transaction, Error, { transferId: string; data: TransferUpdateRequest }>({
    mutationFn: async ({ transferId, data }) => {
      const response = await apiClient.put<Transaction>(
        `/transactions/transfers/${transferId}`,
        data,
        {
          headers: buildEncryptionHeaders(),
        }
      );
      return response.data;
    },
    onSuccess: () => {
      // Invalidate all transaction and account queries since both sides were updated
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // Invalidate all dashboard queries to refresh cash flow, net worth, etc.
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ['assets', 'realEstate', 'liabilities', 'assetFinancing']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      // Invalidate budget queries so spent amounts reflect updated transactions
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
      queryClient.invalidateQueries({ queryKey: ['categories', 'tree'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags-popular'] });
    },
  });
}

/**
 * Delete a transaction (soft delete)
 */
export function useDeleteTransaction() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, number>({
    mutationFn: async (transactionId: number) => {
      await apiClient.delete(`/transactions/${transactionId}`, {
        headers: buildEncryptionHeaders(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bank-connections'] });
      // Invalidate transactions and accounts queries
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // Invalidate all dashboard queries to refresh cash flow, net worth, etc.
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      for (const key of ['assets', 'realEstate', 'liabilities', 'assetFinancing']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      // Invalidate budget queries so spent amounts reflect deleted transactions
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
      queryClient.invalidateQueries({ queryKey: ['categories', 'tree'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags'] });
      queryClient.invalidateQueries({ queryKey: ['transaction-tags-popular'] });
    },
  });
}

/**
 * Fetch all categories
 */
export function useCategories() {
  return useQuery<Category[]>({
    queryKey: ['categories'],
    queryFn: async () => {
      const response = await apiClient.get<Category[]>('/categories', {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
  });
}

/**
 * Create a new category
 */
export function useCreateCategory() {
  const queryClient = useQueryClient();

  return useMutation<Category, Error, Partial<Category>>({
    mutationFn: async categoryData => {
      const response = await apiClient.post<Category>('/categories', categoryData, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['history'] });
      queryClient.invalidateQueries({ queryKey: ['session-history-exists'] });
      queryClient.invalidateQueries({ queryKey: ['categories'] });
    },
  });
}

/**
 * Fetch category tree (hierarchical)
 */
export function useCategoryTree() {
  return useQuery<CategoryTreeNode[]>({
    queryKey: ['categories', 'tree'],
    queryFn: async () => {
      const response = await apiClient.get<CategoryTreeNode[]>('/categories/tree', {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * Delete a category
 */
export function useDeleteCategory() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, number>({
    mutationFn: async (categoryId: number) => {
      await apiClient.delete(`/categories/${categoryId}`, {
        headers: buildEncryptionHeaders(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
      queryClient.invalidateQueries({ queryKey: ['budgetAlerts'] });
      queryClient.invalidateQueries({ queryKey: ['history'] });
      queryClient.invalidateQueries({ queryKey: ['session-history-exists'] });
    },
  });
}

export interface CategoryDeletionImpact {
  system: boolean;
  hasChildren: boolean;
  transactionCount: number;
  splitCount: number;
  recurringCount: number;
  payeeCount: number;
  budgetCount: number;
  deletable: boolean;
}

export function useCategoryDeletionImpact(categoryId?: number) {
  return useQuery<CategoryDeletionImpact>({
    queryKey: ['categories', 'deletion-impact', categoryId],
    enabled: categoryId != null,
    staleTime: 0,
    queryFn: async () => {
      const response = await apiClient.get<CategoryDeletionImpact>(
        `/categories/${categoryId}/deletion-impact`,
        { headers: buildEncryptionHeaders() }
      );
      return response.data;
    },
  });
}

/**
 * Update a category
 */
export function useUpdateCategory() {
  const queryClient = useQueryClient();

  return useMutation<Category, Error, { id: number; data: Partial<Category> }>({
    mutationFn: async ({ id, data }) => {
      const response = await apiClient.put<Category>(`/categories/${id}`, data, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard', 'borrowing-capacity'] });
    },
  });
}
