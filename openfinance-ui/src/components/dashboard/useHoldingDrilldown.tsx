import { useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/Dialog';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import type { HoldingContributor } from '@/types/dashboard';
import { decimalValue } from '@/utils/exact-decimal';

interface Breakdown {
  title: string;
  currency: string;
  contributors: HoldingContributor[];
}

function holdingUrl({ kind, id }: HoldingContributor): string {
  if (kind === 'ASSET') return `/assets?highlight=${id}`;
  return `/${kind === 'ACCOUNT' ? 'accounts' : 'liabilities'}?recordId=${id}`;
}

export function useHoldingDrilldown() {
  const { t } = useTranslation('dashboard');
  const navigate = useNavigate();
  const [selection, setSelection] = useState<Breakdown | null>(null);
  const trigger = useRef<HTMLElement | SVGElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  function open(title: string, contributors: HoldingContributor[], currency: string) {
    if (contributors.length === 1) {
      navigate(holdingUrl(contributors[0]));
    } else if (contributors.length > 1) {
      const active = document.activeElement;
      trigger.current =
        active instanceof HTMLElement || active instanceof SVGElement ? active : null;
      setSelection({ title, currency, contributors });
    }
  }

  const dialog = selection && (
    <Dialog
      open
      onOpenChange={visible => {
        if (!visible) setSelection(null);
      }}
    >
      <DialogContent
        className="flex flex-col overflow-hidden"
        onOpenAutoFocus={event => {
          event.preventDefault();
          titleRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          trigger.current?.focus();
        }}
      >
        <DialogTitle ref={titleRef} tabIndex={-1} className="pr-6 outline-none!">
          {selection.title}
        </DialogTitle>
        <div className="min-h-0 overflow-y-auto">
          {(['ACCOUNT', 'ASSET', 'LIABILITY'] as const).map(kind => {
            const items = selection.contributors.filter(item => item.kind === kind);
            if (!items.length) return null;
            return (
              <section key={kind} className="mb-4 last:mb-0">
                <h3 className="plate-label mb-1">
                  {t(`contributors.${kind}`, { count: items.length })}
                </h3>
                <ul className="divide-y divide-border">
                  {items.map(item => (
                    <li key={item.id}>
                      <Link
                        to={holdingUrl(item)}
                        className="flex min-h-11 items-center gap-2 rounded px-2 py-2 hover:bg-surface-elevated focus-visible:outline-primary"
                      >
                        <span className="min-w-0 flex-1 break-words text-sm">{item.name}</span>
                        {item.value != null && (
                          <span className="font-mono text-sm">
                            <ConvertedAmount
                              amount={decimalValue(item, 'value') ?? item.value}
                              currency={selection.currency}
                              inline
                            />
                          </span>
                        )}
                        <ChevronRight
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-text-muted"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
  return { open, dialog };
}
