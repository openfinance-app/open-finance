/**
 * Confirmation Dialog Component
 * Task 2.2.15: Create confirmation dialog for delete
 *
 * Reusable confirmation dialog for destructive actions
 */
import { useId, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface ConfirmationDialogProps extends Pick<
  React.ComponentProps<typeof DialogContent>,
  'onCloseAutoFocus'
> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'warning' | 'info';
  loading?: boolean;
  confirmDisabled?: boolean;
  hideConfirm?: boolean;
  reversible?: boolean;
  children?: import('react').ReactNode;
}

export function ConfirmationDialog({
  open,
  onOpenChange,
  onConfirm,
  title,
  description,
  confirmText = 'Confirm',
  cancelText,
  variant = 'danger',
  loading = false,
  confirmDisabled = false,
  hideConfirm = false,
  reversible = false,
  onCloseAutoFocus,
  children,
}: ConfirmationDialogProps) {
  const { t } = useTranslation('common');
  const descriptionId = useId();
  const undoId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const resolvedCancelText = cancelText ?? t('cancel');
  const handleConfirm = () => {
    onConfirm();
    // Don't close automatically - let parent handle it after async action completes
  };

  return (
    <Dialog
      open={open}
      onOpenChange={nextOpen => {
        if (!loading) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        className="sm:max-w-[425px]"
        aria-describedby={reversible ? `${descriptionId} ${undoId}` : descriptionId}
        onOpenAutoFocus={event => {
          // A space or Enter after opening must not enable an optional permanent purge.
          if (reversible && cancel.current && !cancel.current.disabled) {
            event.preventDefault();
            cancel.current.focus();
          }
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader className="px-0 text-start">
          <div className="flex items-center gap-3 pe-6 [overflow-wrap:anywhere]">
            {variant === 'danger' && (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-500/10">
                <AlertTriangle className="h-5 w-5 text-red-500" />
              </div>
            )}
            {variant === 'warning' && (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-yellow-500/10">
                <AlertTriangle className="h-5 w-5 text-yellow-500" />
              </div>
            )}
            <DialogTitle>{title}</DialogTitle>
          </div>
          <DialogDescription
            id={descriptionId}
            aria-live="polite"
            className="pt-2 [overflow-wrap:anywhere]"
          >
            {description}
          </DialogDescription>
        </DialogHeader>
        {children}
        {reversible && (
          <p id={undoId} className="text-sm text-text-secondary">
            {t('confirmDialog.undoHint')}
          </p>
        )}
        <DialogFooter className="mt-2 flex-wrap [&>button]:h-auto [&>button]:min-h-10 [&>button]:whitespace-normal">
          <Button
            ref={cancel}
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            {resolvedCancelText}
          </Button>
          {!hideConfirm && (
            <Button
              variant={variant === 'danger' ? 'danger' : 'primary'}
              onClick={handleConfirm}
              disabled={loading || confirmDisabled}
            >
              {loading ? t('loading') : confirmText}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
