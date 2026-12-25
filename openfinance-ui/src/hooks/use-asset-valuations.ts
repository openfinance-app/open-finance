import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { refreshPropertyValues } from '@/hooks/use-property-market';
import apiClient from '@/services/apiClient';
import type {
  Asset,
  AssetValuation,
  AssetValuationHistory,
  AssetValuationRequest,
} from '@/types/asset';
import type { PropertyMarketEstimate, RealEstateProperty } from '@/types/realEstate';
import { buildEncryptionHeaders } from '@/utils/encryption';

type Subject = Asset | RealEstateProperty;
type History = AssetValuationHistory & { estimate?: PropertyMarketEstimate | null };

function path(subject: Subject): string {
  return `/${'propertyType' in subject ? 'real-estate' : 'assets'}/${subject.id}/valuations`;
}

export function useAssetValuations(subject: Subject) {
  return useQuery({
    queryKey:
      'propertyType' in subject
        ? ['realEstate', 'detail', subject.id, 'valuations']
        : ['assets', 'valuations', subject.id],
    queryFn: async () => {
      const response = await apiClient.get<History>(path(subject), {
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

export function useChangeAssetValuation(subject: Subject) {
  const client = useQueryClient();
  const property = 'propertyType' in subject;
  return useMutation({
    mutationFn: async (change: ValuationChange) => {
      const url = path(subject);
      const options = { headers: buildEncryptionHeaders() };
      if (change.action === 'add') {
        return (await apiClient.post<Subject>(url, change.request, options)).data;
      }
      const { effectiveDate, id } = change.entry;
      // A legacy estimate inferred from the asset itself has no persisted revision yet.
      const row = `${url}/${effectiveDate}?revision=${id ?? 0}`;
      const response =
        change.action === 'edit'
          ? await apiClient.put<Subject>(row, change.request, options)
          : await apiClient.delete<Subject>(row, options);
      return response.data;
    },
    onError: async (error, change) => {
      if (change.action !== 'add' && isAxiosError(error) && error.response?.status === 400) {
        await client.invalidateQueries({ queryKey: [property ? 'realEstate' : 'assets'] });
      }
    },
    onSuccess: async (asset, change) => {
      if (property) {
        await refreshPropertyValues(client);
        if (change.action === 'delete' || change.request.valuationMode === 'AUTOMATIC') {
          // A new or restored automatic period may be the first since sign-in.
          void client.invalidateQueries({ queryKey: ['propertyMarketRefresh'] });
        }
        return;
      }
      client.setQueryData(['assets', 'detail', subject.id], asset);
      await Promise.all(
        ['assets', 'dashboard', 'networth', 'accounts', 'history', 'session-history-exists'].map(
          key => client.invalidateQueries({ queryKey: [key] })
        )
      );
    },
  });
}
