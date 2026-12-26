import { wasSelectJustClosed } from '@/utils/selectClickGuard';
import type { MouseEvent } from 'react';

/** Pointer activation on row whitespace should restore focus to the same record as its title. */
export function activateRecord(event: MouseEvent<HTMLElement>, open: () => void): void {
  const target = event.target as Element;
  // A portal's events still bubble through its owning React row.
  if (
    wasSelectJustClosed() ||
    !event.currentTarget.contains(target) ||
    target.closest('button, a, label, input, select, textarea, [role="button"]')
  )
    return;
  event.currentTarget
    .querySelector<HTMLElement>('[data-record-title], [data-record-actions]:enabled')
    ?.focus({ preventScroll: true });
  open();
}
