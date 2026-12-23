import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface SplitPaymentLinkProps {
  paymentId?: number;
  onView?: (paymentId: number) => void;
}

/** Open the payment in the current register, even when its account is filtered out. */
export function SplitPaymentLink({ paymentId, onView }: SplitPaymentLinkProps) {
  const { t } = useTranslation('transactions');
  if (paymentId == null || !onView) return null;

  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="text-link inline-flex min-h-11 max-w-full items-center gap-1 text-left text-xs font-medium md:min-h-8"
      onClick={() => onView(paymentId)}
    >
      {t('splitDetail.viewPayment')}
      <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" />
    </button>
  );
}
