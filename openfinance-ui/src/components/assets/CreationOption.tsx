import { useId } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';

interface CreationOptionProps {
  label: string;
  description: string;
  icon?: LucideIcon;
  onSelect: () => void;
}

/** Explain the effect on payments and ownership before a flow is selected. */
export function CreationOption({ label, description, icon: Icon, onSelect }: CreationOptionProps) {
  const descriptionId = useId();
  return (
    <Button
      type="button"
      variant="outline"
      className="w-full justify-start gap-3 px-3 py-2.5 text-left text-sm hover:border-primary"
      onClick={onSelect}
      aria-label={label}
      aria-describedby={descriptionId}
    >
      {Icon && <Icon aria-hidden="true" className="size-5 text-primary" />}
      <span className="min-w-0">
        {label}
        <span className="mt-0.5 block font-normal text-text-secondary" id={descriptionId}>
          {description}
        </span>
      </span>
    </Button>
  );
}
