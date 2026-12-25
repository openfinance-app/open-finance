import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useAuthContext } from '@/context/AuthContext';
import { useToday } from '@/hooks/useReportingCalendar';
import apiClient from '@/services/apiClient';
import type { PropertyMarketEstimate } from '@/types/realEstate';
import { buildEncryptionHeaders } from '@/utils/encryption';

export const refreshPropertyValues = (client: QueryClient) =>
  Promise.all(
    [
      'realEstate',
      'assets',
      'assetFinancing',
      'dashboard',
      'networth',
      'accounts',
      'history',
      'session-history-exists',
    ].map(key => client.invalidateQueries({ queryKey: [key] }))
  );

/** The session key is available here, unlike an unattended server job. */
export function PropertyMarketRefresh() {
  const { isAuthenticated, user } = useAuthContext();
  const today = useToday();
  const client = useQueryClient();
  useQuery({
    queryKey: ['propertyMarketRefresh', user?.id, today],
    enabled: isAuthenticated && !!user,
    staleTime: Infinity,
    retry: false,
    refetchOnReconnect: false,
    queryFn: async () => {
      const result = await apiClient.post<number>('/real-estate/valuations/refresh', null, {
        headers: buildEncryptionHeaders(),
      });
      if (result.data > 0) await refreshPropertyValues(client);
      return result.data;
    },
  });
  return null;
}

export function usePropertyEstimate(propertyId: number | null, date: string, editing?: string) {
  return useQuery({
    queryKey: ['realEstate', 'detail', propertyId, 'valuationPreview', date, editing],
    enabled: propertyId != null,
    retry: false,
    staleTime: 0,
    queryFn: async () => {
      const { data } = await apiClient.get<PropertyMarketEstimate | ''>(
        `/real-estate/${propertyId}/valuations/preview`,
        { params: { date, editing }, headers: buildEncryptionHeaders() }
      );
      return data || null;
    },
  });
}
