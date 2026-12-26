/**
 * RealEstateToolsHub Component
 *
 * Landing page for real estate tools
 * Provides navigation to Buy/Rent Comparator and Rental Simulator
 * Requirements: REQ-4.1.1
 */

import { HelpTooltip } from '@/components/ui/HelpTooltip';
import React from 'react';
import { useNavigate } from 'react-router';
import { Calculator, Building2, ArrowRight, BarChart3, Home, Key, Lock } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/layout/PageHeader';
import { useCountryToolConfig } from '@/hooks/useCountryToolConfig';
import { useTranslation } from 'react-i18next';

export const RealEstateToolsHub: React.FC = () => {
  const navigate = useNavigate();
  const { t } = useTranslation('realEstate');
  const { isPropertyRentalAvailable, countryCode } = useCountryToolConfig();

  const tools = [
    {
      id: 'buy-rent',
      title: t('toolsHub.buyRent.title'),
      description: t('toolsHub.buyRent.description'),
      icon: <Home className="h-8 w-8" />,
      secondaryIcon: <Key className="h-6 w-6" />,
      path: '/real-estate/tools/buy-rent',
      features: [
        t('toolsHub.buyRent.feature1'),
        t('toolsHub.buyRent.feature2'),
        t('toolsHub.buyRent.feature3'),
        t('toolsHub.buyRent.feature4'),
      ],
      color: 'bg-primary/10 text-primary border-primary/20',
      buttonVariant: 'default' as const,
      locked: false,
    },
    {
      id: 'rental-simulator',
      title: t('toolsHub.rental.title'),
      description: t('toolsHub.rental.description'),
      icon: <Building2 className="h-8 w-8" />,
      secondaryIcon: <BarChart3 className="h-6 w-6" />,
      path: '/real-estate/tools/rental',
      features: [
        t('toolsHub.rental.feature1'),
        t('toolsHub.rental.feature2'),
        t('toolsHub.rental.feature3'),
        t('toolsHub.rental.feature4'),
      ],
      color: 'bg-success/10 text-success border-success/20',
      buttonVariant: 'outline' as const,
      locked: !isPropertyRentalAvailable,
    },
  ];

  return (
    <div className="container mx-auto xl:px-4 xl:py-8 max-w-6xl">
      <PageHeader title={t('toolsHub.pageTitle')} description={t('toolsHub.pageDescription')} />

      {/* Tools Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mt-5">
        {tools.map(tool => (
          <Card
            key={tool.id}
            className={`record-card relative flex min-w-0 flex-col overflow-hidden ${tool.locked ? 'border-border bg-surface' : tool.color}`}
          >
            {/* France-only lock overlay */}
            {tool.locked && (
              <div className="mx-6 mt-4 flex w-fit max-w-full items-center gap-1.5 text-xs font-medium text-text-secondary">
                <Lock className="h-3 w-3" />
                {t('toolsHub.franceOnly')}
              </div>
            )}
            <CardHeader className={tool.locked ? 'pt-3 pb-3' : 'pb-3'}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="p-3 rounded-lg bg-background/80">{tool.icon}</div>
                  <div className="p-2 rounded-lg bg-background/60">{tool.secondaryIcon}</div>
                </div>
              </div>
              <CardTitle className="mt-3 text-xl text-text-primary">{tool.title}</CardTitle>
              <CardDescription className="text-sm text-text-secondary">
                {tool.description}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-4">
              {/* Features List */}
              <ul className="space-y-2 text-text-secondary">
                {tool.features.map((feature, index) => (
                  <li key={index} className="flex items-center gap-2 text-sm">
                    <div className="size-1.5 shrink-0 rounded-full bg-current" />
                    {feature}
                  </li>
                ))}
              </ul>

              {/* Unavailability notice for locked tools */}
              {tool.locked && (
                <p className="text-sm text-muted-foreground bg-muted rounded-md px-3 py-2">
                  {t('toolsHub.franceOnlyNotice', { country: countryCode })}
                </p>
              )}

              {/* Action Button */}
              <Button
                size="lg"
                variant={tool.locked ? 'secondary' : tool.buttonVariant}
                className="mt-auto w-full px-3 text-base"
                disabled={tool.locked}
                onClick={() => !tool.locked && navigate(tool.path)}
              >
                {tool.locked ? (
                  <>
                    <Lock className="mr-2 h-4 w-4" />
                    {t('toolsHub.unavailableForCountry')}
                  </>
                ) : (
                  <>
                    <Calculator className="mr-2 h-4 w-4" />
                    {t('toolsHub.openSimulator')}
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Information Section */}
      <section className="mt-6 border-t border-border pt-4">
        <div className="flex items-center gap-1">
          <h2 className="plate-label">{t('toolsHub.howToUse')}</h2>
          <HelpTooltip text={t('toolsHub.tip')} />
        </div>
        <div className="mt-2 grid gap-2 md:grid-cols-2 md:gap-5">
          {(['step1', 'step2'] as const).map(step => (
            <div key={step} className="text-sm">
              <h3 className="font-medium">{t(`toolsHub.${step}Title`)}</h3>
              <p className="mt-1 text-text-secondary">{t(`toolsHub.${step}Description`)}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Legal Disclaimer */}
      <p className="text-xs text-muted-foreground text-center mt-8">{t('toolsHub.disclaimer')}</p>
    </div>
  );
};

export default RealEstateToolsHub;
