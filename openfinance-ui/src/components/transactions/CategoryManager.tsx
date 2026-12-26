/**
 * CategoryManager Component
 * Task 3.2.17: Create CategoryManager component
 *
 * Modal for managing shared transaction categories
 */
import { QueryError } from '@/components/ui/QueryError';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Plus, Trash2, FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { CategoryDeleteDialog } from '@/components/transactions/CategoryDeleteDialog';
import { useCategories, useCreateCategory } from '@/hooks/useTransactions';
import type { Category } from '@/types/transaction';

interface CategoryManagerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CategoryManager({ open, onOpenChange }: CategoryManagerProps) {
  const { t } = useTranslation('categories');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [deletingCategory, setDeletingCategory] = useState<Category | null>(null);

  const [createFailed, setCreateFailed] = useState(false);
  const { data: allCategories = [], isError, isFetching, refetch } = useCategories();
  const createCategory = useCreateCategory();

  const filteredCategories = allCategories;

  const handleCreateCategory = async () => {
    if (!newCategoryName.trim() || createCategory.isPending) return;
    setCreateFailed(false);

    try {
      await createCategory.mutateAsync({
        name: newCategoryName.trim(),
      });
      setNewCategoryName('');
    } catch {
      setCreateFailed(true);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[600px]">
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            {/* Create new category */}
            <div className="flex gap-2">
              <Input
                placeholder={t('select.createNew')}
                aria-label={t('form.name')}
                value={newCategoryName}
                error={createFailed ? t('form.saveError') : undefined}
                disabled={createCategory.isPending}
                onChange={e => {
                  setCreateFailed(false);
                  setNewCategoryName(e.target.value);
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleCreateCategory();
                  }
                }}
              />
              <Button
                variant="primary"
                type="button"
                size="icon"
                aria-label={t('addCategory')}
                onClick={handleCreateCategory}
                disabled={!newCategoryName.trim() || createCategory.isPending}
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>

            {/* Category list */}
            <div className="space-y-2 max-h-[400px] overflow-y-auto">
              {isError && (
                <QueryError
                  message={t('loadError.title')}
                  onRetry={refetch}
                  retrying={isFetching}
                />
              )}
              {!isError && !isFetching && filteredCategories.length === 0 && (
                <div className="text-center py-8 text-text-secondary">
                  <FolderOpen className="h-12 w-12 mx-auto mb-2 opacity-50" />
                  <p>{t('empty.noCategories')}</p>
                  <p className="text-sm">{t('empty.addFirst')}</p>
                </div>
              )}

              {filteredCategories.map(category => (
                <div
                  key={category.id}
                  className="flex items-center justify-between p-3 bg-surface rounded-lg hover:bg-surface-elevated transition-colors"
                >
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
                    <span className="text-text-primary [overflow-wrap:anywhere]">
                      {category.name}
                    </span>
                    {category.parentId && (
                      <Badge variant="default" size="sm">
                        {t('badges.subcategory')}
                      </Badge>
                    )}
                  </div>

                  <Button
                    variant="danger-ghost"
                    size="icon-sm"
                    onClick={() => setDeletingCategory(category)}
                    type="button"
                    aria-label={t('aria.deleteNamed', { name: category.name })}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          </div>

          {/* Close button */}
          <div className="flex justify-end pt-4">
            <Button variant="ghost" type="button" onClick={() => onOpenChange(false)}>
              {t('common:close')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <CategoryDeleteDialog category={deletingCategory} onClose={() => setDeletingCategory(null)} />
    </>
  );
}
