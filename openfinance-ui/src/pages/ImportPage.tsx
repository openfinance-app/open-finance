/**
 * ImportPage Component
 * Task 7.1.6: Create ImportPage with file upload interface
 * Task 7.4.9: Updated to use ImportWizard
 *
 * Main page for importing transactions from external files
 */
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useTranslation } from 'react-i18next';
import { FileText, ChevronDown } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { ImportWizard } from '@/components/import/ImportWizard';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useImportConfig, resolveSkroogeJsonEnabled } from '@/hooks/useImportConfig';

export default function ImportPage() {
  const { t } = useTranslation('import');
  useDocumentTitle(t('title'));
  const importConfig = useImportConfig();
  const skroogeJsonEnabled = resolveSkroogeJsonEnabled(importConfig.data, importConfig.isError);

  const formats = skroogeJsonEnabled ? ['qif', 'ofx', 'csv', 'json'] : ['qif', 'ofx', 'csv'];
  const steps = t(skroogeJsonEnabled ? 'howTo.steps' : 'howTo.stepsNoJson', {
    returnObjects: true,
  });

  return (
    <div className="min-h-screen bg-app-bg">
      <div className="max-w-6xl has-[.import-review]:max-w-none has-[.import-review]:px-0 mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Page Header */}
        <PageHeader title={t('title')} description={t('description')} />

        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-y border-border py-2">
          <div className="flex items-center gap-1">
            <FileText className="mr-1 size-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-medium text-text-primary">{t('supportedFormats.title')}</h2>
            <HelpTooltip
              label={t('common:aboutSection', { title: t('supportedFormats.title') })}
              text={formats
                .map(format =>
                  [
                    t(`supportedFormats.${format}.name`),
                    t(`supportedFormats.${format}.description`),
                  ].join(' — ')
                )
                .join('\n')}
            />
          </div>
          <details className="group min-w-0 text-sm">
            <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 text-link">
              {t('howTo.title')}
              <ChevronDown
                className="size-4 shrink-0 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="max-w-prose space-y-2 py-2 text-text-secondary">
              <p>{t('howTo.intro')}</p>
              <ol className="ml-5 list-decimal space-y-1">
                {Array.isArray(steps) &&
                  (steps as string[]).map(step => <li key={step}>{step}</li>)}
              </ol>
            </div>
          </details>
        </div>

        {/* Import Wizard */}
        <div className="mt-5">
          <ImportWizard />
        </div>

        {/* Data Privacy Notice */}
        <div className="mt-8 text-xs text-text-tertiary text-center">
          <p>{t('privacy')}</p>
        </div>
      </div>
    </div>
  );
}
