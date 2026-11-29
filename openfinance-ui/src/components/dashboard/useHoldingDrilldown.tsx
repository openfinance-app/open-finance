import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { HoldingList } from '@/components/dashboard/HoldingList';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/Dialog';
import type { HoldingContributor } from '@/types/dashboard';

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
        <HoldingList
          contributors={selection.contributors}
          currency={selection.currency}
          getHref={holdingUrl}
        />
      </DialogContent>
    </Dialog>
  );
  return { open, dialog };
}
