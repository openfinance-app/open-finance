import * as React from 'react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { ChevronDown } from 'lucide-react';

/**
 * Accordion components for collapsible content
 */

type AccordionContextType = {
  value?: string;
  onValueChange?: (value: string) => void;
};

const AccordionContext = React.createContext<AccordionContextType>({});

const Accordion = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    value?: string;
    onValueChange?: (value: string) => void;
    defaultValue?: string;
  }
>(({ className, defaultValue, value, onValueChange, ...props }, ref) => {
  const [internalValue, setInternalValue] = React.useState(defaultValue);
  const currentValue = value !== undefined ? value : internalValue;

  const handleValueChange = React.useCallback(
    (newValue: string) => {
      if (value === undefined) {
        setInternalValue(newValue);
      }
      onValueChange?.(newValue);
    },
    [value, onValueChange]
  );

  return (
    <AccordionContext.Provider value={{ value: currentValue, onValueChange: handleValueChange }}>
      <div ref={ref} className={cn('', className)} {...props} />
    </AccordionContext.Provider>
  );
});
Accordion.displayName = 'Accordion';

const ItemContext = React.createContext<{
  panelId: string;
  isOpen: boolean;
  onToggle: () => void;
} | null>(null);

const AccordionItem = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { value: string }
>(({ className, value, children, ...props }, ref) => {
  const { value: current, onValueChange } = React.useContext(AccordionContext);
  const panelId = React.useId();
  const isOpen = current === value;

  return (
    <div ref={ref} className={cn('border-b border-border', className)} {...props}>
      <ItemContext.Provider
        value={{ panelId, isOpen, onToggle: () => onValueChange?.(isOpen ? '' : value) }}
      >
        {children}
      </ItemContext.Provider>
    </div>
  );
});
AccordionItem.displayName = 'AccordionItem';

const AccordionTrigger = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onToggle'> & {
    isOpen?: boolean;
    onToggle?: () => void;
  }
>(({ className, children, isOpen, onToggle, ...props }, ref) => {
  const item = React.useContext(ItemContext);
  const expanded = isOpen ?? item?.isOpen ?? false;
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      size="sm"
      className={cn(
        'w-full justify-between gap-2 px-2 py-2 text-left focus-visible:-outline-offset-2 md:min-h-10',
        className
      )}
      aria-expanded={expanded}
      aria-controls={item?.panelId}
      onClick={onToggle ?? item?.onToggle}
      {...props}
    >
      {children}
      <ChevronDown
        aria-hidden="true"
        className={cn(
          'size-4 transition-transform duration-200 motion-reduce:transition-none',
          expanded && 'rotate-180'
        )}
      />
    </Button>
  );
});
AccordionTrigger.displayName = 'AccordionTrigger';

const AccordionContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { isOpen?: boolean }
>(({ className, children, isOpen, ...props }, ref) => {
  const item = React.useContext(ItemContext);
  const expanded = isOpen ?? item?.isOpen ?? false;
  return (
    <div
      ref={ref}
      id={item?.panelId}
      inert={!expanded}
      aria-hidden={!expanded}
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none',
        expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
      )}
      {...props}
    >
      <div className="min-w-0 overflow-hidden">
        <div className={cn('p-1 pb-4', className)}>{children}</div>
      </div>
    </div>
  );
});
AccordionContent.displayName = 'AccordionContent';

export { Accordion, AccordionItem, AccordionTrigger, AccordionContent };
