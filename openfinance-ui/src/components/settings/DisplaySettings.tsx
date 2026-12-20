/**
 * DisplaySettings - Display preferences component
 *
 * Implements TASK-6.3.15 and TASK-6.3.7:
 * - Theme selection (light/dark mode)
 * - Date format preferences
 * - Number format preferences (1,234.56 / 1.234,56 / 1 234,56)
 * - Currency display mode (base/native/both)
 * - Persists settings to backend via UserSettings API
 *
 * Note: Base currency and secondary currency selectors live in GeneralSettings.
 *
 * Requirements: REQ-6.3 (User Settings & Preferences), REQ-15.1–REQ-15.4
 */
import { useState, useEffect, useId, type ReactNode } from 'react';
import {
  Moon,
  Sun,
  Calendar,
  Check,
  DollarSign,
  Hash,
  Percent,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/components/ui/Switch';
import { Label } from '@/components/ui/Label';
import { Button, type ButtonProps } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { formatDecimal } from '@/utils/format';
import { useUserSettings, useUpdateUserSettings } from '@/hooks/useUserSettings';
import { useCurrencyDisplay } from '@/context/CurrencyDisplayContext';
import { useTheme } from '@/context/ThemeContext';
import { useNumberFormat, type NumberFormat } from '@/context/NumberFormatContext';
import { useDecimalPlaces } from '@/context/DecimalPlacesContext';
import { LanguageSelector } from '@/components/settings/LanguageSelector';
import { TimezoneSettings } from '@/components/settings/TimezoneSettings';
import type { AmountDisplayMode } from '@/context/CurrencyDisplayContext';
import {
  SETTINGS_SUCCESS_MESSAGE_DURATION_MS,
  EXTENDED_MESSAGE_DURATION_MS,
} from '@/constants/timing';

function DisplaySection({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div
      className="rounded-lg border border-border bg-surface p-6"
      role="group"
      aria-labelledby={id}
      aria-describedby={`${id}-description`}
    >
      <h3 id={id} className="mb-2 flex items-center gap-2 text-sm font-medium text-text-secondary!">
        <Icon className="size-4" aria-hidden="true" />
        {title}
      </h3>
      <p id={`${id}-description`} className="mb-4 text-xs text-text-muted">
        {description}
      </p>
      {children}
    </div>
  );
}

function DisplayChoice({
  description,
  themeChoice = false,
  children,
  ...props
}: ButtonProps & { description: string; themeChoice?: boolean }) {
  const descriptionId = useId();
  return (
    <Button
      type="button"
      variant="outline"
      aria-describedby={descriptionId}
      className="relative w-full min-w-0 justify-start border-2 border-border bg-surface-elevated p-4 text-left hover:border-text-muted hover:bg-surface-elevated"
      {...props}
    >
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'flex items-center gap-x-3 gap-y-1 text-text-primary',
            themeChoice ? 'mb-2 max-[360px]:flex-col max-[360px]:items-start' : 'mb-1 flex-wrap'
          )}
        >
          {children}
        </span>
        <span
          id={descriptionId}
          className={cn(
            'block font-normal',
            themeChoice ? 'text-xs text-text-muted' : 'text-sm text-text-secondary'
          )}
        >
          {description}
        </span>
      </span>
      {props['aria-pressed'] && (
        <span
          aria-hidden="true"
          className={cn(
            'size-2 shrink-0 rounded-full bg-primary',
            themeChoice ? 'absolute right-2 top-2' : 'ml-3'
          )}
        />
      )}
    </Button>
  );
}

type DateFormat = 'MM/DD/YYYY' | 'DD/MM/YYYY' | 'YYYY-MM-DD';

/**
 * Display settings component with theme, date format, number format, and
 * currency display mode.
 */
export function DisplaySettings() {
  const { t } = useTranslation('settings');
  const { data: settings, isLoading, error } = useUserSettings();
  const updateSettings = useUpdateUserSettings();

  // Theme — delegated to ThemeContext which owns the DOM class and persistence.
  const { theme, setTheme } = useTheme();

  // Currency display mode preference from context — REQ-11.1, REQ-11.4
  const { displayMode, setDisplayMode } = useCurrencyDisplay();

  // Number format preference from context — REQ-6.3.15
  const { numberFormat, setNumberFormat } = useNumberFormat();

  // Preferred decimal-places override — display-only global precision preference.
  const { overrideEnabled, decimalPlaces, setOverrideEnabled, setDecimalPlaces } =
    useDecimalPlaces();

  const [savingPreference, setSavingPreference] = useState(false);
  const savePreference = async (
    save: () => Promise<void>,
    section: 'numberFormat' | 'decimalPlaces'
  ) => {
    setSavingPreference(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await save();
      setSuccessMessage(t(`display.${section}.updateSuccess`));
      setTimeout(() => setSuccessMessage(null), SETTINGS_SUCCESS_MESSAGE_DURATION_MS);
    } catch {
      setErrorMessage(t(`display.${section}.updateError`));
    } finally {
      setSavingPreference(false);
    }
  };
  const handleToggleDecimalOverride = (enabled: boolean) =>
    savePreference(() => setOverrideEnabled(enabled), 'decimalPlaces');
  const handleDecimalPlacesChange = (places: number) =>
    savePreference(() => setDecimalPlaces(places), 'decimalPlaces');
  const decimalPreview = formatDecimal(1234.56789, overrideEnabled ? decimalPlaces : 2);

  // Local state for UI updates before API response
  const [dateFormat, setDateFormat] = useState<DateFormat>('MM/DD/YYYY');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Initialize date format from backend settings (theme is managed by ThemeContext)
  useEffect(() => {
    if (settings) {
      setDateFormat(settings.dateFormat);
    }
  }, [settings]);

  const handleThemeChange = (newTheme: 'dark' | 'light') => {
    setTheme(newTheme);
    setSuccessMessage(t('display.theme.updateSuccess'));
    setTimeout(() => setSuccessMessage(null), SETTINGS_SUCCESS_MESSAGE_DURATION_MS);
  };

  const handleDateFormatChange = (format: DateFormat) => {
    setDateFormat(format);

    updateSettings.mutate(
      { dateFormat: format },
      {
        onSuccess: () => {
          setSuccessMessage(t('display.dateFormat.updateSuccess'));
          setTimeout(() => setSuccessMessage(null), SETTINGS_SUCCESS_MESSAGE_DURATION_MS);
        },
        onError: () => {
          setErrorMessage(t('display.dateFormat.updateError'));
          setTimeout(() => setErrorMessage(null), EXTENDED_MESSAGE_DURATION_MS);
          // Revert to previous format on error
          if (settings) {
            setDateFormat(settings.dateFormat);
          }
        },
      }
    );
  };

  const handleNumberFormatChange = (format: NumberFormat) =>
    savePreference(() => setNumberFormat(format), 'numberFormat');

  const handleDisplayModeChange = async (mode: AmountDisplayMode) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await setDisplayMode(mode);
      setSuccessMessage(t('display.currencyDisplay.updateSuccess'));
      setTimeout(() => setSuccessMessage(null), SETTINGS_SUCCESS_MESSAGE_DURATION_MS);
    } catch {
      setErrorMessage(t('display.currencyDisplay.updateError'));
    }
  };

  const formatExample = (format: DateFormat): string => {
    switch (format) {
      case 'MM/DD/YYYY':
        return '12/31/2025';
      case 'DD/MM/YYYY':
        return '31/12/2025';
      case 'YYYY-MM-DD':
        return '2025-12-31';
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="bg-surface rounded-lg p-6 border border-border">
          <div className="animate-pulse space-y-4">
            <div className="h-4 bg-surface-elevated rounded w-1/4"></div>
            <div className="h-24 bg-surface-elevated rounded"></div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-error/10 border border-error/20 rounded-lg p-4">
        <p className="text-error text-sm">{t('display.loadError')}</p>
      </div>
    );
  }

  // Number format options with live previews
  const numberFormatOptions: {
    value: NumberFormat;
    label: string;
    description: string;
    example: string;
  }[] = [
    {
      value: '1,234.56',
      label: t('display.numberFormat.usUkStyle'),
      description: t('display.numberFormat.usUkDescription'),
      example: '1,234,567.89',
    },
    {
      value: '1.234,56',
      label: t('display.numberFormat.europeanStyle'),
      description: t('display.numberFormat.europeanDescription'),
      example: '1.234.567,89',
    },
    {
      value: '1 234,56',
      label: t('display.numberFormat.frenchSwissStyle'),
      description: t('display.numberFormat.frenchSwissDescription'),
      example: '1\u202F234\u202F567,89',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div>
        <h2 className="plate-label mb-2">{t('display.title')}</h2>
        <p className="text-sm text-text-secondary">{t('display.description')}</p>
      </div>

      {/* Success Message */}
      {successMessage && (
        <div className="bg-success/10 border border-success/20 rounded-lg p-4 flex items-center gap-2">
          <Check className="h-4 w-4 text-success" />
          <p className="text-success text-sm">{successMessage}</p>
        </div>
      )}

      {/* Error Message */}
      {errorMessage && (
        <div className="bg-error/10 border border-error/20 rounded-lg p-4">
          <p className="text-error text-sm">{errorMessage}</p>
        </div>
      )}

      {/* Language Selection */}
      <div className="bg-surface rounded-lg p-6 border border-border">
        <h3 className="mb-4 text-sm font-medium text-text-secondary!">
          {t('display.language.label')}
        </h3>
        <LanguageSelector />
      </div>

      {/* Theme Selection */}
      <DisplaySection
        icon={Sun}
        title={t('display.theme.label')}
        description={t('display.theme.description')}
      >
        <div className="grid grid-cols-2 gap-4">
          {(['dark', 'light'] as const).map(value => {
            const Icon = value === 'dark' ? Moon : Sun;
            return (
              <DisplayChoice
                key={value}
                aria-label={t(`display.theme.${value}Label`)}
                aria-pressed={theme === value}
                onClick={() => handleThemeChange(value)}
                disabled={updateSettings.isPending}
                description={t(`display.theme.${value}Description`)}
                themeChoice
              >
                <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />
                <span>{t(`display.theme.${value}`)}</span>
              </DisplayChoice>
            );
          })}
        </div>

        {/* Theme preview swatch */}
        <div
          className="mt-4 grid grid-cols-2 gap-4 pointer-events-none select-none"
          aria-hidden="true"
        >
          {/* Dark swatch */}
          <div className="rounded-md overflow-hidden border border-border/50 h-14 flex">
            <div className="w-6 bg-[#0a0a0a] shrink-0" />
            <div className="flex-1 bg-[#1a1a1a] flex flex-col justify-center px-2 gap-1">
              <div className="h-1.5 w-3/4 bg-white/20 rounded-full" />
              <div className="h-1 w-1/2 bg-white/10 rounded-full" />
            </div>
          </div>
          {/* Light swatch */}
          <div className="rounded-md overflow-hidden border border-border/50 h-14 flex">
            <div className="w-6 bg-[#f0f0f0] shrink-0" />
            <div className="flex-1 bg-[#ffffff] flex flex-col justify-center px-2 gap-1">
              <div className="h-1.5 w-3/4 bg-black/15 rounded-full" />
              <div className="h-1 w-1/2 bg-black/08 rounded-full" />
            </div>
          </div>
        </div>
      </DisplaySection>

      {/* Date Format Selection */}
      <DisplaySection
        icon={Calendar}
        title={t('display.dateFormat.label')}
        description={t('display.dateFormat.description')}
      >
        <div className="space-y-3">
          {(['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'] as DateFormat[]).map(format => (
            <DisplayChoice
              key={format}
              aria-label={format}
              aria-pressed={dateFormat === format}
              description={`${t('display.dateFormat.example')} ${formatExample(format)}`}
              onClick={() => handleDateFormatChange(format)}
              disabled={updateSettings.isPending}
            >
              {format}
            </DisplayChoice>
          ))}
        </div>
      </DisplaySection>

      <TimezoneSettings />

      {/* Number Format Selection — REQ-6.3.15 */}
      <DisplaySection
        icon={Hash}
        title={t('display.numberFormat.label')}
        description={t('display.numberFormat.description')}
      >
        <div className="space-y-3">
          {numberFormatOptions.map(({ value, label, description, example }) => (
            <DisplayChoice
              key={value}
              onClick={() => handleNumberFormatChange(value)}
              disabled={savingPreference}
              aria-pressed={numberFormat === value}
              description={description}
            >
              <span>{label}</span>
              <span
                className={cn(
                  'rounded px-2 py-0.5 font-mono text-sm font-normal tabular-nums',
                  numberFormat === value
                    ? 'bg-primary/20 text-primary'
                    : 'bg-surface text-text-secondary'
                )}
                aria-label={`${t('display.dateFormat.example')} ${example}`}
              >
                {example}
              </span>
            </DisplayChoice>
          ))}
        </div>

        {/* Live preview strip */}
        <div className="mt-5 pt-4 border-t border-border">
          <p className="text-xs text-text-muted mb-2">{t('display.numberFormat.livePreview')}</p>
          <div className="grid grid-cols-1 gap-3 text-center sm:grid-cols-3">
            <div className="bg-surface-elevated rounded-md p-3">
              <div className="text-xs text-text-muted mb-1">{t('display.numberFormat.small')}</div>
              <div className="font-mono text-sm text-text-primary">
                {numberFormat === '1,234.56' && '9.99'}
                {numberFormat === '1.234,56' && '9,99'}
                {numberFormat === '1 234,56' && '9,99'}
              </div>
            </div>
            <div className="bg-surface-elevated rounded-md p-3">
              <div className="text-xs text-text-muted mb-1">{t('display.numberFormat.medium')}</div>
              <div className="font-mono text-sm text-text-primary">
                {numberFormat === '1,234.56' && '1,234.56'}
                {numberFormat === '1.234,56' && '1.234,56'}
                {numberFormat === '1 234,56' && '1\u202F234,56'}
              </div>
            </div>
            <div className="bg-surface-elevated rounded-md p-3">
              <div className="text-xs text-text-muted mb-1">{t('display.numberFormat.large')}</div>
              <div className="font-mono text-sm text-text-primary">
                {numberFormat === '1,234.56' && '1,234,567.89'}
                {numberFormat === '1.234,56' && '1.234.567,89'}
                {numberFormat === '1 234,56' && '1\u202F234\u202F567,89'}
              </div>
            </div>
          </div>
        </div>
      </DisplaySection>

      {/* Decimal Places Override */}
      <DisplaySection
        icon={Percent}
        title={t('display.decimalPlaces.label')}
        description={t('display.decimalPlaces.description')}
      >
        {/* Enable/disable toggle */}
        <Label
          htmlFor="decimal-override"
          className={cn(
            'flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border-2 p-4 text-base transition-colors',
            overrideEnabled
              ? 'border-primary bg-primary/10'
              : 'border-border bg-surface-elevated hover:border-text-muted'
          )}
        >
          <span>
            <span id="decimal-override-label" className="mb-1 block text-text-primary">
              {t('display.decimalPlaces.enableLabel')}
            </span>
            <span
              id="decimal-override-help"
              className="block text-sm font-normal text-text-secondary"
            >
              {t('display.decimalPlaces.enableHint')}
            </span>
          </span>
          <Switch
            id="decimal-override"
            checked={overrideEnabled}
            onCheckedChange={handleToggleDecimalOverride}
            disabled={savingPreference}
            aria-labelledby="decimal-override-label"
            aria-describedby="decimal-override-help"
            className={cn(
              'border-transparent shadow-none! [&>span]:bg-white',
              !overrideEnabled && 'bg-surface'
            )}
          />
        </Label>

        {/* Decimal-place selector (1-8) */}
        <div className={cn('mt-4', !overrideEnabled && 'opacity-50')}>
          <label className="block text-xs text-text-muted mb-2">
            {t('display.decimalPlaces.placesLabel')}
          </label>
          <div
            className="grid grid-cols-4 gap-2 sm:grid-cols-8"
            role="group"
            aria-label={t('display.decimalPlaces.placesLabel')}
          >
            {[1, 2, 3, 4, 5, 6, 7, 8].map(n => (
              <Button
                key={n}
                type="button"
                variant="outline"
                size="sm"
                disabled={!overrideEnabled || savingPreference}
                onClick={() => handleDecimalPlacesChange(n)}
                aria-pressed={overrideEnabled && decimalPlaces === n}
                className="border-2 border-border bg-surface-elevated p-2 font-mono font-normal text-text-secondary hover:border-text-muted aria-pressed:text-primary"
              >
                {n}
              </Button>
            ))}
          </div>

          {/* Live preview strip */}
          <div className="mt-5 pt-4 border-t border-border">
            <p className="text-xs text-text-muted mb-2">{t('display.decimalPlaces.livePreview')}</p>
            <div className="bg-surface-elevated rounded-md p-3 text-center">
              <div className="font-mono text-sm text-text-primary">{decimalPreview}</div>
            </div>
          </div>
        </div>
      </DisplaySection>

      {/* Currency Display Mode — REQ-11.1, REQ-11.4 */}
      <DisplaySection
        icon={DollarSign}
        title={t('display.currencyDisplay.label')}
        description={t('display.currencyDisplay.description')}
      >
        <div className="space-y-3">
          {(
            [
              {
                value: 'base' as AmountDisplayMode,
                label: t('display.currencyDisplay.base'),
                description: t('display.currencyDisplay.baseDescription'),
              },
              {
                value: 'native' as AmountDisplayMode,
                label: t('display.currencyDisplay.native'),
                description: t('display.currencyDisplay.nativeDescription'),
              },
              {
                value: 'both' as AmountDisplayMode,
                label: t('display.currencyDisplay.both'),
                description: t('display.currencyDisplay.bothDescription'),
              },
            ] satisfies { value: AmountDisplayMode; label: string; description: string }[]
          ).map(({ value, label, description }) => (
            <DisplayChoice
              key={value}
              onClick={() => handleDisplayModeChange(value)}
              aria-pressed={displayMode === value}
              aria-label={label}
              description={description}
            >
              {label}
            </DisplayChoice>
          ))}
        </div>
      </DisplaySection>
    </div>
  );
}
