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
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { closeLabel?: string }
>(({ className, children, closeLabel, onOpenAutoFocus, onCloseAutoFocus, ...props }, ref) => {
  const { t } = useTranslation('common');
  const opener = React.useRef<HTMLElement | null>(null);
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        onOpenAutoFocus={event => {
          const active = document.activeElement;
          opener.current =
            active instanceof HTMLElement &&
            active.matches('[data-record-actions], [aria-haspopup="dialog"]')
              ? active
              : null;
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
          if (!event.defaultPrevented && opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus();
          }
          opener.current = null;
        }}
        aria-modal="true"
        aria-describedby={undefined}
        className={cn(
          'fixed left-[50%] top-[50%] z-[51] grid grid-cols-1 overflow-y-auto w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 border border-border-strong bg-surface p-6 shadow-plate-lift',
          'detail-panel',
          'rounded-[var(--radius-card)]',
          className
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          className={buttonStyles({
            variant: 'ghost',
            size: 'icon-sm',
            className: 'absolute top-2 right-2 text-text-secondary hover:text-text-primary',
          })}
        >
          <X className="size-4" aria-hidden="true" />
          <span className="sr-only">{closeLabel ?? t('close')}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
});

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

export const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      'font-display text-lg uppercase leading-snug tracking-[0.06em] text-text-primary',
      className
    )}
    {...props}
  />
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
