import { ActiveFilterRow, FilterChip } from '@/components/ui/FilterChip';
import { getLiabilityFilterCounts, selectedRecordId } from '@/utils/filter-utils';
import { FilterToggle } from '@/components/ui/FilterToggle';
import { ConvertLiabilityWizard } from '@/components/liabilities/ConvertLiabilityWizard';
import { useLiabilityConversionEnabled } from '@/hooks/useLiabilityConversion';
import { FormDialog } from '@/components/ui/FormDialog';
import { useLiability } from '@/hooks/useLiabilities';
import { useViewState } from '@/hooks/useViewState';
import { BulkSelection, BulkToolbar } from '@/components/bulk/BulkSelection';
/**
 * LiabilitiesPage Component
 * Task 6.2.1: Create LiabilitiesPage component
 *
 * Main page for managing user liabilities (loans, mortgages, credit cards, etc.)
 * Requirement 2.1: Opens a unified LiabilityDetailDialog (Overview / Amortization / Linked Payments)
 * when the user opens a liability card.
 */
import { useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Pagination } from '@/components/ui/Pagination';
import { PageHeader } from '@/components/layout/PageHeader';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import {
  useLiabilitiesPaged,
  useCreateLiability,
  useUpdateLiability,
  useDeleteLiability,
} from '@/hooks/useLiabilities';
import type { Liability, LiabilityRequest, LiabilityFilters as Filters } from '@/types/liability';

// Components
import { LiabilityForm } from '@/components/liabilities/LiabilityForm';
import { LiabilityList } from '@/components/liabilities/LiabilityList';
import { LiabilityFilters } from '@/components/liabilities/LiabilityFilters';
import { LiabilitySummaryCards } from '@/components/liabilities/LiabilitySummaryCards';
import { LiabilityDetailDialog } from '@/components/liabilities/LiabilityDetailDialog';
import { FETCH_ALL_PAGE_SIZE } from '@/constants/pagination';

export default function LiabilitiesPage() {
  const { t } = useTranslation('liabilities');
  useDocumentTitle(t('title'));
  const [searchParams, setSearchParams] = useSearchParams();
  const recordId = selectedRecordId(searchParams);
  const highlightId = searchParams.get('highlight')
    ? parseInt(searchParams.get('highlight')!)
    : null;

  const [showFilters, setShowFilters] = useViewState('showFilters', false, Boolean(recordId));
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isConversionOpen, setIsConversionOpen] = useState(false);
  const conversionEnabled = useLiabilityConversionEnabled();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editingLiability, setEditingLiability] = useState<Liability | null>(null);
  /** Requirement 2.1: Single state for unified details dialog */
  const [detailId, setDetailId] = useViewState<number | null>(
    'detail',
    recordId ?? null,
    Boolean(highlightId || recordId)
  );
  const { data: fetchedDetailLiability } = useLiability(detailId);
  const [filters, setFilters] = useViewState<Filters>(
    'filters',
    {
      recordId,
      page: 0,
      size: 20,
      sort: 'createdAt,desc',
    },
    Boolean(recordId)
  );

  // The unfiltered totals below include outstanding debt even when its card is archived.
  const listFilters: Filters = {
    ...filters,
    archiveStatus: filters.archiveStatus ?? (filters.recordId ? 'all' : 'active'),
  };
  const { data: liabilitiesPage, isLoading, error } = useLiabilitiesPaged(listFilters);
  const createLiability = useCreateLiability();
  const updateLiability = useUpdateLiability();
  const deleteLiability = useDeleteLiability();

  // Fetch all liabilities for summary cards (unfiltered)
  const { data: allLiabilities } = useLiabilitiesPaged(
    { page: 0, size: FETCH_ALL_PAGE_SIZE },
    true
  );
  const hasActiveFilters =
    listFilters.archiveStatus !== 'active' ||
    !!filters.recordId ||
    !!filters.type ||
    !!filters.search ||
    filters.balanceMin !== undefined ||
    filters.balanceMax !== undefined ||
    filters.balanceExact !== undefined;
  const { data: matchingLiabilities } = useLiabilitiesPaged(
    { ...listFilters, page: 0, size: FETCH_ALL_PAGE_SIZE },
    true,
    hasActiveFilters
  );

  useEffect(() => {
    if (!searchParams.has('recordId')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('recordId');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Deep link ?highlight=<id>: open the detail dialog once liabilities load
  useEffect(() => {
    if (!highlightId) return;
    const liability = allLiabilities?.content?.find(l => l.id === highlightId);
    if (liability) {
      setDetailId(liability.id);
      const next = new URLSearchParams(searchParams);
      next.delete('highlight');
      setSearchParams(next, { replace: true });
    }
  }, [highlightId, allLiabilities, searchParams, setSearchParams, setDetailId]);

  // A bulk deletion can remove the last page entirely. Return to the nearest valid page.
  if (
    liabilitiesPage &&
    (filters.page ?? 0) > 0 &&
    liabilitiesPage.number === filters.page &&
    liabilitiesPage.totalPages <= filters.page
  ) {
    setFilters(current => ({ ...current, page: Math.max(0, liabilitiesPage.totalPages - 1) }));
  }

  const liabilities = liabilitiesPage?.content || [];
  const hasLiabilities = (allLiabilities?.content?.length ?? 0) > 0;

  const handleCreate = () => {
    setSaveError(null);
    setEditingLiability(null);
    setIsFormOpen(true);
  };

  const handleEdit = (liability: Liability) => {
    setSaveError(null);
    setEditingLiability(liability);
    setIsFormOpen(true);
  };

  const handleDelete = async (liabilityId: number) => {
    await deleteLiability.mutateAsync(liabilityId);
  };

  /** Requirement 2.1: Open the unified details dialog for the selected liability */
  const handleViewDetails = (liability: Liability) => {
    setDetailId(liability.id);
  };

  const handleFormSubmit = async (data: LiabilityRequest) => {
    setSaveError(null);
    try {
      if (editingLiability) {
        await updateLiability.mutateAsync({ id: editingLiability.id, data });
      } else {
        const created = await createLiability.mutateAsync(data);
        setDetailId(created.id);
      }
      setIsFormOpen(false);
      setEditingLiability(null);
    } catch (err) {
      setSaveError(
        isAxiosError<{ message?: string }>(err) && err.response?.data?.message
          ? err.response.data.message
          : t('saveError')
      );
    }
  };

  const handleFormCancel = () => {
    setIsFormOpen(false);
    setEditingLiability(null);
  };

  const handleFiltersChange = (newFilters: Filters) => {
    setFilters({ ...newFilters, page: 0, size: filters.size || 20 });
  };

  const handlePageChange = (page: number) => {
    setFilters({ ...filters, page });
  };

  const handlePageSizeChange = (size: number) => {
    setFilters({ ...filters, page: 0, size });
  };

  if (error) {
    return (
      <div className="xl:p-8">
        <PageHeader title={t('title')} />
        <div className="mt-6 p-4 bg-error/10 border border-error/20 rounded-lg text-error">
          {t('loadError')}
        </div>
      </div>
    );
  }

  return (
    <BulkSelection
      resource="liabilities"
      items={liabilities.map(item => ({ id: item.id, label: item.name }))}
      scopeKey={JSON.stringify(filters)}
      className="xl:p-8"
    >
      {/* Header */}
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <FilterToggle
              label={t('filters')}
              expanded={showFilters}
              active={getLiabilityFilterCounts(filters).activeCount > 0}
              panelId="liability-filters"
              onToggle={() => setShowFilters(!showFilters)}
            />
            {conversionEnabled && (
              <Button variant="outline" onClick={() => setIsConversionOpen(true)}>
                {t('conversion.action')}
              </Button>
            )}
            <Button variant="primary" onClick={handleCreate}>
              <Plus className="h-4 w-4 mr-2" />
              {t('addLiability')}
            </Button>
          </>
        }
      />

      {filters.recordId && (
        <ActiveFilterRow className="mb-4">
          <FilterChip
            label={t('selectedLiability')}
            onRemove={() => handleFiltersChange({ ...filters, recordId: undefined })}
          />
        </ActiveFilterRow>
      )}
      {/* Filters */}
      {showFilters && (
        <div id="liability-filters" className="mb-6">
          <LiabilityFilters filters={listFilters} onFiltersChange={handleFiltersChange} />
        </div>
      )}

      {/* Summary Cards - Show when there are liabilities */}
      {!isLoading && hasLiabilities && (
        <div className="mb-8">
          <LiabilitySummaryCards
            liabilities={allLiabilities?.content || []}
            filteredLiabilities={
              hasActiveFilters ? matchingLiabilities?.content : allLiabilities?.content
            }
            isActiveFilter={hasActiveFilters}
          />
        </div>
      )}

      <BulkToolbar />

      {/* Loading State */}
      {isLoading && (
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <LoadingSkeleton key={i} className="h-24" />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!isLoading && liabilities.length === 0 && !hasActiveFilters && (
        <EmptyState
          title={t('empty.noLiabilities')}
          description={t('empty.addFirst')}
          action={{
            label: t('addLiability'),
            onClick: handleCreate,
          }}
        />
      )}

      {/* No Results for Filter */}
      {!isLoading && liabilities.length === 0 && hasActiveFilters && (
        <EmptyState
          title={t('empty.noResults')}
          description={t('empty.noMatch')}
          action={{
            label: t('empty.clearFilters'),
            onClick: () =>
              setFilters({
                page: 0,
                size: filters.size || 20,
                sort: filters.sort || 'createdAt,desc',
              }),
          }}
        />
      )}

      {/* Liabilities List */}
      {!isLoading && liabilities.length > 0 && (
        <>
          <LiabilityList
            liabilities={liabilities}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onViewDetails={handleViewDetails}
            highlightedId={highlightId}
          />

          {/* Pagination Controls */}
          {liabilitiesPage && liabilitiesPage.totalPages > 1 && (
            <Pagination
              currentPage={liabilitiesPage.number}
              totalPages={liabilitiesPage.totalPages}
              pageSize={liabilitiesPage.size}
              totalElements={liabilitiesPage.totalElements}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
            />
          )}
        </>
      )}

      {isConversionOpen && conversionEnabled && (
        <ConvertLiabilityWizard
          onClose={() => setIsConversionOpen(false)}
          onConverted={id => {
            setIsConversionOpen(false);
            setDetailId(id);
          }}
        />
      )}

      {/* Create/Edit Dialog */}
      <FormDialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent className="sm:max-w-[700px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingLiability ? t('dialogs.editTitle') : t('dialogs.createTitle')}
            </DialogTitle>
          </DialogHeader>
          <LiabilityForm
            serverError={saveError}
            liability={editingLiability || undefined}
            onSubmit={handleFormSubmit}
            onCancel={handleFormCancel}
            isLoading={createLiability.isPending || updateLiability.isPending}
          />
        </DialogContent>
      </FormDialog>

      {/* Requirement 2.1: Unified Liability Details Dialog (Overview / Amortization / Linked Payments) */}
      <LiabilityDetailDialog
        key={detailId ?? 'closed'}
        liability={
          allLiabilities?.content.find(item => item.id === detailId) ??
          fetchedDetailLiability ??
          null
        }
        onClose={() => setDetailId(null)}
        onEdit={handleEdit}
        onDelete={handleDelete}
      />
    </BulkSelection>
  );
}
