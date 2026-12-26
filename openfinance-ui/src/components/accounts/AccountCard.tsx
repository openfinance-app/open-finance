import { activateRecord } from '@/utils/activate-record';
import { RecordTitleButton } from '@/components/RecordTitleButton';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { LinkedText } from '@/components/ui/LinkedText';
import { decimalValue } from '@/utils/exact-decimal';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
import { AccountBalanceBreakdown } from '@/components/accounts/AccountBalanceBreakdown';
import { AccountSyncBadge } from '@/components/bank/AccountSyncBadge';
import type { BankSyncStatus } from '@/utils/bank-status';
/**
 * AccountCard Component
 * Task 2.2.11: Create AccountCard component with edit/delete
 * Task 2.5.12: Updated to display institution logo
 *
 * Displays account information in a card format
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import {
  Edit2,
  Trash2,
  Wallet,
  CreditCard,
  PiggyBank,
  LockKeyhole,
  TrendingUp,
  Banknote,
  Package,
  TrendingUp as TrendingIcon,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { holdsInvestments, type Account, type AccountType } from '@/types/account';
import { useInterestEstimate } from '@/hooks/useAccounts';
import { cn } from '@/lib/utils';

interface AccountCardProps {
  account: Account;
  bankStatus?: BankSyncStatus;
  className?: string;
  style?: React.CSSProperties;
  onEdit: (account: Account) => void;
  onDelete: (account: Account) => void;
  onClose?: (account: Account) => void;
  onReopen?: (account: Account) => void;
  /** Called when the card body is clicked to open the detail view */
  onViewDetail?: (account: Account) => void;
}

// Icon mapping for account types
const accountTypeIcons: Record<AccountType, React.ReactNode> = {
  CHECKING: <Wallet className="h-5 w-5" />,
  SAVINGS: <PiggyBank className="h-5 w-5" />,
  LOCKED_SAVINGS: <LockKeyhole className="h-5 w-5" />,
  CREDIT_CARD: <CreditCard className="h-5 w-5" />,
  INVESTMENT: <TrendingUp className="h-5 w-5" />,
  CASH: <Banknote className="h-5 w-5" />,
  OTHER: <Package className="h-5 w-5" />,
};

export function AccountCard({
  account,
  bankStatus,
  className,
  style,
  onEdit,
  onDelete,
  onClose,
  onReopen,
  onViewDetail,
}: AccountCardProps) {
  const isNegative = account.balance < 0;
  const isClosed = !account.isActive;
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(account.currency);
  const { t } = useTranslation('accounts');
  const { t: tc } = useTranslation('common');

  const { data: interestData } = useInterestEstimate(account.isInterestEnabled ? account.id : null);

  return (
    <Card
      className={cn(
        'selection-item record-card group grid grid-cols-1 min-w-0 cursor-pointer p-4 transition-colors duration-200 hover:bg-surface-elevated sm:p-6',
        className
      )}
      style={style}
      onClick={
        onViewDetail ? event => activateRecord(event, () => onViewDetail(account)) : undefined
      }
    >
      {/* Keep containment on the two sections so the card can share its rows with its neighbor. */}
      <div className="@container grid grid-cols-[auto_minmax(0,1fr)_auto] content-start items-start gap-x-2 pb-4 sm:gap-x-4">
        {/* Box-door tile — machined slot with brass mechanism */}
        <div className="flex h-10 w-10 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-elevated shadow-slot text-primary transition-colors duration-200 group-hover:text-brass-bright">
          {account.institution?.logo ? (
            <img
              src={account.institution.logo}
              alt=""
              className="h-8 w-8 rounded object-contain bg-surface"
            />
          ) : (
            accountTypeIcons[account.type]
          )}
        </div>

        <div className="min-w-0 @max-[13rem]:col-span-full @max-[13rem]:mt-2">
          <h3 className="font-display text-base uppercase tracking-[0.06em] text-text-primary [overflow-wrap:anywhere]">
            {onViewDetail ? (
              <RecordTitleButton
                onActivate={() => onViewDetail(account)}
                className="rounded-sm text-start uppercase focus-visible:outline-2 focus-visible:outline-primary"
              >
                {account.name}
              </RecordTitleButton>
            ) : (
              account.name
            )}
          </h3>
          <p className="plate-label mt-1">{t(`form.types.${account.type}`)}</p>
        </div>

        <div className="flex items-start gap-1 @max-[13rem]:col-start-3 @max-[13rem]:row-start-1">
          <SelectionCheckbox id={account.id} className="size-11" />
          <RecordActionsMenu
            name={account.name}
            identifier={`account-${account.id}`}
            actions={[
              {
                label: tc('aria.editAccount'),
                icon: Edit2,
                onSelect: () => onEdit(account),
                disabled: !!account.liabilityConvertedAt,
              },
              isClosed &&
                onReopen &&
                !account.liabilityConvertedAt && {
                  label: t('card.reopen'),
                  icon: RotateCcw,
                  onSelect: () => onReopen(account),
                },
              !isClosed &&
                onClose && {
                  label: tc('aria.closeAccount'),
                  icon: XCircle,
                  onSelect: () => onClose(account),
                },
              {
                label: tc('aria.deleteAccount'),
                icon: Trash2,
                onSelect: () => onDelete(account),
                destructive: true,
                disabled: !!account.liabilityConvertedAt,
              },
            ]}
          />
        </div>
        {(account.institution || bankStatus) && (
          <div className="col-start-2 col-end-4 @max-[13rem]:col-span-full mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {account.institution && (
              <p className="truncate text-sm text-text-tertiary">{account.institution.name}</p>
            )}
            {bankStatus && <AccountSyncBadge status={bankStatus} account={account} />}
          </div>
        )}
        {account.description && (
          <p className="col-start-2 col-end-4 @max-[13rem]:col-span-full mt-2 line-clamp-2 whitespace-pre-line text-sm text-text-tertiary">
            <LinkedText text={account.description} />
          </p>
        )}
      </div>

      <div className="@container min-w-0 border-t border-border pt-4">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          {/* Left: balance */}
          <div className="min-w-0">
            <p className="plate-label mb-1.5">
              {t(holdsInvestments(account.type) ? 'card.totalValue' : 'card.balance')}
            </p>
            <div
              className={cn(
                'text-2xl @max-[13rem]:text-xl font-bold font-mono',
                isNegative ? 'text-error' : 'text-text-primary'
              )}
            >
              {/* Reference REQ-7.1, REQ-7.3: Display account balance with base and secondary currency tooltip */}
              <ConvertedAmount
                amount={decimalValue(account, 'balance') ?? account.balance}
                currency={account.currency}
                convertedAmount={
                  decimalValue(account, 'balanceInBaseCurrency') ?? account.balanceInBaseCurrency
                }
                baseCurrency={account.baseCurrency}
                exchangeRate={decimalValue(account, 'exchangeRate') ?? account.exchangeRate}
                isConverted={account.isConverted}
                secondaryAmount={
                  decimalValue(account, 'balanceInSecondaryCurrency') ??
                  account.balanceInSecondaryCurrency
                }
                secondaryCurrency={account.secondaryCurrency}
                animate
              />
            </div>
            <AccountBalanceBreakdown account={account} />
          </div>

          {/* Right: interest stats (only when enabled) */}
          {account.isInterestEnabled && (
            <div className="ms-auto max-w-full space-y-1 pt-0.5 text-right">
              {/* Lifetime interest */}
              <div>
                <p className="text-xs text-text-muted leading-none mb-0.5">
                  {t('card.totalEarned')}
                </p>
                <p className="text-sm font-mono font-medium text-text-secondary">
                  <CurrencyAmount
                    amount={
                      decimalValue(interestData, 'historicalAccumulated') ??
                      interestData?.historicalAccumulated ??
                      0
                    }
                    currency={account.currency}
                    secondaryAmount={convert(
                      decimalValue(interestData, 'historicalAccumulated') ??
                        interestData?.historicalAccumulated ??
                        0
                    )}
                    secondaryCurrency={secCurrency}
                    secondaryExchangeRate={secondaryExchangeRate}
                    inline
                    baseCurrency={account.baseCurrency}
                    exchangeRate={decimalValue(account, 'exchangeRate') ?? account.exchangeRate}
                    isConverted={account.isConverted}
                  />
                </p>
              </div>
              {/* Projection */}
              <div>
                <p className="text-xs text-text-muted leading-none mb-0.5">
                  {t('card.projectedNet')}
                </p>
                <p className="text-sm font-mono font-semibold text-success flex items-center justify-end gap-1">
                  <TrendingIcon className="h-3 w-3" />
                  <CurrencyAmount
                    amount={decimalValue(interestData, 'estimate') ?? interestData?.estimate ?? 0}
                    currency={account.currency}
                    secondaryAmount={convert(
                      decimalValue(interestData, 'estimate') ?? interestData?.estimate ?? 0
                    )}
                    secondaryCurrency={secCurrency}
                    secondaryExchangeRate={secondaryExchangeRate}
                    inline
                    baseCurrency={account.baseCurrency}
                    exchangeRate={decimalValue(account, 'exchangeRate') ?? account.exchangeRate}
                    isConverted={account.isConverted}
                  />
                </p>
              </div>
            </div>
          )}
        </div>

        {!account.isActive && (
          <div className="mt-3 rounded-md bg-surface-elevated px-2 py-1 text-xs font-medium text-text-muted">
            {t('card.inactive')}
          </div>
        )}
      </div>
    </Card>
  );
}
