import React from 'react';
import { Label } from '@/components/ui/Label';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { cn } from '@/lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  /** Instructions to read before entering a value, shown below the field. */
  helperText?: string;
  /** Optional background information, opened from the info button. */
  help?: string;
  required?: boolean;
  icon?: React.ReactNode;
  trailingAction?: React.ReactNode;
}

/**
 * Keep validation visible and optional help next to its label.
 */
export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      label,
      error,
      helperText,
      help: optionalHelp,
      type = 'text',
      id,
      required,
      icon,
      trailingAction,
      ...props
    },
    ref
  ) => {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;
    const errorId = error ? `${inputId}-error` : undefined;
    const helperId = helperText && !error ? `${inputId}-hint` : undefined;
    const help = !error ? optionalHelp : undefined;
    const helpId = help ? `${inputId}-help` : undefined;

    return (
      <div className="w-full">
        {label && (
          <div className={help ? 'mb-0.5' : 'mb-1.5'}>
            <Label
              htmlFor={inputId}
              help={help}
              descriptionId={helpId}
              className="block text-text-primary"
            >
              {label}
              {required && <span aria-label="required"> *</span>}
            </Label>
          </div>
        )}
        <div className="relative group">
          {icon && (
            <div
              className={cn(
                'absolute left-3 top-1/2 -translate-y-1/2 transition-colors duration-200',
                error ? 'text-error' : 'text-text-muted group-focus-within:text-primary'
              )}
            >
              {icon}
            </div>
          )}
          <input
            ref={ref}
            id={inputId}
            type={type}
            aria-required={required ? 'true' : undefined}
            aria-invalid={error ? 'true' : 'false'}
            className={cn(
              'flex h-10 w-full rounded-lg border bg-background/60 py-2 text-sm text-text-primary shadow-slot',
              'placeholder:text-text-muted',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              'disabled:cursor-not-allowed disabled:opacity-50',
              'transition-all duration-150',
              icon ? 'pl-10 pr-3' : 'px-3',
              (trailingAction || (!label && help)) && 'pr-10',
              trailingAction && !label && help && 'pr-20',
              error
                ? 'border-error focus-visible:ring-error'
                : 'border-border hover:border-border-strong',
              className
            )}
            {...props}
            aria-describedby={
              [props['aria-describedby'], errorId, helperId, helpId].filter(Boolean).join(' ') ||
              undefined
            }
          />
          {trailingAction}
          {!label && help && (
            <HelpTooltip
              text={help}
              descriptionId={helpId}
              className={cn('absolute top-2', trailingAction ? 'right-11' : 'right-2')}
            />
          )}
        </div>
        {error && (
          <p id={errorId} className="mt-1.5 text-sm text-error" role="alert">
            {error}
          </p>
        )}
        {helperId && (
          <p id={helperId} className="mt-1.5 text-sm text-text-secondary">
            {helperText}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';
