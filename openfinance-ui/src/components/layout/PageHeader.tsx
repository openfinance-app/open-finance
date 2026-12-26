import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  title: string;
  /** Optional context for the page. Keep live status and links in description. */
  help?: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/**
 * PageHeader component for consistent page titles
 * The Vault: the page title is an engraved plate heading (Marcellus caps)
 */
export function PageHeader({ title, help, description, actions, className }: PageHeaderProps) {
  const { t } = useTranslation('common');
  return (
    <div
      className={cn('mb-6 flex flex-wrap items-center justify-between gap-3 sm:gap-4', className)}
    >
      <div className="min-w-0 flex-[1_1_16rem]">
        <div className="flex items-center gap-1.5">
          <h1 className="min-w-0 font-display text-[22px] leading-7 lg:text-[26px] lg:leading-8 uppercase tracking-[0.08em] text-text-primary [text-wrap:balance] [overflow-wrap:anywhere]">
            {title}
          </h1>
          {help && <HelpTooltip label={t('aboutSection', { title })} text={help} />}
        </div>
        {description && <p className="mt-1 text-sm text-text-secondary">{description}</p>}
      </div>

      {actions && (
        <div className="page-actions flex max-w-full flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
