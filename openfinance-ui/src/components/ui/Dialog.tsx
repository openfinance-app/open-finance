import React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { buttonStyles } from '@/components/ui/button-styles';
import { cn } from '@/lib/utils';
import { useTranslation } from 'react-i18next';

export const Dialog = DialogPrimitive.Root;

export const DialogTrigger = DialogPrimitive.Trigger;

export const DialogPortal = DialogPrimitive.Portal;

export const DialogClose = DialogPrimitive.Close;

export const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-50 bg-background/80 backdrop-blur-sm',
      'detail-overlay',
      className
    )}
    {...props}
  />
));

DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    closeLabel?: string;
    placement?: 'center' | 'left' | 'right';
  }
>(
  (
    {
      className,
      children,
      closeLabel,
      placement = 'center',
      onOpenAutoFocus,
      onCloseAutoFocus,
      ...props
    },
    ref
  ) => {
    const { t } = useTranslation('common');
    const opener = React.useRef<HTMLElement | null>(null);
    const row = React.useRef<HTMLElement | null>(null);
    return (
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          ref={ref}
          onOpenAutoFocus={event => {
            const active = document.activeElement;
            opener.current =
              active instanceof HTMLElement &&
              active !== document.body &&
              !(event.target instanceof HTMLElement && event.target.contains(active))
                ? active
                : null;
            row.current =
              opener.current?.closest<HTMLElement>('.selection-item, tr, [data-record-row]') ??
              null;
            onOpenAutoFocus?.(event);
            // A help button before the first field would open its tooltip on mount
            // and consume Escape. Reserve that interaction for deliberate focus.
            const panel = event.target;
            if (!event.defaultPrevented && panel instanceof HTMLElement) {
              const first = panel.querySelector(
                'button:enabled, input:enabled:not([type="hidden"]), select:enabled, textarea:enabled, a[href], [tabindex="0"]'
              );
              if (first?.hasAttribute('data-help-trigger')) {
                event.preventDefault();
                const field = panel.querySelector<HTMLElement>(
                  'input:enabled:not([type="hidden"]), textarea:enabled, select:enabled'
                );
                (field ?? panel).focus();
              }
            }
          }}
          onCloseAutoFocus={event => {
            onCloseAutoFocus?.(event);
            const trigger = opener.current;
            const previousRow = row.current;
            opener.current = null;
            row.current = null;
            // Navigation or an edit dialog may have already moved focus to a new destination.
            if (event.defaultPrevented || !trigger) return;
            const active = document.activeElement;
            if (
              active instanceof HTMLElement &&
              active !== document.body &&
              active !== trigger &&
              active.isConnected &&
              !(event.target instanceof HTMLElement && event.target.contains(active))
            ) {
              event.preventDefault();
              return;
            }
            const target =
              trigger.isConnected && !trigger.matches(':disabled')
                ? trigger
                : previousRow?.isConnected
                  ? previousRow.querySelector<HTMLElement>(
                      '[data-record-title], [data-record-actions]:enabled'
                    )
                  : null;
            const fallback = target ?? document.querySelector<HTMLElement>('main h1');
            if (fallback) {
              event.preventDefault();
              if (!target && !fallback.hasAttribute('tabindex')) fallback.tabIndex = -1;
              fallback.focus({ preventScroll: true });
            }
          }}
          aria-modal="true"
          aria-describedby={undefined}
          className={cn(
            'detail-panel fixed z-[51] shadow-plate-lift',
            placement === 'center'
              ? 'left-[50%] top-[50%] grid grid-cols-1 overflow-y-auto w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 border border-border-strong bg-surface p-6 rounded-[var(--radius-card)]'
              : 'dialog-drawer inset-y-0 overflow-hidden border-border bg-background',
            placement === 'left' && 'left-0 w-[min(86vw,17rem)] border-r',
            placement === 'right' &&
              'right-0 h-dvh w-full sm:max-w-[480px] sm:border-l [--drawer-offset:100%]',
            className
          )}
          {...props}
        >
          {children}
          <DialogPrimitive.Close
            aria-label={closeLabel ?? t('close')}
            className={buttonStyles({
              variant: 'ghost',
              size: 'icon-sm',
              className: cn(
                'absolute text-text-secondary hover:text-text-primary',
                placement === 'center'
                  ? 'top-2 right-2'
                  : 'top-[calc(10px+env(safe-area-inset-top))] right-[calc(8px+env(safe-area-inset-right))] size-[44px] md:size-[44px]'
              ),
            })}
          >
            <X className="size-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPortal>
    );
  }
);

DialogContent.displayName = DialogPrimitive.Content.displayName;

export const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn('flex flex-col space-y-1.5 px-7 sm:pl-0 text-center sm:text-left', className)}
    {...props}
  />
);

DialogHeader.displayName = 'DialogHeader';

export const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
    {...props}
  />
);

DialogFooter.displayName = 'DialogFooter';

export const dialogTitleClass =
  'font-display text-lg uppercase leading-snug tracking-[0.06em] text-text-primary';

export const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn(dialogTitleClass, className)} {...props} />
));

DialogTitle.displayName = DialogPrimitive.Title.displayName;

export const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-sm text-text-secondary', className)}
    {...props}
  />
));

DialogDescription.displayName = DialogPrimitive.Description.displayName;
