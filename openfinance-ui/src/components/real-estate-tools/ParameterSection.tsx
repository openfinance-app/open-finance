import { useId, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AccordionContent, AccordionTrigger } from '@/components/ui/Accordion';
import { CardTitle } from '@/components/ui/Card';

interface ParameterSectionProps {
  icon: LucideIcon;
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}

/** The calculators coordinate which panels open together at wider sizes. */
export function ParameterSection({
  icon: Icon,
  title,
  isOpen,
  onToggle,
  children,
}: ParameterSectionProps) {
  const panelId = useId();
  return (
    <>
      <CardTitle>
        <AccordionTrigger
          aria-controls={panelId}
          isOpen={isOpen}
          onToggle={onToggle}
          className="bg-surface-elevated px-3 font-semibold uppercase tracking-wide"
        >
          <span className="flex items-center gap-2">
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {title}
          </span>
        </AccordionTrigger>
      </CardTitle>
      <AccordionContent id={panelId} isOpen={isOpen} className="pb-1 pt-3">
        {children}
      </AccordionContent>
    </>
  );
}
