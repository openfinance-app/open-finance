import { useTranslation } from 'react-i18next';
import { AccountPicker } from '@/components/ui/AccountPicker';
import { InstitutionPicker } from '@/components/ui/InstitutionSelector';
import type { Account } from '@/types/account';
import type { Institution } from '@/types/institution';
import { Button } from '@/components/ui/Button';
import { CategorySelect } from '@/components/ui/CategorySelect';
import { PayeeSelector } from '@/components/ui/PayeeSelector';
import { BulkTagInput } from '@/components/bulk/BulkTagInput';
import { useAccounts } from '@/hooks/useAccounts';
import { useInstitutions } from '@/hooks/useInstitutions';
import { useCategoryTree } from '@/hooks/useTransactions';
import { parseTags } from '@/utils/transaction-tags';

type ReferenceKind = 'account' | 'institution' | 'category' | 'payee' | 'tags';

interface SelectProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  className: string;
  'aria-label': string;
  'aria-invalid': boolean;
  'aria-describedby'?: string;
}

function ReferenceSelect({
  query,
  accounts,
  institutions,
  value,
  onChange,
  ...props
}: SelectProps & {
  query: {
    data?: unknown[];
    isPending: boolean;
    isError: boolean;
    isFetching: boolean;
    refetch: () => Promise<unknown>;
  };
  accounts?: Account[];
  institutions?: Institution[];
}) {
  const { t } = useTranslation('common');
  const statusId = `${props.id}-lookup`;
  const empty = !query.isPending && !query.isError && !query.data?.length;
  const placeholder = query.isPending
    ? t('loading')
    : empty
      ? t('bulk.noChoices')
      : t('bulk.chooseValue');
  const control = {
    ...props,
    disabled: props.disabled || query.isPending || query.isError || empty,
    'aria-invalid': query.isError || props['aria-invalid'],
    'aria-describedby':
      [props['aria-describedby'], query.isError ? statusId : null].filter(Boolean).join(' ') ||
      undefined,
  };
  return (
    <div className="space-y-2">
      {accounts ? (
        <AccountPicker
          {...control}
          accounts={accounts}
          value={value}
          onValueChange={onChange}
          placeholder={placeholder}
        />
      ) : institutions ? (
        <InstitutionPicker
          {...control}
          institutions={institutions}
          value={value}
          onValueChange={onChange}
          placeholder={placeholder}
          allowNone={false}
        />
      ) : (
        <CategorySelect
          {...control}
          value={value ? Number(value) : undefined}
          onValueChange={id => onChange(id == null ? '' : String(id))}
          placeholder={placeholder}
          allowNone={false}
        />
      )}
      {query.isError && (
        <div className="flex flex-wrap items-center gap-2">
          <p id={statusId} role="alert" className="text-sm text-error">
            {t('bulk.choicesLoadFailed', { field: props['aria-label'] })}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? t('loading') : t('bulk.retry')}
          </Button>
        </div>
      )}
    </div>
  );
}

function AccountSelect(props: SelectProps) {
  const query = useAccounts('all');
  return <ReferenceSelect {...props} query={query} accounts={query.data ?? []} />;
}

function InstitutionSelect(props: SelectProps) {
  const query = useInstitutions();
  return <ReferenceSelect {...props} query={query} institutions={query.data ?? []} />;
}

function CategoryReference(props: SelectProps) {
  const query = useCategoryTree();
  return <ReferenceSelect {...props} query={query} />;
}

export function BulkReferenceSelect({ kind, ...props }: SelectProps & { kind: ReferenceKind }) {
  const { t } = useTranslation('payees');
  const { value, onChange, ...control } = props;
  switch (kind) {
    case 'account':
      return <AccountSelect {...props} />;
    case 'institution':
      return <InstitutionSelect {...props} />;
    case 'category':
      return <CategoryReference {...props} />;
    case 'payee':
      return (
        <PayeeSelector
          {...control}
          value={value || undefined}
          onValueChange={name => onChange(name ?? '')}
          placeholder={t('searchPayee')}
          allowNone={false}
          deferCreation
        />
      );
    case 'tags':
      return (
        <BulkTagInput
          {...control}
          defaultValue={parseTags(value)}
          onChange={tags => onChange(tags.join(', '))}
        />
      );
  }
}
