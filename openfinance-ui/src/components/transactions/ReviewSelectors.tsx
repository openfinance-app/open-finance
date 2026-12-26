import { useTranslation } from 'react-i18next';
import { CategorySelect } from '@/components/ui/CategorySelect';
import { PayeeSelector } from '@/components/ui/PayeeSelector';

interface ReviewFieldProps {
  label: string;
  placeholder?: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

/** In review, clearing a bulk choice leaves each row's original value in place. */
export function ReviewPayeeSelector({
  label,
  placeholder,
  value,
  onChange,
  disabled,
}: ReviewFieldProps) {
  const { t } = useTranslation('common');
  return (
    <PayeeSelector
      deferCreation
      disabled={disabled}
      value={value || undefined}
      aria-label={label}
      placeholder={placeholder ?? label}
      noneLabel={t('bulk.unchanged')}
      onValueChange={name => onChange(name ?? '')}
    />
  );
}

interface ReviewCategorySelectorProps extends ReviewFieldProps {
  categoryId?: number;
  onChange: (name: string, id?: number) => void;
}

export function ReviewCategorySelector({
  label,
  placeholder,
  value,
  categoryId,
  onChange,
  disabled,
}: ReviewCategorySelectorProps) {
  const { t } = useTranslation('common');
  return (
    <CategorySelect
      value={categoryId}
      aria-label={label}
      placeholder={placeholder ?? label}
      disabled={disabled}
      noneLabel={t('bulk.unchanged')}
      draftName={value}
      onValueChange={(id, path) => onChange(path ?? '', id)}
    />
  );
}
