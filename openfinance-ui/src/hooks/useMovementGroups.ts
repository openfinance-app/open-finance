import { useState } from 'react';
import { useViewState } from '@/hooks/useViewState';

/** Remember each record's open sections, independently of other tabs and records. */
export function useMovementGroups<Key extends string>(viewKey: string) {
  const [expandedGroups, setExpandedGroups] = useViewState<Partial<Record<Key, boolean>>>(
    `${viewKey}:movementGroups`,
    {}
  );
  const [lastOpened, setLastOpened] = useState<Key>();

  function setExpanded(key: Key, expanded: boolean) {
    setExpandedGroups(current => ({ ...current, [key]: expanded }));
    setLastOpened(expanded ? key : undefined);
  }

  function groupProps(key: Key, index: number) {
    const expanded = expandedGroups[key] ?? index === 0;
    return {
      expanded,
      onToggle: () => setExpanded(key, !expanded),
      reveal: lastOpened === key,
    };
  }

  return {
    groupProps,
    openGroup: (key: Key) => setExpanded(key, true),
    clearReveal: () => setLastOpened(undefined),
  };
}
