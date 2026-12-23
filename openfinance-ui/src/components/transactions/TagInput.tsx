/**
 * TagInput Component
 * Task 12.3.4: Create TagInput component with autocomplete and tag chips display
 *
 * Component for entering and managing transaction tags with autocomplete functionality
 */
import { Button } from '@/components/ui/Button';
import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import { createSearchMatcher } from '@/utils/searchMatch';

interface TagInputProps {
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
  maxTags?: number;
  /** Keep spaces in tag names and commit pending text when leaving the field. */
  commitOnBlur?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

/**
 * TagInput - Component for entering tags with autocomplete
 *
 * Features:
 * - Add tags by typing and pressing Enter, comma, or space
 * - Remove tags by clicking the X button
 * - Autocomplete suggestions from popular tags
 * - Tag chips display with visual styling
 * - Maximum tag limit enforcement
 * - Duplicate tag prevention
 *
 * @param value - Array of current tags
 * @param onChange - Callback when tags change
 * @param suggestions - Optional array of suggested tags for autocomplete
 * @param placeholder - Placeholder text for input
 * @param maxTags - Maximum number of tags allowed (default: 10)
 * @param disabled - Whether the input is disabled
 */
export function TagInput({
  value = [],
  onChange,
  suggestions = [],
  placeholder = 'Add tags (press Enter, comma, or space)',
  commitOnBlur = false,
  maxTags = commitOnBlur ? Infinity : 10,
  disabled = false,
  className,
  'aria-label': ariaLabel,
}: TagInputProps) {
  const { t } = useTranslation('transactions');
  const [inputValue, setInputValue] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const tooLong = commitOnBlur && inputValue.split(',').some(tag => tag.trim().length > 50);
  const [selectedSuggestionIndex, setSelectedSuggestionIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);

  // Filter suggestions based on input value and exclude already added tags
  const matches = createSearchMatcher(inputValue);
  const filteredSuggestions = suggestions
    .filter(tag => matches(tag) && !value.includes(tag))
    .slice(0, 5); // Show max 5 suggestions

  // Reset selected suggestion when filtered suggestions change
  useEffect(() => {
    setSelectedSuggestionIndex(0);
  }, [inputValue]);

  // Handle click outside to close suggestions
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        suggestionsRef.current &&
        !suggestionsRef.current.contains(event.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(event.target as Node)
      ) {
        setShowSuggestions(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const addTag = (tag: string, refocus = true) => {
    const names = (commitOnBlur ? tag.split(',') : [tag]).map(name => name.trim()).filter(Boolean);
    if (!names.length || names.some(name => name.length > 50)) return;
    const updated = [...new Set([...value, ...names])];
    if (updated.length > maxTags) return;
    if (updated.length !== value.length) onChange(updated);
    inputRef.current?.setCustomValidity('');
    setInputValue('');
    setShowSuggestions(false);
    if (refocus) inputRef.current?.focus();
  };

  const removeTag = (indexToRemove: number) => {
    onChange(value.filter((_, index) => index !== indexToRemove));
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setInputValue(newValue);
    setShowSuggestions(newValue.trim().length > 0);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter: Add tag or select suggestion
    if (e.key === 'Enter') {
      e.preventDefault();
      if (showSuggestions && filteredSuggestions.length > 0) {
        addTag(filteredSuggestions[selectedSuggestionIndex]);
      } else if (inputValue.trim()) {
        addTag(inputValue);
      }
      return;
    }

    // Comma or Space: Add tag (delimiter)
    if (e.key === ',' || (!commitOnBlur && e.key === ' ')) {
      e.preventDefault();
      if (inputValue.trim()) {
        addTag(inputValue);
      }
      return;
    }

    // Backspace: Remove last tag if input is empty
    if (e.key === 'Backspace' && !inputValue && value.length > 0) {
      removeTag(value.length - 1);
      return;
    }

    // Arrow Down: Navigate suggestions
    if (e.key === 'ArrowDown' && showSuggestions) {
      e.preventDefault();
      setSelectedSuggestionIndex(prev => (prev < filteredSuggestions.length - 1 ? prev + 1 : prev));
      return;
    }

    // Arrow Up: Navigate suggestions
    if (e.key === 'ArrowUp' && showSuggestions) {
      e.preventDefault();
      setSelectedSuggestionIndex(prev => (prev > 0 ? prev - 1 : 0));
      return;
    }

    // Escape: Close suggestions
    if (e.key === 'Escape') {
      setShowSuggestions(false);
      return;
    }
  };

  const handleSuggestionClick = (tag: string) => {
    addTag(tag);
  };

  return (
    <div className="relative w-full">
      {/* Tags Display + Input */}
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
        {!disabled && value.length < maxTags && (
          <input
            ref={inputRef}
            aria-label={ariaLabel}
            type="text"
            value={inputValue}
            aria-invalid={tooLong || undefined}
            onChange={event => {
              const invalid =
                commitOnBlur && event.target.value.split(',').some(tag => tag.trim().length > 50);
              event.target.setCustomValidity(invalid ? t('tagInput.tooLong') : '');
              handleInputChange(event);
            }}
            onKeyDown={handleInputKeyDown}
            onBlur={() => {
              if (commitOnBlur && inputValue.trim()) addTag(inputValue, false);
            }}
            onFocus={() => {
              if (inputValue && filteredSuggestions.length > 0) {
                setShowSuggestions(true);
              }
            }}
            placeholder={value.length === 0 ? placeholder : ''}
            className="flex-1 min-w-[120px] bg-transparent border-none outline-none text-sm placeholder:text-muted-foreground"
            disabled={disabled}
          />
        )}
      </div>

      {tooLong && (
        <p role="alert" className="mt-1 text-xs text-error">
          {t('tagInput.tooLong')}
        </p>
      )}

      {/* Max Tags Warning */}
      {value.length >= maxTags && (
        <p className="mt-1 text-xs text-warning">{t('tagInput.limit', { count: maxTags })}</p>
      )}

      {/* Autocomplete Suggestions Dropdown */}
      {showSuggestions && filteredSuggestions.length > 0 && (
        <div
          ref={suggestionsRef}
          className="absolute z-10 w-full mt-1 bg-background border border-border rounded-lg shadow-lg overflow-hidden"
        >
          {filteredSuggestions.map((tag, index) => (
            <button
              key={tag}
              type="button"
              onMouseDown={event => event.preventDefault()}
              onClick={() => handleSuggestionClick(tag)}
              onMouseEnter={() => setSelectedSuggestionIndex(index)}
              className={`
                w-full text-left px-3 py-2 text-sm transition-colors
                ${
                  index === selectedSuggestionIndex
                    ? 'bg-surface text-text-primary'
                    : 'bg-background text-text-secondary hover:bg-surface-elevated'
                }
              `}
            >
              {tag}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
