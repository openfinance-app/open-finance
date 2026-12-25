import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LucideIcon } from 'lucide-react';
import { AccordionTrigger } from '@/components/ui/Accordion';
import { cn } from '@/lib/utils';

interface MovementGroupProps {
  title: string;
  icon: LucideIcon;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  reveal: boolean;
  children: () => ReactNode;
}

// Restored tabs already have a saved scroll position. Only reveal groups opened by the user.
function revealGroup(section: HTMLElement | null): void {
  section?.scrollIntoView?.({ block: 'nearest' });
}

/** A collapsible transaction list shared by property and loan details. */
export function MovementGroup({
  title,
  icon: Icon,
  count,
  expanded,
  onToggle,
  reveal,
  children,
}: MovementGroupProps) {
  const { t } = useTranslation('common');
  const id = useId();
  return (
    <section
      ref={reveal ? revealGroup : undefined}
      className={cn(
        'flex flex-col border-t border-border last-of-type:border-b',
        // Let long histories share the space left by the headings, with room for two rows.
        expanded && count > 2 ? 'min-h-44 md:min-h-38' : 'shrink-0'
      )}
    >
      <h4 className="shrink-0">
        <AccordionTrigger
          isOpen={expanded}
          onToggle={onToggle}
          aria-controls={id}
          aria-description={t('movementEntries', { count })}
          className="min-h-12 rounded-none gap-3 px-2 font-semibold md:min-h-12 sm:px-4"
        >
          <Icon aria-hidden="true" className="size-4 text-text-secondary" />
          <span className="flex-1">{title}</span>
          <span aria-hidden="true" className="text-sm font-normal tabular-nums text-text-secondary">
            {count}
          </span>
        </AccordionTrigger>
      </h4>
      <div
        id={id}
        hidden={!expanded}
        role="region"
        aria-label={title}
        tabIndex={0}
        className="max-h-[min(20rem,40dvh)] divide-y divide-border overflow-y-auto border-t border-border [scrollbar-gutter:stable] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        {expanded && children()}
      </div>
    </section>
  );
}

/** Keep the linked description flexible and align amounts at the trailing edge. */
export function MovementItem({ children, amount }: { children: ReactNode; amount: ReactNode }) {
  return (
    <div className="group relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 py-3 transition-colors hover:bg-surface-elevated sm:px-4 md:py-2">
      {children}
      <div className="relative ml-auto max-w-full text-right font-mono text-sm font-semibold tabular-nums text-text-primary">
        {amount}
      </div>
    </div>
  );
}
