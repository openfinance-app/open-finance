import { useTranslation } from 'react-i18next';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { BankLogo } from '@/components/bank/BankLogo';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import {
  serviceKeys,
  services,
  type BankService,
  type DiscoveredBank,
} from '@/utils/bank-discovery';

export function BankProviderChoices({
  bank,
  additional,
  onCheck,
  noAdditional,
  onBack,
  choose,
}: {
  bank?: DiscoveredBank;
  additional: DiscoveredBank[];
  onCheck?: () => void;
  noAdditional: boolean;
  onBack: () => void;
  choose: (service: BankService) => void;
}) {
  const { t } = useTranslation('bank');
  const { date } = useDateFormatter();
  const options = serviceKeys.filter(
    key => !bank || bank.listed.includes(key) || additional.some(row => row.listed.includes(key))
  );
  const sources = bank?.sources;
  const listed = bank?.listed ?? [];
  const checked = sources?.[listed[0]].checked;
  const sharedDate =
    !additional.length && checked && listed.every(key => sources?.[key].checked === checked);
  const checks =
    sources && !sharedDate
      ? listed.map(key =>
          t('discovery.checked', {
            service: services[key].name,
            date: date(sources[key].checked),
          })
        )
      : [];

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex items-center gap-1.5 text-sm text-text-secondary">
        <p>
          {sharedDate
            ? t('discovery.checkedOn', { date: date(checked) })
            : t(
                !bank
                  ? 'discovery.manualHelp'
                  : sources
                    ? 'discovery.compare'
                    : 'discovery.liveChecked'
              )}
        </p>
        {bank && (
          <HelpTooltip
            text={[
              t('discovery.compareHelp'),
              ...(onCheck ? [t('discovery.checkHelp')] : []),
              ...checks,
            ].join(' ')}
          />
        )}
      </div>
      <ul className="divide-y divide-border border-y border-border">
        {options.map(key => {
          const { name, provider } = services[key];
          const paid = provider === 'SIMPLEFIN';
          const extra = additional.find(row => row.listed.includes(key));
          return (
            <li key={key}>
              <button
                type="button"
                aria-label={t('discovery.connectVia', { service: name })}
                aria-describedby={bank ? 'plan-' + key : `coverage-${key} plan-${key}`}
                onClick={() => choose(key)}
                className="group flex w-full items-center gap-3 text-left px-2 py-3 hover:bg-surface-elevated focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
              >
                <BankLogo name={name} provider={provider} className="size-9 p-1.5" />
                <span className="grid min-w-0 flex-1 items-baseline gap-x-2 gap-y-0.5 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <span className="font-medium break-words">{name}</span>
                  <span id={'plan-' + key} className="text-sm text-text-secondary sm:text-right">
                    {key === 'ENABLE_BANKING' && (extra ?? bank)?.beta && (
                      <span className="text-warning">{t('discovery.beta')} · </span>
                    )}
                    {t(paid ? 'discovery.paid' : 'discovery.free')}
                    {extra && (
                      <span className="block text-xs">
                        {extra.region && t('discovery.region.' + extra.region) + ' · '}
                        {t('discovery.checkedNow')}
                      </span>
                    )}
                  </span>
                  {!bank && (
                    <span
                      id={'coverage-' + key}
                      className="text-xs text-text-secondary text-pretty sm:col-span-2"
                    >
                      {t('discovery.coverage.' + key)}
                    </span>
                  )}
                </span>
                <ChevronRight
                  className="size-4 shrink-0 text-text-secondary group-hover:text-primary"
                  aria-hidden="true"
                />
              </button>
            </li>
          );
        })}
      </ul>
      {noAdditional && (
        <p role="status" className="text-sm text-text-secondary">
          {t('discovery.noAdditional')}
        </p>
      )}
      <div className="flex flex-col-reverse items-start gap-2 sm:flex-row sm:justify-between sm:items-center">
        <Button type="button" variant="ghost" onClick={onBack}>
          <ArrowLeft className="mr-2 size-4" aria-hidden="true" />
          {t(bank ? 'discovery.changeBank' : 'back')}
        </Button>
        {onCheck && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="max-sm:w-full"
            onClick={onCheck}
          >
            {t('discovery.checkOthers')}
          </Button>
        )}
      </div>
    </div>
  );
}
