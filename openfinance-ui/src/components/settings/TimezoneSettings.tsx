import { Label } from '@/components/ui/Label';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { useUserSettings, useUpdateUserSettings } from '@/hooks/useUserSettings';
import { availableTimezones, resolveTimezone } from '@/utils/timezone';

export function TimezoneSettings() {
  const { t } = useTranslation('settings');
  const { data: settings } = useUserSettings();
  const updateSettings = useUpdateUserSettings();
  const id = useId();
  const timezone = resolveTimezone(settings?.timezone, settings?.useDeviceTimezone ?? true);
  const zones = useMemo(() => availableTimezones(settings?.timezone), [settings?.timezone]);
  const value = settings?.useDeviceTimezone === false ? settings.timezone : '__device__';
  const [status, setStatus] = useState<'saved' | 'error' | null>(null);

  const changeTimezone = (selected: string): void => {
    setStatus(null);
    updateSettings.mutate(
      selected === '__device__'
        ? { useDeviceTimezone: true }
        : { useDeviceTimezone: false, timezone: selected },
      { onSuccess: () => setStatus('saved'), onError: () => setStatus('error') }
    );
  };

  return (
    <div className="bg-surface rounded-lg p-6 border border-border min-w-0">
      <Label htmlFor={id} className="mb-2 block text-text-secondary">
        {t('display.timezone.label')}
      </Label>
      <p id={`${id}-help`} className="mb-4 text-xs text-text-muted">
        {t('display.timezone.description')}
      </p>
      <SearchableSelect
        id={id}
        value={value}
        onValueChange={changeTimezone}
        disabled={updateSettings.isPending}
        aria-describedby={`${id}-help ${id}-zone`}
        className="min-h-11 max-w-full text-base"
        options={[
          { value: '__device__', label: t('display.timezone.device') },
          ...zones.map(zone => ({
            value: zone,
            label: zone.replaceAll('_', ' '),
            keywords: [zone],
          })),
        ]}
      />
      <p id={`${id}-zone`} className="mt-2 text-xs text-text-muted break-words">
        {t('display.timezone.current', { timezone })}
      </p>
      {status && (
        <p
          role={status === 'error' ? 'alert' : 'status'}
          className={`mt-2 text-sm ${status === 'error' ? 'text-error' : 'text-text-secondary'}`}
        >
          {t(`display.timezone.${status === 'error' ? 'updateError' : 'updateSuccess'}`)}
        </p>
      )}
    </div>
  );
}
