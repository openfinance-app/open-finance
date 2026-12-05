import { type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/**
 * PageHeader component for consistent page titles
 * The Vault: the page title is an engraved plate heading (Marcellus caps)
 */
export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <div
      className={cn('flex flex-wrap items-start justify-between gap-3 sm:gap-4 mb-6', className)}
    >
      <div className="min-w-0 flex-[1_1_16rem]">
        <h1 className="font-display text-[22px] leading-7 lg:text-[26px] lg:leading-8 uppercase tracking-[0.08em] text-text-primary mb-1 [text-wrap:balance]">
          {title}
        </h1>
        {description && <p className="text-sm text-text-secondary">{description}</p>}
      </div>

      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
