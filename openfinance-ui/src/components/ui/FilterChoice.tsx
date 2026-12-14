import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';

export function FilterChoice({
  children,
  selected,
  className,
  onClick,
}: {
  children: ReactNode;
  selected: boolean;
  className?: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="choice"
      aria-pressed={selected}
      onClick={onClick}
      className={cn('min-w-0', className)}
    >
      {children}
    </Button>
  );
}
