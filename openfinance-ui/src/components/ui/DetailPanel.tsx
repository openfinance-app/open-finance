import type { AnimationEventHandler, ReactNode } from 'react';
import { Edit, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { cn } from '@/lib/utils';

interface DetailPanelProps {
  label: string;
  header: ReactNode;
  children: ReactNode;
  closing: boolean;
  onClose: () => void;
  onAnimationEnd: AnimationEventHandler<HTMLElement>;
  className?: string;
}

export function DetailPanel({
  label,
  header,
  children,
  closing,
  onClose,
  onAnimationEnd,
  className,
}: DetailPanelProps) {
  const { t } = useTranslation('common');
  const state = closing ? 'closed' : 'open';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-state={state}
        className="detail-overlay absolute inset-0 bg-background/80 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        data-state={state}
        onAnimationEnd={onAnimationEnd}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={cn(
          'detail-panel relative flex max-h-[calc(100dvh-2rem)] w-full min-w-0 max-w-4xl flex-col overflow-hidden rounded-[var(--radius-card)] border border-border-strong bg-surface shadow-plate-lift',
          className
        )}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3 sm:px-6 [@media(max-height:480px)]:pt-1">
          {header}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="shrink-0 text-text-secondary hover:text-text-primary"
            aria-label={t('aria.closeModal')}
          >
            <X className="size-5" />
          </Button>
        </header>
        {children}
      </div>
    </div>
  );
}

export const detailBodyClass =
  'min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 [scrollbar-gutter:stable]';

interface DetailFooterProps {
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  deleteDisabled?: boolean;
  editDisabled?: boolean;
  editHint?: string;
}

/** Record actions remain outside the scrolling content, including in Radix dialogs. */
export function DetailFooter({
  onClose,
  onEdit,
  onDelete,
  deleteDisabled,
  editDisabled,
  editHint,
}: DetailFooterProps) {
  const { t } = useTranslation('common');
  return (
    <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3 sm:gap-3 sm:px-6 [@media(max-height:480px)]:py-1">
      {onDelete && (
        <Button
          type="button"
          variant="danger-ghost"
          className="mr-auto gap-2 max-sm:size-11 max-sm:p-0"
          disabled={deleteDisabled}
          onClick={onDelete}
        >
          <Trash2 className="size-4" aria-hidden="true" />
          <span className="max-sm:sr-only">{t('delete')}</span>
        </Button>
      )}
      <Button type="button" variant="secondary" className="shrink-0 max-sm:px-3" onClick={onClose}>
        {t('close')}
      </Button>
      {onEdit && (
        <Button
          type="button"
          variant="primary"
          className="min-w-0 max-sm:px-3"
          onClick={onEdit}
          disabled={editDisabled}
        >
          <Edit className="mr-2 size-4 max-sm:hidden" aria-hidden="true" />
          {t('edit')}
        </Button>
      )}
      {editHint && <HelpTooltip text={editHint} />}
    </footer>
  );
}
