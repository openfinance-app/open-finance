import { ChevronDown, ChevronUp, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

interface SortButtonProps {
  label: string;
  direction?: 'asc' | 'desc';
  onSort: () => void;
  description?: string;
  className?: string;
}

export function SortButton({ label, direction, onSort, description, className }: SortButtonProps) {
  const Icon =
    direction === 'asc' ? ChevronUp : direction === 'desc' ? ChevronDown : ChevronsUpDown;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-description={description}
      onClick={onSort}
      className={cn(
        'w-full min-w-0 justify-start gap-1 px-2 text-left text-text-secondary hover:text-text-primary',
        className
      )}
    >
      <span>{label}</span>
      <Icon aria-hidden="true" className={cn('size-3.5', direction && 'text-primary')} />
    </Button>
  );
}

/** Place the sort state on the column and the action on a keyboard-operable control. */
export function SortableColumn({
  align = 'left',
  ...props
}: Pick<SortButtonProps, 'label' | 'direction' | 'onSort'> & { align?: 'left' | 'right' }) {
  const { direction } = props;
  return (
    <th
      scope="col"
      className="px-2 py-1"
      aria-sort={
        direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : undefined
      }
    >
      <SortButton
        {...props}
        className={cn(
          'text-[length:inherit] font-semibold tracking-[inherit] uppercase',
          align === 'right' && 'justify-end text-right'
        )}
      />
    </th>
  );
}
