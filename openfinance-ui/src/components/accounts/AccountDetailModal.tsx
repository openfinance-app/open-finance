import { LinkedText } from '@/components/ui/LinkedText';
import { apiErrorMessage } from '@/utils/api-error';
import { decimalValue } from '@/utils/exact-decimal';
import { FormDialog } from '@/components/ui/FormDialog';
import { useAnimatedClose } from '@/hooks/useAnimatedClose';
import { buildTransactionsLink } from '@/utils/navigation';
import { useViewScroll } from '@/hooks/useViewScroll';
import { useViewState } from '@/hooks/useViewState';
import { AccountBalanceBreakdown } from '@/components/accounts/AccountBalanceBreakdown';
import { useDateFormatter } from '@/hooks/useDateFormatter';
/**
 * AccountDetailModal Component
 *
 * Modal displaying detailed account information with tabbed sections:
 * - Overview: balance history chart + recent transactions
 * - Interest: interest rate variations (when enabled)
 * - Attachments: file attachments for the account
 *
 * Follows the same hand-rolled overlay pattern as AssetDetailModal.
 */
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  X,
  Edit2,
  Wallet,
  CreditCard,
  PiggyBank,
  LockKeyhole,
  TrendingUp,
  Banknote,
  Package,
  ArrowUpRight,
} from 'lucide-react';
import { Link } from 'react-router';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Button } from '@/components/ui/Button';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { AttachmentList, AttachmentUpload } from '@/components/attachments';
import { AttachmentEntityType } from '@/types/attachment';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { TransactionAmount } from '@/components/transactions/TransactionAmount';
import { BankSyncBadge } from '@/components/transactions/BankSyncBadge';
import { bankConnectionPath } from '@/constants/bank';
import { InterestRateVariationsSection } from './InterestRateVariationsSection';
import { AccountForm } from './AccountForm';
import { useAccount, useAccountBalanceHistory, useUpdateAccount } from '@/hooks/useAccounts';
import { useTransactions } from '@/hooks/useTransactions';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useCurrencyDisplay } from '@/context/CurrencyDisplayContext';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { cn } from '@/lib/utils';
import { holdsInvestments, type AccountType, type AccountRequest } from '@/types/account';

// ─── Icon + name maps ───────────────────────────────────────────────────────

const accountTypeIcons: Record<AccountType, React.ReactNode> = {
  CHECKING: <Wallet className="h-5 w-5" />,
  SAVINGS: <PiggyBank className="h-5 w-5" />,
  LOCKED_SAVINGS: <LockKeyhole className="h-5 w-5" />,
  CREDIT_CARD: <CreditCard className="h-5 w-5" />,
  INVESTMENT: <TrendingUp className="h-5 w-5" />,
  CASH: <Banknote className="h-5 w-5" />,
  OTHER: <Package className="h-5 w-5" />,
};

const periodOptions = [
  { value: '1M', label: '1M' },
  { value: '3M', label: '3M' },
  { value: '6M', label: '6M' },
  { value: '1Y', label: '1Y' },
  { value: 'ALL', label: 'All' },
];

// ─── Props ───────────────────────────────────────────────────────────────────

interface AccountDetailModalProps {
  accountId: number;
  bankLinked?: boolean;
  onClose: () => void;
  onEdit?: () => void;
}

// ─── Component ───────────────────────────────────────────────────────────────

type Tab = 'overview' | 'interest' | 'attachments';

export function AccountDetailModal({
  accountId,
  bankLinked,
  onClose: onClosed,
  onEdit,
}: AccountDetailModalProps) {
  const { onClose, closing, onAnimationEnd } = useAnimatedClose(onClosed);
  const [period, setPeriod] = useViewState(`account:${accountId}:period`, '3M');
  const detailScrollRef = useViewScroll(`account:${accountId}:scroll`);
  const [activeTab, setActiveTab] = useViewState<Tab>(`account:${accountId}:tab`, 'overview');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const { format: formatCurrency } = useFormatCurrency();
  const { t: tc } = useTranslation('common');
  const { date: formatDate } = useDateFormatter();
  const { t } = useTranslation('accounts');
  const { displayMode } = useCurrencyDisplay();

  const { data: account, isLoading: isLoadingAccount } = useAccount(accountId);
  const institutionSettingsPath = `/institutions?${new URLSearchParams({
    search: account?.institution?.name ?? '',
  })}`;
  const updateAccount = useUpdateAccount();
  const { data: balanceHistory, isLoading: isLoadingHistory } = useAccountBalanceHistory(
    accountId,
    period
  );
  const { data: transactionsData, isLoading: isLoadingTransactions } = useTransactions({
    accountId,
    size: 10,
    sort: 'date,desc',
  });

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !isEditModalOpen) onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose, isEditModalOpen]);

  const handleEditSubmit = async (data: AccountRequest) => {
    if (!account) return;
    setSaveError(null);
    try {
      await updateAccount.mutateAsync({ id: account.id, data });
      setIsEditModalOpen(false);
      onEdit?.();
    } catch (err) {
      setSaveError(apiErrorMessage(err, t('common:errors.saveFailed')));
    }
  };

  const nativeCurrencies = new Set(
    balanceHistory?.map(point => point.currency ?? account?.currency)
  );
  const plotBase = displayMode !== 'native' || nativeCurrencies.size > 1;
  const chartCurrency = plotBase
    ? (account?.baseCurrency ?? account?.currency ?? DEFAULT_CURRENCY)
    : ([...nativeCurrencies][0] ?? account?.currency ?? DEFAULT_CURRENCY);
  const chartHistory = balanceHistory?.map(point => ({
    ...point,
    displayBalance:
      !plotBase || (point.currency ?? account?.currency) === chartCurrency
        ? point.balance
        : point.isConverted
          ? point.balanceInBaseCurrency
          : null,
  }));
  const missingHistoryRates = chartHistory?.some(point => point.displayBalance == null);

  const transactions = transactionsData?.content ?? [];

  // Determine which tabs to show
  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: t('detail.overview') },
    ...(account?.isInterestEnabled
      ? [{ key: 'interest' as Tab, label: t('detail.interest') }]
      : []),
    { key: 'attachments', label: t('detail.attachments') },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div
        data-state={closing ? 'closed' : 'open'}
        className="detail-overlay absolute inset-0 bg-background/80 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal panel */}
      <div
        ref={detailScrollRef}
        data-state={closing ? 'closed' : 'open'}
        onAnimationEnd={onAnimationEnd}
        role="dialog"
        aria-modal="true"
        aria-label={account?.name || t('detail.details')}
        className="detail-panel relative bg-surface border border-border-strong rounded-[var(--radius-card)] shadow-plate-lift max-w-4xl w-full max-h-[90vh] overflow-y-auto m-4"
      >
        {/* ── Header ── */}
        <div className="sticky top-0 z-10 bg-surface border-b border-border px-4 sm:px-6 py-4 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            {account && (
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary shrink-0">
                {account.institution?.logo ? (
                  <img
                    src={account.institution.logo}
                    alt=""
                    className="h-7 w-7 rounded object-contain"
                  />
                ) : (
                  accountTypeIcons[account.type]
                )}
              </div>
            )}
            <div className="min-w-0 [overflow-wrap:anywhere]">
              {isLoadingAccount ? (
                <LoadingSkeleton className="h-6 w-40" />
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h2 className="text-xl font-bold text-foreground">{account?.name}</h2>
                    {account && bankLinked && <BankSyncBadge />}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {account ? t('form.types.' + account.type) : ''} · {account?.currency}
                    {account?.institution && (
                      <>
                        {' · '}
                        <Link
                          to={institutionSettingsPath}
                          onClick={onClose}
                          className="rounded-sm text-primary underline underline-offset-4 hover:text-text-primary"
                        >
                          {account.institution.name}
                        </Link>
                      </>
                    )}
                    {account && bankLinked && (
                      <>
                        <span className="hidden sm:inline"> · </span>
                        <Link
                          to={bankConnectionPath(account.id)}
                          onClick={onClose}
                          className="flex w-fit items-center gap-1 rounded-sm text-primary underline underline-offset-4 hover:text-text-primary sm:inline-flex"
                        >
                          {t('bank:manageConnection')}
                          <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" />
                        </Link>
                      </>
                    )}
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!!account?.liabilityConvertedAt}
              onClick={() => {
                setSaveError(null);
                setIsEditModalOpen(true);
              }}
              className="hidden sm:flex"
            >
              <Edit2 className="h-4 w-4 mr-1.5" />
              {t('detail.edit')}
            </Button>
            <button
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-background transition-colors"
              aria-label={tc('aria.closeModal')}
            >
              <X className="h-5 w-5 text-muted-foreground" />
            </button>
          </div>
        </div>

        {/* ── Content ── */}
        <div className="p-4 sm:p-6">
          {isLoadingAccount ? (
            <div className="space-y-4">
              <LoadingSkeleton className="h-10 w-full" />
              <LoadingSkeleton className="h-64 w-full" />
            </div>
          ) : !account ? (
            <div className="p-4 bg-error/10 border border-error/20 rounded-lg text-error text-sm">
              {t('detail.failedToLoad')}
            </div>
          ) : (
            <>
              {/* Current Balance Hero */}
              <div className="mb-6 p-4 bg-background border border-border rounded-lg flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground mb-1">
                    {t(
                      holdsInvestments(account.type) ? 'card.totalValue' : 'detail.currentBalance'
                    )}
                  </p>
                  <ConvertedAmount
                    amount={decimalValue(account, 'balance') ?? account.balance}
                    currency={account.currency}
                    convertedAmount={
                      decimalValue(account, 'balanceInBaseCurrency') ??
                      account.balanceInBaseCurrency
                    }
                    baseCurrency={account.baseCurrency}
                    exchangeRate={decimalValue(account, 'exchangeRate') ?? account.exchangeRate}
                    isConverted={account.isConverted}
                    secondaryAmount={
                      decimalValue(account, 'balanceInSecondaryCurrency') ??
                      account.balanceInSecondaryCurrency
                    }
                    secondaryCurrency={account.secondaryCurrency}
                    className={cn(
                      'text-3xl font-bold font-mono',
                      account.balance < 0 ? 'text-error' : 'text-foreground'
                    )}
                  />
                  <AccountBalanceBreakdown account={account} />
                </div>
                {!account.isActive && (
                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-surface-elevated text-muted-foreground border border-border">
                    {t('detail.closed')}
                  </span>
                )}
              </div>

              {account.liabilityConvertedAt && (
                <p className="mb-5 text-sm text-text-secondary">
                  {t('liabilities:conversion.archivedAccount')}
                </p>
              )}

              {/* Tabs */}
              <div className="border-b border-border mb-6">
                <div className="flex flex-wrap gap-x-2 gap-y-1 sm:gap-x-4">
                  {tabs.map(tab => (
                    <button
                      key={tab.key}
                      onClick={() => setActiveTab(tab.key)}
                      className={cn(
                        'px-4 py-2 text-sm font-medium border-b-2 transition-colors',
                        activeTab === tab.key
                          ? 'border-primary text-primary'
                          : 'border-transparent text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* ── Overview Tab ── */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  {/* Balance History Chart */}
                  <div className="bg-background border border-border rounded-lg p-4 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                      <h3 className="text-base font-semibold text-foreground">
                        {t('detail.balanceHistory')}
                      </h3>
                      <div className="flex flex-wrap gap-1 sm:gap-2">
                        {periodOptions.map(opt => (
                          <button
                            key={opt.value}
                            onClick={() => setPeriod(opt.value)}
                            className={cn(
                              'px-3 py-1 rounded text-sm transition-colors',
                              period === opt.value
                                ? 'bg-primary text-background font-medium'
                                : 'bg-surface text-muted-foreground hover:text-foreground hover:bg-surface-elevated'
                            )}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <p className="mb-2 text-xs text-muted-foreground">
                      {t('detail.historyCurrency', { currency: chartCurrency })}
                    </p>
                    {missingHistoryRates && (
                      <p role="status" className="mb-2 text-sm text-warning">
                        {t('detail.historyMissingRates')}
                      </p>
                    )}
                    {isLoadingHistory ? (
                      <LoadingSkeleton className="h-52 w-full" />
                    ) : balanceHistory && balanceHistory.length > 0 ? (
                      <div className="h-52">
                        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                          <LineChart
                            data={chartHistory}
                            margin={{ top: 4, right: 20, left: 0, bottom: 4 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="#333" />
                            <XAxis
                              dataKey="date"
                              stroke="#666"
                              tick={{ fill: '#666', fontSize: 11 }}
                              tickFormatter={v => formatDate(String(v))}
                            />
                            <YAxis
                              stroke="#666"
                              tick={{ fill: '#666', fontSize: 11 }}
                              tickFormatter={v =>
                                formatCurrency(v, chartCurrency, { compact: true })
                              }
                            />
                            <Tooltip
                              content={({ active, payload, label }) => {
                                const point = payload?.[0]?.payload;
                                if (!active || !point) return null;
                                return (
                                  <div className="rounded-lg border border-border bg-surface p-3 text-sm">
                                    <p>{label ? formatDate(String(label)) : ''}</p>
                                    <ConvertedAmount
                                      amount={decimalValue(point, 'balance') ?? point.balance}
                                      currency={point.currency ?? account.currency}
                                      convertedAmount={
                                        decimalValue(point, 'balanceInBaseCurrency') ??
                                        point.balanceInBaseCurrency
                                      }
                                      baseCurrency={point.baseCurrency}
                                      isConverted={point.isConverted}
                                      exchangeRate={
                                        decimalValue(point, 'exchangeRate') ?? point.exchangeRate
                                      }
                                      secondaryAmount={
                                        decimalValue(point, 'balanceInSecondaryCurrency') ??
                                        point.balanceInSecondaryCurrency
                                      }
                                      secondaryCurrency={point.secondaryCurrency}
                                      secondaryExchangeRate={
                                        decimalValue(point, 'secondaryExchangeRate') ??
                                        point.secondaryExchangeRate
                                      }
                                      conversionDate={point.date}
                                      showComparisons
                                    />
                                  </div>
                                );
                              }}
                            />
                            <Line
                              type="monotone"
                              dataKey="displayBalance"
                              stroke="#c5a254"
                              strokeWidth={2}
                              dot={false}
                              activeDot={{ r: 4, fill: '#c5a254' }}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    ) : (
                      <div className="h-52 flex items-center justify-center text-muted-foreground text-sm">
                        {t('detail.noBalanceHistory')}
                      </div>
                    )}
                  </div>

                  {/* Recent Transactions */}
                  <div className="bg-background border border-border rounded-lg p-4 sm:p-6">
                    <h3 className="text-base font-semibold text-foreground mb-4">
                      {t('detail.recentTransactions')}
                    </h3>

                    {isLoadingTransactions ? (
                      <LoadingSkeleton className="h-40 w-full" />
                    ) : transactions.length > 0 ? (
                      <div className="space-y-2">
                        {transactions.map(tx => {
                          return (
                            <Link
                              to={buildTransactionsLink({
                                accountId: account.id,
                                highlight: tx.id,
                              })}
                              key={tx.id}
                              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-3 rounded-lg hover:bg-surface-elevated transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            >
                              <div className="flex min-w-0 flex-[1_1_9rem] items-center gap-3">
                                <div className="w-9 h-9 rounded-full bg-surface-elevated flex items-center justify-center shrink-0">
                                  {tx.category?.icon ? (
                                    <span className="text-base">{tx.category.icon}</span>
                                  ) : (
                                    <span className="text-muted-foreground text-sm">$</span>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="break-words font-medium text-sm text-foreground">
                                    {tx.payee || tx.description || 'Transaction'}
                                  </p>
                                  <p className="text-xs text-muted-foreground">
                                    {formatDate(tx.date)}
                                    {tx.category && ` · ${tx.category.name}`}
                                  </p>
                                </div>
                              </div>
                              <span
                                className={cn(
                                  'ms-auto inline-flex max-w-full items-baseline font-mono font-semibold text-sm',
                                  tx.type === 'EXPENSE' ? 'text-error' : 'text-success'
                                )}
                              >
                                {tx.type === 'INCOME' && '+'}
                                {tx.type === 'EXPENSE' && '-'}
                                <TransactionAmount transaction={tx} inline />
                              </span>
                            </Link>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-center text-muted-foreground text-sm py-6">
                        {t('detail.noTransactions')}
                      </p>
                    )}

                    {transactionsData && transactionsData.totalElements > 0 && (
                      <div className="mt-4 pt-4 border-t border-border text-center">
                        <Link
                          className="inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-medium hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                          to={buildTransactionsLink({ accountId: account.id })}
                        >
                          {t('detail.viewAllTransactions')}
                          <ArrowUpRight className="h-4 w-4 ml-2" />
                        </Link>
                      </div>
                    )}
                  </div>

                  {/* Account Details */}
                  <div className="bg-background border border-border rounded-lg p-4 sm:p-6">
                    <h3 className="text-base font-semibold text-foreground mb-4">
                      {t('detail.details')}
                    </h3>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                          {t('detail.accountNumber')}
                        </dt>
                        <dd className="text-sm font-medium text-foreground">
                          {account.accountNumber || '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                          {t('detail.type')}
                        </dt>
                        <dd className="text-sm font-medium text-foreground">
                          {t('form.types.' + account.type)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                          {t('detail.currency')}
                        </dt>
                        <dd className="text-sm font-medium text-foreground">{account.currency}</dd>
                      </div>
                      {account.institution && (
                        <div>
                          <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                            {t('detail.institution')}
                          </dt>
                          <dd className="text-sm font-medium text-foreground">
                            <Link
                              to={institutionSettingsPath}
                              onClick={onClose}
                              className="rounded-sm text-primary underline underline-offset-4 hover:text-text-primary"
                            >
                              {account.institution.name}
                            </Link>
                          </dd>
                        </div>
                      )}
                      {account.description && (
                        <div className="col-span-full">
                          <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                            {t('detail.description')}
                          </dt>
                          <dd className="text-sm text-foreground whitespace-pre-line">
                            <LinkedText text={account.description} />
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </div>
              )}

              {/* ── Interest Tab ── */}
              {activeTab === 'interest' && account.isInterestEnabled && (
                <InterestRateVariationsSection
                  accountId={account.id}
                  accountCurrency={account.currency}
                />
              )}

              {/* ── Attachments Tab ── */}
              {activeTab === 'attachments' && (
                <div className="space-y-4">
                  <AttachmentList entityType={AttachmentEntityType.ACCOUNT} entityId={account.id} />
                  <AttachmentUpload
                    entityType={AttachmentEntityType.ACCOUNT}
                    entityId={account.id}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Edit Dialog */}
      {account && (
        <FormDialog open={isEditModalOpen} onOpenChange={setIsEditModalOpen}>
          <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{t('detail.editTitle')}</DialogTitle>
            </DialogHeader>
            <AccountForm
              serverError={saveError}
              account={account}
              onSubmit={handleEditSubmit}
              onCancel={() => setIsEditModalOpen(false)}
              isLoading={updateAccount.isPending}
            />
          </DialogContent>
        </FormDialog>
      )}
    </div>
  );
}
