import { useTranslation } from 'react-i18next';
import { InstitutionIcon } from '@/components/icons/financial-icons';
import {
  SearchableSelect,
  type SearchableSelectProps,
  type SearchOption,
} from '@/components/ui/SearchableSelect';
import { QueryError } from '@/components/ui/QueryError';
import { useInstitutions } from '@/hooks/useInstitutions';
import type { Institution } from '@/types/institution';

interface InstitutionPickerProps extends Omit<SearchableSelectProps, 'options' | 'selectedValues'> {
  institutions: readonly Institution[];
  allowNone?: boolean;
}

export function InstitutionPicker({
  institutions,
  allowNone = true,
  ...props
}: InstitutionPickerProps) {
  const { t, i18n } = useTranslation('institutions');
  const countries = new Intl.DisplayNames([i18n.language], { type: 'region', fallback: 'none' });
  const options: SearchOption[] = institutions.map(institution => {
    const { name, logo, country, bic } = institution;
    const region =
      country && /^[a-z]{2}$/i.test(country) ? (countries.of(country) ?? country) : country;
    const icon = logo ? (
      <img src={logo} alt="" className="size-5 shrink-0 rounded bg-white object-contain" />
    ) : (
      <InstitutionIcon className="size-4 shrink-0 text-primary" aria-hidden />
    );
    return {
      value: String(institution.id),
      label: name,
      keywords: [bic, country],
      group: region || t('common:otherGroup'),
      selectedLabel: (
        <span className="flex items-center gap-2">
          {icon}
          <span className="truncate">{name}</span>
          {region && <span className="truncate text-xs text-text-secondary">({region})</span>}
        </span>
      ),
      content: (
        <span className="flex items-center gap-2">
          {icon}
          <span>
            {name}
            {bic && <span className="block text-xs text-text-secondary">{bic}</span>}
          </span>
        </span>
      ),
    };
  });
  options.sort(
    (a, b) => (a.group ?? '').localeCompare(b.group ?? '') || a.label.localeCompare(b.label)
  );
  if (allowNone) options.unshift({ value: '', label: t('common:none') });
  return (
    <SearchableSelect
      placeholder={t('selectInstitution')}
      searchPlaceholder={t('searchPlaceholder')}
      noMatchText={t('noMatch')}
      emptyText={t('noInstitutions')}
      {...props}
      options={options}
    />
  );
}

interface InstitutionSelectorProps extends Omit<
  InstitutionPickerProps,
  'institutions' | 'onValueChange'
> {
  onValueChange: (value: string | undefined) => void;
}

export function InstitutionSelector({ value, onValueChange, ...props }: InstitutionSelectorProps) {
  const { t } = useTranslation('institutions');
  const { data: institutions, isLoading, isError, refetch, isFetching } = useInstitutions();
  if (isLoading)
    return (
      <p role="status" className="text-sm text-text-secondary">
        {t('loadingInstitutions')}
      </p>
    );
  if (isError || !institutions)
    return <QueryError message={t('loadError')} onRetry={refetch} retrying={isFetching} />;
  return (
    <InstitutionPicker
      {...props}
      institutions={institutions}
      value={value ?? ''}
      onValueChange={id => onValueChange(id || undefined)}
    />
  );
}
