import { Button } from '@/components/ui/Button';
import { useInputValidation } from '@/hooks/useInputValidation';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { formatIsoToDisplay, parseDisplayDate } from '@/utils/date';

interface DateInputProps {
  id?: string;
  form?: string;
  required?: boolean;
  requiredMessage?: string;
  /** Current value as ISO date (yyyy-MM-dd). */
  value?: string;
  /** Called with the ISO date (yyyy-MM-dd) or '' when cleared. */
  onChange: (iso: string) => void;
  onBlur?: () => void;
  /** Maximum selectable ISO date; future values beyond it are rejected. */
  max?: string;
  /** Minimum selectable ISO date; values before it are rejected. */
  min?: string;
  error?: string;
  className?: string;
  disabled?: boolean;
  readOnly?: boolean;
  'aria-describedby'?: string;
}

/**
 * Text date input that displays and parses dates in the user's configured
 * Date Format setting (MM/DD/YYYY, DD/MM/YYYY, or YYYY-MM-DD) while always
 * storing an ISO (yyyy-MM-dd) value. A calendar button opens the native picker.
 */
export function DateInput({
  id,
  form,
  required,
  requiredMessage,
  value,
  onChange,
  onBlur,
  max,
  min,
  error,
  className,
  disabled,
  readOnly,
  'aria-describedby': describedBy,
}: DateInputProps) {
  const { t } = useTranslation('common');
  const { dateFormat } = useDateFormatter();
  const nativeRef = useRef<HTMLInputElement>(null);
  const emittedValue = useRef(value);
  const previousFormat = useRef(dateFormat);

  const [display, setDisplay] = useState(() =>
    value ? formatIsoToDisplay(value, dateFormat) : ''
  );

  // A parent's echo of our edit must not reformat the draft and move its caret.
  // External resets and date-format changes still replace the visible text.
  useEffect(() => {
    if (value !== emittedValue.current || dateFormat !== previousFormat.current) {
      setDisplay(value ? formatIsoToDisplay(value, dateFormat) : '');
    }
    emittedValue.current = value;
    previousFormat.current = dateFormat;
  }, [value, dateFormat]);

  const errorId = useId();
  const parsed = parseDisplayDate(display, dateFormat);
  const invalidMessage =
    display.trim() === ''
      ? required
        ? (requiredMessage ?? t('input.required'))
        : undefined
      : !parsed
        ? t('input.invalidDate', { format: dateFormat })
        : min && parsed < min
          ? t('input.dateMin', { date: formatIsoToDisplay(min, dateFormat) })
          : max && parsed > max
            ? t('input.dateMax', { date: formatIsoToDisplay(max, dateFormat) })
            : undefined;
  const {
    ref: inputRef,
    reveal,
    validationError,
  } = useInputValidation(
    disabled || readOnly ? undefined : invalidMessage,
    display !== (value ? formatIsoToDisplay(value, dateFormat) : '')
  );
  const displayedError = validationError || error;

  const commit = (text: string) => {
    const iso = parseDisplayDate(text, dateFormat);
    if (iso && (!max || iso <= max) && (!min || iso >= min)) {
      emittedValue.current = iso;
      onChange(iso);
    } else if (text.trim() === '') {
      emittedValue.current = '';
      onChange('');
    }
  };

  const handleBlur = () => {
    reveal();
    if (!invalidMessage) setDisplay(parsed ? formatIsoToDisplay(parsed, dateFormat) : '');
    onBlur?.();
  };

  const openPicker = () => {
    const el = nativeRef.current;
    if (!el) return;
    if (typeof el.showPicker === 'function') el.showPicker();
    else el.focus();
  };

  return (
    <div className="relative w-full">
      <input
        id={id}
        form={form}
        required={required}
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        readOnly={readOnly}
        value={display}
        placeholder={dateFormat}
        aria-invalid={displayedError ? 'true' : 'false'}
        aria-describedby={
          [describedBy, displayedError ? errorId : undefined].filter(Boolean).join(' ') || undefined
        }
        onChange={e => {
          setDisplay(e.target.value);
          commit(e.target.value);
        }}
        onBlur={handleBlur}
        className={cn(
          'flex h-11 md:h-10 w-full min-w-0 rounded-lg border bg-surface py-2 pl-3 pr-11 md:pr-10 text-sm text-text-primary',
          'placeholder:text-text-muted',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          'disabled:cursor-not-allowed disabled:opacity-50 transition-all duration-150',
          displayedError
            ? 'border-error focus-visible:ring-error'
            : 'border-border hover:border-border/80',
          className
        )}
      />
      <Button
        variant="ghost"
        size="icon"
        type="button"
        onClick={openPicker}
        disabled={disabled || readOnly}
        aria-label={t('dateRange.openPicker')}
        className="absolute right-0 top-0 size-11 md:size-10 text-text-secondary hover:text-primary"
      >
        <CalendarDays className="h-4 w-4" />
      </Button>
      {/* Keep the native picker anchored to the visible field; a clipped or zero-size input
          makes Chromium position its calendar at the viewport origin. */}
      <input
        ref={nativeRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        min={min}
        max={max}
        value={value ?? ''}
        disabled={disabled || readOnly}
        onChange={e => {
          setDisplay(formatIsoToDisplay(e.target.value, dateFormat));
          commit(e.target.value);
        }}
        className="pointer-events-none absolute inset-x-0 top-0 h-11 md:h-10 w-full opacity-0"
      />
      {displayedError && (
        <p id={errorId} role="alert" className="mt-1 text-sm text-error">
          {displayedError}
        </p>
      )}
    </div>
  );
}
