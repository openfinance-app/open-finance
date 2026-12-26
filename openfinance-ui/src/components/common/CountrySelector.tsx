/**
 * CountrySelector — shared searchable dropdown for all ISO 3166-1 alpha-2 countries.
 *
 * Extracted from GeneralSettings.tsx and OnboardingPage.tsx to avoid duplication.
 * Uses the full ALL_COUNTRIES list from countryUtils so every country (including
 * Switzerland, CH) is available.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { useLocale } from '@/context/LocaleContext';
import { ALL_COUNTRIES, countryFlagClass } from '@/utils/countryUtils';
export { ALL_COUNTRIES } from '@/utils/countryUtils';

export interface CountrySelectorProps {
  id?: string;
  'aria-label'?: string;
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  noMatch?: string;
  className?: string;
}

export function CountrySelector({
  id,
  'aria-label': ariaLabel,
  value,
  onValueChange,
  disabled = false,
  placeholder,
  searchPlaceholder,
  noMatch,
  className,
}: CountrySelectorProps) {
  const { t } = useTranslation('common');
  const { locale } = useLocale();
  const resolvedPlaceholder = placeholder ?? t('country.selectCountry');
  const resolvedSearchPlaceholder = searchPlaceholder ?? t('country.searchCountry');
  const resolvedNoMatch = noMatch ?? t('country.noMatch');

  const countries = useMemo(() => {
    const names =
      locale !== 'en' && Intl.DisplayNames
        ? new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' })
        : undefined;
    const items = ALL_COUNTRIES.map(({ code, name }) => {
      const label = names?.of(code) ?? name;
      const content = (
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden
            className={`${countryFlagClass(code)} shrink-0 text-lg`}
            style={{ width: '1.33em', lineHeight: 1 }}
          />
          <span>{label}</span>
        </span>
      );
      return { value: code, label, keywords: [name, code], content, selectedLabel: content };
    });
    return names ? items.sort((a, b) => a.label.localeCompare(b.label, locale)) : items;
  }, [locale]);
  return (
    <SearchableSelect
      id={id}
      aria-label={ariaLabel ?? (id ? undefined : resolvedPlaceholder)}
      placeholder={resolvedPlaceholder}
      searchPlaceholder={resolvedSearchPlaceholder}
      noMatchText={resolvedNoMatch}
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      options={countries}
      className={className}
    />
  );
}
