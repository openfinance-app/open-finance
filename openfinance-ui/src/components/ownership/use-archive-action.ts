import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ArchiveRestore } from 'lucide-react';
import type { RecordAction } from '@/components/ui/RecordActionsMenu';
import type { ArchivableResource } from '@/hooks/useOwnershipRemoval';

export interface ArchiveItem {
  id: number;
  name: string;
  isActive?: boolean;
  archivedOn?: string | null;
  soldDate?: string;
  ownershipStatus?: string;
  acquisitionType?: string;
  purchaseDate?: string;
}

function archived(resource: ArchivableResource, item: ArchiveItem): boolean {
  return resource === 'real-estate' ? item.isActive === false : Boolean(item.archivedOn);
}

export function useArchiveAction(resource: ArchivableResource, onComplete?: () => void) {
  const { t } = useTranslation('common');
  const [selected, setSelected] = useState<ArchiveItem | null>(null);
  const action = (item: ArchiveItem): RecordAction | undefined => {
    if (item.soldDate || item.ownershipStatus === 'CLOSED') return undefined;
    const restore = archived(resource, item);
    return {
      icon: restore ? ArchiveRestore : Archive,
      label: t(restore ? 'ownership.restore' : 'ownership.archive'),
      onSelect: () => setSelected(item),
    };
  };

  return {
    action,
    open: Boolean(selected),
    dialog: selected && {
      resource,
      item: selected,
      restore: archived(resource, selected),
      onCancel: () => setSelected(null),
      onComplete: () => {
        setSelected(null);
        onComplete?.();
      },
    },
  };
}
