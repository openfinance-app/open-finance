import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

const FILTER_DELAY_MS = 400;

/** Text stays local while typing. A deliberate choice applies the entire draft in one request. */
export function useFilterDraft<T extends { page?: number }>(
  applied: T,
  onApply: (filters: T) => void
) {
  const [pending, setPending] = useState<{ base: T; value: T }>();
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const filters = pending?.base === applied ? pending.value : applied;

  // Back, Forward and pagination can replace the source while a search is pending.
  useEffect(() => () => clearTimeout(timeout.current), [applied]);

  const apply = (value: T) => {
    clearTimeout(timeout.current);
    setPending(undefined);
    onApply(value);
  };
  const textField = (key: keyof T) => ({
    value: String(filters[key] ?? ''),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      const text = event.target.value;
      const value = { ...filters, [key]: text || undefined, page: 0 };
      clearTimeout(timeout.current);
      if (!text) {
        apply(value);
        return;
      }
      setPending({ base: applied, value });
      timeout.current = setTimeout(() => apply(value), FILTER_DELAY_MS);
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
      event.preventDefault();
      if (filters !== applied) apply(filters);
    },
  });
  return { filters, apply, textField };
}
