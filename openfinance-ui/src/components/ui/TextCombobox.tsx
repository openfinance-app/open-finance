import { useMemo, useState, type ReactNode } from 'react';
import { SuggestionOption, SuggestionPopover } from '@/components/ui/SuggestionPopover';
import { useComboboxNavigation } from '@/hooks/useComboboxNavigation';
import { cn } from '@/lib/utils';
import { createSearchMatcher } from '@/utils/searchMatch';

interface TextOption {
  id: number;
  name: string;
  searchPaths?: string[];
}

interface TextComboboxProps<T extends TextOption> {
  value: string;
  onValueChange: (value: string, id?: number) => void;
  onInputChange?: (text: string) => void;
  placeholder: string;
  ariaLabel?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  disabled?: boolean;
  className?: string;
  options: T[];
  initialLimit: number;
  renderOption: (item: T, filtering: boolean) => ReactNode;
}

/** Review fields can hold a name that doesn't exist yet. Only an explicit choice carries an ID. */
export function TextCombobox<T extends TextOption>({
  value,
  onValueChange,
  onInputChange,
  placeholder,
  ariaLabel = placeholder,
  disabled,
  className,
  options,
  initialLimit,
  renderOption,
  ...validation
}: TextComboboxProps<T>) {
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState<{ source: string; text: string; selectedId?: number }>();
  const inputValue = draft && draft.source === value ? draft.text : value;

  const filtered = useMemo(() => {
    if (!inputValue.trim()) return options.slice(0, initialLimit);
    const matches = createSearchMatcher(inputValue);
    return options.filter(item => matches(item.name, ...(item.searchPaths ?? [])));
  }, [options, initialLimit, inputValue]);

  const choose = (id: string): void => {
    const item = filtered.find(option => String(option.id) === id);
    if (!item) return;
    onValueChange(item.name, item.id);
    setDraft({ source: value, text: item.name, selectedId: item.id });
    setIsOpen(false);
  };

  const navigation = useComboboxNavigation({
    open: isOpen && !disabled && filtered.length > 0,
    onOpenChange: setIsOpen,
    options: filtered.map(option => String(option.id)),
    onSelect: choose,
    searchQuery: inputValue,
    disabled,
  });

  return (
    <SuggestionPopover
      navigation={navigation}
      label={ariaLabel}
      anchor={
        <input
          {...navigation.inputProps}
          {...validation}
          aria-label={ariaLabel}
          autoComplete="off"
          value={inputValue}
          onChange={event => {
            setDraft({ source: value, text: event.target.value });
            onInputChange?.(event.target.value);
            setIsOpen(true);
          }}
          onBlur={() => {
            navigation.onOpenChange(false);
            if (inputValue !== value && draft?.selectedId == null) onValueChange(inputValue);
            setDraft(undefined);
          }}
          onFocus={() => navigation.onOpenChange(true)}
          onClick={() => setIsOpen(true)}
          placeholder={placeholder}
          disabled={disabled}
          className={cn(
            'w-full px-2 py-1 bg-surface border border-border rounded text-sm focus:outline-none focus:ring-1 focus:ring-primary placeholder:text-text-tertiary',
            className
          )}
        />
      }
    >
      {navigation.open &&
        filtered.map(item => (
          <SuggestionOption
            {...navigation.getOptionProps(String(item.id))}
            key={item.id}
            onClick={() => choose(String(item.id))}
          >
            {renderOption(item, !!inputValue.trim())}
          </SuggestionOption>
        ))}
    </SuggestionPopover>
  );
}
