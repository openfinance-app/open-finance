import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Banknote, Hammer, House, Landmark, Wrench } from 'lucide-react';
import { RecordCostForm } from '@/components/assets/RecordCostForm';
import { TransactionAmount } from '@/components/transactions/TransactionAmount';
import { Button } from '@/components/ui/Button';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { MovementGroup, MovementItem } from '@/components/ui/MovementGroup';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useLiabilityTransactions } from '@/hooks/useLiabilities';
import { useMovementGroups } from '@/hooks/useMovementGroups';
import { useTransactions } from '@/hooks/useTransactions';
import { useViewState } from '@/hooks/useViewState';
import apiClient from '@/services/apiClient';
import type { LiabilityTranche } from '@/types/liability';
import type { RealEstateProperty } from '@/types/realEstate';
import type { Transaction } from '@/types/transaction';
import { decimalValue } from '@/utils/exact-decimal';
import { buildTransactionsLink } from '@/utils/navigation';

const MOVEMENTS_PAGE_SIZE = 200;

/** Movement classifications shown in the Loan movements list. */
const LOAN_MOVEMENT_TYPES = new Set(['REPAYMENT', 'DISBURSEMENT', 'INTEREST', 'INSURANCE', 'FEE']);

function MovementRow({
  tx,
  label,
  currency,
  realEstateId,
}: {
  tx: Transaction;
  label?: string;
  currency: string;
  realEstateId?: number;
}) {
  const { date: formatDate } = useDateFormatter();
  const { t } = useTranslation('transactions');
  const description = tx.description || tx.payee || t('detail.title');
  const date = formatDate(tx.date);
  return (
    <MovementItem
      amount={
        <TransactionAmount transaction={{ ...tx, currency: tx.currency || currency }} inline />
      }
    >
      <Link
        to={buildTransactionsLink({
          highlight: tx.id,
          ...(realEstateId || tx.realEstateId
            ? { realEstateId: realEstateId ?? tx.realEstateId }
            : { liabilityId: tx.liabilityId }),
        })}
        className="flex min-w-0 flex-1 basis-28 items-center rounded-sm hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span className="absolute inset-0" aria-hidden="true" />
        <div className="min-w-0">
          <div className="truncate text-sm text-text-primary group-hover:underline">
            {description}
          </div>
          <div className="flex flex-wrap gap-x-2 text-xs text-text-secondary">
            {label && <span>{label}</span>}
            <time dateTime={tx.date} className="tabular-nums">
              {date}
            </time>
          </div>
        </div>
      </Link>
    </MovementItem>
  );
}

function FundingRow({ draw }: { draw: LiabilityTranche }) {
  const { t } = useTranslation('realEstate');
  const { date: formatDate } = useDateFormatter();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 py-3 text-sm sm:px-4 md:py-2">
      <div className="min-w-0 flex-1 basis-28">
        T{draw.trancheNo}
        {draw.drawnDate && ` · ${formatDate(draw.drawnDate)}`}
        {draw.reversedDate && (
          <span className="block text-xs text-text-secondary">
            {t('movements.reversed', { date: formatDate(draw.reversedDate) })}
          </span>
        )}
        {(draw.capitalizedAmount ?? 0) > 0 && (
          <span className="block text-xs text-text-secondary">
            {t('movements.directCapitalizedCost')}
          </span>
        )}
      </div>
      <CurrencyAmount
        amount={decimalValue(draw, 'drawnAmount') ?? draw.drawnAmount ?? 0}
        currency={draw.currency}
        inline
        className="ml-auto font-mono font-semibold tabular-nums"
        conversionDate={draw.drawnDate ?? undefined}
      />
    </div>
  );
}

const groupIcons = {
  acquisition: House,
  directFunding: Banknote,
  capitalized: Hammer,
  maintenance: Wrench,
  loanMovements: Landmark,
};

type MovementKey = keyof typeof groupIcons;

type PropertyGroup =
  | { key: 'directFunding'; rows: LiabilityTranche[] }
  | { key: Exclude<MovementKey, 'directFunding'>; rows: Transaction[] };

function MovementRows({ group, property }: { group: PropertyGroup; property: RealEstateProperty }) {
  const { t } = useTranslation('realEstate');
  const movementLabel = (tx: Transaction) => {
    if (group.key === 'loanMovements') return t(`movements.movementTypes.${tx.movementType}`);
    if (
      group.key === 'acquisition' &&
      property.convertedFromHolding &&
      tx.assetId === property.assetId
    ) {
      return t(`transactions:form.types.${tx.transferId ? 'TRANSFER' : tx.type}`);
    }
  };

  return group.key === 'directFunding'
    ? group.rows.map(draw => <FundingRow key={draw.id} draw={draw} />)
    : group.rows.map(tx => (
        <MovementRow
          key={tx.id}
          tx={tx}
          label={movementLabel(tx)}
          currency={property.currency}
          realEstateId={group.key === 'loanMovements' ? undefined : property.id}
        />
      ));
}

export function PropertyMovementsSection({ property }: { property: RealEstateProperty }) {
  const { t } = useTranslation('realEstate');
  const [page, setPage] = useViewState(`property:${property.id}:movementsPage`, 0);
  const [addingCost, setAddingCost] = useState(false);
  const { groupProps, openGroup, clearReveal } = useMovementGroups<MovementKey>(
    `property:${property.id}`
  );

  const {
    data: costsPage,
    isLoading: isLoadingCosts,
    error: costsError,
  } = useTransactions({
    realEstateId: property.id,
    size: MOVEMENTS_PAGE_SIZE,
    page,
    sort: 'date,desc',
  });
  const {
    data: loanTransactions = [],
    isLoading: isLoadingLoans,
    error: loansError,
  } = useLiabilityTransactions(property.mortgageId ?? null);

  const relatedLoans = useQuery<Transaction[]>({
    queryKey: ['realEstate', 'detail', property.id, 'loan-movements'],
    queryFn: async () =>
      (await apiClient.get<Transaction[]>(`/real-estate/${property.id}/loan-movements`)).data,
  });
  const funding = useQuery<LiabilityTranche[]>({
    queryKey: ['realEstate', 'detail', property.id, 'drawdowns'],
    queryFn: async () =>
      (await apiClient.get<LiabilityTranche[]>(`/real-estate/${property.id}/drawdowns`)).data,
  });
  const error = costsError ?? loansError ?? funding.error ?? relatedLoans.error;
  const isLoading =
    !error && (isLoadingCosts || isLoadingLoans || funding.isLoading || relatedLoans.isLoading);
  const costs = costsPage?.content ?? [];
  const acquisition = costs.filter(
    tx => !['CAPITAL_IMPROVEMENT', 'MAINTENANCE'].includes(tx.movementType ?? '')
  );
  const loanMovements = [
    ...new Map([...loanTransactions, ...(relatedLoans.data ?? [])].map(tx => [tx.id, tx])).values(),
  ].filter(tx => tx.movementType != null && LOAN_MOVEMENT_TYPES.has(tx.movementType));

  const groups: PropertyGroup[] = [
    { key: 'acquisition', rows: acquisition },
    { key: 'directFunding', rows: funding.data ?? [] },
    { key: 'capitalized', rows: costs.filter(tx => tx.movementType === 'CAPITAL_IMPROVEMENT') },
    { key: 'maintenance', rows: costs.filter(tx => tx.movementType === 'MAINTENANCE') },
    { key: 'loanMovements', rows: loanMovements },
  ];
  const visibleGroups = groups.filter(group => group.rows.length > 0);

  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 sm:gap-x-4">
        <div className="mr-auto flex items-center gap-2">
          <h3 className="plate-label">{t('movements.costsTitle')}</h3>
          <HelpTooltip text={t('assets:costEntry.sectionHint')} />
        </div>
        <Link
          to={buildTransactionsLink({ realEstateId: property.id })}
          className="text-link inline-flex min-h-11 items-center text-sm max-[480px]:order-last max-[480px]:w-full"
        >
          {t('assets:costEntry.transactions')}
        </Link>
        {property.isActive !== false &&
          !property.soldDate &&
          property.acquisitionType !== 'PLANNED' && (
            <Button
              type="button"
              variant="outline"
              className="max-sm:px-3"
              onClick={() => {
                clearReveal();
                setAddingCost(true);
              }}
              disabled={addingCost}
            >
              {t('assets:costEntry.add')}
            </Button>
          )}
      </div>
      {addingCost && (
        <div className="mb-3 shrink-0">
          <RecordCostForm
            target={{
              id: property.id,
              name: property.name,
              currency: property.currency,
              kind: 'property',
              acquisitionType: property.acquisitionType,
              purchaseDate: property.purchaseDate,
            }}
            onClose={savedType => {
              setAddingCost(false);
              if (savedType) {
                openGroup(savedType === 'MAINTENANCE' ? 'maintenance' : 'capitalized');
              }
            }}
          />
        </div>
      )}
      {isLoading ? (
        <div className="space-y-2 animate-pulse">
          {[...Array(2)].map((_, i) => (
            <div key={i} className="h-12 bg-surface border border-border rounded-lg" />
          ))}
        </div>
      ) : error ? (
        <div className="flex items-center gap-2 p-4 bg-error/10 border border-error/20 rounded-lg text-error text-sm">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          <span>{t('movements.error')}</span>
        </div>
      ) : visibleGroups.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('movements.empty')}</p>
      ) : (
        visibleGroups.map((group, index) => (
          <MovementGroup
            key={group.key}
            title={t(`movements.${group.key}`)}
            icon={groupIcons[group.key]}
            count={group.rows.length}
            {...groupProps(group.key, index)}
          >
            {() => <MovementRows group={group} property={property} />}
          </MovementGroup>
        ))
      )}

      {(costsPage?.totalPages ?? 0) > 1 && (
        <nav
          className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 text-sm"
          aria-label={t('movementPaging.label')}
        >
          <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t('movementPaging.previous')}
          </Button>
          <span>{t('movementPaging.page', { page: page + 1, total: costsPage?.totalPages })}</span>
          <Button
            variant="ghost"
            disabled={page + 1 >= (costsPage?.totalPages ?? 1)}
            onClick={() => setPage(page + 1)}
          >
            {t('movementPaging.next')}
          </Button>
        </nav>
      )}
    </div>
  );
}
