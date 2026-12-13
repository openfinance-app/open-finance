import { useTranslation } from 'react-i18next';
import { BankSyncIcon } from '@/components/icons/financial-icons';
import { HelpTooltip } from '@/components/ui/HelpTooltip';

export function BankSyncBadge() {
  const { t } = useTranslation('transactions');
  return (
    <HelpTooltip
      icon={BankSyncIcon}
      text={t('list.badges.bankSynced')}
      className="h-6 shrink-0 self-center rounded-md border border-primary/30 bg-primary/10 px-2 text-primary hover:bg-primary/20 hover:text-primary"
    />
  );
}
