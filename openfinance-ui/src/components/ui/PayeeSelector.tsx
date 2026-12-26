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

import { useState, useMemo } from 'react';
import { TextCombobox } from '@/components/ui/TextCombobox';
import { useTranslation } from 'react-i18next';
import { PickerContent } from '@/components/ui/PickerContent';
import { QueryError } from '@/components/ui/QueryError';
import { Popover, PopoverTrigger } from '@/components/ui/Popover';
import { PayeeLabel } from '@/components/ui/PayeeLabel';
import { markSelectInteraction } from '@/utils/selectClickGuard';
import { createSearchMatcher, normalizeSearchText } from '@/utils/searchMatch';
import { useActivePayees, useFindOrCreatePayee } from '@/hooks/usePayees';
import { useComboboxNavigation } from '@/hooks/useComboboxNavigation';
import { Loader2, User, ChevronDown, Check } from 'lucide-react';
import type { Payee } from '@/types/payee';
import { cn } from '@/lib/utils';

interface PayeeSelectorProps {
  id?: string;
  ref?: React.Ref<HTMLButtonElement>;
  'aria-required'?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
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
  /** Bulk edits and import reviews must not create payees before confirmation. */
  deferCreation?: boolean;
}

function getCategoryName(
  category: string,
  t: (key: string, options: { defaultValue: string }) => string
): string {
  const key = CATEGORY_KEYS[category] ?? category;
  return t(`categories:names.${key}`, { defaultValue: category });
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
  ref,
  'aria-required': required,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  value,
  onValueChange,
  placeholder: suppliedPlaceholder,
  disabled = false,
  className,
  allowNone = true,
  noneLabel,
  allowNewPayee = true,
  deferCreation = false,
}: PayeeSelectorProps) {
  const { t } = useTranslation(['payees', 'categories', 'common']);
  const { data: payees, isLoading, isError, refetch, isFetching } = useActivePayees();
  const placeholder = suppliedPlaceholder ?? t('choosePayee');
  const [searchQuery, setSearchQuery] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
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
    if (!searchQuery.trim() || isCreating) return;
    setCreateError(null);
    if (deferCreation) {
      selectItem(searchQuery.trim());
      return;
    }
    setIsCreating(true);
    try {
      const newPayee = await findOrCreatePayee.mutateAsync(searchQuery.trim());
      onValueChange(newPayee.name);
      setIsOpen(false);
      setSearchQuery('');
    } catch {
      setCreateError(t('form.saveFailed'));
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

  const showUseNew = shouldShowUseNew(
    searchQuery,
    deferCreation ? (payees ?? []) : payees,
    allowNewPayee
  );
  const showNone = allowNone && !searchQuery.trim();
  const navigation = useComboboxNavigation({
    open: isOpen,
    onOpenChange: open => {
      setCreateError(null);
      setIsOpen(open);
      if (!open) {
        markSelectInteraction();
        setSearchQuery('');
      }
    },
    options: [
      ...(showNone ? ['__none__'] : []),
      ...sortedCategories.flatMap(category => groupedPayees[category].map(p => String(p.id))),
      ...(showUseNew && !isCreating ? ['__create__'] : []),
    ],
    firstMatch: sortedCategories.length
      ? String(groupedPayees[sortedCategories[0]][0].id)
      : undefined,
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
    'relative flex min-h-11 md:min-h-9 w-full cursor-default select-none items-center rounded-md py-1.5 pl-8 pr-2 text-sm outline-none hover:bg-surface-elevated focus:bg-surface-elevated data-highlighted:bg-primary/10 data-highlighted:ring-1 data-highlighted:ring-inset data-highlighted:ring-primary transition-colors duration-150';

  if (isLoading && !deferCreation) {
    return (
      <div className="flex h-10 w-full items-center justify-center rounded-lg border border-border bg-surface px-3 py-2">
        <Loader2 className="h-4 w-4 animate-spin text-text-muted" />
        <span className="ml-2 text-sm text-text-muted">{t('common:loading')}</span>
      </div>
    );
  }

  if ((isError || !payees) && !deferCreation) {
    return <QueryError message={t('payees:loadError')} onRetry={refetch} retrying={isFetching} />;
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
            ref={ref}
            aria-required={required}
            aria-label={ariaLabel}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            aria-expanded={isOpen}
            disabled={disabled}
            className={cn(
              'flex h-11 md:h-10 w-full min-w-0 items-center justify-between rounded-lg border border-border bg-background/60 px-3 py-2 text-sm text-text-primary shadow-slot aria-invalid:border-error',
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
                  <span className="truncate">{selectedPayee.name}</span>
                  {selectedPayee.category && (
                    <span className="text-text-muted text-xs">
                      ({getCategoryName(selectedPayee.category, t)})
                    </span>
                  )}
                </span>
              ) : value && deferCreation ? (
                value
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
      </div>
      <PickerContent
        navigation={navigation}
        search={searchQuery}
        onSearch={query => {
          setCreateError(null);
          setSearchQuery(query);
        }}
        searchLabel={t('payees:searchPayee')}
        listLabel={placeholder}
        feedback={
          isError ? (
            <QueryError message={t('payees:loadError')} onRetry={refetch} retrying={isFetching} />
          ) : (
            createError && (
              <p role="alert" className="p-2 text-sm text-error">
                {createError}
              </p>
            )
          )
        }
      >
        {/* "None" option */}
        {showNone && (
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
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-4 w-4 items-center justify-center shrink-0">
                    {renderLogo(payee.logo, 'sm')}
                  </span>
                  <span className="min-w-0 text-left text-sm [overflow-wrap:anywhere]">
                    {payee.name}
                  </span>
                </div>
              </button>
            ))}
          </div>
        ))}

        {/* Empty state */}
        {isLoading ? (
          <p className="p-2 text-sm text-text-secondary" role="status">
            {t('common:loading')}
          </p>
        ) : (
          !isError &&
          sortedCategories.length === 0 &&
          !showUseNew && (
            <div className="p-2 text-center text-sm text-text-muted">{t('payees:noMatch')}</div>
          )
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
            <div className="min-w-0 text-primary [overflow-wrap:anywhere]">
              {t('common:bulk.useName', { name: searchQuery.trim() })}
            </div>
          </button>
        )}
      </PickerContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// PayeeCombobox — free-text input with dropdown suggestions (no creation)
// Used when editing individual rows and rule conditions.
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
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}

export function PayeeCombobox({
  value,
  onValueChange,
  onInputChange,
  placeholder: suppliedPlaceholder,
  disabled = false,
  className,
  ariaLabel,
  ...validation
}: PayeeComboboxProps) {
  const { t } = useTranslation('payees');
  const placeholder = suppliedPlaceholder ?? t('typePayee');
  const { data: payees = [] } = useActivePayees();
  return (
    <TextCombobox
      {...validation}
      value={value}
      onValueChange={name => onValueChange(name)}
      onInputChange={onInputChange}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      disabled={disabled}
      className={className}
      options={payees}
      initialLimit={20}
      renderOption={payee => <PayeeLabel name={payee.name} logo={payee.logo} />}
    />
  );
}
