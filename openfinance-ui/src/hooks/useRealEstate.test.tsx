import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import {
  useProperties,
  usePropertiesSearch,
  useProperty,
  useCreateProperty,
  useUpdateProperty,
  useDeleteProperty,
  usePropertyEquity,
  usePropertyROI,
} from './useRealEstate';
import apiClient from '@/services/apiClient';
import { useSecurityConfig } from '@/hooks/useSecurityConfig';

vi.mock('@/services/apiClient');
vi.mock('@/hooks/useSecurityConfig', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useSecurityConfig')>(
    '@/hooks/useSecurityConfig'
  );
  return {
    ...actual,
    useSecurityConfig: vi.fn(),
  };
});
const mockedApiClient = vi.mocked(apiClient, { deep: true });

vi.mock('@/context/AuthContext', () => ({
  useAuthContext: vi.fn(() => ({
    baseCurrency: 'USD',
    user: { id: 1, email: 'test@example.com' },
  })),
}));

const mockSessionStorage = {
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
  key: vi.fn(),
  length: 0,
};
Object.defineProperty(window, 'sessionStorage', { value: mockSessionStorage });

describe('useRealEstate hooks', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    vi.clearAllMocks();
    mockSessionStorage.getItem.mockReturnValue('test-encryption-key');
    vi.mocked(useSecurityConfig).mockReturnValue({
      data: { encryptionEnabled: true },
      isError: false,
    } as ReturnType<typeof useSecurityConfig>);
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  const mockProperty = {
    id: 1,
    name: 'My House',
    address: '123 Main St',
    propertyType: 'RESIDENTIAL',
    purchasePrice: 300000,
    currentValue: 350000,
    purchaseDate: '2020-01-15',
    currency: 'USD',
    isActive: true,
    createdAt: '2020-01-15T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
  };

  // ── useProperties ─────────────────────────────────────────────────
  describe('useProperties', () => {
    it('should fetch all properties', async () => {
      mockedApiClient.get.mockResolvedValue({ data: [mockProperty] });

      const { result } = renderHook(() => useProperties(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual([mockProperty]);
      expect(mockedApiClient.get).toHaveBeenCalledWith('/real-estate', {
        headers: { 'X-Encryption-Session': 'test-encryption-key' },
      });
    });

    it('should fetch properties with filters', async () => {
      mockedApiClient.get.mockResolvedValue({ data: [mockProperty] });

      const { result } = renderHook(() => useProperties({ propertyType: 'RESIDENTIAL' }), {
        wrapper,
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockedApiClient.get).toHaveBeenCalledWith(
        expect.stringContaining('propertyType=RESIDENTIAL'),
        expect.any(Object)
      );
    });

    it('should throw error when encryption key is missing', async () => {
      mockSessionStorage.getItem.mockReturnValue(null);

      const { result } = renderHook(() => useProperties(), { wrapper });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.error?.message).toContain('Encryption key not found');
    });

    it('should fetch without encryption header when encryption is disabled', async () => {
      mockSessionStorage.getItem.mockReturnValue(null);
      vi.mocked(useSecurityConfig).mockReturnValue({
        data: { encryptionEnabled: false },
        isError: false,
      } as ReturnType<typeof useSecurityConfig>);
      mockedApiClient.get.mockResolvedValue({ data: [mockProperty] });

      const { result } = renderHook(() => useProperties(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual([mockProperty]);
      expect(mockedApiClient.get).toHaveBeenCalledWith('/real-estate', { headers: {} });
    });
  });

  // ── usePropertiesSearch ─────────────────────────────────────────────────
  describe('usePropertiesSearch', () => {
    it('should fetch properties with search filters and pagination', async () => {
      const pagedResponse = {
        content: [mockProperty],
        totalElements: 1,
        totalPages: 1,
        number: 0,
        size: 20,
      };
      mockedApiClient.get.mockResolvedValue({ data: pagedResponse });

      const { result } = renderHook(() => usePropertiesSearch({ page: 0, size: 20 }), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(pagedResponse);
      expect(mockedApiClient.get).toHaveBeenCalledWith(
        expect.stringContaining('/real-estate/search'),
        expect.any(Object)
      );
    });
  });

  // ── useProperty ─────────────────────────────────────────────────
  describe('useProperty', () => {
    it('should fetch a single property by id', async () => {
      mockedApiClient.get.mockResolvedValue({ data: mockProperty });

      const { result } = renderHook(() => useProperty(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockProperty);
      expect(mockedApiClient.get).toHaveBeenCalledWith('/real-estate/1', {
        headers: { 'X-Encryption-Session': 'test-encryption-key' },
      });
    });
  });

  // ── useCreateProperty ─────────────────────────────────────────────────
  describe('useCreateProperty', () => {
    it('should create a new property', async () => {
      mockedApiClient.post.mockResolvedValue({ data: mockProperty });

      const { result } = renderHook(() => useCreateProperty(), { wrapper });

      await act(async () => {
        result.current.mutate({
          name: 'My House',
          address: '123 Main St',
          propertyType: 'RESIDENTIAL',
          purchasePrice: '300000',
          purchaseDate: '2020-01-15',
          currency: 'USD',
        });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockProperty);
    });

    it('should invalidate queries on success', async () => {
      mockedApiClient.post.mockResolvedValue({ data: mockProperty });
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useCreateProperty(), { wrapper });

      await act(async () => {
        result.current.mutate({
          name: 'Test',
          address: '123 Main St',
          propertyType: 'RESIDENTIAL',
          purchasePrice: '300000',
          purchaseDate: '2020-01-15',
          currency: 'USD',
        });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['assets'] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['dashboard'] });
    });
  });

  // ── useUpdateProperty ─────────────────────────────────────────────────
  describe('useUpdateProperty', () => {
    it('should update an existing property', async () => {
      const updated = { ...mockProperty, name: 'Renamed' };
      mockedApiClient.put.mockResolvedValue({ data: updated });

      const { result } = renderHook(() => useUpdateProperty(), { wrapper });

      await act(async () => {
        result.current.mutate({
          id: 1,
          data: {
            name: 'Renamed',
            propertyType: 'RESIDENTIAL',
            address: '123 Main St',
            currency: 'USD',
            purchasePrice: '300000',
            purchaseDate: '2020-01-15',
          },
        });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data?.currentValue).toBe(350000);
      expect(mockedApiClient.put.mock.calls[0][1]).not.toHaveProperty('currentValue');
    });
  });

  // ── useDeleteProperty ─────────────────────────────────────────────────
  describe('useDeleteProperty', () => {
    it('should delete a property', async () => {
      mockedApiClient.delete.mockResolvedValue({});
      const property = ['realEstate', 'detail', 1, true];
      const movements = ['realEstate', 'detail', 1, 'drawdowns'];
      const links = ['assetFinancing', 'asset', 17];
      const unrelated = ['assetFinancing', 'asset', 1];
      queryClient.setQueryData(property, { id: 1, propertyType: 'RESIDENTIAL', assetId: 17 });
      for (const key of [movements, links, unrelated]) queryClient.setQueryData(key, []);

      const { result } = renderHook(() => useDeleteProperty(), { wrapper });

      await act(async () => {
        result.current.mutate(1);
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockedApiClient.delete).toHaveBeenCalledWith('/real-estate/1', {
        headers: { 'X-Encryption-Session': 'test-encryption-key' },
      });
      for (const key of [property, movements, links])
        expect(queryClient.getQueryData(key)).toBeUndefined();
      expect(queryClient.getQueryData(unrelated)).toEqual([]);
    });
  });

  // ── usePropertyEquity ─────────────────────────────────────────────────
  describe('usePropertyEquity', () => {
    it('should fetch property equity', async () => {
      const mockEquity = {
        propertyId: 1,
        currentValue: 350000,
        outstandingMortgage: 200000,
        equity: 150000,
        equityPercentage: 42.86,
      };
      mockedApiClient.get.mockResolvedValue({ data: mockEquity });

      const { result } = renderHook(() => usePropertyEquity(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockEquity);
      expect(mockedApiClient.get).toHaveBeenCalledWith('/real-estate/1/equity', {
        headers: { 'X-Encryption-Session': 'test-encryption-key' },
      });
    });
  });

  // ── usePropertyROI ─────────────────────────────────────────────────
  describe('usePropertyROI', () => {
    it('should fetch property ROI', async () => {
      const mockROI = {
        propertyId: 1,
        totalReturn: 50000,
        annualizedReturn: 4.5,
        capitalGain: 50000,
        rentalIncome: 0,
      };
      mockedApiClient.get.mockResolvedValue({ data: mockROI });

      const { result } = renderHook(() => usePropertyROI(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockROI);
      expect(mockedApiClient.get).toHaveBeenCalledWith('/real-estate/1/roi', {
        headers: { 'X-Encryption-Session': 'test-encryption-key' },
      });
    });
  });
});
