import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { useAuthContext } from '@/context/AuthContext';

const CHANGED = 'openfinance:profile-list';

function subscribe(notify: () => void) {
  // Storage events only reach other tabs. Notify our own subscribers after a write too.
  window.addEventListener('storage', notify);
  window.addEventListener(CHANGED, notify);
  return () => {
    window.removeEventListener('storage', notify);
    window.removeEventListener(CHANGED, notify);
  };
}

function read(key: string | null): string | null {
  if (!key) return '[]';
  try {
    return localStorage.getItem(key) ?? '[]';
  } catch {
    return null;
  }
}

function parse<T>(raw: string | null, valid: (item: unknown) => item is T): T[] | null {
  if (raw === null) return null;
  try {
    const items: unknown = JSON.parse(raw);
    return Array.isArray(items) && items.every(valid) ? items : null;
  } catch {
    return null;
  }
}

/** Unscoped legacy keys have no owner. Never expose or overwrite them on a shared device. */
export function useProfileList<T>(
  kind: 'recent-searches' | 'saved-searches' | 'dismissed_budget_alerts',
  valid: (item: unknown) => item is T
) {
  const { user } = useAuthContext();
  const key = user?.id != null ? `${kind}:${user.id}` : null;
  const raw = useSyncExternalStore(subscribe, () => read(key));
  const items = useMemo(() => parse(raw, valid), [raw, valid]);
  const [failedWrite, setFailedWrite] = useState<string | null>(null);

  const update = useCallback(
    (change: (current: T[]) => T[]): boolean => {
      if (!key) return false;
      // Re-read before writing. Multiple edits can run before React renders the first one.
      const current = parse(read(key), valid);
      if (!current) return false;
      try {
        localStorage.setItem(key, JSON.stringify(change(current)));
      } catch {
        setFailedWrite(key);
        return false;
      }
      setFailedWrite(null);
      window.dispatchEvent(new Event(CHANGED));
      return true;
    },
    [key, valid]
  );

  return { items: items ?? [], update, unavailable: !items || (!!key && failedWrite === key) };
}
