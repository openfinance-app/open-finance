import { Fragment, useState, type ComponentProps, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PickerContent } from '@/components/ui/PickerContent';
import { Popover, PopoverTrigger } from '@/components/ui/Popover';
import { useComboboxNavigation } from '@/hooks/useComboboxNavigation';
import { cn } from '@/lib/utils';
import { createSearchMatcher } from '@/utils/searchMatch';
import { markSelectInteraction } from '@/utils/selectClickGuard';

export interface SearchOption {
  /** The empty string is reserved for an explicit empty or default choice. */
  value: string;
  label: string;
  keywords?: (string | null | undefined)[];
  group?: string;
  disabled?: boolean;
  content?: ReactNode;
  selectedLabel?: ReactNode;
}

export interface SearchableSelectProps extends Pick<
  ComponentProps<'button'>,
  | 'id'
  | 'ref'
  | 'autoFocus'
  | 'disabled'
  | 'className'
  | 'aria-label'
  | 'aria-labelledby'
  | 'aria-describedby'
  | 'aria-invalid'
  | 'aria-required'
  | 'title'
  | 'onBlur'
> {
  options: readonly SearchOption[];
  value?: string;
  /** Keep the menu open and toggle one option at a time for multiple selections. */
  selectedValues?: readonly string[];
  onValueChange: (value: string) => void;
  placeholder?: string;
  placeholderContent?: ReactNode;
  searchPlaceholder?: string;
  emptyText?: string;
  showDefaultOnNoMatch?: boolean;
  noMatchText?: string;
  contentClassName?: string;
}

/** Search only the caller's eligible records. Values always come from the supplied options. */
export function SearchableSelect({
  value,
  selectedValues,
  options,
  onValueChange,
  placeholder,
  placeholderContent,
  searchPlaceholder,
  emptyText,
  noMatchText,
  showDefaultOnNoMatch,
  className,
  contentClassName,
  disabled,
  ...props
}: SearchableSelectProps) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const label = placeholder ?? t('selectItem');
  const selected = options.find(option => option.value === value);
  const matches = createSearchMatcher(search);
  const filtered = !search.trim()
    ? options
    : options.filter(
        option =>
          option.value !== '' && matches(option.label, option.group, ...(option.keywords ?? []))
      );
  const visible =
    showDefaultOnNoMatch && !filtered.length
      ? options.filter(option => option.value === '')
      : filtered;
  const selectable = visible.filter(option => !option.disabled).map(option => option.value);
  const setExpanded = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setSearch('');
      markSelectInteraction();
    }
  };
  const select = (next: string) => {
    if (disabled || !selectable.includes(next)) return;
    onValueChange(next);
    if (!selectedValues) setExpanded(false);
  };
  const navigation = useComboboxNavigation({
    open,
    onOpenChange: setExpanded,
    options: selectable,
    selectedValue: value,
    onSelect: select,
    firstMatch: selectable[0] || undefined,
    searchQuery: search,
    disabled,
  });
  return (
    <Popover open={open} onOpenChange={navigation.onOpenChange}>
      <PopoverTrigger asChild>
        <button
          {...props}
          {...navigation.triggerProps}
          type="button"
          role="combobox"
          disabled={disabled}
          className={cn(
            'flex h-11 min-w-0 w-full items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-left text-sm text-text-primary shadow-slot md:h-10',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-error',
            className
          )}
        >
          <span className={cn('min-w-0 truncate', !selected && 'text-text-secondary')}>
            {selected?.selectedLabel ?? selected?.label ?? placeholderContent ?? label}
          </span>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-text-secondary" />
        </button>
      </PopoverTrigger>
      <PickerContent
        navigation={navigation}
        search={search}
        onSearch={setSearch}
        searchLabel={searchPlaceholder ?? t('search')}
        listLabel={props['aria-label'] ?? label}
        multiple={!!selectedValues}
        className={contentClassName}
      >
        {open &&
          visible.map((option, index) => {
            const checked = selectedValues
              ? selectedValues.includes(option.value)
              : value === option.value;
            return (
              <Fragment key={option.value}>
                {option.group && option.group !== visible[index - 1]?.group && (
                  <div className="px-2 pt-2 pb-1 text-xs font-medium text-text-secondary [overflow-wrap:anywhere]">
                    {option.group}
                  </div>
                )}
                <button
                  {...navigation.getOptionProps(option.value)}
                  type="button"
                  disabled={option.disabled}
                  aria-selected={checked}
                  onClick={() => select(option.value)}
                  className="relative flex min-h-11 w-full items-center rounded-md py-1.5 pr-2 pl-8 text-left text-sm text-text-primary [overflow-wrap:anywhere] hover:bg-surface-elevated disabled:opacity-60 data-highlighted:bg-primary/10 data-highlighted:ring-1 data-highlighted:ring-inset data-highlighted:ring-primary md:min-h-9"
                >
                  {checked && <Check className="absolute left-2 size-4 text-primary" aria-hidden />}
                  {option.content ?? option.label}
                </button>
              </Fragment>
            );
          })}
        {!visible.some(option => option.value !== '') && (
          <p
            role="status"
            className="p-3 text-center text-sm text-text-secondary [overflow-wrap:anywhere]"
          >
            {search.trim()
              ? (noMatchText ?? t('noMatch', { query: search.trim() }))
              : (emptyText ?? t('noChoices'))}
          </p>
        )}
      </PickerContent>
    </Popover>
  );
}
