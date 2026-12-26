import { useRef, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PopoverContent } from '@/components/ui/Popover';
import { cn } from '@/lib/utils';
import type { useComboboxNavigation } from '@/hooks/useComboboxNavigation';

interface PickerContentProps {
  navigation: ReturnType<typeof useComboboxNavigation>;
  search: string;
  onSearch: (text: string) => void;
  searchLabel: string;
  listLabel: string;
  children: ReactNode;
  feedback?: ReactNode;
  footer?: ReactNode;
  multiple?: boolean;
  className?: string;
}

/** Mount the popup's focus scope before moving focus out of a parent dialog. */
export function PickerContent({
  navigation,
  search,
  onSearch,
  searchLabel,
  listLabel,
  children,
  feedback,
  footer,
  multiple,
  className,
}: PickerContentProps) {
  const { t } = useTranslation('common');
  const input = useRef<HTMLInputElement>(null);
  return (
    <PopoverContent
      collisionPadding={8}
      aria-label={listLabel}
      className={cn(
        'flex w-(--radix-popover-trigger-width) min-w-[min(16rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)] max-h-[min(25rem,var(--radix-popover-content-available-height))] flex-col p-0 shadow-plate-lift',
        className
      )}
      onOpenAutoFocus={event => {
        event.preventDefault();
        input.current?.focus({ preventScroll: true });
      }}
      onEscapeKeyDown={event => event.stopPropagation()}
    >
      <div className="shrink-0 border-b border-border p-2">
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-text-muted"
          />
          <input
            {...navigation.inputProps}
            ref={input}
            aria-label={searchLabel}
            placeholder={searchLabel}
            autoComplete="off"
            className="h-11 w-full rounded-md border border-border bg-background pl-8 pr-10 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary md:h-9"
            value={search}
            onChange={event => onSearch(event.target.value)}
          />
          {search && (
            <button
              type="button"
              className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-md text-text-secondary hover:text-text-primary md:w-9"
              aria-label={t('clearSearch')}
              onMouseDown={event => event.preventDefault()}
              onClick={() => {
                onSearch('');
                input.current?.focus();
              }}
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
      </div>
      {feedback}
      <div
        {...navigation.listProps}
        aria-label={listLabel}
        aria-multiselectable={multiple || undefined}
        className="min-h-0 max-h-72 overflow-y-auto overscroll-contain p-1"
        onWheel={event => event.stopPropagation()}
        onTouchMove={event => event.stopPropagation()}
      >
        {children}
      </div>
      {footer}
    </PopoverContent>
  );
}
