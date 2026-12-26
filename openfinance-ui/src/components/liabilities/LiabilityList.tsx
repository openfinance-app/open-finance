import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2, CreditCard } from 'lucide-react';
import { LiabilityCard } from '@/components/liabilities/LiabilityCard';
import { LiabilityDeleteDialog } from '@/components/liabilities/LiabilityDeleteDialog';
import { ArchiveDialog } from '@/components/ownership/ArchiveDialog';
import { useArchiveAction } from '@/components/ownership/use-archive-action';
import { ROW_HIGHLIGHT_SCROLL_DELAY_MS } from '@/constants/timing';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useToday } from '@/hooks/useReportingCalendar';
import type { Liability } from '@/types/liability';

interface LiabilityListProps {
  liabilities: Liability[];
  onEdit: (liability: Liability) => void;
  onDelete: (liabilityId: number) => void | Promise<void>;
  onViewDetails?: (liability: Liability) => void;
  highlightedId?: number | null;
}

export function LiabilityList({
  liabilities,
  onEdit,
  onDelete,
  onViewDetails,
  highlightedId,
}: LiabilityListProps) {
  const today = useToday();
  const { date: formatDate } = useDateFormatter();
  const archive = useArchiveAction('liabilities');
  const [deletingLiability, setDeletingLiability] = useState<Liability | null>(null);
  const { t: tc } = useTranslation('common');
  const { t } = useTranslation('liabilities');

  useEffect(() => {
    if (highlightedId && liabilities.length > 0) {
      const timer = setTimeout(() => {
        const element = document.getElementById(`liability-${highlightedId}`);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, ROW_HIGHLIGHT_SCROLL_DELAY_MS);
      return () => clearTimeout(timer);
    }
  }, [highlightedId, liabilities]);

  if (liabilities.length === 0) {
    return (
      <div className="text-center py-12">
        <CreditCard className="h-12 w-12 text-text-tertiary mx-auto mb-4" />
        <p className="text-text-secondary">{t('list.empty')}</p>
      </div>
    );
  }

  return (
    <>
      <div className="text-sm text-text-secondary mb-4">
        {t('list.showingCount', { count: liabilities.length })}
      </div>

      <div className="space-y-3">
        {liabilities.map(liability => (
          <LiabilityCard
            key={liability.id}
            liability={liability}
            today={today}
            formatDate={formatDate}
            highlighted={highlightedId === liability.id}
            onViewDetails={onViewDetails}
            actions={[
              {
                label: tc('aria.editLiability'),
                icon: Pencil,
                onSelect: () => onEdit(liability),
              },
              archive.action(liability),
              {
                label: tc('aria.deleteLiability'),
                icon: Trash2,
                onSelect: () => setDeletingLiability(liability),
                destructive: true,
                disabled: liability.convertedFromAccountId != null,
              },
            ]}
          />
        ))}
      </div>

      {archive.dialog && <ArchiveDialog {...archive.dialog} />}
      {deletingLiability && (
        <LiabilityDeleteDialog
          liability={deletingLiability}
          onDelete={onDelete}
          onCancel={() => setDeletingLiability(null)}
          onDeleted={() => setDeletingLiability(null)}
        />
      )}
    </>
  );
}
