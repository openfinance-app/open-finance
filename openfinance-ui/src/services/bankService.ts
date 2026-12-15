import apiClient from '@/services/apiClient';
import { liveDirectory, type BankService, type LiveDirectory } from '@/utils/bank-discovery';
import type {
  BankInstitution,
  BankOverview,
  BankResult,
  BankSelection,
  BankSetup,
  PostedReviewRow,
} from '@/types/bank';

const endpoint = '/bank-connections';
const readOptions = { timeout: 180_000 };

export const bankService = {
  async discover(
    service: BankService,
    query: string,
    country: string | undefined,
    signal: AbortSignal
  ): Promise<LiveDirectory> {
    const response = await apiClient.post<unknown>(
      `${endpoint}/discovery/${service}`,
      { query, country },
      { signal, timeout: 12000 }
    );
    return liveDirectory.parse(response.data);
  },
  async overview(signal: AbortSignal): Promise<BankOverview> {
    return (await apiClient.get<BankOverview>(endpoint, { signal })).data;
  },

  async search(setup: BankSetup): Promise<BankInstitution[]> {
    return (await apiClient.post<BankInstitution[]>(endpoint + '/institutions', setup)).data;
  },

  async connect(setup: BankSetup, id?: number): Promise<BankResult> {
    const path = id ? `${endpoint}/${id}/reconnect` : endpoint;
    return (await apiClient.post<BankResult>(path, setup, readOptions)).data;
  },

  async advance(
    id: number,
    reply: { state?: string; code?: string; error?: string; answers?: string[] }
  ): Promise<void> {
    await apiClient.post(`${endpoint}/${id}/continue`, reply, readOptions);
  },

  async select(id: number, accounts: BankSelection[], autoAdd: boolean): Promise<void> {
    await apiClient.post(`${endpoint}/${id}/accounts`, { accounts, autoAdd }, readOptions);
  },

  async reviewOpening(id: number, key: string): Promise<number> {
    const path = `${endpoint}/${id}/accounts/${encodeURIComponent(key)}/opening-review`;
    return (await apiClient.post<number>(path)).data;
  },

  async schedule(id: number, daily: boolean, paused: boolean, autoAdd: boolean): Promise<void> {
    await apiClient.patch(`${endpoint}/${id}`, { daily, paused, autoAdd });
  },

  async confirm(ids: number[]): Promise<void> {
    await apiClient.post('/transactions/confirm-bank-sync', { ids });
  },

  async reviewPosted(rows: PostedReviewRow[]): Promise<void> {
    await apiClient.post(endpoint + '/posted-review', { rows }, readOptions);
  },

  async sync(id: number, key?: string): Promise<void> {
    const account = key === undefined ? '' : '/accounts/' + encodeURIComponent(key);
    await apiClient.post(`${endpoint}/${id}${account}/sync`, {}, readOptions);
  },

  async remove(id: number, key?: string): Promise<void> {
    await apiClient.delete(`${endpoint}/${id}${key ? '/accounts/' + encodeURIComponent(key) : ''}`);
  },
};
