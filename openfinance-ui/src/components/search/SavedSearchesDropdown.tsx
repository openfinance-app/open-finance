/**
 * SavedSearchesDropdown Component
 * Task 12.4.8: Add saved searches UI
 *
 * Dropdown menu for loading, editing, and deleting saved searches
 */
import { fr, enUS } from 'date-fns/locale';
import { useTranslation } from 'react-i18next';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useState } from 'react';
import { Bookmark, Trash2, Clock, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover';
import type { SavedSearch } from '@/types/search';
import { formatDistanceToNow } from 'date-fns';

interface SavedSearchesDropdownProps {
  savedSearches: SavedSearch[];
  onLoad: (search: SavedSearch) => void;
  onDelete: (id: string) => void | boolean;
}

export function SavedSearchesDropdown({
  savedSearches,
  onLoad,
  onDelete,
}: SavedSearchesDropdownProps) {
  const { t, i18n } = useTranslation('common');
  const locale = i18n.language.startsWith('fr') ? fr : enUS;
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [deletingSearch, setDeletingSearch] = useState<SavedSearch | null>(null);

  const handleLoad = (search: SavedSearch) => {
    onLoad(search);
    setIsOpen(false);
  };

  const handleConfirmDelete = () => {
    if (deletingSearch) {
      if (onDelete(deletingSearch.id) === false) {
        setDeleteFailed(true);
        return;
      }
      setDeleteFailed(false);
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
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" className="gap-2">
            <Bookmark className="h-4 w-4" />
            {t('savedSearches.title')}
            <Badge variant="info" className="ml-1">
              {savedSearches.length}
            </Badge>
            <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label={t('savedSearches.title')}
          collisionPadding={8}
          sideOffset={8}
          className="w-80 max-w-[calc(100vw-2rem)] max-h-[min(24rem,var(--radix-popover-content-available-height))] overflow-y-auto overscroll-contain shadow-plate-lift"
        >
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
                        <span className="block truncate">
                          {t('savedQuery', { query: search.filters.query })}
                        </span>
                      )}
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {t(search.lastUsed ? 'savedQueryUsed' : 'savedQueryCreated', {
                          when: formatDistanceToNow(new Date(search.lastUsed ?? search.createdAt), {
                            addSuffix: true,
                            locale,
                          }),
                        })}
                      </span>
                    </span>
                  </button>

                  {/* Delete button */}
                  <Button
                    variant="danger-ghost"
                    size="icon-sm"
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      setDeletingSearch(search);
                    }}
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
        </PopoverContent>
      </Popover>

      {/* Delete confirmation dialog */}
      <ConfirmationDialog
        open={!!deletingSearch}
        onOpenChange={open => {
          if (!open) {
            setDeleteFailed(false);
            setDeletingSearch(null);
          }
        }}
        error={deleteFailed ? t('searchStorageError') : undefined}
        onConfirm={handleConfirmDelete}
        title={t('savedSearches.confirmTitle')}
        description={t('savedSearches.confirmDescription', { name: deletingSearch?.name })}
        confirmText={t('delete')}
        cancelText={t('cancel')}
      />
    </>
  );
}
