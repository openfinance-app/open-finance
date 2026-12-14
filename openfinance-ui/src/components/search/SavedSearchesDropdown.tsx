/**
 * SavedSearchesDropdown Component
 * Task 12.4.8: Add saved searches UI
 *
 * Dropdown menu for loading, editing, and deleting saved searches
 */
import { useTranslation } from 'react-i18next';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useState } from 'react';
import { Bookmark, Trash2, Clock, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { Card } from '@/components/ui/Card';
import type { SavedSearch } from '@/types/search';
import { formatDistanceToNow } from 'date-fns';

interface SavedSearchesDropdownProps {
  savedSearches: SavedSearch[];
  onLoad: (search: SavedSearch) => void;
  onDelete: (id: string) => void;
}

export function SavedSearchesDropdown({
  savedSearches,
  onLoad,
  onDelete,
}: SavedSearchesDropdownProps) {
  const { t } = useTranslation('common');
  const [isOpen, setIsOpen] = useState(false);
  const [deletingSearch, setDeletingSearch] = useState<SavedSearch | null>(null);

  const handleLoad = (search: SavedSearch) => {
    onLoad(search);
    setIsOpen(false);
  };

  const handleConfirmDelete = () => {
    if (deletingSearch) {
      onDelete(deletingSearch.id);
      setDeletingSearch(null);
    }
  };

  // Sort by last used (most recent first), then by created date
  const sortedSearches = [...savedSearches].sort((a, b) => {
    const aDate = a.lastUsed || a.createdAt;
    const bDate = b.lastUsed || b.createdAt;
    return new Date(bDate).getTime() - new Date(aDate).getTime();
  });

  if (savedSearches.length === 0) {
    return null;
  }

  return (
    <>
      <div className="relative">
        <Button
          variant="ghost"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
          className="gap-2"
        >
          <Bookmark className="h-4 w-4" />
          {t('savedSearches.title')}
          <Badge variant="info" className="ml-1">
            {savedSearches.length}
          </Badge>
          <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </Button>

        {isOpen && (
          <>
            {/* Backdrop */}
            <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />

            {/* Dropdown */}
            <Card className="absolute top-full mt-2 right-0 z-50 w-80 max-w-[calc(100vw-2rem)] max-h-96 overflow-y-auto shadow-lg">
              <div className="p-2">
                <div className="flex items-center gap-1 px-3 py-2 mb-2 border-b border-border">
                  <h3 className="font-semibold text-text-primary text-sm">
                    {t('savedSearches.title')}
                  </h3>
                  <HelpTooltip text={t('savedSearches.help')} />
                </div>

                <div className="space-y-1">
                  {sortedSearches.map(search => (
                    <div
                      key={search.id}
                      className="group flex items-start rounded-lg hover:bg-surface-elevated transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => handleLoad(search)}
                        className="flex-1 min-w-0 px-3 py-2.5 rounded-lg text-left"
                      >
                        <span className="flex items-center gap-2 mb-1">
                          <Bookmark className="h-3.5 w-3.5 text-primary flex-shrink-0" />
                          <span className="font-medium text-text-primary text-sm truncate">
                            {search.name}
                          </span>
                        </span>

                        {/* Search details */}
                        <span className="block text-xs text-text-tertiary space-y-0.5 ml-5">
                          {search.filters.query && (
                            <span className="block truncate">Query: "{search.filters.query}"</span>
                          )}
                          {search.lastUsed && (
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              Used{' '}
                              {formatDistanceToNow(new Date(search.lastUsed), {
                                addSuffix: true,
                              })}
                            </span>
                          )}
                          {!search.lastUsed && (
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              Created{' '}
                              {formatDistanceToNow(new Date(search.createdAt), {
                                addSuffix: true,
                              })}
                            </span>
                          )}
                        </span>
                      </button>

                      {/* Delete button */}
                      <Button
                        variant="danger-ghost"
                        size="icon-sm"
                        type="button"
                        onClick={() => setDeletingSearch(search)}
                        className="mt-1 mr-1"
                        title={t('savedSearches.remove')}
                        aria-label={t('savedSearches.remove')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          </>
        )}
      </div>

      {/* Delete confirmation dialog */}
      <ConfirmationDialog
        open={!!deletingSearch}
        onOpenChange={open => !open && setDeletingSearch(null)}
        onConfirm={handleConfirmDelete}
        title={t('savedSearches.confirmTitle')}
        description={t('savedSearches.confirmDescription', { name: deletingSearch?.name })}
        confirmText={t('delete')}
        cancelText={t('cancel')}
      />
    </>
  );
}
