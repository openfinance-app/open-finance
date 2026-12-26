import { type ReactNode, type RefObject, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { MessageCircle, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  dialogTitleClass,
} from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

interface AdvisorPanelProps {
  dock?: HTMLElement | null;
  initialFocus: RefObject<HTMLTextAreaElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}

/** Leave the ledger usable beside the advisor when there is room for both. */
export function AdvisorPanel({
  dock,
  initialFocus,
  open,
  onOpenChange,
  children,
}: AdvisorPanelProps) {
  const { t } = useTranslation('ai');
  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const id = useId();
  const titleId = useId();

  useEffect(() => {
    if (!open || !dock) return;
    // Only focus on opening the dock. Revealing amounts should leave focus on the privacy toggle.
    const composer = initialFocus.current;
    const target = composer && !composer.disabled ? composer : panel.current;
    target?.focus({ preventScroll: true });
  }, [open, dock, initialFocus]);

  const closeDock = () => {
    onOpenChange(false);
    launcher.current?.focus({ preventScroll: true });
  };
  const label = t(open ? 'minimize' : 'openChat');
  const trigger = (
    <Button
      ref={launcher}
      type="button"
      variant="ghost"
      size="icon"
      className="max-md:size-[44px] text-text-secondary hover:text-text-primary aria-expanded:bg-primary/10 aria-expanded:text-primary-strong"
      title={label}
      aria-label={label}
      {...(dock && {
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        onClick: () => onOpenChange(!open),
      })}
    >
      <MessageCircle size={20} aria-hidden />
    </Button>
  );
  const frame =
    'advisor-panel @container/advisor flex min-h-0 flex-col overflow-hidden bg-background';
  const titleStyle =
    'text-balance @max-[22rem]/advisor:text-base @max-[22rem]/advisor:leading-tight';
  const content = (
    <>
      <div className="flex min-h-[calc(var(--spacing-topbar)+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-border bg-surface pl-4 pr-[calc(60px+env(safe-area-inset-right))] pt-[calc(8px+env(safe-area-inset-top))] pb-2 [@media(max-height:28rem)]:sr-only">
        <Sparkles
          aria-hidden
          size={18}
          className="shrink-0 text-primary @max-[22rem]/advisor:hidden"
        />
        {dock ? (
          <h2 className={cn(dialogTitleClass, titleStyle)} id={titleId}>
            {t('title')}
          </h2>
        ) : (
          <DialogTitle className={titleStyle}>{t('title')}</DialogTitle>
        )}
      </div>
      {children}
    </>
  );

  if (!dock) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogTrigger asChild>{trigger}</DialogTrigger>
        <DialogContent placement="right" className={frame} closeLabel={t('closeChat')}>
          {content}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <>
      {trigger}
      {open &&
        createPortal(
          <aside
            id={id}
            ref={panel}
            aria-labelledby={titleId}
            tabIndex={-1}
            className={cn(
              frame,
              'relative h-full w-[clamp(400px,30vw,480px)] border-l border-border'
            )}
            onKeyDown={event => {
              if (
                event.key === 'Escape' &&
                !event.defaultPrevented &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                closeDock();
              }
            }}
          >
            {content}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('closeChat')}
              title={t('closeChat')}
              className="absolute top-3 right-3 text-text-secondary"
              onClick={closeDock}
            >
              <X size={16} aria-hidden />
            </Button>
          </aside>,
          dock
        )}
    </>
  );
}
