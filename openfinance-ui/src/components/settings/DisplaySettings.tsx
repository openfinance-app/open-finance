import { Switch } from '@/components/ui/Switch';
import { Label } from '@/components/ui/Label';
import { Button, type ButtonProps } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { formatDecimal } from '@/utils/format';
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
import { useState, useEffect, useId } from 'react';
import { Moon, Sun, Calendar, Check, DollarSign, Hash, Percent } from 'lucide-react';
import { useTranslation } from 'react-i18next';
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

/** Keep the preview and explanation inside the same selection target. */
function DisplayChoice({
  description,
  children,
  ...props
}: ButtonProps & { description?: string }) {
  const descriptionId = useId();
  return (
    <Button
      type="button"
      variant="outline"
      aria-describedby={description ? descriptionId : undefined}
      className="w-full min-w-0 justify-start gap-2 px-3 text-left text-sm"
      {...props}
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">{children}</span>
        {description && (
          <span id={descriptionId} className="mt-0.5 block text-sm font-normal text-text-secondary">
            {description}
          </span>
        )}
      </span>
      {props['aria-pressed'] && <Check className="size-4" aria-hidden="true" />}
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
        <h2 className="plate-label">{t('display.title')}</h2>
        <p className="mt-1 text-sm text-text-secondary">{t('display.description')}</p>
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
        <h3 className="mb-3 text-sm font-medium">{t('display.language.label')}</h3>
        <LanguageSelector />
      </div>

      {/* Theme Selection */}
      <div
        className="bg-surface rounded-lg p-6 border border-border"
        role="group"
        aria-labelledby="display-theme"
        aria-description={t('display.theme.description')}
      >
        <h3 id="display-theme" className="mb-3 flex items-center gap-2 text-sm font-medium">
          <Sun className="h-4 w-4" />
          {t('display.theme.label')}
        </h3>

        <div className="grid gap-3 min-[480px]:grid-cols-2">
          {(['dark', 'light'] as const).map(value => {
            const Icon = value === 'dark' ? Moon : Sun;
            return (
              <DisplayChoice
                key={value}
                aria-label={t(`display.theme.${value}Label`)}
                aria-pressed={theme === value}
                onClick={() => handleThemeChange(value)}
                disabled={updateSettings.isPending}
                aria-description={t(`display.theme.${value}Description`)}
              >
                <span
                  aria-hidden="true"
                  className={`inline-flex h-6 w-9 items-center justify-center rounded border border-border-strong ${
                    value === 'dark'
                      ? 'bg-surface-dark text-surface-light'
                      : 'bg-surface-light text-surface-dark'
                  }`}
                >
                  <Icon className="size-4" />
                </span>
                <span>{t(`display.theme.${value}`)}</span>
              </DisplayChoice>
            );
          })}
        </div>
      </div>

      {/* Date Format Selection */}
      <div
        className="bg-surface rounded-lg p-6 border border-border"
        role="group"
        aria-labelledby="display-dateFormat"
        aria-description={t('display.dateFormat.description')}
      >
        <h3 id="display-dateFormat" className="mb-3 flex items-center gap-2 text-sm font-medium">
          <Calendar className="h-4 w-4" />
          {t('display.dateFormat.label')}
        </h3>

        <div className="space-y-3">
          {(['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'] as DateFormat[]).map(format => (
            <DisplayChoice
              key={format}
              aria-pressed={dateFormat === format}
              onClick={() => handleDateFormatChange(format)}
              disabled={updateSettings.isPending}
            >
              <span>{format}</span>
              <span className="text-xs text-text-secondary">
                {t('display.dateFormat.example')} {formatExample(format)}
              </span>
            </DisplayChoice>
          ))}
        </div>
      </div>

      <TimezoneSettings />

      {/* Number Format Selection — REQ-6.3.15 */}
      <div
        className="bg-surface rounded-lg p-6 border border-border"
        role="group"
        aria-labelledby="display-numberFormat"
        aria-description={t('display.numberFormat.description')}
      >
        <h3 id="display-numberFormat" className="mb-3 flex items-center gap-2 text-sm font-medium">
          <Hash className="h-4 w-4" />
          {t('display.numberFormat.label')}
        </h3>

        <div className="space-y-3">
          {numberFormatOptions.map(({ value, label, description, example }) => (
            <DisplayChoice
              key={value}
              onClick={() => handleNumberFormatChange(value)}
              disabled={savingPreference}
              aria-pressed={numberFormat === value}
              aria-description={description}
            >
              <span>{label}</span>
              <span
                className="font-mono tabular-nums text-text-secondary"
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
      </div>

      {/* Decimal Places Override */}
      <div className="bg-surface rounded-lg p-6 border border-border">
        <div className="mb-3 flex items-center gap-1">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Percent className="h-4 w-4" />
            {t('display.decimalPlaces.label')}
          </h3>
          <HelpTooltip
            text={t('display.decimalPlaces.description')}
            label={t('common:aboutSection', { title: t('display.decimalPlaces.label') })}
          />
        </div>

        {/* Enable/disable toggle */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label htmlFor="decimal-override" className="cursor-pointer">
              {t('display.decimalPlaces.enableLabel')}
            </Label>
            <p id="decimal-override-help" className="mt-1 text-xs text-text-secondary">
              {t('display.decimalPlaces.enableHint')}
            </p>
          </div>
          <Switch
            id="decimal-override"
            checked={overrideEnabled}
            onCheckedChange={handleToggleDecimalOverride}
            disabled={savingPreference}
            aria-describedby="decimal-override-help"
          />
        </div>

        {/* Decimal-place selector (1-8) */}
        <div className="mt-4">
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
                className="px-1 font-mono"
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
      </div>

      {/* Currency Display Mode — REQ-11.1, REQ-11.4 */}
      <div
        className="bg-surface rounded-lg p-6 border border-border"
        role="group"
        aria-labelledby="display-currencyDisplay"
        aria-description={t('display.currencyDisplay.description')}
      >
        <h3
          id="display-currencyDisplay"
          className="mb-3 flex items-center gap-2 text-sm font-medium"
        >
          <DollarSign className="h-4 w-4" />
          {t('display.currencyDisplay.label')}
        </h3>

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
      </div>
    </div>
  );
}
