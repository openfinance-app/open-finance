import { Button } from '@/components/ui/Button';
import { useState, useId, useMemo } from 'react';
import { SuggestionOption, SuggestionPopover } from '@/components/ui/SuggestionPopover';
import { useInputValidation } from '@/hooks/useInputValidation';
import { useComboboxNavigation } from '@/hooks/useComboboxNavigation';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import { createSearchMatcher } from '@/utils/searchMatch';
import { hasOverlongTag, parseTags } from '@/utils/transaction-tags';

interface TagInputProps {
  id?: string;
  value: string[];
  /** Includes unfinished input, so Save never depends on focus or blur ordering. */
  onChange: (tags: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
  maxTags?: number;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}

export function TagInput({
  id,
  value: tags = [],
  onChange,
  suggestions = [],
  placeholder,
  maxTags = 10,
  disabled = false,
  className,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
}: TagInputProps) {
  const { t } = useTranslation('transactions');
  const hint = placeholder ?? t('tagInput.placeholder');
  // The parent owns the complete value. Only the unfinished suffix is rendered as editable text.
  const [draft, setDraft] = useState({ text: '', pending: [] as string[] });
  const inputValue = draft.text;
  const value = useMemo(
    () => tags.filter(tag => !draft.pending.includes(tag)),
    [tags, draft.pending]
  );
  const [showSuggestions, setShowSuggestions] = useState(false);
  const errorId = useId();
  const draftError = (names: string[]) => {
    if (hasOverlongTag(names)) return t('tagInput.tooLong');
    if (names.length > maxTags) return t('tagInput.limit', { count: maxTags });
    if (names.join(',').length > 500) return t('tagInput.totalLength');
    return '';
  };
  const error = draft.pending.length ? draftError(tags) : '';
  const showInput = !disabled && (value.length < maxTags || !!inputValue);
  const { ref: inputRef } = useInputValidation(error, !!inputValue, showInput);

  // Filter suggestions based on input value and exclude already added tags
  const filteredSuggestions = useMemo(() => {
    const matches = createSearchMatcher(inputValue);
    const results: string[] = [];
    for (const tag of suggestions) {
      if (matches(tag) && !value.includes(tag)) results.push(tag);
      if (results.length === 5) break;
    }
    return results;
  }, [inputValue, suggestions, value]);

  const changeDraft = (text: string, selected = value): void => {
    const pending = [...new Set(parseTags(text))].filter(name => !selected.includes(name));
    setDraft({ text, pending });
    onChange([...selected, ...pending]);
    setShowSuggestions(!!text.trim());
  };

  const addTag = (tag: string): void => {
    const updated = [...new Set([...value, ...parseTags(tag)])];
    if (draftError(updated)) {
      changeDraft(tag);
      return;
    }
    changeDraft('', updated);
    inputRef.current?.focus();
  };

  const removeTag = (indexToRemove: number) => {
    changeDraft(
      inputValue,
      value.filter((_, index) => index !== indexToRemove)
    );
  };

  const navigation = useComboboxNavigation({
    open: showSuggestions && !disabled && value.length < maxTags && filteredSuggestions.length > 0,
    onOpenChange: setShowSuggestions,
    options: filteredSuggestions,
    onSelect: addTag,
    searchQuery: inputValue,
    disabled,
  });

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    // Typing a substring must never silently select an unrelated suggestion.
    if (e.key === ',' || (e.key === 'Enter' && !navigation.inputProps['aria-activedescendant'])) {
      e.preventDefault();
      if (inputValue.trim()) addTag(inputValue);
      return;
    }
    navigation.inputProps.onKeyDown?.(e);
    if (e.defaultPrevented) return;

    // Backspace: Remove last tag if input is empty
    if (e.key === 'Backspace' && !inputValue && value.length > 0) {
      removeTag(value.length - 1);
      return;
    }
  };

  return (
    <div className="w-full">
      <SuggestionPopover
        navigation={navigation}
        label={ariaLabel ?? hint}
        anchor={
          <div
            className={cn(
              'flex min-h-[42px] flex-wrap gap-2 rounded-lg border border-border p-2',
              'focus-within:border-primary focus-within:ring-2 focus-within:ring-primary',
              disabled ? 'bg-surface-elevated cursor-not-allowed' : 'bg-background',
              className
            )}
            onClick={() => inputRef.current?.focus()}
          >
            {/* Tag Chips */}
            {value.map((tag, index) => (
              <Badge
                key={index}
                variant="default"
                className="flex max-w-full items-center gap-1 px-2 py-1 text-xs"
              >
                <span className="min-w-0 break-all whitespace-normal">{tag}</span>
                {!disabled && (
                  <Button
                    variant="ghost"
                    size="inline-icon"
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      removeTag(index);
                    }}
                    className="hover:text-error"
                    aria-label={t('tagInput.remove', { tag })}
                  >
                    <X className="h-3 w-3" />
                  </Button>
                )}
              </Badge>
            ))}

            {/* Input Field */}
            {showInput && (
              <input
                {...navigation.inputProps}
                ref={inputRef}
                id={id}
                autoComplete="off"
                aria-describedby={error && !invalid ? errorId : describedBy}
                aria-label={ariaLabel ?? hint}
                type="text"
                value={inputValue}
                aria-invalid={!!error || invalid}
                onChange={event => {
                  changeDraft(event.target.value);
                }}
                onKeyDown={handleInputKeyDown}
                onBlur={() => navigation.onOpenChange(false)}
                onFocus={() => setShowSuggestions(!!inputValue.trim())}
                onClick={() => setShowSuggestions(!!inputValue.trim())}
                placeholder={value.length === 0 ? hint : ''}
                className="flex-1 min-w-[120px] bg-transparent border-none outline-none text-sm placeholder:text-muted-foreground"
                disabled={disabled}
              />
            )}
          </div>
        }
      >
        {filteredSuggestions.map(tag => (
          <SuggestionOption
            {...navigation.getOptionProps(tag)}
            onMouseMove={undefined}
            key={tag}
            onClick={() => addTag(tag)}
          >
            {tag}
          </SuggestionOption>
        ))}
      </SuggestionPopover>
      {error && !invalid && (
        <p role="alert" id={errorId} className="mt-1 text-xs text-error">
          {error}
        </p>
      )}

      {/* Max Tags Warning */}
      {!error && value.length >= maxTags && (
        <p className="mt-1 text-xs text-warning">{t('tagInput.limit', { count: maxTags })}</p>
      )}
    </div>
  );
}
