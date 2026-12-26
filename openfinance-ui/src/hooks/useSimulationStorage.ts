/**
 * useSimulationStorage Hook - Backend API Version
 *
 * React hook for persisting simulations to backend API
 * Requirements: REQ-1.7.x, REQ-3.4.x, REQ-6.2.x, REQ-8.1.1
 */

import { useState, useEffect, useCallback } from 'react';
import apiClient from '@/services/apiClient';
import i18n from '@/i18n';
import { isBuyRentInputs, isInvestmentInputs } from '@/validators/simulationShape';
import type {
  SavedSimulation,
  SimulationType,
  BuyRentInputs,
  InvestmentInputs,
} from '@/types/realEstateTools';

const MAX_SIMULATIONS = 50;

export interface UseSimulationStorageReturn {
  simulations: SavedSimulation[];
  isLoading: boolean;
  isSaving: boolean;
  error: string | null;
  loadError: string | null;

  // Actions
  saveSimulation: (
    name: string,
    type: SimulationType,
    data: BuyRentInputs | InvestmentInputs
  ) => Promise<boolean>;
  loadSimulation: (id: string) => SavedSimulation | null;
  deleteSimulation: (id: string) => Promise<boolean>;
  renameSimulation: (id: string, newName: string) => Promise<boolean>;

  // Queries
  getSimulationsByType: (type: SimulationType) => SavedSimulation[];
  hasSimulationWithName: (name: string) => boolean;

  // Utility
  clearAll: () => Promise<boolean>;
  exportAll: () => string;
  importAll: (jsonString: string) => Promise<boolean>;
  refreshSimulations: () => Promise<void>;
}

interface ApiSimulation {
  id: number;
  name: string;
  simulationType: SimulationType;
  data: string;
  createdAt: string;
  updatedAt: string;
}

function sanitizeName(name: string): string {
  return name.trim().slice(0, 100);
}

function validateSimulation(
  data: unknown,
  type: unknown
): data is BuyRentInputs | InvestmentInputs {
  return type === 'buy_rent'
    ? isBuyRentInputs(data)
    : type === 'rental_investment' && isInvestmentInputs(data);
}

function isImportable(item: unknown): item is SavedSimulation {
  if (!item || typeof item !== 'object') return false;
  const { metadata, data } = item as Partial<SavedSimulation>;
  return (
    typeof metadata?.name === 'string' &&
    !!metadata.name.trim() &&
    metadata.name.trim().length <= 100 &&
    validateSimulation(data, metadata.type)
  );
}

function parseApiSimulation(apiSim: ApiSimulation): SavedSimulation {
  const data: unknown = JSON.parse(apiSim.data);
  if (!validateSimulation(data, apiSim.simulationType)) {
    throw new Error('Invalid simulation inputs');
  }
  return {
    metadata: {
      id: String(apiSim.id),
      name: apiSim.name,
      type: apiSim.simulationType,
      createdAt: new Date(apiSim.createdAt),
      updatedAt: new Date(apiSim.updatedAt),
    },
    data,
  };
}

export function useSimulationStorage(): UseSimulationStorageReturn {
  const [simulations, setSimulations] = useState<SavedSimulation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Load simulations from API on mount
  const refreshSimulations = useCallback(async () => {
    try {
      setIsLoading(true);
      const response = await apiClient.get<ApiSimulation[]>('/real-estate-simulations');
      const parsed: SavedSimulation[] = [];
      for (const simulation of response.data) {
        try {
          parsed.push(parseApiSimulation(simulation));
        } catch {
          // A damaged legacy record must not hide the user's other saved work.
        }
      }
      setSimulations(parsed);
      setLoadError(
        parsed.length < response.data.length ? i18n.t('realEstate:storage.partiallyLoaded') : null
      );
    } catch {
      setLoadError(i18n.t('realEstate:storage.loadFailed'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSimulations();
  }, [refreshSimulations]);

  const saveSimulation = useCallback(
    async (
      name: string,
      type: SimulationType,
      data: BuyRentInputs | InvestmentInputs
    ): Promise<boolean> => {
      setIsSaving(true);
      try {
        const sanitizedName = sanitizeName(name);

        if (!sanitizedName) {
          setError(i18n.t('realEstate:storage.emptyName'));
          return false;
        }

        if (simulations.length >= MAX_SIMULATIONS) {
          setError(i18n.t('realEstate:storage.limit', { count: MAX_SIMULATIONS }));
          return false;
        }

        const response = await apiClient.post<ApiSimulation>('/real-estate-simulations', {
          name: sanitizedName,
          simulationType: type,
          data: JSON.stringify(data),
        });

        const newSimulation = parseApiSimulation(response.data);
        setSimulations(prev => [...prev, newSimulation]);
        setError(null);
        return true;
      } catch {
        setError(i18n.t('realEstate:storage.saveFailed'));
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [simulations.length]
  );

  const loadSimulation = useCallback(
    (id: string): SavedSimulation | null => {
      return simulations.find(s => s.metadata.id === id) || null;
    },
    [simulations]
  );

  const deleteSimulation = useCallback(async (id: string): Promise<boolean> => {
    try {
      await apiClient.delete(`/real-estate-simulations/${id}`);
      setSimulations(prev => prev.filter(s => s.metadata.id !== id));
      setError(null);
      return true;
    } catch {
      setError(i18n.t('realEstate:storage.deleteFailed'));
      return false;
    }
  }, []);

  const renameSimulation = useCallback(
    async (id: string, newName: string): Promise<boolean> => {
      try {
        const sanitizedName = sanitizeName(newName);

        if (!sanitizedName) {
          setError(i18n.t('realEstate:storage.emptyName'));
          return false;
        }

        const simulation = simulations.find(s => s.metadata.id === id);
        if (!simulation) {
          setError(i18n.t('realEstate:storage.notFound'));
          return false;
        }

        await apiClient.put<ApiSimulation>(`/real-estate-simulations/${id}`, {
          name: sanitizedName,
          simulationType: simulation.metadata.type,
          data: JSON.stringify(simulation.data),
        });

        setSimulations(prev =>
          prev.map(s =>
            s.metadata.id === id
              ? {
                  ...s,
                  metadata: {
                    ...s.metadata,
                    name: sanitizedName,
                    updatedAt: new Date(),
                  },
                }
              : s
          )
        );

        setError(null);
        return true;
      } catch {
        setError(i18n.t('realEstate:storage.renameFailed'));
        return false;
      }
    },
    [simulations]
  );

  const getSimulationsByType = useCallback(
    (type: SimulationType): SavedSimulation[] => {
      return simulations.filter(s => s.metadata.type === type);
    },
    [simulations]
  );

  const hasSimulationWithName = useCallback(
    (name: string): boolean => {
      const normalizedName = name.toLowerCase().trim();
      return simulations.some(s => s.metadata.name.toLowerCase().trim() === normalizedName);
    },
    [simulations]
  );

  const clearAll = useCallback(async (): Promise<boolean> => {
    if (!window.confirm(i18n.t('realEstate:storage.clearConfirm'))) return false;
    const deleted = new Set<string>();
    setIsSaving(true);
    try {
      // Apply each confirmed deletion once. Keep failed items available for a retry.
      for (const {
        metadata: { id },
      } of simulations) {
        try {
          await apiClient.delete(`/real-estate-simulations/${id}`);
          deleted.add(id);
        } catch {
          // A failure on one record does not undo preceding requests.
        }
      }
      setSimulations(current => current.filter(sim => !deleted.has(sim.metadata.id)));
      const failed = simulations.length - deleted.size;
      setError(
        failed
          ? i18n.t('realEstate:storage.deletePartial', { count: failed, total: simulations.length })
          : null
      );
      return !failed;
    } finally {
      setIsSaving(false);
    }
  }, [simulations]);

  const exportAll = useCallback((): string => {
    return JSON.stringify(simulations, null, 2);
  }, [simulations]);

  const importAll = useCallback(
    async (jsonString: string): Promise<boolean> => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonString);
      } catch {
        setError(i18n.t('realEstate:storage.importJson'));
        return false;
      }
      if (!Array.isArray(parsed)) {
        setError(i18n.t('realEstate:storage.importFile'));
        return false;
      }
      if (!parsed.length || !parsed.every(isImportable)) {
        setError(i18n.t('realEstate:storage.importInvalid'));
        return false;
      }
      if (simulations.length + parsed.length > MAX_SIMULATIONS) {
        setError(i18n.t('realEstate:storage.limit', { count: MAX_SIMULATIONS }));
        return false;
      }

      let saved = 0;
      setIsSaving(true);
      try {
        for (const sim of parsed) {
          await apiClient.post('/real-estate-simulations', {
            name: sanitizeName(sim.metadata.name),
            simulationType: sim.metadata.type,
            data: JSON.stringify(sim.data),
          });
          saved++;
        }
        setError(null);
        return true;
      } catch {
        setError(
          i18n.t('realEstate:storage.importStopped', { count: saved, total: parsed.length })
        );
        return false;
      } finally {
        // Refresh even after a partial import. If the read fails, only the read needs retrying.
        await refreshSimulations();
        setIsSaving(false);
      }
    },
    [simulations.length, refreshSimulations]
  );

  return {
    simulations,
    isLoading,
    isSaving,
    error,
    loadError,

    saveSimulation,
    loadSimulation,
    deleteSimulation,
    renameSimulation,

    getSimulationsByType,
    hasSimulationWithName,

    clearAll,
    exportAll,
    importAll,
    refreshSimulations,
  };
}

export default useSimulationStorage;
