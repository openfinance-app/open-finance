import { Dialog, DialogContent, DialogTitle, dialogTitleClass } from '@/components/ui/Dialog';
import type { RecordAction } from '@/components/ui/RecordActionsMenu';
import type { AnimationEventHandler, ReactNode } from 'react';
import { Edit, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { cn } from '@/lib/utils';

// Keep the frame stationary across tabs. Stacked phone layouts can use more vertical space.
export const detailFrameClass =
  'flex h-[calc(100dvh-2rem)] max-h-[59.4rem] min-w-0 flex-col gap-0 overflow-hidden p-0 md:max-h-[44rem]';

export const detailTitleClass = `${dialogTitleClass} line-clamp-2 min-w-0 [overflow-wrap:anywhere] [@media(max-height:480px)]:line-clamp-1`;
export const detailHeaderClass =
  'min-w-0 shrink-0 py-3 pl-4 pr-14 text-left sm:pl-6 [@media(max-height:480px)]:py-1';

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
  return (
    <Dialog
      open={!closing}
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        onAnimationEnd={onAnimationEnd}
        className={cn(detailFrameClass, 'max-w-4xl', className)}
        closeLabel={t('aria.closeModal')}
      >
        <DialogTitle
          asChild
          className="font-sans text-base font-normal normal-case tracking-normal"
        >
          <header aria-label={label} className={cn(detailHeaderClass, 'flex items-center gap-3')}>
            {header}
          </header>
        </DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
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
  const compact = 'max-[410px]:size-[44px] max-[410px]:p-0';
  return (
    <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 max-[410px]:gap-1 max-[410px]:px-3 sm:gap-3 sm:px-6 [@media(max-height:480px)]:py-1">
      {(onDelete || ownershipActions) && (
        <div className="mr-auto flex flex-wrap items-center gap-1">
          {onDelete && (
            <Button
              type="button"
              variant="danger-ghost"
              className="gap-2 max-sm:size-[44px] max-sm:p-0"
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
        <X className="size-4 min-[410px]:hidden" aria-hidden="true" />
        <span className="max-[410px]:sr-only">{t('close')}</span>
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
          <Edit className="size-4 sm:mr-2 min-[410px]:max-sm:hidden" aria-hidden="true" />
          <span className="max-[410px]:sr-only">{t('edit')}</span>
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
      className="gap-2 max-md:size-[44px] max-md:p-0"
      title={label}
      onClick={onSelect}
    >
      <Icon className="size-4" aria-hidden="true" />
      <span className="max-md:sr-only">{label}</span>
    </Button>
  );
}
