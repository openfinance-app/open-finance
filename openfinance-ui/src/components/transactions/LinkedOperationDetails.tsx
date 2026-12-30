import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PrivateAmount } from '@/components/ui/PrivateAmount';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { cn } from '@/lib/utils';
import { useAsset } from '@/hooks/useAssets';
import { useLiability } from '@/hooks/useLiabilities';
import { useProperty } from '@/hooks/useRealEstate';
import { useTradeQuote } from '@/hooks/useTradeQuote';
import { TradeComparison } from '@/components/transactions/TradeComparison';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { getTransferSource } from '@/hooks/useTransactions';
import type { Transaction } from '@/types/transaction';
import { decimalField, equalDecimals, ExactDecimal } from '@/utils/exact-decimal';
import { formatExactNumber } from '@/utils/format';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { transferTrade, executionRate, purchaseQuote, displayRate } from '@/utils/transfer-trade';
import { linkedOperationSummary } from '@/utils/linked-operation';

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="mb-1 text-xs text-muted-foreground uppercase tracking-wide">{label}</dt>
      <dd className="break-words text-sm font-medium text-text-primary">{children}</dd>
    </div>
  );
}

function RecordedAmount({
  value,
  currency,
  rate,
}: {
  value: string;
  currency?: string;
  rate?: boolean;
}) {
  const { format } = useFormatCurrency();
  return (
    <PrivateAmount inline className="max-w-full break-words font-mono tabular-nums">
      {currency && !rate
        ? format(value, currency, { showSymbol: false })
        : formatExactNumber(value)}
      {currency ? ` ${currency}` : ''}
    </PrivateAmount>
  );
}

export function LinkedOperationDetails({
  transaction,
  onNavigate,
}: {
  transaction: Transaction;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation('transactions');
  const { t: ta } = useTranslation('assets');
  const { date: formatDate } = useDateFormatter();
  // Purchases already carry both sides. Resolve the outgoing holding for sales and swaps.
  const incomingTransfer =
    !!transaction.transferId &&
    transaction.splitParentId == null &&
    transaction.type === 'INCOME' &&
    !transaction.investmentReceipt;
  const source = useQuery({
    queryKey: ['transactions', 'transfer-source', transaction.transferId],
    queryFn: () => getTransferSource(transaction.transferId!),
    enabled: incomingTransfer,
  });
  const booked = incomingTransfer && source.data ? source.data : transaction;
  const trade = transferTrade(booked);
  const { data: pricing } = useTradeQuote(
    trade || booked.investmentReceipt ? booked.transferId : undefined
  );
  const { data: otherHolding } = useAsset(trade?.swap ? (booked.transferAssetId ?? null) : null);
  const assetId = booked.investmentReceipt?.assetId ?? booked.assetId;
  const { data: asset } = useAsset(assetId ?? null);
  const { data: liability } = useLiability(booked.liabilityId ?? null);
  const { data: property } = useProperty(booked.realEstateId ?? 0);
  const operation = linkedOperationSummary(booked);
  if (!operation) return null;

  const quantity = booked.investmentReceipt
    ? new ExactDecimal(decimalField(booked.investmentReceipt, 'quantity'))
    : booked.investmentQuantity == null
      ? null
      : new ExactDecimal(decimalField(booked, 'investmentQuantity'));
  const currency = booked.investmentCurrency || asset?.currency || booked.currency;
  const proceeds =
    trade && executionRate(trade.sent, trade.received, trade.swap ? undefined : trade.currency);
  const cost =
    booked.investmentReceipt && booked.transferAmount != null && booked.transferCurrency
      ? decimalField(booked, booked.type === 'INCOME' ? 'transferAmount' : 'amount')
      : undefined;
  const costCurrency = booked.type === 'INCOME' ? booked.transferCurrency : booked.currency;
  const unitCost =
    cost && quantity ? executionRate(quantity.toFixed(), cost, costCurrency) : undefined;
  const quoted = purchaseQuote(booked);
  const priceUnit = trade?.swap
    ? otherHolding?.name || booked.toAccountName || t('investment.linkedHolding')
    : trade?.currency ||
      (booked.type === 'INCOME' ? booked.transferOriginalCurrency : booked.originalCurrency) ||
      costCurrency ||
      currency;
  const bookedRate = pricing && (
    <>
      <PrivateAmount className="font-mono tabular-nums">
        {displayRate(decimalField(pricing, 'recordedRate'), priceUnit)}
      </PrivateAmount>
      <span className="text-sm text-text-secondary">
        {t(`trade.source.${pricing.recordedSource}`, {
          date: formatDate(pricing.recordedDate ?? pricing.date),
        })}
      </span>
    </>
  );
  const separateDates = booked.transferDate && booked.transferDate !== booked.date;
  const distinctInvestmentValue =
    quantity &&
    booked.investmentValue != null &&
    (currency !== transaction.currency ||
      !equalDecimals(decimalField(booked, 'investmentValue'), decimalField(transaction, 'amount')));
  const waitingForSource = incomingTransfer && !source.data;

  return (
    <Field
      label={t('linkedOperation.operation')}
      className="sm:col-span-2 border-t border-border pt-4"
    >
      <span>{t(operation.labelKey)}</span>
      {assetId && (
        <>
          {' · '}
          <Link
            to={
              asset?.realEstateId
                ? `/real-estate?highlight=${asset.realEstateId}`
                : `/assets?highlight=${assetId}`
            }
            onClick={onNavigate}
            className="text-link"
          >
            {booked.assetName || asset?.name || t('linkedOperation.details.assetFallback')}
          </Link>
        </>
      )}
      {booked.liabilityId && (
        <>
          {' · '}
          <Link
            to={`/liabilities?highlight=${booked.liabilityId}`}
            onClick={onNavigate}
            className="text-link"
          >
            {liability?.name || t('linkedOperation.details.loanFallback')}
          </Link>
        </>
      )}
      {booked.realEstateId && (
        <>
          {' · '}
          <Link
            to={`/real-estate?highlight=${booked.realEstateId}`}
            onClick={onNavigate}
            className="text-link"
          >
            {property?.name || t('linkedOperation.details.propertyFallback')}
          </Link>
        </>
      )}
      {waitingForSource && (
        <p className="mt-1 text-sm font-normal text-text-secondary" role="status">
          {t(
            source.isError
              ? 'linkedOperation.details.fundingUnavailable'
              : 'linkedOperation.details.loadingFunding'
          )}
          {source.isError && (
            <button type="button" onClick={() => void source.refetch()} className="text-link ml-2">
              {t('linkedOperation.details.retry')}
            </button>
          )}
        </p>
      )}
      {(separateDates ||
        quantity ||
        booked.saleFees != null ||
        booked.valuationChange != null ||
        (booked.liabilityId &&
          booked.movementType === 'REPAYMENT' &&
          booked.principalAmount != null)) && (
        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
          {separateDates && booked.transferDate && (
            <>
              <Field label={t('trade.sentDate')}>
                {formatDate(booked.type === 'INCOME' ? booked.transferDate : booked.date)}
              </Field>
              <Field label={t('trade.receivedDate')}>
                {formatDate(booked.type === 'INCOME' ? booked.date : booked.transferDate)}
              </Field>
            </>
          )}
          {booked.valuationChange != null && (
            <Field label={ta('costEntry.valueChange')}>
              <RecordedAmount
                value={decimalField(booked, 'valuationChange')}
                currency={
                  property?.currency ??
                  asset?.currency ??
                  booked.originalCurrency ??
                  booked.currency
                }
              />
            </Field>
          )}
          {booked.saleFees != null && (
            <Field label={ta('ownership.fees')}>
              <RecordedAmount value={decimalField(booked, 'saleFees')} currency={booked.currency} />
            </Field>
          )}
          {quantity && (
            <Field
              label={t(
                quantity.isNegative()
                  ? 'linkedOperation.details.unitsRemoved'
                  : 'linkedOperation.details.unitsAdded'
              )}
            >
              <RecordedAmount value={quantity.abs().toFixed()} />
            </Field>
          )}
          {trade && (
            <>
              <Field
                label={
                  trade.swap
                    ? t('linkedOperation.details.unitsAdded')
                    : t('trade.proceeds', { name: trade.currency })
                }
              >
                <RecordedAmount
                  value={trade.received}
                  currency={trade.swap ? undefined : trade.currency}
                />
                {trade.swap && booked.transferAssetId && (
                  <>
                    {' · '}
                    <Link
                      to={`/assets?highlight=${booked.transferAssetId}`}
                      className="text-link"
                      onClick={onNavigate}
                    >
                      {otherHolding?.name ||
                        booked.toAccountName ||
                        t('linkedOperation.details.assetFallback')}
                    </Link>
                  </>
                )}
              </Field>
              {!trade.swap &&
                booked.transferCurrency &&
                trade.currency !== booked.transferCurrency && (
                  <Field label={t('trade.deposit')}>
                    <RecordedAmount
                      value={decimalField(booked, 'transferAmount')}
                      currency={booked.transferCurrency}
                    />
                  </Field>
                )}
              {proceeds && (
                <Field
                  label={t(trade.swap ? 'trade.rate' : 'trade.price', {
                    name: booked.assetName || asset?.name || t('investment.linkedHolding'),
                  })}
                >
                  {bookedRate || (
                    <RecordedAmount
                      value={proceeds}
                      rate
                      currency={trade.swap ? undefined : trade.currency}
                    />
                  )}
                </Field>
              )}
            </>
          )}
          {cost && (
            <Field label={t('trade.cost')}>
              <RecordedAmount value={cost} currency={costCurrency} />
            </Field>
          )}
          {quoted && (
            <Field label={t('trade.quote')}>
              <RecordedAmount value={quoted} currency={costCurrency} />
            </Field>
          )}
          {unitCost && (
            <Field label={t('trade.execution')}>
              {bookedRate || <RecordedAmount value={unitCost} currency={costCurrency} rate />}
            </Field>
          )}
          {pricing && pricing.fee > 0 && (
            <Field label={t('trade.feeDetail')}>
              <RecordedAmount value={decimalField(pricing, 'fee')} currency={priceUnit} rate />
            </Field>
          )}
          {pricing?.discrepancy && (
            <div className="sm:col-span-2">
              <TradeComparison quote={pricing} unit={priceUnit} />
            </div>
          )}
          {!trade && !cost && distinctInvestmentValue && (
            <Field label={t('linkedOperation.details.recordedValue')}>
              <RecordedAmount value={decimalField(booked, 'investmentValue')} currency={currency} />
            </Field>
          )}
          {quantity && !trade && !cost && booked.investmentPrice != null && (
            <Field
              label={t(
                booked.investmentPriceSource === 'HISTORICAL_CLOSE'
                  ? 'linkedOperation.details.estimatedUnitPrice'
                  : 'linkedOperation.details.recordedUnitPrice'
              )}
            >
              <RecordedAmount value={decimalField(booked, 'investmentPrice')} currency={currency} />
              {booked.investmentPriceDate && booked.investmentPriceDate !== booked.date && (
                <HelpTooltip
                  className="ml-1 text-xs text-text-secondary"
                  caption={`(${formatDate(booked.investmentPriceDate)})`}
                  text={t('investment.priceDate')}
                />
              )}
            </Field>
          )}
          {booked.liabilityId &&
            booked.movementType === 'REPAYMENT' &&
            booked.principalAmount != null && (
              <Field label={t('form.repaymentPreviewPrincipal')}>
                <RecordedAmount
                  value={decimalField(booked, 'principalAmount')}
                  currency={liability?.currency}
                />
                {!liability?.currency && (
                  <span className="ml-1 text-xs text-text-secondary">
                    {t('linkedOperation.details.loanCurrency')}
                  </span>
                )}
              </Field>
            )}
        </dl>
      )}
    </Field>
  );
}
