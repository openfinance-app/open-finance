import { useId } from 'react';
import { Label } from '@/components/ui/Label';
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
        aria-describedby={id + '-hint'}
      />
      <div className="min-w-0">
        <Label
          className="cursor-pointer leading-6"
          htmlFor={id}
          help={tooltip ? hint : undefined}
          descriptionId={id + '-hint'}
        >
          {label}
        </Label>
        {!tooltip && (
          <p id={id + '-hint'} className="max-w-prose text-sm leading-snug text-text-secondary">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}
