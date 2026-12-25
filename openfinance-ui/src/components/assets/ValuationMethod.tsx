import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { AssetValuationMode } from '@/types/asset';

interface ValuationMethodProps {
  value: AssetValuationMode;
  onChange: (value: AssetValuationMode) => void;
}

export function ValuationMethod({ value, onChange }: ValuationMethodProps) {
  const { t } = useTranslation('assets');
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-medium text-text-primary">
        {t('valuation.method')}
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {(['MANUAL', 'AUTOMATIC'] as const).map(mode => (
          <label
            key={mode}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-text-secondary hover:bg-surface-hover has-checked:border-primary has-checked:bg-primary/10 has-checked:text-text-primary has-focus-visible:ring-2 has-focus-visible:ring-primary"
          >
            <input
              type="radio"
              name={name}
              value={mode}
              className="size-4 shrink-0 accent-primary"
              checked={value === mode}
              onChange={() => onChange(mode)}
            />
            {t(`valuation.modes.${mode}`)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
