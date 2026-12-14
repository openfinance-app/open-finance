import React, { useState } from 'react';
import { Info, type LucideIcon } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/Tooltip';
import { cn } from '@/lib/utils';

interface HelpTooltipProps {
  /** The help text to display in the tooltip */
  text: string;
  /** Attach a hint to an existing control without changing its action or adding a tab stop. */
  children?: React.ReactElement;
  /** Suppress a control's optional hint while it has more important feedback. */
  suppressed?: boolean;
  /** Short accessible name when the explanation is long, e.g. a page introduction. */
  label?: string;
  /** Stable description for a field, including while its tooltip is closed. */
  descriptionId?: string;
  /** Use a feature's own symbol when the tooltip labels a status. */
  icon?: LucideIcon;
  /** A short, visible help trigger, such as a dashboard period. */
  caption?: string;
  /** Optional additional CSS classes for the trigger icon */
  className?: string;
  /** Tooltip positioning side (default: top) */
  side?: 'top' | 'right' | 'bottom' | 'left';
}

/**
 * HelpTooltip — a small inline icon that shows contextual help text
 * on hover, focus, or tap.
 *
 * Usage:
 * ```tsx
 * <span className="flex items-center gap-1">
 *   Net Worth
 *   <HelpTooltip text="Total assets minus total liabilities in your base currency." />
 * </span>
 * ```
 *
 * Requirement TASK-15.2.4: Tooltips for complex features / contextual help.
 */
export const HelpTooltip: React.FC<HelpTooltipProps> = ({
  text,
  children,
  suppressed = false,
  label,
  descriptionId,
  icon: Icon = Info,
  caption,
  className,
  side = 'top',
}) => {
  const [open, setOpen] = useState(false);
  const [waitingForScroll, setWaitingForScroll] = useState(false);
  const openBeforeTap = React.useRef<boolean | undefined>(undefined);
  const generatedId = React.useId();
  const contentId = descriptionId ?? (label ? generatedId : undefined);

  // WebKit can scroll a Tab target into view on the frame after focus. Let one
  // paint finish before mounting Radix's scroll-to-dismiss listener.
  React.useEffect(() => {
    if (!waitingForScroll) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setWaitingForScroll(false));
    });
    return () => cancelAnimationFrame(frame);
  }, [waitingForScroll]);

  return (
    <TooltipProvider delayDuration={200}>
      {contentId && (
        <span id={contentId} hidden>
          {text}
        </span>
      )}
      <Tooltip open={open && !suppressed} onOpenChange={next => setOpen(next && !suppressed)}>
        <TooltipTrigger
          asChild
          aria-description={(children || caption) && !suppressed ? text : undefined}
          onFocus={event => {
            if (!open && !suppressed && event.currentTarget.matches(':focus-visible')) {
              setWaitingForScroll(true);
            }
          }}
          onInput={children ? () => setOpen(false) : undefined}
          onKeyDown={event => {
            if (event.key === 'Escape' && waitingForScroll) setOpen(false);
            if (children && event.key !== 'Escape') setOpen(false);
          }}
        >
          {children ?? (
            <button
              type="button"
              data-help-trigger=""
              aria-label={label || (caption ? undefined : text)}
              {...(label && { 'aria-describedby': contentId })}
              onPointerDown={event => {
                // WebKit can focus (and open) the trigger between touch and click.
                openBeforeTap.current = event.pointerType === 'touch' ? open : undefined;
                if (event.pointerType === 'touch') event.preventDefault();
              }}
              onPointerCancel={() => {
                openBeforeTap.current = undefined;
              }}
              onClick={event => {
                event.preventDefault();
                // Tapping a label inside a clickable row must not open the record.
                event.stopPropagation();
                setOpen(!(openBeforeTap.current ?? open));
                openBeforeTap.current = undefined;
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
              }}
              className={cn(
                'min-h-6 min-w-6 cursor-help rounded-md transition-colors focus-visible:text-primary data-[state=instant-open]:text-primary',
                caption
                  ? 'text-left underline decoration-dotted decoration-text-muted/60 underline-offset-4 hover:decoration-text-secondary'
                  : 'inline-flex shrink-0 items-center justify-center align-middle text-text-secondary hover:bg-border/60 hover:text-text-primary',
                className
              )}
            >
              {caption ?? <Icon className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          )}
        </TooltipTrigger>
        {!waitingForScroll && (
          <TooltipContent
            side={side}
            collisionPadding={8}
            className={cn(
              'max-w-[min(20rem,calc(100vw-1rem))] whitespace-pre-line text-left text-xs font-normal normal-case leading-relaxed tracking-normal [overflow-wrap:anywhere]',
              // In landscape, use the extra width before resorting to scrolling.
              '[@media(max-height:30rem)]:max-w-[min(36rem,calc(100vw-1rem))] max-h-[var(--radix-tooltip-content-available-height)] overflow-y-auto'
            )}
            onClick={event => event.stopPropagation()}
          >
            {text}
          </TooltipContent>
        )}
      </Tooltip>
    </TooltipProvider>
  );
};

export default HelpTooltip;
