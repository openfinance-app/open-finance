import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  CirclePause,
  CloudAlert,
  CloudOff,
  Clock3,
  LockKeyhole,
  type LucideIcon,
} from 'lucide-react';
import { BankSyncIcon } from '@/components/icons/financial-icons';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { bankConnectionPath, bankStatusColor } from '@/constants/bank';
import { cn } from '@/lib/utils';
import type { Account } from '@/types/account';
import type { BankSyncStatus } from '@/utils/bank-status';

const statusIcons: Record<BankSyncStatus, LucideIcon> = {
  ready: BankSyncIcon,
  paused: CirclePause,
  authorizing: Clock3,
  verification: CloudAlert,
  polling: Clock3,
  attention: CloudAlert,
  reconnect: CloudOff,
  locked: LockKeyhole,
  unavailable: CloudOff,
  unknown: CloudAlert,
};

export function AccountSyncBadge({
  status,
  account,
}: {
  status: BankSyncStatus;
  account?: Pick<Account, 'id' | 'name'>;
}) {
  const { t } = useTranslation(['bank', 'transactions']);
  const Icon = statusIcons[status];
  const label = t('transactions:list.badges.bankSynced') + ' · ' + t('status.' + status);
  const classes = cn(
    'inline-flex h-6 shrink-0 items-center justify-center self-center rounded-md border border-current/30 bg-current/10 px-2 transition-colors hover:bg-current/20',
    bankStatusColor[status]
  );

  // The detail dialog already has a separate, named management link.
  if (!account) return <HelpTooltip icon={Icon} text={label} className={classes} />;

  return (
    <HelpTooltip side="bottom" text={label + '\n' + t('manageConnection')}>
      <Link
        to={bankConnectionPath(account.id)}
        aria-label={t('manageAccountConnection', { name: account.name, status: label })}
        className={cn(
          classes,
          'relative focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1.5 pointer-coarse:after:-inset-y-2.5'
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
      </Link>
    </HelpTooltip>
  );
}
