import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover';
import { BankLogo } from '@/components/bank/BankLogo';
import { useComboboxNavigation } from '@/hooks/useComboboxNavigation';
import { cn } from '@/lib/utils';
import { normalizeSearchText } from '@/utils/searchMatch';

interface Choice {
  id: string;
  name: string;
  subtitle?: string;
  institution?: string;
  logo?: string;
  icon?: ReactNode;
}

function ChoiceLabel({ choice, compact = false }: { choice: Choice; compact?: boolean }) {
  return (
    <>
      {choice.icon ?? (
        <BankLogo
          name={choice.institution ?? choice.name}
          logo={choice.logo}
          className="size-7 rounded-md"
        />
      )}
      <span className="min-w-0 flex-1 text-left">
        <span className={cn('block font-medium', compact ? 'truncate' : 'break-words')}>
          {choice.name}
        </span>
        {!compact && choice.subtitle && (
          <span className="block text-xs text-text-secondary break-words">{choice.subtitle}</span>
        )}
      </span>
    </>
  );
}

/** Search stays inside the popover and never submits the parent bank form. */
export function BankPicker({
  id,
  label,
  descriptionId,
  options,
  value,
  onChange,
  disabled,
  placeholder,
  searchLabel,
  initialSearch,
}: {
  id: string;
  label: string;
  descriptionId?: string;
  options: Choice[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder: string;
  searchLabel: string;
  initialSearch?: string;
}) {
  const { t } = useTranslation('bank');
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const query = normalizeSearchText(search);
  const matches = query
    ? options.filter(({ name, subtitle }) =>
        normalizeSearchText(name + ' ' + (subtitle ?? '')).includes(query)
      )
    : options;
  const selected = options.find(option => option.id === value);

  function toggle(next: boolean) {
    if (next === open) return;
    setOpen(next);
    const suggested =
      next &&
      !value &&
      initialSearch &&
      options.some(row =>
        normalizeSearchText(row.name).includes(normalizeSearchText(initialSearch))
      );
    setSearch(suggested ? initialSearch : '');
  }
  function select(next: string) {
    onChange(next);
    toggle(false);
  }
  const navigation = useComboboxNavigation({
    open,
    onOpenChange: toggle,
    options: matches.map(option => option.id),
    selectedValue: selected?.id,
    onSelect: select,
    searchQuery: search,
    disabled,
  });
  return (
    <Popover open={open} onOpenChange={navigation.onOpenChange} modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-label={label}
          aria-describedby={descriptionId}
          disabled={disabled}
          {...navigation.triggerProps}
          className="flex items-center min-h-11 w-full min-w-0 gap-2 rounded-lg border border-border-strong bg-app-bg shadow-slot px-3 py-1.5 text-sm text-left focus-visible:outline-2 focus-visible:outline-primary hover:border-primary disabled:opacity-60"
        >
          {selected ? (
            <ChoiceLabel choice={selected} compact />
          ) : (
            <span className="flex-1 text-text-secondary">{placeholder}</span>
          )}
          <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-text-secondary" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        collisionPadding={14}
        className="p-0 w-(--radix-popover-trigger-width) max-w-[calc(100vw-2rem)] min-w-60"
      >
        <label className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Search className="size-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <input
            {...navigation.inputProps}
            value={search}
            onChange={event => setSearch(event.target.value)}
            aria-label={searchLabel}
            placeholder={searchLabel}
            autoComplete="off"
            className="w-full min-w-0 bg-transparent outline-none text-sm placeholder:text-text-secondary"
          />
        </label>
        <div
          {...navigation.listProps}
          aria-label={label}
          className="max-h-[min(16rem,calc(var(--radix-popover-content-available-height)-3rem))] overflow-y-auto overscroll-contain p-1"
        >
          {matches.map(option => (
            <button
              type="button"
              key={option.id}
              {...navigation.getOptionProps(option.id)}
              className="flex items-center min-h-11 gap-2 px-2 py-2 text-sm w-full rounded-md data-highlighted:bg-surface-elevated aria-selected:text-primary"
              onClick={() => select(option.id)}
            >
              <ChoiceLabel choice={option} />
              {option.id === value && <Check className="size-4 shrink-0" aria-hidden="true" />}
            </button>
          ))}
          {!matches.length && (
            <p role="status" className="text-sm text-text-secondary p-3">
              {t('noMatch')}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
