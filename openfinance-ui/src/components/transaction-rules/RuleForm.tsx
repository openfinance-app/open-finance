/**
 * RuleForm Component
 *
 * Dialog/modal for creating and editing a transaction rule. Wraps
 * RuleConditionBuilder and RuleActionBuilder for composing the full rule.
 *
 * Validation:
 * - name is required (non-empty)
 * - at least one condition must be present
 * - at least one action must be present
 *
 * Requirement: REQ-TR-6.3, REQ-TR-6.4
 */
import { FieldError, ValidatedForm } from '@/components/ui/ValidatedForm';
import { FilterChoice } from '@/components/ui/FilterChoice';
import { Switch } from '@/components/ui/Switch';
import { useState, useLayoutEffect } from 'react';
import Decimal from 'decimal.js';
import { AlertCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FormDialog, FormDismissButton } from '@/components/ui/FormDialog';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { NumberInput } from '@/components/ui/NumberInput';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Alert, AlertDescription } from '@/components/ui/Alert';
import { RuleConditionBuilder, type ConditionDraft } from './RuleConditionBuilder';
import { RuleActionBuilder, type ActionDraft } from './RuleActionBuilder';
import type { TransactionRule, TransactionRuleRequest } from '@/types/transactionRules';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface RuleFormProps {
  /** Whether the dialog is visible */
  open: boolean;
  /** Called when the dialog open state changes */
  onOpenChange: (open: boolean) => void;
  /**
   * Existing rule to edit. When undefined, the form is in "create" mode.
   */
  rule?: TransactionRule | null;
  /**
   * Called with the final request payload when the user clicks Save.
   * The parent is responsible for calling the create/update mutation.
   */
  onSubmit: (data: TransactionRuleRequest) => void;
  /** Whether a save operation is in progress */
  isLoading?: boolean;
  /** Error message from the parent mutation (e.g. API failure) */
  submitError?: string | null;
  /** All existing rules, used to prevent duplicate names */
  existingRules?: TransactionRule[];
}

// ---------------------------------------------------------------------------
// Default form state helpers
// ---------------------------------------------------------------------------

function emptyForm(): {
  name: string;
  priority: number;
  isEnabled: boolean;
  conditionMatch: 'AND' | 'OR';
  conditions: ConditionDraft[];
  actions: ActionDraft[];
} {
  return {
    name: '',
    priority: 0,
    isEnabled: true,
    conditionMatch: 'AND',
    conditions: [],
    actions: [],
  };
}

function formFromRule(rule: TransactionRule) {
  return {
    name: rule.name,
    priority: rule.priority,
    isEnabled: rule.isEnabled,
    conditionMatch: (rule.conditionMatch ?? 'AND') as 'AND' | 'OR',
    conditions: rule.conditions.map(({ field, operator, value, sortOrder }) => ({
      field,
      operator,
      value,
      sortOrder,
    })),
    actions: rule.actions.map(
      ({ actionType, actionValue, actionValue2, actionValue3, sortOrder }) => ({
        actionType,
        actionValue,
        actionValue2,
        actionValue3,
        sortOrder,
      })
    ),
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Dialog form for creating or editing a transaction rule.
 * Requirement: REQ-TR-6.3, REQ-TR-6.4
 */
export function RuleForm({
  open,
  onOpenChange,
  rule,
  onSubmit,
  isLoading,
  submitError,
  existingRules = [],
}: RuleFormProps) {
  const [formState, setFormState] = useState(emptyForm);
  const [submitted, setSubmitted] = useState(false);
  const { t } = useTranslation('rules');

  // Sync form state when the dialog opens or the target rule changes
  useLayoutEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFormState(rule ? formFromRule(rule) : emptyForm());
      setSubmitted(false);
    }
  }, [open, rule]);

  // ---------------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------------

  const missingAction = formState.actions.some(
    action => action.actionType !== 'SKIP_TRANSACTION' && !action.actionValue?.trim()
  );
  const splitErrorIndex = missingAction
    ? -1
    : formState.actions.findIndex(action => {
        if (action.actionType !== 'ADD_SPLIT') return false;
        try {
          const amount = new Decimal(action.actionValue2?.trim() || 'NaN');
          return (
            !amount.isFinite() || !amount.gt(0) || amount.decimalPlaces() > 18 || amount.e >= 26
          );
        } catch {
          return true;
        }
      });
  const validate = (): Record<string, string> => {
    const newErrors: Record<string, string> = {};

    if (!formState.name.trim()) {
      newErrors.name = t('form.errors.nameRequired');
    } else if (formState.name.trim().length > 100) {
      newErrors.name = t('form.errors.nameTooLong');
    } else {
      // BUG #4: duplicate name check (skip current rule when editing)
      const isDuplicate = existingRules.some(
        r => r.name.toLowerCase() === formState.name.trim().toLowerCase() && r.id !== rule?.id
      );
      if (isDuplicate) {
        newErrors.name = t('form.errors.nameDuplicate');
      }
    }

    // BUG #3: negative priority
    if (formState.priority < 0) {
      newErrors.priority = t('form.errors.priorityNegative');
    }

    if (formState.conditions.length === 0) {
      newErrors.conditions = t('form.errors.conditionRequired');
    } else {
      // BUG #1: validate condition values
      const hasEmptyConditionValue = formState.conditions.some(c => !c.value.trim());
      if (hasEmptyConditionValue) {
        newErrors.conditions = t('form.errors.conditionValueRequired');
      }
    }

    if (formState.actions.length === 0) {
      newErrors.actions = t('form.errors.actionRequired');
    } else if (missingAction) {
      newErrors.actions = t('form.errors.actionValueRequired');
    } else if (splitErrorIndex >= 0) {
      newErrors.actions = t('form.errors.splitAmountRequired');
    }
    return newErrors;
  };
  const errors = submitted ? validate() : {};

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(validate()).length) return;

    const payload: TransactionRuleRequest = {
      name: formState.name.trim(),
      priority: formState.priority,
      isEnabled: formState.isEnabled,
      conditionMatch: formState.conditionMatch,
      conditions: formState.conditions,
      actions: formState.actions,
    };

    onSubmit(payload);
  };

  const dirty =
    JSON.stringify(formState) !== JSON.stringify(rule ? formFromRule(rule) : emptyForm());

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} dirty={dirty} busy={isLoading}>
      <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{rule ? t('form.editTitle') : t('form.createTitle')}</DialogTitle>
        </DialogHeader>

        <ValidatedForm noValidate onSubmit={handleSubmit} className="space-y-6">
          {/* Name */}
          <div className="space-y-1">
            <label className="text-sm font-medium text-text-primary" htmlFor="rule-name">
              {t('form.name')} <span className="text-error">*</span>
            </label>
            <Input
              id="rule-name"
              required
              error={errors.name}
              value={formState.name}
              onChange={e => setFormState(prev => ({ ...prev, name: e.target.value }))}
              placeholder={t('form.namePlaceholder')}
              maxLength={100}
            />
          </div>

          {/* Priority & Enabled row */}
          <div className="flex items-center gap-6">
            <div className="space-y-1 flex-1">
              <div className="flex items-center gap-1">
                <label className="text-sm font-medium text-text-primary" htmlFor="rule-priority">
                  {t('form.priority')}
                </label>
                <HelpTooltip text={t('form.priorityHint')} side="right" />
              </div>
              <NumberInput
                id="rule-priority"
                error={errors.priority}
                min={0}
                value={formState.priority}
                onChange={value =>
                  setFormState(prev => ({
                    ...prev,
                    priority: Number(value) || 0,
                  }))
                }
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="rule-enabled" className="text-sm font-medium text-text-primary">
                {t('form.enabled')}
              </label>
              <div className="flex items-center gap-2 pt-1">
                <Switch
                  id="rule-enabled"
                  checked={formState.isEnabled}
                  onCheckedChange={isEnabled => setFormState(prev => ({ ...prev, isEnabled }))}
                />
                <span className="text-sm text-text-secondary">
                  {formState.isEnabled ? t('form.active') : t('form.inactive')}
                </span>
              </div>
            </div>
          </div>

          {/* Conditions */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <h3 className="text-sm font-medium text-text-primary">
                  {t('form.conditionsLabel')} <span className="text-error">*</span>
                </h3>
                <HelpTooltip
                  text={
                    formState.conditionMatch === 'OR'
                      ? t('form.conditionsHintOr', 'Transaction matches if any condition is met.')
                      : t('form.conditionsHint')
                  }
                  side="right"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <FilterChoice
                  selected={formState.conditionMatch === 'AND'}
                  onClick={() => setFormState(prev => ({ ...prev, conditionMatch: 'AND' }))}
                >
                  {t('form.conditionMatchAnd', 'ALL (AND)')}
                </FilterChoice>
                <FilterChoice
                  selected={formState.conditionMatch === 'OR'}
                  onClick={() => setFormState(prev => ({ ...prev, conditionMatch: 'OR' }))}
                >
                  {t('form.conditionMatchOr', 'ANY (OR)')}
                </FilterChoice>
              </div>
            </div>
            <RuleConditionBuilder
              error={errors.conditions}
              conditions={formState.conditions}
              onChange={conditions => setFormState(prev => ({ ...prev, conditions }))}
            />
            <FieldError id="rule-conditions" message={errors.conditions} />
          </div>

          {/* Actions */}
          <div className="space-y-2">
            <div className="flex items-center gap-1">
              <h3 className="text-sm font-medium text-text-primary">
                {t('form.actionsLabel')} <span className="text-error">*</span>
              </h3>
              <HelpTooltip text={t('form.actionsHint')} side="right" />
            </div>
            <RuleActionBuilder
              error={errors.actions}
              splitErrorIndex={splitErrorIndex}
              actions={formState.actions}
              onChange={actions => setFormState(prev => ({ ...prev, actions }))}
            />
            <FieldError id="rule-actions" message={errors.actions} />
          </div>

          {/* Form buttons */}
          <div className="space-y-3 pt-2 border-t border-border">
            {/* BUG #1: API / save error displayed inline */}
            {submitError && (
              <Alert variant="error" className="flex items-start gap-2">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <AlertDescription>{submitError}</AlertDescription>
              </Alert>
            )}
            <div className="flex justify-end gap-3">
              <FormDismissButton
                variant="outline"
                onDismiss={() => onOpenChange(false)}
                disabled={isLoading}
              >
                {t('form.cancel')}
              </FormDismissButton>
              <Button type="submit" isLoading={isLoading}>
                {rule ? t('form.update') : t('form.create')}
              </Button>
            </div>
          </div>
        </ValidatedForm>
      </DialogContent>
    </FormDialog>
  );
}
