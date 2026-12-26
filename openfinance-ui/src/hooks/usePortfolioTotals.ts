import { useQuery } from '@tanstack/react-query';
import { useAuthContext } from '@/context/AuthContext';
import apiClient from '@/services/apiClient';
import { portfolioSchemas, type PortfolioTotals } from '@/types/portfolio-totals';
import { buildEncryptionHeaders, getStoredEncryptionEnabled } from '@/utils/encryption';

/** Reuse the list's filters and invalidation prefix. Pagination and sort never change totals. */
export function usePortfolioTotals<K extends keyof PortfolioTotals>(
  scope: K,
  params: URLSearchParams,
  enabled: boolean,
  encryptionEnabled = getStoredEncryptionEnabled()
) {
  const { baseCurrency } = useAuthContext();
  const path = scope === 'realEstate' ? 'real-estate' : scope;
  const filters = params.toString();
  return useQuery<PortfolioTotals[K]>({
    queryKey: [
      scope,
      scope === 'liabilities' ? 'paged' : 'search',
      'totals',
      filters,
      baseCurrency,
      encryptionEnabled,
    ],
    enabled,
    refetchInterval: scope === 'assets' ? 60_000 : false,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<PortfolioTotals[K]>(
        `/${path}/totals${filters ? `?${filters}` : ''}`,
        { headers: buildEncryptionHeaders(encryptionEnabled), signal }
      );
      if (!portfolioSchemas[scope].safeParse(response.data).success) {
        // Avoid including values from a financial response in the error.
        throw new Error('Invalid portfolio totals');
      }
      return response.data;
    },
  });
}
