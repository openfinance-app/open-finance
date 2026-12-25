import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import apiClient from '@/services/apiClient';
import type {
  Asset,
  AssetValuation,
  AssetValuationHistory,
  AssetValuationRequest,
} from '@/types/asset';
import { buildEncryptionHeaders } from '@/utils/encryption';

export function useAssetValuations(assetId: number, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['assets', 'valuations', assetId],
    queryFn: async () => {
      const response = await apiClient.get<AssetValuationHistory>(`/assets/${assetId}/valuations`, {
        headers: buildEncryptionHeaders(),
      });
      return response.data;
    },
  });
}

type ValuationChange =
  | { action: 'add'; request: AssetValuationRequest }
  | { action: 'edit'; entry: AssetValuation; request: AssetValuationRequest }
  | { action: 'delete'; entry: AssetValuation };

export function useChangeAssetValuation(assetId: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (change: ValuationChange) => {
      const url = `/assets/${assetId}/valuations`;
      const options = { headers: buildEncryptionHeaders() };
      if (change.action === 'add') {
        return (await apiClient.post<Asset>(url, change.request, options)).data;
      }
      const { effectiveDate, id } = change.entry;
      // A legacy estimate inferred from the asset itself has no persisted revision yet.
      const row = `${url}/${effectiveDate}?revision=${id ?? 0}`;
      const response =
        change.action === 'edit'
          ? await apiClient.put<Asset>(row, change.request, options)
          : await apiClient.delete<Asset>(row, options);
      return response.data;
    },
    onError: async (error, change) => {
      // The server rejects stale row revisions as a validation error. Refresh before retrying.
      if (change.action !== 'add' && isAxiosError(error) && error.response?.status === 400) {
        await client.invalidateQueries({ queryKey: ['assets'] });
      }
    },
    onSuccess: async asset => {
      client.setQueryData(['assets', 'detail', assetId], asset);
      await Promise.all(
        ['assets', 'dashboard', 'networth', 'accounts', 'history', 'session-history-exists'].map(
          key => client.invalidateQueries({ queryKey: [key] })
        )
      );
    },
  });
}
