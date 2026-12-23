import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface SplitPaymentLinkProps {
  transactionId?: number;
  transferLabel?: string;
  onView?: (transactionId: number) => void;
}

/** Navigate between a split payment and one of its transfers without filtering the register. */
export function SplitPaymentLink({ transactionId, transferLabel, onView }: SplitPaymentLinkProps) {
  const { t } = useTranslation('transactions');
  if (transactionId == null || !onView) {
    return transferLabel ? (
      <span className="text-xs font-medium text-accent-blue">{transferLabel}</span>
    ) : null;
  }

  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className={`text-link inline-flex min-h-11 max-w-full items-center gap-1 text-left text-xs font-medium ${
        transferLabel ? 'self-start text-accent-blue md:min-h-6' : 'md:min-h-8'
      }`}
      onClick={() => onView(transactionId)}
    >
      {transferLabel ?? t('splitDetail.viewPayment')}
      <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" />
    </button>
  );
}
