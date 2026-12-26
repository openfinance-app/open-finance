import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { HelpTooltip } from '@/components/ui/HelpTooltip';

export function AIEditBadge() {
  const { t } = useTranslation('transactions');
  return <HelpTooltip icon={Sparkles} text={t('aiReview.badge')} className="text-info" />;
}
