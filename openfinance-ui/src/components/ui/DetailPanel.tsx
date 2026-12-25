import type { RecordAction } from '@/components/ui/RecordActionsMenu';
import type { AnimationEventHandler, ReactNode } from 'react';
import { Edit, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { cn } from '@/lib/utils';

// Keep the frame stationary across tabs. Stacked phone layouts can use more vertical space.
export const detailFrameClass =
  'flex h-[calc(100dvh-2rem)] max-h-[54rem] min-w-0 flex-col gap-0 overflow-hidden p-0 md:max-h-[40rem]';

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
          'detail-panel relative w-full max-w-4xl rounded-[var(--radius-card)] border border-border-strong bg-surface shadow-plate-lift',
          detailFrameClass,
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
  'min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 [scrollbar-gutter:stable] [@media(max-height:480px)]:py-2';

interface DetailFooterProps {
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  ownershipActions?: ReactNode;
  deleteDisabled?: boolean;
  editDisabled?: boolean;
  editHint?: string;
}

/** Record actions remain outside the scrolling content, including in Radix dialogs. */
export function DetailFooter({
  onClose,
  onEdit,
  onDelete,
  ownershipActions,
  deleteDisabled,
  editDisabled,
  editHint,
}: DetailFooterProps) {
  const { t } = useTranslation('common');
  const compact = !!ownershipActions && 'max-[410px]:size-11 max-[410px]:p-0';
  return (
    <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 max-[410px]:gap-1 max-[410px]:px-3 sm:gap-3 sm:px-6 [@media(max-height:480px)]:py-1">
      {(onDelete || ownershipActions) && (
        <div className="mr-auto flex flex-wrap items-center gap-1">
          {onDelete && (
            <Button
              type="button"
              variant="danger-ghost"
              className="gap-2 max-sm:size-11 max-sm:p-0"
              aria-haspopup="dialog"
              title={t('delete')}
              disabled={deleteDisabled}
              onClick={onDelete}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              <span className="max-sm:sr-only">{t('delete')}</span>
            </Button>
          )}
          {ownershipActions}
        </div>
      )}
      <Button
        type="button"
        variant="secondary"
        className={cn('shrink-0 max-sm:px-3', compact)}
        onClick={onClose}
        title={t('close')}
      >
        {ownershipActions && <X className="size-4 min-[410px]:hidden" aria-hidden="true" />}
        <span className={ownershipActions ? 'max-[410px]:sr-only' : undefined}>{t('close')}</span>
      </Button>
      {onEdit && (
        <Button
          type="button"
          variant="primary"
          className={cn('min-w-0 max-sm:px-3', compact)}
          title={t('edit')}
          onClick={onEdit}
          disabled={editDisabled}
        >
          <Edit
            className={cn(
              'size-4 sm:mr-2',
              ownershipActions ? 'min-[410px]:max-sm:hidden' : 'max-sm:hidden'
            )}
            aria-hidden="true"
          />
          <span className={ownershipActions ? 'max-[410px]:sr-only' : undefined}>{t('edit')}</span>
        </Button>
      )}
      {editHint && <HelpTooltip text={editHint} />}
    </footer>
  );
}

export function DetailAction({ action }: { action?: RecordAction }) {
  if (!action) return null;
  const { icon: Icon, label, onSelect } = action;
  return (
    <Button
      type="button"
      variant="ghost"
      aria-haspopup="dialog"
      className="gap-2 max-md:size-11 max-md:p-0"
      title={label}
      onClick={onSelect}
    >
      <Icon className="size-4" aria-hidden="true" />
      <span className="max-md:sr-only">{label}</span>
    </Button>
  );
}
