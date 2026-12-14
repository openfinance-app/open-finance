import { HelpTooltip } from '@/components/ui/HelpTooltip';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

interface SectionTabProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected: boolean;
  help?: string;
}

/** Underlined section selectors in detail views, settings and reports. */
export function SectionTab({ selected, help, className, ...props }: SectionTabProps) {
  const button = (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        'inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 border-b-2 border-transparent px-3 py-2 text-sm font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:-outline-offset-2 aria-pressed:border-primary aria-pressed:text-primary [&>svg]:shrink-0',
        className
      )}
      {...props}
    />
  );
  return help ? (
    <div className="flex shrink-0 items-center">
      {button}
      <HelpTooltip text={help} />
    </div>
  ) : (
    button
  );
}
