/**
 * CategoryMapping Component
 * Task 7.4.11: Create CategoryMapping component
 *
 * UI for mapping imported categories to existing user categories
 */
import { CategorySelect } from '@/components/ui/CategorySelect';
import { useState, useMemo } from 'react';
import { AlertCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useCreateCategory } from '@/hooks/useTransactions';
import type { ImportTransactionDTO } from '@/types/import';

interface CategoryMappingProps {
  transactions: ImportTransactionDTO[];
  categoryMappings: Record<string, number | null>;
  onMappingChange: (sourceCategory: string, targetCategoryId: number | null) => void;
}

export function CategoryMapping({
  transactions,
  categoryMappings,
  onMappingChange,
}: CategoryMappingProps) {
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [creatingForSource, setCreatingForSource] = useState<string | null>(null);
  const { t } = useTranslation(['import', 'categories']);

  const [createFailed, setCreateFailed] = useState(false);
  const createCategory = useCreateCategory();

  // Extract unique categories from transactions
  const uniqueCategories = useMemo(() => {
    const categoryMap = new Map<string, number>();

    transactions.forEach(transaction => {
      if (transaction.category) {
        const count = categoryMap.get(transaction.category) || 0;
        categoryMap.set(transaction.category, count + 1);
      }

      // Also count split categories
      if (transaction.splitTransaction && transaction.splits) {
        transaction.splits.forEach(split => {
          if (split.category) {
            const count = categoryMap.get(split.category) || 0;
            categoryMap.set(split.category, count + 1);
          }
        });
      }
    });

    return Array.from(categoryMap.entries())
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count); // Sort by count descending
  }, [transactions]);

  const handleCreateCategory = async () => {
    if (!newCategoryName.trim() || !creatingForSource || createCategory.isPending) return;
    setCreateFailed(false);

    try {
      const result = await createCategory.mutateAsync({
        name: newCategoryName.trim(),
      });

      // Map to the newly created category
      onMappingChange(creatingForSource, result.id);

      // Reset form
      setShowCreateDialog(false);
      setNewCategoryName('');
      setCreatingForSource(null);
    } catch {
      setCreateFailed(true);
    }
  };

  const openCreateDialog = (sourceCategory: string) => {
    setCreateFailed(false);
    setCreatingForSource(sourceCategory);
    setNewCategoryName(sourceCategory); // Pre-fill with source category name
    setShowCreateDialog(true);
  };

  const unmappedCount = uniqueCategories.filter(uc => !categoryMappings[uc.category]).length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="plate-label">{t('categoryMapping.title')}</h3>
          <p className="mt-1 text-sm text-text-secondary">{t('categoryMapping.description')}</p>
        </div>
        {unmappedCount > 0 && (
          <div className="flex items-center space-x-2 text-warning">
            <AlertCircle className="h-4 w-4" />
            <span className="text-sm font-medium">
              {t('categoryMapping.unmapped', { count: unmappedCount })}
            </span>
          </div>
        )}
      </div>

      {/* Mapping List */}
      <div className="border border-border rounded-lg divide-y divide-border">
        {uniqueCategories.map(({ category, count }) => {
          const mappedCategoryId = categoryMappings[category];
          const isMapped = mappedCategoryId !== undefined && mappedCategoryId !== null;

          return (
            <div key={category} className={`p-4 ${!isMapped ? 'bg-warning/5' : ''}`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between space-y-3 sm:space-y-0 sm:space-x-4">
                {/* Source Category */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center space-x-2">
                    <span className="font-medium text-text-primary truncate">{category}</span>
                    <span className="flex-shrink-0 text-xs text-text-tertiary bg-surface-elevated px-2 py-1 rounded">
                      {count} transaction{count !== 1 ? 's' : ''}
                    </span>
                  </div>
                </div>

                {/* Arrow */}
                <div className="hidden sm:block text-text-tertiary">→</div>

                <div className="min-w-0 flex-1 sm:flex-none sm:w-80">
                  <CategorySelect
                    value={mappedCategoryId ?? undefined}
                    onValueChange={value => onMappingChange(category, value ?? null)}
                    aria-label={`${t('categoryMapping.selectCategory')} ${category}`}
                    placeholder={t('categoryMapping.selectCategory')}
                    allowNone
                    noneLabel={mappedCategoryId === null ? t('categoryMapping.skip') : undefined}
                    allowCreateNew
                    onCreateNew={() => openCreateDialog(category)}
                    className={!isMapped ? 'border-warning' : undefined}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Summary */}
      <div className="bg-surface-elevated border border-border rounded-lg p-4">
        <p className="text-sm text-text-secondary">
          <strong className="text-text-primary">{uniqueCategories.length}</strong>{' '}
          {t('categoryMapping.summaryFound')}{' '}
          <strong className="text-text-primary">{uniqueCategories.length - unmappedCount}</strong>{' '}
          {t('categoryMapping.summaryMapped')},{' '}
          <strong className="text-warning">{unmappedCount}</strong>{' '}
          {t('categoryMapping.summaryUnmapped')}.
        </p>
        <p className="text-xs text-text-tertiary mt-1">{t('categoryMapping.summaryNote')}</p>
      </div>

      {/* Create Category Dialog */}
      <Dialog
        open={showCreateDialog}
        onOpenChange={open => {
          if (!open && !createCategory.isPending) {
            setShowCreateDialog(false);
            setNewCategoryName('');
            setCreatingForSource(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('categoryMapping.createDialogTitle')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Input
                label={t('categoryMapping.categoryName')}
                autoFocus
                value={newCategoryName}
                error={createFailed ? t('categories:form.saveError') : undefined}
                disabled={createCategory.isPending}
                onChange={event => {
                  setCreateFailed(false);
                  setNewCategoryName(event.target.value);
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void handleCreateCategory();
                  }
                }}
                placeholder={t('categoryMapping.enterCategoryName')}
              />
            </div>

            <div className="flex justify-end space-x-3 pt-4">
              <Button
                variant="secondary"
                disabled={createCategory.isPending}
                onClick={() => {
                  setShowCreateDialog(false);
                  setNewCategoryName('');
                  setCreatingForSource(null);
                }}
              >
                {t('categoryMapping.cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={handleCreateCategory}
                isLoading={createCategory.isPending}
                disabled={!newCategoryName.trim()}
              >
                {t('categoryMapping.createCategory')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
