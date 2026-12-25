import { useTranslation } from 'react-i18next';

/** Deleting a ledger and its movements requires a separate, explicit choice. */
export function AccountPurgeOption({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (permanent: boolean) => void;
}) {
  const { t } = useTranslation('common');
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-text-primary">
      <input
        type="checkbox"
        className="size-4 shrink-0 accent-error"
        checked={checked}
        disabled={disabled}
        onChange={event => onChange(event.target.checked)}
      />
      {t('ownership.includeTransactions')}
    </label>
  );
}
