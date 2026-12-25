import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { detailBodyClass } from '@/components/ui/DetailPanel';
import { SectionTab } from '@/components/ui/SectionTab';
import { useViewScroll } from '@/hooks/useViewScroll';
import { cn } from '@/lib/utils';

interface DetailTabsProps<T extends string> {
  viewKey: string;
  label: string;
  tabs: readonly { key: T; label: string; icon?: ReactNode; help?: string }[];
  activeTab: T;
  onChange: (tab: T) => void;
  autoFocusTab?: T;
  bodyClassName?: string;
  children: ReactNode;
}

export function DetailTabs<T extends string>({
  viewKey,
  label,
  tabs,
  activeTab,
  onChange,
  autoFocusTab,
  bodyClassName,
  children,
}: DetailTabsProps<T>) {
  const navigation = useRef<HTMLElement>(null);
  const scrollField = `${viewKey}:${activeTab}:scroll`;
  useLayoutEffect(() => {
    const nav = navigation.current;
    if (!nav) return;
    const revealSelection = () =>
      nav.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({
        inline: 'nearest',
        block: 'nearest',
      });
    revealSelection();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(revealSelection);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [activeTab, tabs.length]);

  return (
    <>
      {tabs.length > 0 && (
        <nav
          ref={navigation}
          aria-label={label}
          className="mx-4 flex shrink-0 scroll-px-2 overflow-x-auto overscroll-x-contain border-b border-border pe-1 sm:mx-6"
        >
          {tabs.map(tab => (
            <SectionTab
              key={tab.key}
              help={tab.help}
              selected={tab.key === activeTab}
              autoFocus={tab.key === autoFocusTab}
              onClick={() => onChange(tab.key)}
            >
              {tab.icon}
              {tab.label}
            </SectionTab>
          ))}
        </nav>
      )}
      <DetailTabBody
        key={scrollField}
        field={scrollField}
        label={tabs.find(tab => tab.key === activeTab)?.label ?? label}
        className={bodyClassName}
      >
        {children}
      </DetailTabBody>
    </>
  );
}

/** Save the old pane's scroll before a shorter tab can clamp it to zero. */
function DetailTabBody({
  field,
  label,
  className,
  children,
}: {
  field: string;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const scrollRef = useViewScroll(field);
  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn(
        detailBodyClass,
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
        className
      )}
    >
      {children}
    </div>
  );
}
