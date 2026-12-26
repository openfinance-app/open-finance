import { useVisibility } from '@/context/VisibilityContext';
import { SortButton } from '@/components/ui/SortButton';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Switch } from '@/components/ui/Switch';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { useViewState } from '@/hooks/useViewState';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
/**
 * RuleList Component
 *
 * Displays a table of transaction rules with name, priority, enabled status,
 * condition count, action count, and controls to edit, delete, or toggle each rule.
 * Shows an empty state with a CTA when no rules exist.
 * Supports column sorting and shows condition/action details in tooltips.
 *
 * Requirement: REQ-TR-6.2, REQ-TR-6.6
 */
import { Edit2, Trash2, Sliders } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/layout/EmptyState';
import type { TransactionRule } from '@/types/transactionRules';

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

type SortKey = 'name' | 'priority' | 'status' | 'conditions' | 'actions';
type SortDir = 'asc' | 'desc';

function sortRules(rules: TransactionRule[], key: SortKey, dir: SortDir): TransactionRule[] {
  return [...rules].sort((a, b) => {
    let cmp = 0;
    switch (key) {
      case 'name':
        cmp = a.name.localeCompare(b.name);
        break;
      case 'priority':
        cmp = a.priority - b.priority;
        break;
      case 'status':
        cmp = Number(b.isEnabled) - Number(a.isEnabled);
        break;
      case 'conditions':
        cmp = a.conditions.length - b.conditions.length;
        break;
      case 'actions':
        cmp = a.actions.length - b.actions.length;
        break;
    }
    return dir === 'asc' ? cmp : -cmp;
  });
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface RuleListProps {
  /** List of rules to display */
  rules: TransactionRule[];
  /** Called when the user clicks the Edit button for a rule */
  onEdit: (rule: TransactionRule) => void;
  /** Called when the user clicks the Delete button for a rule */
  onDelete: (rule: TransactionRule) => void;
  /** Called when the user clicks the enabled toggle for a rule */
  onToggle: (rule: TransactionRule) => void;
  /** Called when the user clicks the "Create your first rule" CTA */
  onCreateFirst: () => void;
  /** Whether any toggle/delete mutations are in progress */
  isMutating?: boolean;
  pendingId?: number;
  errorFor?: (id: number) => string | null;
}

/**
 * Table displaying all transaction rules with management controls.
 * Requirement: REQ-TR-6.2, REQ-TR-6.6
 */
export function RuleList({
  rules,
  onEdit,
  onDelete,
  onToggle,
  onCreateFirst,
  isMutating,
  pendingId,
  errorFor,
}: RuleListProps) {
  const { t } = useTranslation('rules');
  const [sortKey, setSortKey] = useViewState<SortKey | null>(`rules:sortKey`, null);
  const [sortDir, setSortDir] = useViewState<SortDir>(`rules:sortDir`, 'asc');

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  if (rules.length === 0) {
    return (
      <EmptyState
        icon={Sliders}
        title={t('list.emptyTitle')}
        description={t('list.emptyDescription')}
        action={{
          label: t('list.createFirst'),
          onClick: onCreateFirst,
        }}
      />
    );
  }

  const sorted = sortKey ? sortRules(rules, sortKey, sortDir) : rules;

  return (
    <div className="bg-surface rounded-xl border border-border overflow-hidden">
      {/* Table header */}
      <div className="hidden lg:grid grid-cols-[minmax(100px,1fr)_80px_80px_100px_80px_140px] items-center gap-4 px-4 py-1 border-b border-border text-xs font-medium text-text-secondary uppercase tracking-wide">
        {(['name', 'priority', 'status', 'conditions', 'actions'] as const).map(key => (
          <SortButton
            key={key}
            label={t(`list.${key}`)}
            direction={sortKey === key ? sortDir : undefined}
            description={t(sortKey === key && sortDir === 'asc' ? 'list.sortDesc' : 'list.sortAsc')}
            onSort={() => handleSort(key)}
            className={key === 'name' ? 'px-0 text-xs' : 'px-0 text-xs justify-center text-center'}
          />
        ))}
        <span className="text-right">{t('list.controls')}</span>
      </div>

      {/* Table rows */}
      <div className="divide-y divide-border">
        {sorted.map(rule => (
          <RuleRow
            key={rule.id}
            rule={rule}
            onEdit={onEdit}
            onDelete={onDelete}
            onToggle={onToggle}
            isMutating={isMutating}
            pending={pendingId === rule.id}
            error={errorFor?.(rule.id)}
          />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Row sub-component
// ---------------------------------------------------------------------------

interface RuleRowProps {
  rule: TransactionRule;
  onEdit: (rule: TransactionRule) => void;
  onDelete: (rule: TransactionRule) => void;
  onToggle: (rule: TransactionRule) => void;
  isMutating?: boolean;
  pending?: boolean;
  error?: string | null;
}

function RuleRow({ rule, onEdit, onDelete, onToggle, isMutating, pending, error }: RuleRowProps) {
  const { t } = useTranslation('rules');

  const { isAmountsVisible } = useVisibility();
  const conditionTooltip = rule.conditions
    .map(condition => {
      const { field, operator, value } = condition;
      const displayed =
        field === 'AMOUNT' && !isAmountsVisible
          ? '••••'
          : field === 'TRANSACTION_TYPE'
            ? t(
                `form.conditions.typeValues.${value === 'INCOME' ? 'CREDIT' : value === 'EXPENSE' ? 'DEBIT' : value}`,
                value
              )
            : value;
      return `${t(`form.conditions.fields.${field}`)} ${t(`form.conditions.operators.${operator}`)} “${displayed}”`;
    })
    .join('\n');

  const actionTooltip = rule.actions
    .map(({ actionType, actionValue }) => {
      const action = t(`form.actions.types.${actionType}`);
      const value = actionType === 'SET_AMOUNT' && !isAmountsVisible ? '••••' : actionValue;
      return value ? `${action} · ${value}` : action;
    })
    .join('\n');

  return (
    <div className="selection-item grid grid-cols-2 lg:grid-cols-[minmax(100px,1fr)_80px_80px_100px_80px_140px] items-center gap-3 lg:gap-4 px-4 py-3 hover:bg-background/50 transition-colors group">
      {/* Name */}
      <div className="min-w-0 col-span-2 lg:col-span-1">
        <p className="text-sm font-medium text-text-primary break-words lg:truncate">{rule.name}</p>
      </div>

      {/* Priority */}
      <div className="flex items-center gap-2 lg:block lg:text-center">
        <span className="text-xs text-text-secondary lg:hidden">{t('list.priority')}</span>
        <span className="text-sm text-text-secondary">{rule.priority}</span>
      </div>

      {/* Status badge */}
      <div className="flex justify-end lg:justify-center">
        <Badge
          variant={rule.isEnabled ? 'default' : 'outline'}
          className={rule.isEnabled ? 'bg-success/10 text-success' : ''}
        >
          {rule.isEnabled ? t('list.active') : t('list.inactive')}
        </Badge>
      </div>

      {/* Condition count with tooltip */}
      <div className="flex items-center gap-2 lg:justify-center">
        <span className="text-xs text-text-secondary lg:hidden">{t('list.conditions')}</span>
        <span className="text-sm text-text-secondary tabular-nums">{rule.conditions.length}</span>
        {conditionTooltip && <HelpTooltip text={conditionTooltip} />}
      </div>

      {/* Action count with tooltip */}
      <div className="flex items-center justify-end gap-2 lg:justify-center">
        <span className="text-xs text-text-secondary lg:hidden">{t('list.actions')}</span>
        <span className="text-sm text-text-secondary tabular-nums">{rule.actions.length}</span>
        {actionTooltip && <HelpTooltip text={actionTooltip} />}
      </div>

      {/* Controls */}
      <div className="selection-actions col-span-2 lg:col-span-1 flex flex-wrap items-center justify-start lg:justify-end gap-3 lg:gap-1">
        <SelectionCheckbox id={rule.id} />
        {/* Toggle enabled */}
        <Switch
          checked={rule.isEnabled}
          aria-busy={pending}
          aria-label={rule.isEnabled ? t('list.disableRule') : t('list.enableRule')}
          disabled={isMutating}
          onCheckedChange={() => onToggle(rule)}
        />

        <RecordActionsMenu
          name={rule.name}
          actions={[
            {
              label: t('list.editRule'),
              icon: Edit2,
              onSelect: () => onEdit(rule),
              disabled: isMutating,
            },
            {
              label: t('list.deleteRule'),
              icon: Trash2,
              onSelect: () => onDelete(rule),
              destructive: true,
              disabled: isMutating,
            },
          ]}
        />
      </div>
      {pending && (
        <p role="status" className="col-span-full text-sm text-text-secondary">
          {t('common:loading')}
        </p>
      )}
      {error && (
        <p role="alert" className="col-span-full text-sm text-error">
          {error}
        </p>
      )}
    </div>
  );
}
