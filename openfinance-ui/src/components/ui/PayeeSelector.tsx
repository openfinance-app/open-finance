/**
 * PayeeSelector component
 *
 * A dropdown component for selecting payees with search functionality.
 * Supports grouping by category and allows custom payee entry.
 *
 * Uses Popover (not Radix Select) so that async inline-create can set the
 * value reliably — Radix Select requires values to match a rendered SelectItem
 * and does not support async operations during selection.
 */

import { useState, useMemo, useEffect } from 'react';
import { DROPDOWN_CLOSE_DELAY_MS } from '@/constants/timing';
import { useTranslation } from 'react-i18next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover';
import { PayeeLabel } from '@/components/ui/PayeeLabel';
import { markSelectInteraction } from '@/utils/selectClickGuard';
import { createSearchMatcher, normalizeSearchText } from '@/utils/searchMatch';
import { useActivePayees, useFindOrCreatePayee } from '@/hooks/usePayees';
import { useComboboxNavigation } from '@/hooks/useComboboxNavigation';
import { Loader2, Search, User, ChevronDown, Check } from 'lucide-react';
import type { Payee } from '@/types/payee';
import { cn } from '@/lib/utils';

interface PayeeSelectorProps {
  id?: string;
  'aria-label'?: string;
  value?: string;
  onValueChange: (value: string | undefined) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /**
   * Show "None" option at the top
   */
  allowNone?: boolean;
  noneLabel?: string;
  /**
   * Enable free-text entry for new payees
   */
  allowNewPayee?: boolean;
}

function getCategoryName(category: string, t: (key: string) => string): string {
  const key = CATEGORY_KEYS[category];
  if (key) {
    return t(`categories:names.${key}`);
  }
  // For categories not in our map, try a direct lookup
  return t(`categories:names.${category}`) || category;
}

const CATEGORY_KEYS: Record<string, string> = {
  shopping: 'shopping',
  entertainment: 'entertainment',
  utilities: 'utilities',
  groceries: 'groceries',
  transport: 'transportation',
  restaurants: 'restaurants',
  health: 'healthcare',
  financial: 'business',
  insurance: 'insurance',
  education: 'education',
};

function shouldShowUseNew(
  query: string,
  payees: Payee[] | undefined,
  allowNewPayee: boolean
): boolean {
  if (!allowNewPayee) return false;
  if (!payees) return false;
  const normalized = normalizeSearchText(query);
  return !!normalized && !payees.some(p => normalizeSearchText(p.name) === normalized);
}

export function PayeeSelector({
  id,
  'aria-label': ariaLabel,
  value,
  onValueChange,
  placeholder = 'Select payee',
  disabled = false,
  className,
  allowNone = true,
  noneLabel,
  allowNewPayee = true,
}: PayeeSelectorProps) {
  const { t } = useTranslation(['payees', 'categories', 'common']);
  const { data: payees, isLoading, isError } = useActivePayees();
  const [searchQuery, setSearchQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  const findOrCreatePayee = useFindOrCreatePayee();

  // Filter and group payees by category
  const groupedPayees = useMemo(() => {
    if (!payees) return {};

    const matches = createSearchMatcher(searchQuery);
    const filtered = payees.filter(p => matches(p.name));

    // Group by category
    const groups: Record<string, Payee[]> = {};
    filtered.forEach(payee => {
      const category = payee.category || 'other';
      if (!groups[category]) {
        groups[category] = [];
      }
      groups[category].push(payee);
    });

    // Sort each group by name
    Object.keys(groups).forEach(category => {
      groups[category].sort((a, b) => a.name.localeCompare(b.name));
    });

    return groups;
  }, [payees, searchQuery]);

  // Get sorted categories
  const sortedCategories = useMemo(() => {
    return Object.keys(groupedPayees).sort((a, b) => {
      const nameA = getCategoryName(a, t);
      const nameB = getCategoryName(b, t);
      return nameA.localeCompare(nameB);
    });
  }, [groupedPayees, t]);

  const selectedPayee = value ? payees?.find(p => p.name === value) : undefined;

  const selectItem = (val: string | undefined) => {
    onValueChange(val);
    setIsOpen(false);
    setSearchQuery('');
    markSelectInteraction();
  };

  const handleUseNew = async () => {
    if (!searchQuery.trim()) return;
    setIsCreating(true);
    try {
      const newPayee = await findOrCreatePayee.mutateAsync(searchQuery.trim());
      onValueChange(newPayee.name);
      setIsOpen(false);
      setSearchQuery('');
    } catch (error) {
      console.error('Failed to create payee:', error);
    } finally {
      setIsCreating(false);
    }
  };

  const renderLogo = (logo?: string, size: 'sm' | 'md' = 'md') => {
    const sizeClasses = size === 'sm' ? 'h-5 w-5' : 'h-6 w-6';
    if (logo) {
      return (
        <img src={logo} alt="" className={cn('rounded object-contain bg-white', sizeClasses)} />
      );
    }
    return (
      <div className={cn('flex items-center justify-center rounded bg-primary/10', sizeClasses)}>
        <User className="h-3 w-3 text-primary" />
      </div>
    );
  };

  const showUseNew = shouldShowUseNew(searchQuery, payees, allowNewPayee);
  const navigation = useComboboxNavigation({
    open: isOpen,
    onOpenChange: open => {
      setIsOpen(open);
      if (!open) {
        markSelectInteraction();
        setSearchQuery('');
      }
    },
    options: [
      ...(allowNone ? ['__none__'] : []),
      ...sortedCategories.flatMap(category => groupedPayees[category].map(p => String(p.id))),
      ...(showUseNew && !isCreating ? ['__create__'] : []),
    ],
    selectedValue: selectedPayee
      ? String(selectedPayee.id)
      : value === undefined
        ? '__none__'
        : undefined,
    onSelect: id => {
      if (id === '__create__') void handleUseNew();
      else selectItem(id === '__none__' ? undefined : payees?.find(p => String(p.id) === id)?.name);
    },
    searchQuery,
    disabled: disabled || isCreating,
  });

  const itemClass =
    'relative flex w-full cursor-default select-none items-center rounded-md py-1.5 pl-8 pr-2 text-sm outline-none hover:bg-surface-elevated focus:bg-surface-elevated data-highlighted:bg-primary/10 data-highlighted:ring-1 data-highlighted:ring-inset data-highlighted:ring-primary transition-colors duration-150';

  if (isLoading) {
    return (
      <div className="flex h-10 w-full items-center justify-center rounded-lg border border-border bg-surface px-3 py-2">
        <Loader2 className="h-4 w-4 animate-spin text-text-muted" />
        <span className="ml-2 text-sm text-text-muted">Loading payees...</span>
      </div>
    );
  }

  if (isError || !payees) {
    return (
      <div className="flex h-10 w-full items-center justify-center rounded-lg border border-error bg-surface px-3 py-2">
        <span className="text-sm text-error">Failed to load payees</span>
      </div>
    );
  }

  return (
    <Popover open={isOpen} onOpenChange={navigation.onOpenChange}>
      <div className="relative">
        <PopoverTrigger asChild>
          <button
            {...navigation.triggerProps}
            type="button"
            role="combobox"
            id={id}
            aria-label={ariaLabel}
            aria-expanded={isOpen}
            disabled={disabled}
            className={cn(
              'flex h-10 w-full items-center justify-between rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary',
              'placeholder:text-text-muted',
              'focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background',
              'disabled:cursor-not-allowed disabled:opacity-50',
              'transition-all duration-150',
              className
            )}
          >
            <span className="flex-1 truncate text-left">
              {value && selectedPayee ? (
                <span className="flex items-center gap-2">
                  {renderLogo(selectedPayee.logo, 'sm')}
                  <span>{selectedPayee.name}</span>
                  {selectedPayee.category && (
                    <span className="text-text-muted text-xs">
                      ({getCategoryName(selectedPayee.category, t)})
                    </span>
                  )}
                </span>
              ) : value === undefined && allowNone ? (
                <span className="text-text-muted">{noneLabel ?? t('common:none')}</span>
              ) : (
                <span className="text-text-muted">{placeholder}</span>
              )}
            </span>
            <ChevronDown className="h-4 w-4 opacity-50 shrink-0" />
          </button>
        </PopoverTrigger>
        {/* Pointer-blocking overlay while creating */}
        {isCreating && <div className="absolute inset-0 z-10 cursor-wait" aria-hidden="true" />}
        {/* sr-only test trigger */}
        {allowNewPayee && (
          <button
            type="button"
            data-testid="use-new-trigger"
            className="sr-only"
            tabIndex={-1}
            onClick={() => handleUseNew()}
            aria-hidden="true"
          />
        )}
      </div>
      <PopoverContent
        className="p-0 flex flex-col w-(--radix-popover-trigger-width)"
        onOpenAutoFocus={e => e.preventDefault()}
        onEscapeKeyDown={e => e.stopPropagation()}
      >
        {/* Search header */}
        <div className="shrink-0 border-b border-border bg-surface p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
            <input
              {...navigation.inputProps}
              aria-label={t('payees:searchPayee')}
              type="text"
              value={searchQuery}
              onChange={event => setSearchQuery(event.target.value)}
              placeholder={t('payees:searchPayee')}
              className="h-9 w-full rounded-md border border-border bg-background pl-8 pr-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary"
              autoFocus
            />
          </div>
        </div>

        {/* Scrollable list */}
        {/* Stop wheel/touch bubbling so the Radix Dialog's react-remove-scroll
            lock doesn't cancel scrolling inside this portaled popover. */}
        <div
          {...navigation.listProps}
          aria-label={placeholder}
          className="max-h-72 overflow-y-auto p-1"
          onWheel={e => e.stopPropagation()}
          onTouchMove={e => e.stopPropagation()}
        >
          {/* "None" option */}
          {allowNone && (
            <button
              {...navigation.getOptionProps('__none__')}
              type="button"
              className={itemClass}
              onClick={() => selectItem(undefined)}
            >
              {value === undefined && (
                <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
                  <Check className="h-4 w-4 text-primary" />
                </span>
              )}
              <div className="flex items-center gap-2">
                <span className="flex h-4 w-4 items-center justify-center shrink-0">
                  <User className="h-4 w-4 text-text-muted" />
                </span>
                <span className="text-text-muted">{noneLabel ?? t('common:none')}</span>
              </div>
            </button>
          )}

          {/* Grouped payees */}
          {sortedCategories.map(category => (
            <div key={category} className="mt-2">
              {/* Category header */}
              <div className="px-2 py-1 text-xs font-semibold text-text-muted">
                {getCategoryName(category, t)}
              </div>

              {/* Payees in this category */}
              {groupedPayees[category].map(payee => (
                <button
                  {...navigation.getOptionProps(String(payee.id))}
                  key={payee.id}
                  type="button"
                  className={itemClass}
                  onClick={() => selectItem(payee.name)}
                >
                  {value === payee.name && (
                    <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
                      <Check className="h-4 w-4 text-primary" />
                    </span>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="flex h-4 w-4 items-center justify-center shrink-0">
                      {renderLogo(payee.logo, 'sm')}
                    </span>
                    <span className="text-sm">{payee.name}</span>
                  </div>
                </button>
              ))}
            </div>
          ))}

          {/* Empty state */}
          {sortedCategories.length === 0 && !showUseNew && (
            <div className="p-2 text-center text-sm text-text-muted">{t('payees:noMatch')}</div>
          )}

          {/* Inline "use new" item */}
          {showUseNew && (
            <button
              {...navigation.getOptionProps('__create__')}
              disabled={isCreating}
              type="button"
              className={cn(itemClass, 'cursor-pointer border-t border-border mt-1 pt-1')}
              onClick={() => handleUseNew()}
            >
              <div className="flex items-center gap-2 text-primary">
                <span>✨</span>
                <span>
                  {t('payees:useNew')} &ldquo;{searchQuery.trim()}&rdquo;
                </span>
              </div>
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// PayeeCombobox — free-text input with dropdown suggestions (no creation)
// Used in import review for inline and bulk payee editing.
// ---------------------------------------------------------------------------

export interface PayeeComboboxProps {
  value: string;
  onValueChange: (value: string) => void;
  /** Opt in to live validation without committing each keystroke to a review table. */
  onInputChange?: (text: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Accessible name for the underlying input (not needed when a visible label is present) */
  ariaLabel?: string;
}

export function PayeeCombobox({
  value,
  onValueChange,
  onInputChange,
  placeholder = 'Type payee...',
  disabled = false,
  className,
  ariaLabel,
}: PayeeComboboxProps) {
  const { data: payees = [] } = useActivePayees();
  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState(value);

  // Sync when value changes externally
  useEffect(() => {
    setInputValue(value);
  }, [value]);

  const filtered = useMemo(() => {
    if (!inputValue.trim()) return payees.slice(0, 20);
    const matches = createSearchMatcher(inputValue);
    return payees.filter(p => matches(p.name));
  }, [payees, inputValue]);

  const selectPayee = (id: string): void => {
    const payee = filtered.find(p => String(p.id) === id);
    if (!payee) return;
    onValueChange(payee.name);
    setInputValue(payee.name);
    setIsOpen(false);
  };
  const navigation = useComboboxNavigation({
    open: isOpen && filtered.length > 0,
    onOpenChange: setIsOpen,
    options: filtered.map(payee => String(payee.id)),
    onSelect: selectPayee,
    searchQuery: inputValue,
    disabled,
  });

  return (
    <div className="relative">
      <input
        {...navigation.inputProps}
        type="text"
        value={inputValue}
        aria-label={ariaLabel ?? placeholder}
        onChange={e => {
          setInputValue(e.target.value);
          onInputChange?.(e.target.value);
          setIsOpen(true);
        }}
        onBlur={() => {
          // Commit to parent on blur
          setTimeout(() => setIsOpen(false), DROPDOWN_CLOSE_DELAY_MS);
          onValueChange(inputValue);
        }}
        onFocus={() => navigation.onOpenChange(true)}
        placeholder={placeholder}
        disabled={disabled}
        className={cn(
          'w-full px-2 py-1 bg-surface border border-border rounded text-sm focus:outline-none focus:ring-1 focus:ring-primary placeholder:text-text-tertiary',
          className
        )}
      />
      {isOpen && filtered.length > 0 && (
        <div
          {...navigation.listProps}
          aria-label={ariaLabel ?? placeholder}
          className="absolute top-full left-0 right-0 z-50 max-h-48 overflow-auto bg-surface border border-border rounded-b shadow-lg"
        >
          {filtered.map(payee => (
            <button
              {...navigation.getOptionProps(String(payee.id))}
              key={payee.id}
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                selectPayee(String(payee.id));
              }}
              className="w-full text-left px-3 py-1.5 text-sm hover:bg-surface-elevated data-highlighted:bg-primary/10 data-highlighted:ring-1 data-highlighted:ring-inset data-highlighted:ring-primary text-text-primary"
            >
              <PayeeLabel name={payee.name} logo={payee.logo} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
