import { useState } from 'react';
import { apiErrorMessage } from '@/utils/api-error';

interface RecordMutation {
  mutateAsync: (id: number) => Promise<unknown>;
  isPending: boolean;
  variables?: number;
}

/** Keep action feedback next to its record, including inside confirmation dialogs. */
export function useRecordAction(mutation: RecordMutation, fallback: string) {
  const [failure, setFailure] = useState<{ id: number; message: string } | null>(null);

  async function run(id: number, onSuccess?: () => void) {
    if (mutation.isPending) return;
    setFailure(null);
    try {
      await mutation.mutateAsync(id);
    } catch (error) {
      setFailure({ id, message: apiErrorMessage(error, fallback) });
      return;
    }
    onSuccess?.();
  }

  return {
    run,
    pendingId: mutation.isPending ? mutation.variables : undefined,
    errorFor: (id?: number | null) => (failure && failure.id === id ? failure.message : null),
    clearError: () => setFailure(null),
  };
}
