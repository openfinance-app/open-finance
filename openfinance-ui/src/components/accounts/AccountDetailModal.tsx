import { QueryError } from '@/components/ui/QueryError';
import { MonetaryChart } from '@/components/ui/MonetaryChart';
import { FilterChoice } from '@/components/ui/FilterChoice';
import { DetailTabs } from '@/components/ui/DetailTabs';
import { buttonStyles } from '@/components/ui/button-styles';
import { LinkedText } from '@/components/ui/LinkedText';
import { apiErrorMessage } from '@/utils/api-error';
import { decimalValue } from '@/utils/exact-decimal';
import { FormDialog } from '@/components/ui/FormDialog';
import { useAnimatedClose } from '@/hooks/useAnimatedClose';
import { buildTransactionsLink } from '@/utils/navigation';
import { useViewState } from '@/hooks/useViewState';
import { AccountBalanceBreakdown } from '@/components/accounts/AccountBalanceBreakdown';
import { useDateFormatter } from '@/hooks/useDateFormatter';
/**
 * AccountDetailModal Component
 *
 * Modal displaying detailed account information with tabbed sections:
 * - Overview: current balance, history, account details and recent transactions
 * - Interest: interest rate variations (when enabled)
 * - Attachments: file attachments for the account
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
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
import { DetailPanel, detailTitleClass, DetailFooter } from '@/components/ui/DetailPanel';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { AttachmentList, AttachmentUpload } from '@/components/attachments';
import { AttachmentEntityType } from '@/types/attachment';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { TransactionAmount } from '@/components/transactions/TransactionAmount';
import { AccountSyncBadge } from '@/components/bank/AccountSyncBadge';
import type { BankSyncStatus } from '@/utils/bank-status';
import { bankConnectionPath } from '@/constants/bank';
import { InterestRateVariationsSection } from './InterestRateVariationsSection';
import { AccountForm } from './AccountForm';
import { useAccount, useAccountBalanceHistory, useUpdateAccount } from '@/hooks/useAccounts';
import { useTransactions } from '@/hooks/useTransactions';
import { useCategories } from '@/hooks/useCategories';
import { transactionCategoryLabel } from '@/utils/category-path';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useCurrencyDisplay } from '@/context/CurrencyDisplayContext';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { cn } from '@/lib/utils';
import {
  holdsInvestments,
  type Account,
  type AccountType,
  type AccountRequest,
} from '@/types/account';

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
  bankStatus?: BankSyncStatus;
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: (account: Account) => void;
}

// ─── Component ───────────────────────────────────────────────────────────────

const RECENT_TRANSACTION_LIMIT = 5;

type Tab = 'overview' | 'interest' | 'attachments';

export function AccountDetailModal({
  accountId,
  bankStatus,
  onClose: onClosed,
  onEdit,
  onDelete,
}: AccountDetailModalProps) {
  const { onClose, closing, onAnimationEnd } = useAnimatedClose(onClosed);
  const [period, setPeriod] = useViewState(`account:${accountId}:period`, '3M');
  const [selectedTab, setActiveTab] = useViewState<Tab>(`account:${accountId}:tab`, 'overview');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const { format: formatCurrency } = useFormatCurrency();
  const { date: formatDate } = useDateFormatter();
  const { t } = useTranslation('accounts');
  const { displayMode } = useCurrencyDisplay();

  const accountQuery = useAccount(accountId);
  const account = accountQuery.error ? undefined : accountQuery.data;
  const isLoadingAccount = accountQuery.isLoading;
  const institutionSettingsPath = `/institutions?${new URLSearchParams({
    search: account?.institution?.name ?? '',
  })}`;
  const updateAccount = useUpdateAccount();
  const historyQuery = useAccountBalanceHistory(accountId, period);
  const balanceHistory = historyQuery.error ? undefined : historyQuery.data;
  const { data: categories = [] } = useCategories();
  const transactionsQuery = useTransactions({
    accountId,
    size: RECENT_TRANSACTION_LIMIT,
    sort: 'date,desc',
  });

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

  const transactionsData = transactionsQuery.error ? undefined : transactionsQuery.data;
  const transactions = transactionsData?.content.slice(0, RECENT_TRANSACTION_LIMIT) ?? [];

  const activeTab =
    selectedTab === 'interest' && !account?.isInterestEnabled ? 'overview' : selectedTab;
  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: t('detail.overview') },
    ...(account?.isInterestEnabled
      ? [{ key: 'interest' as Tab, label: t('detail.interest') }]
      : []),
    { key: 'attachments', label: t('detail.attachments') },
  ];

  return (
    <>
      <DetailPanel
        label={account?.name || t('detail.details')}
        closing={closing}
        onAnimationEnd={onAnimationEnd}
        onClose={onClose}
        header={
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
              ) : !account ? (
                <h2 className={detailTitleClass}>{t('detail.details')}</h2>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h2 className={detailTitleClass}>{account?.name}</h2>
                    {account && bankStatus && <AccountSyncBadge status={bankStatus} />}
                  </div>
                  <p className="line-clamp-2 text-sm text-muted-foreground">
                    {account ? t('form.types.' + account.type) : ''} · {account?.currency}
                    {account?.institution && (
                      <>
                        {' · '}
                        <Link to={institutionSettingsPath} onClick={onClose} className="text-link">
                          {account.institution.name}
                        </Link>
                      </>
                    )}
                    {account && bankStatus && (
                      <>
                        <span className="hidden sm:inline"> · </span>
                        <Link
                          to={bankConnectionPath(account.id)}
                          onClick={onClose}
                          className="text-link flex w-fit items-center gap-1 sm:inline-flex"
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
        }
      >
        {/* ── Content ── */}
        <DetailTabs
          viewKey={`account:${accountId}`}
          label={t('detail.details')}
          tabs={account && !isLoadingAccount ? tabs : []}
          activeTab={activeTab}
          onChange={setActiveTab}
        >
          {isLoadingAccount ? (
            <div className="space-y-4">
              <LoadingSkeleton className="h-10 w-full" />
              <LoadingSkeleton className="h-64 w-full" />
            </div>
          ) : !account ? (
            <QueryError
              message={t('detail.failedToLoad')}
              retrying={accountQuery.isFetching}
              onRetry={() => void accountQuery.refetch()}
            />
          ) : (
            <>
              {activeTab === 'overview' && (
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
              )}

              {account.liabilityConvertedAt && (
                <p className="mb-5 text-sm text-text-secondary">
                  {t('liabilities:conversion.archivedAccount')}
                </p>
              )}

              {/* ── Overview Tab ── */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  <MonetaryChart>
                    {/* Balance History Chart */}
                    <div className="bg-background border border-border rounded-lg p-4 sm:p-6">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                        <h3 className="text-base font-semibold text-foreground">
                          {t('detail.balanceHistory')}
                        </h3>
                        <div className="flex flex-wrap gap-1 sm:gap-2">
                          {periodOptions.map(opt => (
                            <FilterChoice
                              key={opt.value}
                              selected={period === opt.value}
                              onClick={() => setPeriod(opt.value)}
                            >
                              {opt.label}
                            </FilterChoice>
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
                      {historyQuery.error ? (
                        <QueryError
                          message={t('historyUnavailable')}
                          retrying={historyQuery.isFetching}
                          onRetry={() => void historyQuery.refetch()}
                        />
                      ) : historyQuery.isLoading ? (
                        <LoadingSkeleton className="h-52 w-full" />
                      ) : balanceHistory && balanceHistory.length > 0 ? (
                        <div className="h-52">
                          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                            <LineChart
                              data={chartHistory}
                              margin={{ top: 4, right: 20, left: 0, bottom: 4 }}
                            >
                              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                              <XAxis
                                dataKey="date"
                                stroke="var(--color-text-secondary)"
                                tick={{ fontSize: 11 }}
                                tickFormatter={v => formatDate(String(v))}
                              />
                              <YAxis
                                stroke="var(--color-text-secondary)"
                                tick={{ fontSize: 11 }}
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
                                stroke="var(--color-primary)"
                                strokeWidth={2}
                                dot={false}
                                activeDot={{ r: 4, fill: 'var(--color-primary)' }}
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
                  </MonetaryChart>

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
                              className="text-link"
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

                  {/* Recent Transactions */}
                  <div className="bg-background border border-border rounded-lg p-4 sm:p-6">
                    <h3 className="text-base font-semibold text-foreground mb-4">
                      {t('detail.recentTransactions')}
                    </h3>

                    {transactionsQuery.error ? (
                      <QueryError
                        message={t('transactionsUnavailable')}
                        retrying={transactionsQuery.isFetching}
                        onRetry={() => void transactionsQuery.refetch()}
                      />
                    ) : transactionsQuery.isLoading ? (
                      <LoadingSkeleton className="h-40 w-full" />
                    ) : transactions.length > 0 ? (
                      <div className="space-y-2">
                        {transactions.map(tx => {
                          const categoryName = transactionCategoryLabel(categories, tx);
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
                                  {categoryName && tx.category?.icon ? (
                                    <span className="text-base">{tx.category.icon}</span>
                                  ) : (
                                    <span className="text-muted-foreground text-sm">$</span>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="break-words font-medium text-sm text-foreground">
                                    {tx.payee || tx.description || 'Transaction'}
                                  </p>
                                  <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                                    {formatDate(tx.date)}
                                    {categoryName && ` · ${categoryName}`}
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
                          className={buttonStyles({ variant: 'ghost', size: 'sm' })}
                          to={buildTransactionsLink({ accountId: account.id })}
                        >
                          {t('detail.viewAllTransactions')}
                          <ArrowUpRight className="h-4 w-4 ml-2" />
                        </Link>
                      </div>
                    )}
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
        </DetailTabs>
        <DetailFooter
          onClose={onClose}
          onEdit={
            account
              ? () => {
                  setSaveError(null);
                  setIsEditModalOpen(true);
                }
              : undefined
          }
          editDisabled={!!account?.liabilityConvertedAt}
          onDelete={
            account && onDelete
              ? () => {
                  onClosed();
                  onDelete(account);
                }
              : undefined
          }
          deleteDisabled={!!account?.liabilityConvertedAt}
        />
      </DetailPanel>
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
    </>
  );
}
