import { Alert } from '@/components/ui/Alert';
import { ValidatedForm } from '@/components/ui/ValidatedForm';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { QueryError } from '@/components/ui/QueryError';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { useViewState } from '@/hooks/useViewState';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import type { BulkItem } from '@/types/bulk';
import { BulkSelection, BulkToolbar, SelectionCheckbox } from '@/components/bulk/BulkSelection';
/**
 * Categories use a single ledger: subtree totals lead, with direct parent
 * activity on a labeled secondary line. Numeric columns stay aligned at
 * every depth; narrow screens stack identity above activity.
 */
import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  Check,
  ChevronRight,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderOpen,
  Edit2,
  Trash2,
  Search,
  ListFilter,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { CATEGORY_COLOR_SWATCHES, CATEGORY_COLOR_FALLBACK } from '@/constants/colors';
import { FormDialog, FormDismissButton } from '@/components/ui/FormDialog';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { PageHeader } from '@/components/layout/PageHeader';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { CategoryDeleteDialog } from '@/components/transactions/CategoryDeleteDialog';
import { CategorySelect } from '@/components/ui/CategorySelect';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useCategoryTree, useCreateCategory, useUpdateCategory } from '@/hooks/useTransactions';
import {
  CategoryAmount,
  CategoryTransactionCount,
} from '@/components/transactions/CategoryActivity';
import { RegexToggle } from '@/components/ui/RegexToggle';
import { matchesQuery } from '@/utils/searchMatch';
import type { CategoryTreeNode } from '@/types/transaction';

/** A matching branch with its parent's name attached for search-result breadcrumbs. */
interface CategorySearchNode extends CategoryTreeNode {
  parentName?: string;
}

interface CategoryTreeProps {
  categories: CategorySearchNode[];
  expandedNodes: ReadonlyMap<number, boolean>;
  expandAllByDefault?: boolean;
  onToggle: (id: number, expanded: boolean) => void;
  onEdit: (category: CategoryTreeNode) => void;
  onDelete: (category: CategoryTreeNode) => void;
}

function CategoryTree({
  categories,
  expandedNodes,
  expandAllByDefault = false,
  onToggle,
  onEdit,
  onDelete,
}: CategoryTreeProps) {
  const { t } = useTranslation('categories');

  return (
    <div className="@container pb-2 [overflow-wrap:anywhere]">
      <div className="grid grid-cols-1 gap-x-5 border-b border-border px-3 py-2 text-xs font-medium text-text-secondary @3xl:grid-cols-[minmax(0,1fr)_8rem_11rem_6rem] @3xl:px-5">
        <span className="flex items-center gap-1.5 @3xl:pl-19">
          {t('table.name')}
          <HelpTooltip text={t('list.amountHint')} />
        </span>
        <span className="hidden text-right @3xl:block">{t('summary.totalTransactions')}</span>
        <span className="hidden text-right @3xl:block">{t('table.amount')}</span>
        <span className="hidden @3xl:block" />
      </div>
      <ul id="category-tree" className="divide-y divide-border">
        {categories.map(category => (
          <TreeNode
            key={category.id}
            node={category}
            parentName={category.parentName}
            expandedNodes={expandedNodes}
            expandAllByDefault={expandAllByDefault}
            onToggle={onToggle}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ))}
      </ul>
    </div>
  );
}

interface TreeNodeProps {
  node: CategoryTreeNode;
  depth?: number;
  parentName?: string;
  expandedNodes: ReadonlyMap<number, boolean>;
  expandAllByDefault: boolean;
  onToggle: (id: number, expanded: boolean) => void;
  onEdit: (category: CategoryTreeNode) => void;
  onDelete: (category: CategoryTreeNode) => void;
}

function TreeNode({
  node,
  depth = 0,
  parentName,
  expandedNodes,
  expandAllByDefault,
  onToggle,
  onEdit,
  onDelete,
}: TreeNodeProps) {
  const { t } = useTranslation('categories');
  const isExpanded = expandedNodes.get(node.id) ?? expandAllByDefault;
  const canExpand = node.subcategories?.length > 0;
  const hasChildren = canExpand || node.hasSubcategories;
  // A zero net amount can still represent real transactions, so use the count.
  const hasDirectActivity =
    hasChildren && (node.directTransactionCount ?? node.transactionCount ?? 0) > 0;

  return (
    <li>
      <div className="selection-item grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 @max-[20rem]:gap-x-1 @max-[20rem]:px-2 hover:bg-surface-elevated/60 @3xl:grid-cols-[minmax(0,1fr)_8rem_11rem_6rem] @3xl:gap-x-5 @3xl:px-5">
        <div
          className="col-start-1 row-start-1 flex min-w-0 items-center gap-2 @max-[20rem]:col-span-full @max-[20rem]:gap-1"
          style={{ paddingInlineStart: `min(${Math.min(depth, 4) * 12}px, 12%)` }}
        >
          {canExpand ? (
            <Button
              variant="ghost"
              size="icon"
              type="button"
              onClick={() => onToggle(node.id, !isExpanded)}
              className="text-text-secondary @max-[14rem]:size-[44px] @3xl:size-8"
              aria-label={`${t(isExpanded ? 'badges.collapse' : 'badges.expand')} ${node.name}`}
              aria-expanded={isExpanded}
            >
              {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </Button>
          ) : (
            <span className="w-11 shrink-0 @max-[14rem]:hidden @3xl:w-7" aria-hidden="true" />
          )}
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm text-white @max-[14rem]:hidden"
            style={{ backgroundColor: node.color || CATEGORY_COLOR_FALLBACK }}
            aria-hidden="true"
          >
            {node.icon || <FolderOpen size={16} />}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span
                className={`min-w-0 max-w-full [overflow-wrap:anywhere] text-sm text-text-primary ${hasChildren ? 'font-semibold' : 'font-medium'}`}
              >
                {node.name || t('unknownCategory')}
              </span>
              {node.isSystem && (
                <Badge variant="outline" className="text-xs">
                  {t('badges.system')}
                </Badge>
              )}
            </div>
            {(parentName || node.mccCode) && (
              <p className="mt-0.5 [overflow-wrap:anywhere] text-xs text-text-secondary">
                {parentName}
                {parentName && node.mccCode && ' · '}
                {node.mccCode && `MCC: ${node.mccCode}`}
              </p>
            )}
          </div>
        </div>

        <div className="col-start-1 row-start-2 min-w-0 text-xs text-text-secondary tabular-nums @3xl:col-start-2 @3xl:row-start-1 @3xl:text-right @3xl:text-sm">
          <CategoryTransactionCount node={node} />
        </div>
        <div className="col-start-2 row-start-2 min-w-0 text-right text-sm font-semibold @max-[20rem]:col-start-1 @max-[20rem]:row-start-3 @max-[20rem]:text-left @3xl:col-start-3 @3xl:row-start-1">
          <CategoryAmount node={node} />
        </div>
        <div className="selection-actions col-start-2 row-start-1 flex items-center justify-end gap-1 justify-self-end @max-[20rem]:row-start-2 @max-[20rem]:row-span-2 @max-[14rem]:flex-col @max-[14rem]:[&>button]:size-[44px] @3xl:col-start-4">
          <SelectionCheckbox id={node.id} />
          <RecordActionsMenu
            name={node.name}
            actions={[
              {
                label: t('aria.editCategory'),
                icon: Edit2,
                onSelect: () => onEdit(node),
                disabled: node.isSystem,
              },
              !node.isSystem && {
                label: t('aria.deleteCategory'),
                icon: Trash2,
                onSelect: () => onDelete(node),
                destructive: true,
              },
            ]}
          />
        </div>

        {hasDirectActivity && (
          <div className="col-span-full grid grid-cols-[minmax(0,1fr)_auto] @max-[20rem]:grid-cols-1 @max-[20rem]:mt-2 items-center gap-x-3 text-xs text-text-secondary @3xl:grid-cols-subgrid @3xl:gap-x-5">
            <div className="flex flex-wrap items-center gap-x-2 @3xl:contents">
              <span className="@3xl:pl-19">{t('list.directActivity')}</span>
              <span className="tabular-nums @3xl:text-right">
                <CategoryTransactionCount node={node} scope="direct" />
              </span>
            </div>
            <span className="text-right">
              <CategoryAmount node={node} scope="direct" />
            </span>
          </div>
        )}
      </div>
      {canExpand && isExpanded && (
        <ul>
          {node.subcategories.map(child => (
            <TreeNode
              key={child.id}
              node={child}
              depth={depth + 1}
              expandedNodes={expandedNodes}
              expandAllByDefault={expandAllByDefault}
              onToggle={onToggle}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * CategoryFormDialog component - Add/Edit category dialog
 */
interface CategoryFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  category?: CategoryTreeNode | null;
  onSubmit: (data: CategoryFormData) => void;
  isLoading?: boolean;
  error?: string | null;
}

interface CategoryFormData {
  name: string;
  parentId?: number;
  icon?: string;
  color?: string;
}

const ICONS = [
  '🍔',
  '🚗',
  '🏠',
  '💊',
  '🛒',
  '📺',
  '✈️',
  '💰',
  '🎁',
  '💳',
  '🏥',
  '📱',
  '🎮',
  '👕',
  '🏋️',
  '📚',
  '🎵',
  '☕',
  '🚿',
  '💼',
];

export function CategoryFormDialog(props: CategoryFormDialogProps) {
  return props.open ? <CategoryEditor key={props.category?.id ?? 'new'} {...props} /> : null;
}

function CategoryEditor({
  open,
  onOpenChange,
  category,
  onSubmit,
  isLoading,
  error,
}: CategoryFormDialogProps) {
  const { t } = useTranslation('categories');
  // Keep the draft and its baseline together for the lifetime of this edit.
  const [initial] = useState<CategoryFormData>(() => ({
    name: category?.name ?? '',
    parentId: category?.parentId || undefined,
    icon: category?.icon || '📁',
    color: category?.color || CATEGORY_COLOR_FALLBACK,
  }));
  const [formData, setFormData] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const nameError = submitted && !formData.name.trim() ? t('nameRequired') : undefined;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (formData.name.trim()) onSubmit({ ...formData, name: formData.name.trim() });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      dirty={JSON.stringify(initial) !== JSON.stringify(formData)}
      busy={isLoading}
    >
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>{category ? t('form.editTitle') : t('form.addTitle')}</DialogTitle>
        </DialogHeader>

        <ValidatedForm noValidate onSubmit={handleSubmit} className="space-y-4">
          {error && !nameError && <Alert variant="error">{error}</Alert>}

          {/* Name */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="category-name" className="text-sm font-medium text-text-primary">
                {t('form.name')}
              </label>
              {/* Bug #6 fix: character counter */}
              <span
                className={`text-xs ${formData.name.length > 90 ? 'text-warning' : 'text-text-secondary'}`}
              >
                {formData.name.length}/100
              </span>
            </div>
            <Input
              id="category-name"
              error={nameError}
              value={formData.name}
              onChange={e => setFormData(previous => ({ ...previous, name: e.target.value }))}
              placeholder={t('form.name')}
              maxLength={100}
              required
            />
          </div>

          {/* Parent Category */}
          <div className="space-y-2">
            <label htmlFor="parentCategory" className="text-sm font-medium text-text-primary">
              {t('form.parentCategory')}
            </label>
            <CategorySelect
              id="parentCategory"
              value={formData.parentId}
              onValueChange={value => setFormData(previous => ({ ...previous, parentId: value }))}
              placeholder={t('form.selectParentCategory')}
              allowNone={true}
            />
          </div>

          <fieldset>
            <legend className="mb-2 text-sm font-medium text-text-primary">
              {t('form.color')}
            </legend>
            <div className="flex flex-wrap gap-1">
              {Object.entries(CATEGORY_COLOR_SWATCHES).map(([name, color]) => (
                <Button
                  key={color}
                  type="button"
                  variant="choice"
                  size="icon"
                  aria-label={t('form.colors.' + name)}
                  aria-pressed={formData.color === color}
                  onClick={() => setFormData(previous => ({ ...previous, color }))}
                >
                  <span
                    className="flex size-7 items-center justify-center rounded-md"
                    style={{ backgroundColor: color }}
                  >
                    {formData.color === color && (
                      <Check
                        className="size-4 rounded-full bg-surface p-0.5 text-text-primary"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                </Button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-text-primary">{t('form.icon')}</legend>
            <div className="flex flex-wrap gap-1">
              {ICONS.map(icon => (
                <Button
                  key={icon}
                  type="button"
                  variant="outline"
                  size="icon"
                  className="text-lg"
                  aria-label={t('form.chooseIcon', { icon })}
                  aria-pressed={formData.icon === icon}
                  onClick={() => setFormData(previous => ({ ...previous, icon }))}
                >
                  {icon}
                </Button>
              ))}
            </div>
          </fieldset>

          {/* Actions */}
          <div className="flex flex-wrap justify-end gap-2 pt-4">
            <FormDismissButton
              variant="outline"
              onDismiss={() => onOpenChange(false)}
              disabled={isLoading}
            >
              {t('form.cancel')}
            </FormDismissButton>
            <Button type="submit" disabled={isLoading}>
              {isLoading ? t('form.saving') : category ? t('form.update') : t('form.create')}
            </Button>
          </div>
        </ValidatedForm>
      </DialogContent>
    </FormDialog>
  );
}

type SortOption = 'name' | 'transactions' | 'amount';

export default function CategoriesPage() {
  const { t } = useTranslation('categories');
  useDocumentTitle(t('title'));

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CategoryTreeNode | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<CategoryTreeNode | null>(null);
  const [searchQuery, setSearchQuery] = useViewState('searchQuery', '');
  const [searchRegex, setSearchRegex] = useViewState('searchRegex', false);
  const [hideEmpty, setHideEmpty] = useViewState('hideEmpty', false);
  const [sortBy, setSortBy] = useViewState<SortOption>('sortBy', 'name');
  const [formError, setFormError] = useState<string | null>(null);
  const [selectedRoots, setSelectedRoots] = useViewState<number[]>('selectedRoots', []);
  const [expandedNodes, setExpandedNodes] = useViewState<Map<number, boolean>>(
    'expandedNodes',
    () => new Map()
  );

  const { data: categories = [], isLoading, error, refetch, isFetching } = useCategoryTree();
  const createCategory = useCreateCategory();
  const updateCategory = useUpdateCategory();

  const compareNodes = (a: CategoryTreeNode, b: CategoryTreeNode): number => {
    switch (sortBy) {
      case 'transactions':
        return (b.transactionCount || 0) - (a.transactionCount || 0);
      case 'amount':
        return new ExactDecimal(decimalValue(b, 'totalAmount') ?? 0).comparedTo(
          decimalValue(a, 'totalAmount') ?? 0
        );
      case 'name':
      default:
        return (a.name || '').localeCompare(b.name || '');
    }
  };

  // Sort each level without losing the parent-child hierarchy.
  const sortedTree = useMemo(() => {
    const sortTree = (nodes: CategoryTreeNode[]): CategoryTreeNode[] => {
      const sorted = [...nodes].sort(compareNodes);
      return sorted.map(node => ({
        ...node,
        subcategories: node.subcategories ? sortTree(node.subcategories) : [],
      }));
    };
    return sortTree(categories);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, sortBy]);

  const roots = useMemo(() => {
    if (!selectedRoots.length) return sortedTree;
    const selected = new Set(selectedRoots);
    return sortedTree.filter(root => selected.has(root.id));
  }, [selectedRoots, sortedTree]);

  // A refresh can remove or reparent one group without invalidating the rest of the selection.
  useEffect(() => {
    if (isLoading || error || !selectedRoots.length || roots.length === selectedRoots.length)
      return;
    setSelectedRoots(roots.map(root => root.id));
  }, [roots, selectedRoots, isLoading, error, setSelectedRoots]);

  const searchTrimmed = searchQuery.trim();
  const searchResults = useMemo(() => {
    if (!searchTrimmed) return [];
    const results: CategorySearchNode[] = [];
    const findMatches = (nodes: CategoryTreeNode[], parentName?: string): void => {
      for (const node of nodes) {
        if (matchesQuery(node.name, searchTrimmed, searchRegex)) {
          // Keep the full matching branch; its descendants must not appear again as results.
          results.push({ ...node, parentName });
        } else {
          findMatches(node.subcategories || [], node.name);
        }
      }
    };
    findMatches(roots);
    return results.sort(compareNodes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roots, searchTrimmed, searchRegex, sortBy]);

  const handleCreate = () => {
    setFormError(null);
    setEditingCategory(null);
    setIsFormOpen(true);
  };

  const handleEdit = (category: CategoryTreeNode) => {
    setFormError(null);
    setEditingCategory(category);
    setIsFormOpen(true);
  };

  const handleDelete = (category: CategoryTreeNode) => {
    setDeletingCategory(category);
  };

  const handleFormSubmit = async (data: CategoryFormData) => {
    try {
      if (editingCategory) {
        await updateCategory.mutateAsync({
          id: editingCategory.id,
          data: {
            name: data.name,
            parentId: data.parentId ?? null,
            icon: data.icon,
            color: data.color,
          },
        });
      } else {
        await createCategory.mutateAsync({
          name: data.name,
          parentId: data.parentId ?? null,
          icon: data.icon,
          color: data.color,
        });
      }
      setFormError(null);
      setIsFormOpen(false);
      setEditingCategory(null);
    } catch (err: unknown) {
      // Bug #1 fix: extract and display the API error message
      const axiosErr = err as { response?: { data?: { message?: string } } };
      const message = axiosErr?.response?.data?.message ?? t('form.saveError');
      setFormError(message);
    }
  };

  // Summary counts cover the complete category tree.
  const totalCategories = useMemo(() => {
    const count = (nodes: CategoryTreeNode[]): number =>
      nodes.reduce((total, node) => total + 1 + count(node.subcategories || []), 0);
    return count(categories);
  }, [categories]);
  const rootCategories = categories.length;
  const subcategories = totalCategories - rootCategories;
  // Root counts already include descendants; summing every level would double-count.
  const totalTransactions = useMemo(
    () => categories.reduce((sum, c) => sum + (c.transactionCount || 0), 0),
    [categories]
  );

  const sortOptions: { value: SortOption; label: string }[] = [
    { value: 'name', label: t('table.name') },
    { value: 'transactions', label: t('summary.totalTransactions') },
    { value: 'amount', label: t('table.amount') },
  ];

  const isSearching = searchTrimmed.length > 0;
  const visibleCategories = useMemo(() => {
    const nodes = isSearching ? searchResults : roots;
    if (!hideEmpty) return nodes;
    const withActivity = (branches: CategorySearchNode[]): CategorySearchNode[] =>
      branches.flatMap(node => {
        const subcategories = withActivity(node.subcategories || []);
        // Counts, not net amounts: offsetting transactions still represent activity.
        if (!(node.transactionCount || node.directTransactionCount) && subcategories.length === 0)
          return [];
        return [
          {
            ...node,
            hasSubcategories: node.hasSubcategories || node.subcategories?.length > 0,
            subcategories,
          },
        ];
      });
    return withActivity(nodes);
  }, [isSearching, searchResults, roots, hideEmpty]);
  const expandableIds = useMemo(() => {
    const result: number[] = [];
    const visit = (nodes: CategoryTreeNode[]): void => {
      for (const node of nodes) {
        if (node.subcategories?.length) {
          result.push(node.id);
          visit(node.subcategories);
        }
      }
    };
    visit(visibleCategories);
    return result;
  }, [visibleCategories]);
  const allExpanded = expandableIds.every(id => expandedNodes.get(id) ?? isSearching);
  const bulkItems: BulkItem[] = [];
  const collectVisible = (nodes: CategoryTreeNode[], depth = 0): void => {
    for (const node of nodes) {
      if (!node.isSystem) bulkItems.push({ id: node.id, label: node.name, depth });
      if (expandedNodes.get(node.id) ?? isSearching)
        collectVisible(node.subcategories || [], depth + 1);
    }
  };
  collectVisible(visibleCategories);

  return (
    <BulkSelection
      resource="categories"
      items={bulkItems}
      scopeKey={JSON.stringify([searchQuery, searchRegex, sortBy, selectedRoots, hideEmpty])}
      className="space-y-5"
    >
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <Button onClick={handleCreate}>
            <Plus size={20} className="mr-2" />
            {t('addCategory')}
          </Button>
        }
      />

      {!isLoading && !error && (
        <dl
          aria-label={t('summary.label')}
          className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-text-secondary"
        >
          {[
            { value: totalCategories, label: t('summary.totalCategories') },
            { value: rootCategories, label: t('summary.rootCategories') },
            { value: subcategories, label: t('summary.subcategories') },
            { value: totalTransactions, label: t('summary.totalTransactions') },
          ].map(cell => (
            <div key={cell.label} className="flex items-baseline gap-1.5">
              <dt>{cell.label}</dt>
              <dd className="order-first font-semibold tabular-nums text-text-primary">
                {cell.value.toLocaleString()}
              </dd>
            </div>
          ))}
        </dl>
      )}

      <section
        aria-label={t('list.label')}
        className="@container min-w-0 rounded-xl border border-border bg-surface shadow-plate [overflow-wrap:anywhere]"
      >
        <div className="grid min-w-0 grid-cols-1 gap-3 border-b border-border p-3 @3xl:grid-cols-[minmax(0,1fr)_10.5rem_9rem_auto] @3xl:items-end @3xl:p-4 @5xl:grid-cols-[minmax(0,1fr)_12rem_9rem_auto]">
          <div className="relative">
            <label htmlFor="category-search" className="sr-only">
              {t('search.placeholder')}
            </label>
            <Input
              id="category-search"
              type="text"
              placeholder={t('search.placeholder')}
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                // Each new search reveals matches, even after folding a previous result.
                if (e.target.value.trim() !== searchTrimmed) setExpandedNodes(new Map());
              }}
              className="h-11 pl-10 pr-10"
            />
            <Search
              className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
              aria-hidden="true"
            />
            <RegexToggle
              enabled={searchRegex}
              onChange={enabled => {
                setSearchRegex(enabled);
                setExpandedNodes(new Map());
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2"
            />
          </div>
          <div className="grid grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)] gap-3 @max-[19rem]:grid-cols-1 @3xl:contents">
            <label className="min-w-0 text-xs text-text-secondary">
              <span className="mb-1.5 block">{t('list.group')}</span>
              <SearchableSelect
                aria-label={t('list.group')}
                value={selectedRoots.length > 1 ? undefined : String(selectedRoots[0] ?? '')}
                selectedValues={selectedRoots.length ? selectedRoots.map(String) : ['']}
                placeholder={t('list.groupsSelected', { count: selectedRoots.length })}
                onValueChange={value => {
                  const id = Number(value);
                  setSelectedRoots(previous =>
                    !value
                      ? []
                      : previous.includes(id)
                        ? previous.filter(root => root !== id)
                        : [...previous, id]
                  );
                  setExpandedNodes(new Map());
                }}
                className="md:h-11"
                options={[
                  { value: '', label: t('list.allGroups') },
                  ...sortedTree.map(root => ({
                    value: String(root.id),
                    label: root.name || t('unknownCategory'),
                  })),
                ]}
              />
            </label>
            <label className="min-w-0 text-xs text-text-secondary">
              <span className="mb-1.5 block">{t('sort.label')}</span>
              <select
                value={sortBy}
                onChange={e => setSortBy(e.target.value as SortOption)}
                className="h-11 w-full rounded-lg border border-border bg-background px-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-primary @3xl:px-3"
              >
                {sortOptions.map(option => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex max-w-full items-center justify-self-end gap-1">
            <HelpTooltip text={t('list.hideEmptyHint')}>
              <Button
                type="button"
                variant="choice"
                size="icon"
                className="md:size-11"
                aria-label={t('list.hideEmpty')}
                aria-pressed={hideEmpty}
                disabled={isLoading || !!error || sortedTree.length === 0}
                onClick={() => setHideEmpty(current => !current)}
              >
                <ListFilter size={18} aria-hidden="true" />
              </Button>
            </HelpTooltip>
            {!isLoading && !error && expandableIds.length > 0 && (
              <Button
                variant="ghost"
                className="min-h-11 min-w-0 justify-self-end gap-2 text-sm text-text-secondary md:min-h-11"
                aria-expanded={allExpanded}
                aria-controls="category-tree"
                onClick={() =>
                  setExpandedNodes(new Map(expandableIds.map(id => [id, !allExpanded])))
                }
              >
                {allExpanded ? (
                  <ChevronsDownUp size={16} aria-hidden="true" />
                ) : (
                  <ChevronsUpDown size={16} aria-hidden="true" />
                )}
                {t(allExpanded ? 'list.collapseAll' : 'list.expandAll')}
              </Button>
            )}
          </div>
        </div>

        <BulkToolbar embedded />

        {isLoading ? (
          <div className="space-y-2 p-3" aria-hidden="true">
            {[...Array(6)].map((_, i) => (
              <LoadingSkeleton key={i} className="h-16" />
            ))}
          </div>
        ) : error ? (
          <QueryError message={t('loadError.title')} onRetry={refetch} retrying={isFetching} />
        ) : isSearching && searchResults.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title={t('empty.noMatch')}
            description={t('empty.adjustSearch')}
          />
        ) : sortedTree.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title={t('empty.noCategories')}
            description={t('empty.addFirst')}
            action={{ label: t('addCategory'), onClick: handleCreate }}
          />
        ) : hideEmpty && visibleCategories.length === 0 ? (
          <EmptyState
            icon={ListFilter}
            title={t('empty.noActivity')}
            description={t('empty.hiddenEmpty')}
            action={{ label: t('list.showEmpty'), onClick: () => setHideEmpty(false) }}
          />
        ) : (
          <CategoryTree
            categories={visibleCategories}
            expandedNodes={expandedNodes}
            expandAllByDefault={isSearching}
            onToggle={(id, expanded) =>
              setExpandedNodes(current => new Map(current).set(id, expanded))
            }
            onEdit={handleEdit}
            onDelete={handleDelete}
          />
        )}
      </section>

      {/* Add/Edit Form Dialog */}
      <CategoryFormDialog
        open={isFormOpen}
        onOpenChange={open => {
          setIsFormOpen(open);
          if (!open) setFormError(null);
        }}
        category={editingCategory}
        onSubmit={handleFormSubmit}
        isLoading={createCategory.isPending || updateCategory.isPending}
        error={formError}
      />

      {/* Delete Confirmation */}
      <CategoryDeleteDialog category={deletingCategory} onClose={() => setDeletingCategory(null)} />
    </BulkSelection>
  );
}
