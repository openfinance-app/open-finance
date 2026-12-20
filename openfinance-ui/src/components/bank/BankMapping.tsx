import { useId } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { ArrowRight, Link2, Minus, Plus } from 'lucide-react';
import { BankLogo } from '@/components/bank/BankLogo';
import { BankPicker } from '@/components/bank/BankPicker';
import { BankSyncOption } from '@/components/bank/BankSyncOption';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/ui/DateInput';
import { Input } from '@/components/ui/Input';
import { SimpleSelect } from '@/components/ui/SimpleSelect';
import { useCurrencies } from '@/hooks/useCurrency';
import { useInstitutions } from '@/hooks/useInstitutions';
import { useToday } from '@/hooks/useReportingCalendar';
import { cn } from '@/lib/utils';
import { canLinkBankAccount, hasBankCurrency } from '@/utils/bank-status';
import { getCurrencyDisplayName } from '@/utils/currency';
import { getDaysAgo } from '@/utils/date';
import type { Account } from '@/types/account';
import { BANK_ACCOUNT_TYPES, type BankAccount, type BankSelection } from '@/types/bank';

const mappingSchema = z.object({
  autoAdd: z.boolean(),
  since: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  choices: z.array(
    z
      .object({
        target: z.string(),
        confirmedCurrency: z.string(),
        institution: z.string(),
        name: z.string().max(255),
        type: z.enum(BANK_ACCOUNT_TYPES),
      })
      .refine(choice => choice.target !== 'new' || choice.name.trim().length > 0, {
        path: ['name'],
      })
  ),
});

function defaultInstitution({ institution }: BankAccount) {
  if (!institution || institution.ambiguous) return '';
  return institution.id == null ? 'new' : String(institution.id);
}

function institutionSelection(remote: BankAccount, value: string) {
  if (value === 'new') return {};
  if (value) return { institutionId: Number(value) };
  return remote.institution ? { skipInstitution: true } : {};
}

function InstitutionPicker({
  id,
  remote,
  value,
  onChange,
  busy,
}: {
  id: string;
  remote: BankAccount;
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
}) {
  const { t } = useTranslation('bank');
  const { data: institutions = [] } = useInstitutions();
  const suggested = remote.institution;
  const options = institutions.map(row => ({
    id: String(row.id),
    name: row.name,
    logo: row.logo,
    subtitle: [row.country, row.bic].filter(Boolean).join(' · '),
  }));
  // Keep the suggestion selectable even while the local directory is loading.
  if (suggested && !suggested.ambiguous && !institutions.some(row => row.id === suggested.id)) {
    options.unshift({
      id: defaultInstitution(remote),
      name: suggested.name,
      logo: undefined,
      subtitle: suggested.country ?? '',
    });
  }

  const selected = options.find(row => row.id === value);
  const sameName = selected && options.some(row => row.id !== value && row.name === selected.name);
  const hint =
    value === 'new'
      ? t('mapping.createInstitution')
      : !value && suggested?.ambiguous
        ? t('mapping.ambiguousInstitution', { name: suggested.name })
        : sameName && selected.subtitle;

  return (
    <div className="min-w-0">
      <label className="text-sm block mb-1.5" htmlFor={id}>
        {t('mapping.institution')}
      </label>
      <BankPicker
        id={id}
        label={t('mapping.institutionFor', { name: remote.name })}
        descriptionId={hint ? id + '-hint' : undefined}
        value={value}
        onChange={onChange}
        disabled={busy}
        placeholder={t('mapping.none')}
        searchLabel={t('mapping.searchInstitutions')}
        options={[
          {
            id: '',
            name: t('mapping.none'),
            icon: <Minus aria-hidden="true" className="size-4 mx-1.5 text-text-secondary" />,
          },
          ...options,
        ]}
      />
      {hint && (
        <p id={id + '-hint'} className="mt-1 text-xs text-text-secondary break-words">
          {hint}
        </p>
      )}
    </div>
  );
}

export function BankCurrencyWarnings({ accounts }: { accounts: BankAccount[] }) {
  const { t } = useTranslation('bank');
  return accounts
    .filter(account => !account.accountId && !canLinkBankAccount(account))
    .map(account => (
      <p key={account.key} role="alert" className="text-sm break-words text-warning">
        <strong>{account.name}</strong> ·{' '}
        {t('problem.' + (account.sync?.problem ?? 'CURRENCY_UNKNOWN'), {
          defaultValue: t('problem.CURRENCY_UNKNOWN'),
        })}
      </p>
    ));
}

const fiatCodes =
  typeof Intl.supportedValuesOf === 'function' ? new Set(Intl.supportedValuesOf('currency')) : null;

function BankCurrencyPicker({
  id,
  descriptionId,
  name,
  value,
  onChange,
  busy,
}: {
  id: string;
  descriptionId: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
}) {
  const { t } = useTranslation('bank');
  const { t: translateCurrency } = useTranslation('currencies');
  const { data = [], isLoading, isError } = useCurrencies();
  const options = data
    .filter(
      row =>
        row.isActive &&
        row.type === 'FIAT' &&
        row.code !== 'XXX' &&
        (fiatCodes?.has(row.code) ?? /^[A-Z]{3}$/.test(row.code))
    )
    .map(row => ({
      id: row.code,
      icon: (
        <span aria-hidden="true" className="font-mono font-medium text-text-secondary">
          {row.symbol}
        </span>
      ),
      name: row.code + ' · ' + getCurrencyDisplayName(row, translateCurrency),
    }));
  if (isError || (!isLoading && !options.length)) {
    return (
      <p role="alert" className="text-sm text-warning">
        {t('mapping.currencyUnavailable')}
      </p>
    );
  }
  return (
    <BankPicker
      id={id}
      descriptionId={descriptionId}
      label={t('mapping.confirmCurrency', { name })}
      value={value}
      onChange={onChange}
      disabled={busy || isLoading}
      placeholder={isLoading ? t('common:loading') : t('mapping.chooseCurrency')}
      searchLabel={t('common:lastUpdated.searchCurrency')}
      options={options}
    />
  );
}

export function BankMapping({
  available,
  ledger,
  linked,
  busy,
  onSelect,
  autoAdd,
  bankName,
  onCancel,
}: {
  autoAdd: boolean;
  bankName: string;
  onCancel: () => void;
  available: BankAccount[];
  ledger: Account[];
  linked: Set<number>;
  busy: boolean;
  onSelect: (selections: BankSelection[], autoAdd: boolean) => void;
}) {
  const { t } = useTranslation('bank');
  const id = useId();
  const today = useToday();
  // Follow calendar changes until the user picks a specific date.
  const defaultSince = getDaysAgo(30, today);
  const {
    register,
    setValue,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof mappingSchema>>({
    resolver: zodResolver(mappingSchema),
    defaultValues: {
      autoAdd,
      since: null,
      choices: available.map(row => ({
        target: '',
        confirmedCurrency: '',
        type: row.type,
        name: row.name.slice(0, 255),
        institution: defaultInstitution(row),
      })),
    },
  });
  const automatic = useWatch({ control, name: 'autoAdd' });
  const choices = useWatch({ control, name: 'choices' });
  const selected = choices.filter(choice => choice.target);
  const unavailable = new Set([...linked, ...selected.map(choice => Number(choice.target))]);
  return (
    <form
      className="space-y-4"
      onSubmit={handleSubmit(({ choices, since: chosenDate, autoAdd }) => {
        const since = chosenDate ?? defaultSince;
        const selections = choices.flatMap<BankSelection>((choice, index) => {
          if (!choice.target) return [];
          const remote = available[index];
          const manual = !hasBankCurrency(remote);
          if (manual && !choice.confirmedCurrency) return [];
          const selection = {
            key: remote.key,
            since,
            ...(manual && { confirmedCurrency: choice.confirmedCurrency }),
          };
          return [
            choice.target === 'new'
              ? {
                  ...selection,
                  name: choice.name.trim(),
                  type: choice.type,
                  ...institutionSelection(remote, choice.institution),
                }
              : { ...selection, accountId: Number(choice.target) },
          ];
        });
        if (selections.length) onSelect(selections, autoAdd);
      })}
    >
      <p className="text-sm text-text-secondary max-w-prose">{t('mapping.hint')}</p>
      {available.some(row => !hasBankCurrency(row)) && (
        <p id={id + '-currency-hint'} className="text-sm text-text-secondary max-w-prose">
          {t('mapping.currencyHint')}
        </p>
      )}
      <fieldset
        disabled={busy}
        className="min-w-0 divide-y divide-border border-y sm:border-t-0 border-border"
      >
        <div className="hidden sm:grid grid-cols-[minmax(0,1fr)_1.25rem_minmax(0,1.1fr)] items-center gap-3 pb-2 plate-label text-text-secondary">
          <span>{t('mapping.source')}</span>
          <span />
          <span>{t('mapping.destination')}</span>
        </div>
        {available.map((remote, index) => {
          const target = choices[index]?.target;
          const manual = !hasBankCurrency(remote);
          const currency = manual ? choices[index]?.confirmedCurrency : remote.currency;
          const suggested = remote.institution;
          const name = id + '-remote-' + index;
          const accounts = ledger.filter(
            account =>
              account.isActive &&
              BANK_ACCOUNT_TYPES.some(type => type === account.type) &&
              account.currency === currency &&
              !linked.has(account.id) &&
              (!unavailable.has(account.id) || String(account.id) === target)
          );
          return (
            <div className="grid gap-3 py-4" key={remote.key}>
              <div className="grid items-center gap-2 sm:gap-3 sm:grid-cols-[minmax(0,1fr)_1.25rem_minmax(0,1.1fr)]">
                <label
                  htmlFor={manual ? name + '-currency' : name}
                  className={cn(
                    'flex items-center gap-3 min-w-0 text-sm cursor-pointer',
                    manual && 'sm:col-span-3'
                  )}
                >
                  <BankLogo name={suggested?.name ?? bankName} />
                  <span className="min-w-0">
                    <span className="block font-medium break-words">{remote.name}</span>
                    <span className="flex flex-wrap gap-x-1.5 items-baseline text-xs text-text-secondary">
                      {suggested && suggested.name !== bankName && (
                        <span className="break-words">
                          {suggested.name}
                          {(!manual || !currency) && ' ·'}
                        </span>
                      )}
                      {manual ? (
                        !currency && (
                          <span className="text-warning">{t('mapping.currencyUnknown')}</span>
                        )
                      ) : (
                        <span>{currency}</span>
                      )}
                      {!manual && remote.balance !== null && (
                        <CurrencyAmount
                          amount={remote.balance}
                          currency={remote.currency}
                          inline
                          className="min-w-0 max-w-full font-mono break-words"
                        />
                      )}
                    </span>
                  </span>
                </label>
                {manual && (
                  <Controller
                    control={control}
                    name={`choices.${index}.confirmedCurrency`}
                    render={({ field }) => (
                      <BankCurrencyPicker
                        id={name + '-currency'}
                        descriptionId={id + '-currency-hint'}
                        name={remote.name}
                        value={field.value}
                        onChange={value => {
                          if (value !== field.value) setValue(`choices.${index}.target`, '');
                          field.onChange(value);
                        }}
                        busy={busy}
                      />
                    )}
                  />
                )}
                <ArrowRight
                  className={
                    target
                      ? 'hidden sm:block size-4 text-primary'
                      : 'hidden sm:block size-4 text-text-secondary'
                  }
                  aria-hidden="true"
                />
                <Controller
                  control={control}
                  name={`choices.${index}.target`}
                  render={({ field }) => (
                    <BankPicker
                      id={name}
                      label={
                        currency
                          ? t('mapping.target', { name: remote.name, currency })
                          : t('mapping.destination')
                      }
                      value={field.value}
                      onChange={field.onChange}
                      disabled={busy || !currency}
                      placeholder={t('mapping.skip')}
                      searchLabel={t('mapping.search')}
                      options={[
                        {
                          id: '',
                          name: t('mapping.skip'),
                          icon: (
                            <Minus
                              aria-hidden="true"
                              className="size-4 mx-1.5 text-text-secondary"
                            />
                          ),
                        },
                        {
                          id: 'new',
                          name: t('mapping.create'),
                          icon: <Plus aria-hidden="true" className="size-4 mx-1.5 text-primary" />,
                        },
                        ...accounts.map(account => ({
                          id: String(account.id),
                          name: account.name,
                          institution: account.institution?.name,
                          logo: account.institution?.logo,
                          subtitle: [
                            account.institution?.name,
                            t(`accounts:form.types.${account.type}`),
                            account.currency,
                          ]
                            .filter(Boolean)
                            .join(' · '),
                        })),
                      ]}
                    />
                  )}
                />
              </div>
              {target === 'new' && (
                <div className="grid items-start sm:grid-cols-[minmax(0,1.2fr)_minmax(10rem,0.9fr)_minmax(0,1.2fr)] gap-3 md:ml-12">
                  <Input
                    id={name + '-name'}
                    className="h-11"
                    label={t('mapping.name')}
                    required
                    error={
                      errors.choices?.[index]?.name
                        ? t('accounts:validation.nameRequired')
                        : undefined
                    }
                    maxLength={255}
                    {...register(`choices.${index}.name`)}
                  />
                  <div>
                    <label className="text-sm block mb-1.5" htmlFor={name + '-type'}>
                      {t('mapping.type')}
                    </label>
                    <SimpleSelect
                      id={name + '-type'}
                      className="h-11"
                      {...register(`choices.${index}.type`)}
                    >
                      {BANK_ACCOUNT_TYPES.map(type => (
                        <option key={type} value={type}>
                          {t(`accounts:form.types.${type}`)}
                        </option>
                      ))}
                    </SimpleSelect>
                  </div>
                  <Controller
                    control={control}
                    name={`choices.${index}.institution`}
                    render={({ field }) => (
                      <InstitutionPicker
                        id={name + '-institution'}
                        remote={remote}
                        value={field.value}
                        onChange={field.onChange}
                        busy={busy}
                      />
                    )}
                  />
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
      {selected.some(item => item.target === 'new') && (
        <p className="text-sm text-text-secondary">
          {t(automatic ? 'mapping.openingAuto' : 'mapping.opening')}
        </p>
      )}
      <div className="grid gap-5 sm:grid-cols-[minmax(0,13rem)_1fr] sm:gap-7 items-start">
        <div>
          <label className="block text-sm font-medium mb-1.5" htmlFor={id + '-since'}>
            {t('mapping.since')}
          </label>
          <Controller
            control={control}
            name="since"
            render={({ field }) => (
              <DateInput
                id={id + '-since'}
                value={field.value ?? defaultSince}
                onChange={field.onChange}
                min="1900-01-01"
                max={today}
                required
                disabled={busy}
                error={errors.since ? t('mapping.invalidDate') : undefined}
              />
            )}
          />
        </div>
        <Controller
          name="autoAdd"
          control={control}
          render={({ field }) => (
            <BankSyncOption
              label={t('autoAdd')}
              hint={t(field.value ? 'autoAddHint' : 'manualHint')}
              checked={field.value}
              disabled={busy}
              onChange={field.onChange}
            />
          )}
        />
      </div>
      <div className="flex flex-wrap gap-2 items-center justify-between pt-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          {t('mapping.later')}
        </Button>
        <Button type="submit" isLoading={busy} disabled={!selected.length}>
          <Link2 className="size-4 mr-2" aria-hidden="true" />
          {selected.length
            ? t('mapping.link', { count: selected.length })
            : t('mapping.linkDefault')}
        </Button>
      </div>
    </form>
  );
}
