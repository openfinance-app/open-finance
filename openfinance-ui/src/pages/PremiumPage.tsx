import type { ReactElement } from 'react';
import { ArrowUpRight, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardTitle } from '@/components/ui/Card';
import { buttonStyles } from '@/components/ui/button-styles';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { cn } from '@/lib/utils';

// Keep the public EUR offer in sync with of-landing/src/lib/plans.ts.
// Self-hosted installations can compare plans without contacting the cloud.
const plans = ['monthly', 'founder', 'yearly'] as const;
const cents = { monthly: 799, yearly: 7999, founder: 6399 };
const founderLimit = 100;
const benefits = ['hosting', 'backups', 'emails', 'ai'] as const;

export default function PremiumPage(): ReactElement {
  const { t, i18n } = useTranslation('tools');
  useDocumentTitle(t('premium.title'));
  const language = i18n.resolvedLanguage === 'fr' ? 'fr' : 'en';
  const locale = language === 'fr' ? 'fr-FR' : 'en-IE';
  const euros = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  const price = (amount: number): string => euros.format(amount / 100);
  const discount = new Intl.NumberFormat(locale, { style: 'percent' }).format(
    (cents.yearly - cents.founder) / cents.yearly
  );
  const details = {
    monthly: t('premium.monthly.detail'),
    founder: t('premium.founder.detail', { discount, yearly: price(cents.yearly) }),
    yearly: t('premium.yearly.detail', {
      monthly: price(cents.yearly / 12),
      saving: price(cents.monthly * 12 - cents.yearly),
    }),
  };

  return (
    <div className="@container">
      <PageHeader title={t('premium.title')} description={t('premium.description')} />
      <div className="grid gap-4 @3xl:grid-cols-3">
        {plans.map(plan => {
          const featured = plan === 'founder';
          const name = t(`premium.${plan}.name`);
          return (
            <Card
              key={plan}
              role="region"
              aria-labelledby={`plan-${plan}`}
              className={cn(
                'relative flex min-w-0 flex-col overflow-hidden p-5 @5xl:p-6',
                featured && 'border-primary bg-surface-elevated'
              )}
            >
              {featured && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-8 -right-8 size-36 bg-guilloche mask-radial-from-30%"
                />
              )}
              <h2
                id={`plan-${plan}`}
                className="relative font-display text-lg [overflow-wrap:anywhere] tracking-[0.06em] text-text-primary uppercase"
              >
                {name}
              </h2>
              <p className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <strong className="number-display text-3xl tracking-tight text-text-primary @5xl:text-4xl">
                  {price(cents[plan])}
                </strong>
                <span className="text-sm text-text-secondary">{t(`premium.${plan}.period`)}</span>
              </p>
              <p className="mt-3 grow text-sm leading-relaxed text-text-secondary">
                {featured && (
                  <span className="font-semibold text-primary-strong">
                    {t('premium.founder.limit', { count: founderLimit })}{' '}
                  </span>
                )}
                {details[plan]}
              </p>
              <a
                href={`https://www.openfinancecloud.com/${language}?plan=${plan}#waitlist`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonStyles({
                  variant: featured ? 'primary' : 'secondary',
                  className: 'mt-6 gap-2 text-sm',
                })}
              >
                {t('premium.join')}
                <span className="sr-only"> ({name})</span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
            </Card>
          );
        })}
      </div>
      <p className="mt-4 text-sm leading-relaxed text-text-secondary">{t('premium.waitlist')}</p>
      <div className="hairline-brass my-6 h-px" />
      <div className="grid gap-6 @2xl:grid-cols-2 @5xl:gap-12">
        <section>
          <CardTitle as="h2">{t('premium.included')}</CardTitle>
          <ul className="mt-3 space-y-2 text-sm text-text-secondary">
            {benefits.map(benefit => (
              <li key={benefit} className="flex items-start gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                {t(`premium.benefits.${benefit}`)}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <CardTitle as="h2">{t('premium.bankSync')}</CardTitle>
          <p className="mt-3 max-w-prose text-sm leading-relaxed text-text-secondary">
            {t('premium.syncDetails')}
          </p>
        </section>
      </div>
    </div>
  );
}
