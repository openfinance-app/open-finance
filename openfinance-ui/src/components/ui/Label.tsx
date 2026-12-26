import * as React from 'react';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { cn } from '@/lib/utils';

export interface LabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  help?: string;
  descriptionId?: string;
}

const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className, help, descriptionId, ...props }, ref) => {
    const label = (
      <label
        ref={ref}
        className={cn(
          'min-w-0 text-sm font-medium leading-5 [overflow-wrap:anywhere] peer-disabled:cursor-not-allowed peer-disabled:opacity-70',
          className
        )}
        {...props}
      />
    );

    // Keep the help button outside the label so a tap never toggles the field.
    return help ? (
      <span className="flex min-w-0 items-center gap-1">
        {label}
        <HelpTooltip text={help} descriptionId={descriptionId} />
      </span>
    ) : (
      label
    );
  }
);
Label.displayName = 'Label';

export { Label };
