import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Switch component - a toggle switch
 */
const Switch = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
  }
>(({ className, checked, onCheckedChange, ...props }, ref) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      ref={ref}
      className={cn(
        'peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 shadow-slot transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        checked
          ? 'border-primary bg-primary enabled:hover:brightness-105'
          : 'border-text-muted bg-input enabled:hover:border-text-secondary',
        className
      )}
      onClick={() => onCheckedChange?.(!checked)}
      {...props}
    >
      <span
        className={cn(
          'pointer-events-none block size-4 rounded-full transition-transform',
          checked ? 'translate-x-[22px] bg-primary-foreground' : 'translate-x-0.5 bg-text-secondary'
        )}
      />
    </button>
  );
});
Switch.displayName = 'Switch';

export { Switch };
