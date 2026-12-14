import { useTranslation } from 'react-i18next';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import type { DateRange } from '@/utils/dashboard-period';

interface PeriodLabelProps {
  children: string;
  range?: DateRange;
}

/** Compact period caption with the exact selected dates on hover, focus or tap. */
export default function PeriodLabel({ children, range }: PeriodLabelProps) {
  const { t } = useTranslation('dashboard');
  const { date } = useDateFormatter();

  if (!range) return <>{children}</>;

  return (
    <HelpTooltip
      caption={children}
      text={t('period.selectedRange', { from: date(range.from), to: date(range.to) })}
    />
  );
}
