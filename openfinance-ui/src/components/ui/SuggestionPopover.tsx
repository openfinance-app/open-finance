import { useEffect, useRef, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/Popover';
import type { useComboboxNavigation } from '@/hooks/useComboboxNavigation';

interface SuggestionPopoverProps {
  anchor: ReactElement;
  label: string;
  navigation: ReturnType<typeof useComboboxNavigation>;
  children: ReactNode;
}

export function SuggestionOption(props: ComponentProps<'button'>) {
  return (
    <button
      {...props}
      type="button"
      className="flex min-h-11 w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-text-primary [overflow-wrap:anywhere] hover:bg-surface-elevated data-highlighted:bg-primary/10 data-highlighted:ring-1 data-highlighted:ring-inset data-highlighted:ring-primary md:min-h-9"
    />
  );
}

/** Keep the text cursor in the field while the list floats outside scrolling tables and dialogs. */
export function SuggestionPopover({ anchor, label, navigation, children }: SuggestionPopoverProps) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const { open, onOpenChange } = navigation;
  // The field can leave a nested scroll area while still inside the viewport.
  useEffect(() => {
    const field = anchorRef.current;
    if (!open || !field || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) onOpenChange(false);
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [open, onOpenChange]);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild ref={anchorRef}>
        {anchor}
      </PopoverAnchor>
      <PopoverContent
        {...navigation.listProps}
        aria-label={label}
        collisionPadding={8}
        onOpenAutoFocus={event => {
          event.preventDefault();
          // A focused input may only be partly visible inside the dialog's scroll area.
          anchorRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        }}
        onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={event => {
          if (anchorRef.current?.contains(event.target as Node)) event.preventDefault();
        }}
        onEscapeKeyDown={event => event.stopPropagation()}
        onMouseDown={event => event.preventDefault()}
        onWheel={event => event.stopPropagation()}
        onTouchMove={event => event.stopPropagation()}
        className="w-(--radix-popover-trigger-width) max-w-[calc(100vw-1rem)] max-h-[min(15rem,var(--radix-popover-content-available-height))] overflow-y-auto overscroll-contain border-border-strong p-1 shadow-plate-lift"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
