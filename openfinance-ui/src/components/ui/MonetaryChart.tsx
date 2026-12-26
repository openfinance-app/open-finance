import type { ReactNode } from 'react';
import { useVisibility } from '@/context/VisibilityContext';

/** A labelled scale or an interactive tooltip can reveal the amount even when its text is masked. */
export function MonetaryChart({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { isAmountsVisible } = useVisibility();
  return isAmountsVisible ? children : fallback;
}
