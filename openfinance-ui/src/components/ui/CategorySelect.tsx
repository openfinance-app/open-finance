/**
 * CategorySelect component
 * Task CAT-2.3: Create CategorySelect component
 *
 * A dropdown component for selecting categories with search functionality.
 * Supports grouping by parent category and creating shared categories.
 *
 * Uses Popover (not Radix Select) so that async inline-create can set the
 * value reliably — Radix Select requires values to match a rendered SelectItem
 * and does not support async operations during selection.
 */

import { useState, useMemo } from 'react';
import { TextCombobox } from '@/components/ui/TextCombobox';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { PickerContent } from '@/components/ui/PickerContent';
import { QueryError } from '@/components/ui/QueryError';
import { Popover, PopoverTrigger } from '@/components/ui/Popover';
import { markSelectInteraction } from '@/utils/selectClickGuard';
import { createSearchMatcher, normalizeSearchText } from '@/utils/searchMatch';
import { useCategoryTree, useCreateCategory } from '@/hooks/useTransactions';
import { useComboboxNavigation } from '@/hooks/useComboboxNavigation';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, FolderOpen, Plus, ChevronRight, ChevronDown, Check } from 'lucide-react';
import type { CategoryTreeNode } from '@/types/transaction';
import { Button } from '@/components/ui/Button';

interface CommonCategorySelectProps {
  id?: string;
  ref?: React.Ref<HTMLButtonElement>;
  'aria-required'?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
  /**
   * Show "None" option at the top
   */
  allowNone?: boolean;
  noneLabel?: string;
  /** In review, return the full path with the ID and stage new names until confirmation. */
  draftName?: string;
  /**
   * Enable option to create new category
   */
  allowCreateNew?: boolean;
  /**
   * Callback when create new is clicked
   */
  onCreateNew?: () => void;
  /**
   * Placeholder text for the search input inside the dropdown
   */
  searchPlaceholder?: string;
  /**
   * Show "✨ Create" item inline when no category matches the search query.
   * The item calls createCategory immediately on selection.
   */
  allowCreateInline?: boolean;
}

type CategorySelectProps = CommonCategorySelectProps &
  (
    | {
        multiple?: false;
        value?: number;
        onValueChange: (value: number | undefined, displayPath?: string) => void;
      }
    | {
        /** In filters an empty list selects everything, while null selects uncategorized lines. */
        multiple: true;
        value: readonly (number | null)[];
        onValueChange: (value: (number | null)[]) => void;
        allowCreateInline?: never;
        allowCreateNew?: never;
        draftName?: never;
      }
  );

interface CategoryOption {
  category: CategoryTreeNode;
  path: string[];
}

function flattenCategories(
  categories: CategoryTreeNode[],
  parents: string[] = []
): CategoryOption[] {
  const sorted = [...categories].sort((a, b) => a.name.localeCompare(b.name));
  return sorted.flatMap(category => {
    const path = [...parents, category.name];
    return [{ category, path }, ...flattenCategories(category.subcategories ?? [], path)];
  });
}

/**
 * Pure utility — determines whether the "✨ Create" inline item should be shown.
 * Exported for unit testing.
 */
export function shouldShowCreateInline(
  query: string,
  flatItems: Array<{ category: CategoryTreeNode; path?: string[] }>,
  allowCreateInline: boolean
): boolean {
  if (!allowCreateInline) return false;
  const normalized = normalizeSearchText(query);
  return (
    !!normalized &&
    !flatItems.some(({ category, path }) =>
      [category.name, path?.join(':'), path?.join(' / ')].some(
        name => !!name && normalizeSearchText(name) === normalized
      )
    )
  );
}

export function CategorySelect({
  id,
  ref,
  'aria-required': required,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  multiple,
  value,
  onValueChange,
  placeholder: suppliedPlaceholder,
  disabled = false,
  autoFocus = false,
  className,
  allowNone = true,
  noneLabel,
  draftName,
  allowCreateNew = false,
  onCreateNew,
  searchPlaceholder,
  allowCreateInline = false,
}: CategorySelectProps) {
  const { t } = useTranslation('categories');
  const { data: categories = [], isLoading, isError, refetch, isFetching } = useCategoryTree();
  const { mutateAsync: createCategoryAsync, isPending: isCreating } = useCreateCategory();
  const queryClient = useQueryClient();
  const placeholder = suppliedPlaceholder ?? t('chooseCategory');
  const [searchQuery, setSearchQuery] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const flatList = useMemo(() => flattenCategories(categories), [categories]);
  const flatCategories = useMemo(() => {
    if (!searchQuery.trim()) return flatList;
    const matches = createSearchMatcher(searchQuery);
    // The full path includes the category itself as well as all of its ancestors.
    return flatList.filter(({ category, path }) =>
      matches(path.join(' / '), path.join(':'), category.mccCode)
    );
  }, [flatList, searchQuery]);

  const selectedId = multiple ? (value.length === 1 ? value[0] : undefined) : value;
  const selected = useMemo(
    () => flatList.find(({ category }) => category.id === selectedId),
    [flatList, selectedId]
  );
  const selectedCategory = selected?.category;
  const selectionLabel = draftName || selected?.path.join(' / ');
  const selectedIds = useMemo(() => new Set(multiple ? value : [value]), [multiple, value]);
  const uncategorized = t('select.uncategorized');
  const showUncategorized =
    multiple && (!searchQuery.trim() || createSearchMatcher(searchQuery)(uncategorized));

  const inReview = draftName !== undefined;
  const selectItem = (categoryId: number | null | undefined, newName?: string) => {
    if (multiple) {
      if (categoryId === undefined) onValueChange([]);
      else if (selectedIds.has(categoryId)) onValueChange(value.filter(id => id !== categoryId));
      else onValueChange([...value, categoryId]);
      return;
    }
    if (categoryId === null) return;
    if (inReview) {
      const match = flatList.find(item => item.category.id === categoryId);
      onValueChange(categoryId, match?.path.join(':') ?? newName ?? '');
    } else {
      onValueChange(categoryId);
    }
    setIsOpen(false);
    setSearchQuery('');
    markSelectInteraction();
  };

  const handleCreateInline = async () => {
    if (multiple || !searchQuery.trim() || isCreating) return;
    setCreateError(null);
    if (inReview) {
      selectItem(undefined, searchQuery.trim());
      return;
    }
    try {
      const newCategory = await createCategoryAsync({
        name: searchQuery.trim(),
      });
      onValueChange(newCategory.id);
      setIsOpen(false);
      setSearchQuery('');
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 409) {
        // Category already exists — fetch fresh tree and find it
        try {
          const { buildEncryptionHeaders } = await import('@/utils/encryption');
          const { default: apiClient } = await import('@/services/apiClient');
          const res = await apiClient.get<CategoryTreeNode[]>('/categories/tree', {
            headers: buildEncryptionHeaders(),
          });
          await queryClient.setQueryData(['categories', 'tree'], res.data);
          const flat = flattenCategories(res.data);
          const matches = flat.filter(
            ({ category }) => category.name.toLowerCase() === searchQuery.trim().toLowerCase()
          );
          if (matches.length === 1) {
            onValueChange(matches[0].category.id);
            setIsOpen(false);
            setSearchQuery('');
          } else {
            setCreateError(t('duplicateSelection'));
          }
        } catch {
          setCreateError(t('loadError.title'));
        }
      } else {
        setCreateError(t('form.saveError'));
      }
    }
  };

  const showCreateInline = shouldShowCreateInline(
    searchQuery,
    flatCategories,
    (allowCreateInline && !isError) || inReview
  );
  const hasDraft = !!draftName && value === undefined;
  const showNone = allowNone && !searchQuery.trim();
  const isDefault = multiple ? !value.length : value === undefined && !hasDraft;
  const navigation = useComboboxNavigation({
    open: isOpen,
    onOpenChange: open => {
      setCreateError(null);
      setIsOpen(open);
      if (!open) {
        markSelectInteraction();
        setSearchQuery('');
      }
    },
    options: isLoading
      ? []
      : [
          ...(showNone ? ['__none__'] : []),
          ...(showUncategorized ? ['__uncategorized__'] : []),
          ...flatCategories.map(({ category }) => String(category.id)),
          ...(showCreateInline && !isCreating ? ['__create__'] : []),
        ],
    firstMatch: showUncategorized ? '__uncategorized__' : flatCategories[0]?.category.id.toString(),
    selectedValue: isDefault
      ? '__none__'
      : selectedId === null
        ? '__uncategorized__'
        : selectedId?.toString(),
    onSelect: id => {
      if (id === '__create__') void handleCreateInline();
      else if (id === '__uncategorized__') selectItem(null);
      else selectItem(id === '__none__' ? undefined : Number(id));
    },
    searchQuery,
    disabled: disabled || isCreating,
  });

  const itemClass =
    'relative flex min-h-11 md:min-h-9 w-full cursor-default select-none items-center rounded-md py-1.5 pl-8 pr-2 text-sm outline-none hover:bg-surface-elevated focus:bg-surface-elevated data-highlighted:bg-primary/10 data-highlighted:ring-1 data-highlighted:ring-inset data-highlighted:ring-primary transition-colors duration-150';

  return (
    <Popover open={isOpen} onOpenChange={navigation.onOpenChange}>
      <div className="relative">
        <PopoverTrigger asChild>
          <button
            {...navigation.triggerProps}
            type="button"
            role="combobox"
            id={id}
            ref={ref}
            aria-required={required}
            autoFocus={autoFocus}
            aria-label={ariaLabel}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            aria-expanded={isOpen}
            disabled={disabled}
            className={cn(
              'flex h-11 md:h-10 w-full min-w-0 items-center justify-between rounded-lg border border-border bg-background/60 px-3 py-2 text-sm text-text-primary shadow-slot aria-invalid:border-error',
              'placeholder:text-text-muted',
              'focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background',
              'disabled:cursor-not-allowed disabled:opacity-50',
              'transition-all duration-150',
              className
            )}
          >
            <span className="@container min-w-0 flex-1 truncate text-left">
              {selectedCategory ? (
                <span className="flex items-center gap-2">
                  <span
                    className="w-5 h-5 rounded flex items-center justify-center text-white text-xs shrink-0"
                    style={{ backgroundColor: selectedCategory.color || '#6B7280' }}
                  >
                    {selectedCategory.icon || <FolderOpen size={12} />}
                  </span>
                  <span className="truncate" title={selectionLabel}>
                    {selectionLabel}
                  </span>
                  <span className="hidden shrink-0 text-xs text-text-tertiary @xs:inline">
                    (
                    {t('categories:transactionCount', {
                      count: selectedCategory.transactionCount || 0,
                    })}
                    )
                  </span>
                </span>
              ) : multiple && value.length > 1 ? (
                t('list.categoriesSelected', { count: value.length })
              ) : selectedId === null ? (
                uncategorized
              ) : multiple && selectedId !== undefined ? (
                isLoading ? (
                  t('common:loading')
                ) : (
                  t('unknownCategory')
                )
              ) : hasDraft ? (
                draftName
              ) : (
                <span className={multiple ? undefined : 'text-text-muted'}>
                  {allowNone && noneLabel ? noneLabel : placeholder}
                </span>
              )}
            </span>
            <ChevronDown className="ml-1 size-4 shrink-0 opacity-50" />
          </button>
        </PopoverTrigger>
        {/* Pointer-blocking overlay while creating */}
        {isCreating && <div className="absolute inset-0 z-10 cursor-wait" aria-hidden="true" />}
      </div>

      <PickerContent
        navigation={navigation}
        multiple={multiple}
        search={searchQuery}
        onSearch={query => {
          setCreateError(null);
          setSearchQuery(query);
        }}
        searchLabel={searchPlaceholder ?? t('search.placeholder')}
        listLabel={placeholder}
        feedback={
          isError ? (
            <QueryError message={t('loadError.title')} onRetry={refetch} retrying={isFetching} />
          ) : (
            createError && (
              <p role="alert" className="p-2 text-sm text-error">
                {createError}
              </p>
            )
          )
        }
        footer={
          allowCreateNew &&
          !allowCreateInline &&
          !isLoading &&
          !isError && (
            <div className="border-t border-border p-2 bg-surface shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-start text-primary"
                onClick={e => {
                  e.stopPropagation();
                  navigation.onOpenChange(false);
                  onCreateNew?.();
                }}
              >
                <Plus size={16} className="mr-2" />
                {t('select.createNew')}
              </Button>
            </div>
          )
        }
      >
        {/* Loading State */}
        {isLoading && (
          <div className="flex items-center justify-center p-4">
            <Loader2 size={20} className="animate-spin text-text-tertiary" />
          </div>
        )}

        {/* None Option */}
        {showNone && !isLoading && (
          <button
            {...navigation.getOptionProps('__none__')}
            type="button"
            className={itemClass}
            onClick={() => selectItem(undefined)}
          >
            {isDefault && (
              <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
                <Check className="h-4 w-4 text-primary" />
              </span>
            )}
            <span className="text-text-tertiary">{noneLabel ?? t('select.noCategory')}</span>
          </button>
        )}

        {showUncategorized && !isLoading && (
          <button
            {...navigation.getOptionProps('__uncategorized__')}
            type="button"
            className={itemClass}
            aria-selected={selectedIds.has(null)}
            onClick={() => selectItem(null)}
          >
            {selectedIds.has(null) && (
              <Check className="absolute left-2 size-4 text-primary" aria-hidden />
            )}
            {uncategorized}
          </button>
        )}

        {/* Category List */}
        {!isLoading &&
          flatCategories.map(({ category, path }) => (
            <button
              {...navigation.getOptionProps(String(category.id))}
              key={category.id}
              type="button"
              aria-selected={selectedIds.has(category.id)}
              className={cn(itemClass, 'cursor-pointer')}
              onClick={() => selectItem(category.id)}
            >
              {selectedIds.has(category.id) && (
                <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
                  <Check className="h-4 w-4 text-primary" />
                </span>
              )}
              <div
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                style={{
                  paddingInlineStart: searchQuery.trim()
                    ? 0
                    : `${Math.min(path.length - 1, 4) * 16}px`,
                }}
              >
                {/* Expand indicator for subcategories */}
                {path.length > 1 && <ChevronRight size={14} className="text-text-tertiary" />}

                {/* Icon */}
                <div
                  aria-hidden="true"
                  className="w-6 h-6 rounded flex items-center justify-center text-white text-xs shrink-0"
                  style={{ backgroundColor: category.color || '#6B7280' }}
                >
                  {category.icon ? (
                    <span className="text-[10px]">{category.icon}</span>
                  ) : (
                    <FolderOpen size={12} />
                  )}
                </div>

                {/* Name */}
                <div className="flex-1 min-w-0">
                  <div className="[overflow-wrap:anywhere]">{category.name}</div>
                  {searchQuery.trim() && path.length > 1 && (
                    <div className="text-xs text-text-secondary [overflow-wrap:anywhere]">
                      {path.slice(0, -1).join(' / ')}
                    </div>
                  )}
                  {category.mccCode && (
                    <div className="text-xs text-text-tertiary">MCC: {category.mccCode}</div>
                  )}
                </div>

                {/* Transaction count */}
                <span className="text-xs text-text-tertiary">{category.transactionCount || 0}</span>
              </div>
            </button>
          ))}

        {/* Empty State */}
        {!isLoading &&
          !isError &&
          flatCategories.length === 0 &&
          !showCreateInline &&
          !showUncategorized && (
            <div className="p-4 text-center text-sm text-text-tertiary">
              {t(searchQuery.trim() ? 'empty.noMatch' : 'empty.noCategories')}
            </div>
          )}

        {/* Inline create item */}
        {!isLoading && showCreateInline && (
          <button
            {...navigation.getOptionProps('__create__')}
            disabled={isCreating}
            type="button"
            className={cn(itemClass, 'cursor-pointer border-t border-border mt-1 pt-1')}
            onClick={() => handleCreateInline()}
          >
            <div className="min-w-0 text-primary [overflow-wrap:anywhere]">
              {inReview
                ? t('common:bulk.useName', { name: searchQuery.trim() })
                : t('select.createNamed', { name: searchQuery.trim() })}
            </div>
          </button>
        )}
      </PickerContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// CategoryCombobox — free-text input with dropdown suggestions (no creation)
// Used when editing individual rows and splits in review.
// ---------------------------------------------------------------------------

export interface CategoryComboboxProps {
  value: string;
  onValueChange: (value: string, categoryId?: number) => void;
  /** Opt in to live validation without committing each keystroke to a review table. */
  onInputChange?: (text: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

export function CategoryCombobox({
  value,
  onValueChange,
  onInputChange,
  placeholder: suppliedPlaceholder,
  disabled = false,
  className,
}: CategoryComboboxProps) {
  const { t } = useTranslation('categories');
  const placeholder = suppliedPlaceholder ?? t('typeCategory');
  const { data: categories = [] } = useCategoryTree();
  const options = useMemo(
    () =>
      flattenCategories(categories).map(({ category, path }) => ({
        id: category.id,
        name: category.name,
        parents: path.slice(0, -1),
        searchPaths: [path.join(' / '), path.join(':')],
      })),
    [categories]
  );
  return (
    <TextCombobox
      value={value}
      onValueChange={onValueChange}
      onInputChange={onInputChange}
      placeholder={placeholder}
      disabled={disabled}
      className={className}
      options={options}
      initialLimit={30}
      renderOption={(item, filtering) => (
        <span
          className="min-w-0"
          style={{
            paddingInlineStart: filtering ? 0 : `${Math.min(item.parents.length, 4) * 12}px`,
          }}
        >
          {item.name}
          {filtering && item.parents.length > 0 && (
            <span className="block text-xs text-text-secondary">{item.parents.join(' / ')}</span>
          )}
        </span>
      )}
    />
  );
}
