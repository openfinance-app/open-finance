import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Label } from '@/components/ui/Label';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
/**
 * GeneralSettings - General user settings component
 *
 * Implements TASK-6.3:
 * - Base currency selection and update
 * - Secondary currency selection (comparison currency shown in tooltips)
 * - Shows current base currency from user profile
 * - Success/error notifications for updates
 *
 * Requirements: REQ-6.3 (User Settings & Preferences), REQ-15.1–REQ-15.4
 */
import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthContext } from '@/context/AuthContext';
import {
  useUserSettings,
  useUpdateBaseCurrency,
  useUpdateUserSettings,
} from '@/hooks/useUserSettings';
import { useCurrencyDisplay } from '@/context/CurrencyDisplayContext';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { SETTINGS_SUCCESS_MESSAGE_DURATION_MS } from '@/constants/timing';
import { CurrencySelector } from '@/components/ui/CurrencySelector';
import { Check, Globe } from 'lucide-react';
import { CountrySelector } from '@/components/common/CountrySelector';

/**
 * General settings component with base currency and secondary currency selection
 */
export function GeneralSettings({ onHasChanges }: { onHasChanges?: (dirty: boolean) => void }) {
  const { t } = useTranslation('settings');
  const { user } = useAuthContext();
  const [selectedCurrency, setSelectedCurrency] = useState(user?.baseCurrency || DEFAULT_CURRENCY);
  const updateBaseCurrency = useUpdateBaseCurrency();
  const updateSettings = useUpdateUserSettings();
  const [showSuccess, setShowSuccess] = useState(false);

  // Secondary currency state from context
  const { secondaryCurrency, setSecondaryCurrency } = useCurrencyDisplay();

  // Backend settings (for initialising + reverting secondary currency)
  const { data: settings } = useUserSettings();

  // Country setting
  const [selectedCountry, setSelectedCountry] = useState<string>('FR');
  const [countrySaveSuccess, setCountrySaveSuccess] = useState(false);
  const [secondarySaveSuccess, setSecondarySaveSuccess] = useState<string>();
  const [secondarySaveError, setSecondarySaveError] = useState(false);

  // Update selected currency when user changes (e.g., after successful update)
  useEffect(() => {
    if (user?.baseCurrency) {
      setSelectedCurrency(user.baseCurrency);
    }
  }, [user?.baseCurrency]);

  // Sync country from backend settings on load
  useEffect(() => {
    if (settings?.country) {
      setSelectedCountry(settings.country);
    }
  }, [settings?.country]);

  const handleSave = async () => {
    setShowSuccess(false);
    try {
      await updateBaseCurrency.mutateAsync(selectedCurrency);
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), SETTINGS_SUCCESS_MESSAGE_DURATION_MS);
    } catch {
      // Error is handled by the mutation hook and can be accessed via updateBaseCurrency.error
    }
  };

  const handleSecondaryCurrencyChange = async (value?: string) => {
    setSecondarySaveError(false);
    setSecondarySaveSuccess(undefined);
    try {
      await setSecondaryCurrency(value || null);
      setSecondarySaveSuccess(
        value
          ? t('general.currencies.secondaryUpdateSuccess', { currency: value })
          : t('general.currencies.secondaryUpdateSuccessNone')
      );
      setTimeout(() => setSecondarySaveSuccess(undefined), SETTINGS_SUCCESS_MESSAGE_DURATION_MS);
    } catch {
      setSecondarySaveError(true);
    }
  };

  /** Handle country change — persists to backend immediately */
  const handleCountryChange = (value: string) => {
    setSelectedCountry(value);
    updateSettings.mutate(
      { country: value },
      {
        onSuccess: () => {
          setCountrySaveSuccess(true);
          setTimeout(() => setCountrySaveSuccess(false), SETTINGS_SUCCESS_MESSAGE_DURATION_MS);
        },
        onError: () => {
          if (settings?.country) {
            setSelectedCountry(settings.country);
          }
        },
      }
    );
  };

  const hasChanges = selectedCurrency !== user?.baseCurrency;

  // Notify parent whenever the unsaved-changes flag flips
  const onHasChangesRef = useRef(onHasChanges);
  useEffect(() => {
    onHasChangesRef.current = onHasChanges;
  }, [onHasChanges]);
  useEffect(() => {
    onHasChangesRef.current?.(hasChanges);
  }, [hasChanges]);

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div>
        <h2 className="plate-label">{t('general.title')}</h2>
        <p className="mt-1 text-sm text-text-secondary">{t('general.description')}</p>
      </div>

      {/* Country Section */}
      <div className="bg-surface rounded-lg p-6 border border-border">
        <div className="mb-3 flex items-center gap-2">
          <Globe className="h-5 w-5 text-text-secondary" />
          <h3 className="plate-label">{t('general.country.sectionTitle')}</h3>
          <HelpTooltip text={t('general.country.description')} />
        </div>

        <CountrySelector
          aria-label={t('general.country.label')}
          value={selectedCountry}
          onValueChange={handleCountryChange}
          disabled={updateSettings.isPending}
          placeholder={t('general.country.placeholder')}
          searchPlaceholder={t('general.country.searchPlaceholder')}
          noMatch={t('general.country.noMatch')}
        />

        <p className="mt-2 text-sm text-text-secondary">{t('general.country.toolNote')}</p>
        {countrySaveSuccess && (
          <div className="mt-3 flex items-center gap-2 text-sm text-success">
            <Check className="h-4 w-4" />
            {t('general.country.updateSuccess')}
          </div>
        )}
      </div>

      {/* Currencies Section — Base Currency + Secondary Currency */}
      <div className="bg-surface rounded-lg p-6 border border-border">
        {/* Section title */}
        <h3 className="plate-label mb-5">{t('general.currencies.sectionTitle')}</h3>

        {/* Base Currency */}
        <div className="mb-6">
          <Label
            htmlFor="settings-baseCurrency"
            descriptionId="settings-baseCurrency-help"
            help={t('general.currencies.baseCurrencyDescription')}
          >
            {t('general.currencies.baseCurrency')}
          </Label>

          <CurrencySelector
            id="settings-baseCurrency"
            aria-describedby="settings-baseCurrency-help"
            value={selectedCurrency}
            onValueChange={setSelectedCurrency}
            placeholder={t('general.currencies.baseCurrencyPlaceholder')}
            className="mt-1 w-full max-w-md mb-3"
          />

          {/* Current vs. New Currency Info */}
          {user && (
            <div className="text-xs text-text-secondary mb-4">
              <p>
                {t('general.currencies.current')}{' '}
                <span className="text-text-primary font-medium">{user.baseCurrency}</span>
              </p>
              {hasChanges && (
                <p className="text-primary mt-1">
                  {t('general.currencies.new')}{' '}
                  <span className="font-medium">{selectedCurrency}</span>
                </p>
              )}
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="border-t border-border mb-6" />

        {/* Secondary Currency Selector — REQ-15.1–REQ-15.4 */}
        <div className="mb-6">
          <Label htmlFor="settings-secondaryCurrency">
            {t('general.currencies.secondaryCurrency')}
          </Label>

          {/* CurrencySelector with prepended "None" option — REQ-15.1, REQ-15.3 */}
          <CurrencySelector
            id="settings-secondaryCurrency"
            aria-describedby="settings-secondaryCurrency-help"
            aria-label={t('general.currencies.secondaryCurrency')}
            allowNone
            noneLabel={t('general.currencies.none')}
            loadingLabel={t('general.currencies.loadingCurrencies')}
            loadErrorLabel={t('general.currencies.loadError')}
            searchPlaceholder={t('general.currencies.searchPlaceholder')}
            noMatchText={t('general.currencies.noMatch')}
            value={secondaryCurrency ?? ''}
            onValueChange={handleSecondaryCurrencyChange}
            disabled={updateSettings.isPending}
            className="mt-1 w-full max-w-md"
          />

          <p id="settings-secondaryCurrency-help" className="mt-2 text-sm text-text-secondary">
            {secondaryCurrency
              ? t('general.currencies.secondaryAmountsNote', { currency: secondaryCurrency })
              : t('general.currencies.secondaryCurrencyDescription')}
          </p>
          {secondarySaveError && (
            <p role="alert" className="text-sm text-error">
              {t('general.currencies.updateError')}
            </p>
          )}
          {secondarySaveSuccess && (
            <div role="status" className="mt-3 flex items-center gap-2 text-sm text-success">
              <Check className="size-4" aria-hidden />
              {secondarySaveSuccess}
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="border-t border-border mb-6" />

        {/* Error Message */}
        {updateBaseCurrency.isError && (
          <Alert variant="error" className="mb-4 text-sm">
            {t('general.currencies.updateError')}
          </Alert>
        )}

        {/* Success Message */}
        {showSuccess && (
          <div
            role="status"
            className="mb-4 p-3 bg-success/10 border border-success/20 rounded-lg flex items-center gap-2"
          >
            <Check className="h-4 w-4 text-success" />
            <p className="text-sm text-success">
              {t('general.currencies.updateSuccess', { currency: selectedCurrency })}
            </p>
          </div>
        )}

        {/* Save Button */}
        <Button
          type="button"
          onClick={handleSave}
          isLoading={updateBaseCurrency.isPending}
          disabled={!hasChanges}
        >
          {t(
            updateBaseCurrency.isPending
              ? 'general.currencies.saving'
              : 'general.currencies.saveChanges'
          )}
        </Button>

        {!hasChanges && (
          <p className="text-xs text-text-muted mt-2">{t('general.currencies.noChanges')}</p>
        )}
      </div>
    </div>
  );
}
