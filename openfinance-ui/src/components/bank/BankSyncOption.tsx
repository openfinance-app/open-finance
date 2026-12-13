import { useId } from 'react';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Switch } from '@/components/ui/Switch';

export function BankSyncOption({
  label,
  hint,
  tooltip = false,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint: string;
  tooltip?: boolean;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <div className={tooltip ? 'flex items-center gap-3' : 'flex items-start gap-3'}>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        className="border border-border-strong bg-border-strong aria-checked:bg-primary"
        aria-describedby={id + '-hint'}
      />
      <div className={tooltip ? 'flex items-center gap-1' : 'min-w-0'}>
        <label className="block cursor-pointer text-sm font-medium leading-6" htmlFor={id}>
          {label}
        </label>
        {tooltip && (
          <HelpTooltip text={hint} className="size-11 shrink-0 justify-center md:size-6" />
        )}
        <p
          id={id + '-hint'}
          className={
            tooltip ? 'sr-only' : 'mt-1 text-sm text-text-secondary leading-snug max-w-prose'
          }
        >
          {hint}
        </p>
      </div>
    </div>
  );
}
