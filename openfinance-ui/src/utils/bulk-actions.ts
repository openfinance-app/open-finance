import { isAxiosError } from 'axios';
import apiClient from '@/services/apiClient';
import { buildEncryptionHeaders } from '@/utils/encryption';
import type { BulkItem, BulkResource, BulkResult, MetadataPatch } from '@/types/bulk';

/** Each request is its own transaction. Only supported actions create undo entries. */
export async function runBulkAction(
  resource: BulkResource,
  items: BulkItem[],
  patch: MetadataPatch | undefined,
  onProgress: (completed: number) => void,
  fallbackError: string,
  purgeAccounts = false
): Promise<BulkResult> {
  const result: BulkResult = { succeeded: [], failed: [] };
  // Children must be removed before their selected parents. Other domain guards stay on the server.
  const ordered = [...items].sort((a, b) => (b.depth ?? 0) - (a.depth ?? 0));
  const handled = new Set<number>();
  for (const item of ordered) {
    if (handled.has(item.id)) continue;
    // A transfer line belongs to its whole payment. Never expand a selection that
    // contains only the other side. The server will explain how to edit it safely.
    let target = item;
    let group = [item];
    if (!patch && resource === 'transactions') {
      target = ordered.find(other => other.id === item.splitParentId) ?? item;
      group = ordered.filter(
        other =>
          other.id === target.id ||
          other.splitParentId === target.id ||
          (!!target.transferId && other.transferId === target.transferId)
      );
    }
    try {
      const path = `/${resource}/${target.id}`;
      const config = { headers: buildEncryptionHeaders() };
      if (patch) {
        await apiClient.patch(`${path}/metadata`, patch, config);
      } else {
        await apiClient.delete(
          purgeAccounts && resource === 'accounts' ? `${path}/permanent` : path,
          config
        );
      }
      result.succeeded.push(...group.map(value => value.id));
    } catch (error) {
      const message = isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message || fallbackError
        : fallbackError;
      result.failed.push(...group.map(value => ({ item: value, message })));
    }
    group.forEach(value => handled.add(value.id));
    onProgress(handled.size);
  }
  return result;
}
