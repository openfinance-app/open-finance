import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';
import { historyService } from '@/services/historyService';
import type { RealEstateProperty } from '@/types/realEstate';
import { buildEncryptionHeaders } from '@/utils/encryption';

export type OwnershipResource = 'real-estate' | 'assets';
export type ArchivableResource = OwnershipResource | 'liabilities';

export interface PurchaseUndo {
  historyId: number;
  canUndo: boolean;
  unavailableReason?: string;
  restoresPlan: boolean;
  payment: 'NONE' | 'CREATED' | 'LINKED';
  financing: 'NONE' | 'NEW_LOAN' | 'EXISTING_LOAN_DRAW' | 'LINKED';
}

export interface RemovalReview {
  canDelete: boolean;
  linkedDebt: boolean;
  blockedReason?: 'SOLD' | 'IMPORTED' | 'PAYMENTS' | 'FINANCING';
  purchase?: PurchaseUndo;
}

// A removed item can still have mounted detail and valuation tabs while the list refreshes.
// Drop those keys before invalidating their parent so the client never requests a missing item.
function forgetItem(client: QueryClient, resource: ArchivableResource, id: number): void {
  const key = resource === 'real-estate' ? 'realEstate' : resource;
  if (resource === 'real-estate') {
    // Financing uses the backing asset ID. The costs tab also observes the property's loan.
    const details = client.getQueriesData<RealEstateProperty>({ queryKey: [key, 'detail', id] });
    for (const [, item] of details) {
      if (item?.id !== id || !item.propertyType) continue;
      if (item.assetId)
        client.removeQueries({ queryKey: ['assetFinancing', 'asset', item.assetId] });
      if (item.mortgageId)
        client.removeQueries({ queryKey: ['liabilities', item.mortgageId, 'transactions'] });
    }
  }
  client.removeQueries({ queryKey: [key, 'detail', id] });
  client.removeQueries({ queryKey: ['removal', resource, id] });
  if (resource === 'assets') {
    client.removeQueries({ queryKey: ['assets', 'valuations', id] });
    client.removeQueries({ queryKey: ['assetFinancing', 'asset', id] });
  }
  if (resource === 'liabilities') {
    client.removeQueries({ queryKey: ['liabilities', id] });
    client.removeQueries({ queryKey: ['assetFinancing', 'liability', id] });
  }
}

export function refreshAfterDeletion(
  client: QueryClient,
  resource: ArchivableResource,
  id: number
): void {
  forgetItem(client, resource, id);
  for (const key of [
    'realEstate',
    'assets',
    'notifications',
    'accounts',
    'dashboard',
    'networth',
    'liabilities',
    'assetFinancing',
    'history',
    'session-history-exists',
    'removal',
    'attachments',
  ]) {
    void client.invalidateQueries({ queryKey: [key] });
  }
}

// Review only the selected record, never the entire list of purchases.
export function useRemovalReview(resource: OwnershipResource, id: number, enabled = true) {
  return useQuery({
    queryKey: ['removal', resource, id],
    queryFn: async () => {
      const { data } = await apiClient.get<RemovalReview>(`/${resource}/${id}/removal`, {
        headers: buildEncryptionHeaders(),
      });
      return data;
    },
    enabled,
    staleTime: 0,
    retry: false,
  });
}

export function useOwnershipRemoval(
  resource: OwnershipResource,
  id: number,
  onComplete: () => void
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (
      operation: { historyId: number } | { remove: () => Promise<void> | void }
    ) => {
      if ('historyId' in operation) {
        await historyService.undo(operation.historyId);
      } else {
        await operation.remove();
      }
    },
    onSuccess: (_, operation) => {
      onComplete();
      if ('historyId' in operation) {
        // The journal can also restore a plan, payments, financing and account balances.
        forgetItem(client, resource, id);
        void client.invalidateQueries();
      }
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ['removal'] });
      void client.invalidateQueries({ queryKey: ['history'] });
    },
  });
}

export function useChangeArchive(resource: ArchivableResource, onComplete: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, restore, date }: { id: number; restore: boolean; date?: string }) => {
      const action = restore ? 'restore' : 'archive';
      await apiClient.post(`/${resource}/${id}/${action}`, date ? { date } : undefined, {
        headers: buildEncryptionHeaders(),
      });
    },
    onSuccess: () => {
      onComplete();
      void client.invalidateQueries();
    },
  });
}
