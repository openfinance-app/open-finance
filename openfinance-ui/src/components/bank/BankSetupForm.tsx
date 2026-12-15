import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, ArrowRight, ArrowUpRight, Search, Upload } from 'lucide-react';
import { ALL_COUNTRIES, CountrySelector } from '@/components/common/CountrySelector';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { BankLogo } from '@/components/bank/BankLogo';
import { BankPicker } from '@/components/bank/BankPicker';
import { consentKey } from '@/constants/bank';
import { ROUTES } from '@/constants/routes';
import { useBankAction } from '@/hooks/useBankConnections';
import { useUserSettings } from '@/hooks/useUserSettings';
import { bankService } from '@/services/bankService';
import type {
  BankConnection,
  BankInstitution,
  BankProvider,
  BankResult,
  BankSetup,
} from '@/types/bank';
import {
  directoryName,
  exactInstitution,
  services,
  type BankService,
  type DiscoveredBank,
} from '@/utils/bank-discovery';

const setupSchema = z.object({
  clientId: z.string().trim().max(128).optional(),
  secret: z.string().trim().max(16384).optional(),
  search: z.string().trim().max(120).optional(),
  username: z.string().trim().max(512).optional(),
  password: z.string().max(1024).optional(),
  pin: z.string().max(128).optional(),
});

function ProviderHelp({ provider, service }: { provider: BankProvider; service?: BankService }) {
  const { t } = useTranslation('bank');
  const docs = service
    ? [services[service]]
    : Object.values(services).filter(row => row.provider === provider);
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {docs.map(({ name: title, setup: url }) => (
        <a
          key={url}
          className="text-link inline-flex items-center gap-1"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {provider === 'SIMPLEFIN' && <BankLogo name={title} className="size-6 rounded-md mr-1" />}
          {t('setup.instructions', { name: title })}
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}

export function BankSetupForm({
  provider,
  service,
  selected,
  existing,
  onBack,
  onConnected,
  onBusyChange,
}: {
  provider: BankProvider;
  service?: BankService;
  selected?: DiscoveredBank;
  existing?: BankConnection;
  onBack: () => void;
  onConnected: (id: number) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useTranslation('bank');
  const id = useId();
  const search = useBankAction<BankInstitution[]>(false);
  const connect = useBankAction<BankResult>();
  const { data: settings } = useUserSettings();
  const [selectedCountry, setSelectedCountry] = useState(selected?.country ?? '');
  const country =
    selectedCountry ||
    ALL_COUNTRIES.find(row => row.code === settings?.country?.toUpperCase())?.code;
  const [changeCredentials, setChangeCredentials] = useState(!existing);
  const [institution, setInstitution] = useState('');
  const keyFile = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState(false);
  const selectedBank =
    selected && provider !== 'SIMPLEFIN' ? directoryName(provider, selected) : undefined;
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
    reset,
    resetField,
  } = useForm<z.infer<typeof setupSchema>>({
    resolver: zodResolver(setupSchema),
    shouldUnregister: true,
  });
  const enable = provider === 'ENABLE_BANKING';
  const simple = provider === 'SIMPLEFIN';
  const chooseInstitution = !simple && changeCredentials;
  const needsSearch = chooseInstitution && !search.data?.length;
  const busy = search.isPending || connect.isPending;
  const showResults = chooseInstitution && !needsSearch;
  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  const problem = connect.error ?? search.error;
  const enableLookupFailed =
    enable &&
    (search.error?.message === 'AUTHORIZATION' || search.error?.message === 'INVALID_SETUP');
  const redirectUri = window.location.origin + ROUTES.BANK_CONNECTIONS;

  function submit(fields: z.infer<typeof setupSchema>) {
    const setup: BankSetup = { ...fields, provider };
    if (enable && chooseInstitution) {
      if (!country) return;
      setup.country = country;
    }
    if (provider === 'SOPHTRON' && selectedBank) setup.search = selectedBank;
    if (needsSearch) {
      search.run(
        () => bankService.search(setup),
        rows => {
          if (selected && selectedBank) {
            // A short search term alone does not identify a Sophtron portal.
            const alias = selected.aliases?.includes(selectedBank) ? selectedBank : undefined;
            setInstitution(
              enable
                ? exactInstitution(rows, selectedBank)
                : exactInstitution(rows, selected.name, alias)
            );
          }
        }
      );
      return;
    }
    if (chooseInstitution) {
      if (!institution || !search.data?.some(row => row.id === institution)) return;
      setup.institutionId = institution;
    }
    if (enable) setup.redirectUri = redirectUri;
    connect.run(
      () => bankService.connect(setup, existing?.id),
      result => {
        reset();
        if (result.redirectUrl) {
          sessionStorage.setItem(consentKey, String(result.id));
          window.location.assign(result.redirectUrl);
        } else onConnected(result.id);
      }
    );
  }

  function changed() {
    setInstitution('');
    if (search.data || search.error) search.reset();
    if (connect.error) connect.reset();
  }

  async function loadKey(file?: File) {
    if (!file) return;
    try {
      if (file.size > 16384) throw new Error();
      const pem = await file.text();
      if (!pem.includes('PRIVATE KEY-----')) throw new Error();
      setValue('secret', pem, { shouldValidate: true });
      changed();
      setFileError(false);
    } catch {
      setValue('secret', '');
      changed();
      setFileError(true);
    }
  }

  return (
    <form onSubmit={handleSubmit(submit)} autoComplete="off" className="space-y-5">
      <div className="space-y-2" hidden={showResults}>
        <p className="text-sm text-text-secondary max-w-prose break-words">
          {simple && service
            ? t(selected ? 'setup.bridge' : 'setup.bridgeManual', {
                name: services[service].name,
                bank: selected?.name,
              })
            : selectedBank
              ? t(enable ? 'setup.enableSelected' : 'setup.sophtronSelected')
              : t(existing && !changeCredentials && !simple ? 'setup.renew' : 'setup.' + provider)}
        </p>
        <ProviderHelp provider={provider} service={service} />
      </div>
      <fieldset disabled={busy} className="space-y-4 min-w-0">
        {simple ? (
          <Input
            id={id + '-token'}
            label={t('setup.token')}
            type="password"
            autoComplete="off"
            required
            maxLength={16384}
            {...register('secret')}
          />
        ) : (
          <>
            {existing && !showResults && (
              <label className="flex gap-2 items-center text-sm min-h-11">
                <input
                  type="checkbox"
                  checked={changeCredentials}
                  onChange={event => {
                    // reset() can reset the native checkbox along with the credential fields.
                    setChangeCredentials(event.currentTarget.checked);
                    setSelectedCountry('');
                    changed();
                    reset();
                    setFileError(false);
                  }}
                />
                {t('setup.changeCredentials')}
              </label>
            )}
            {enable && !showResults && (
              <Input
                label={t('setup.redirect')}
                id={id + '-redirect'}
                readOnly
                value={redirectUri}
                onFocus={event => event.target.select()}
                helperText={t('setup.redirectHint')}
              />
            )}
            {changeCredentials && (
              <div className="space-y-4" onChange={changed} hidden={showResults}>
                <Input
                  label={t(enable ? 'setup.appId' : 'setup.userId')}
                  id={id + '-client'}
                  required
                  maxLength={128}
                  autoComplete="off"
                  {...register('clientId')}
                />
                {enable ? (
                  <>
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-sm font-medium" htmlFor={id + '-secret'}>
                          {t('setup.key')} <span aria-hidden="true">*</span>
                        </label>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => keyFile.current?.click()}
                        >
                          <Upload className="mr-2 size-4" aria-hidden="true" />
                          {t('setup.loadKey')}
                        </Button>
                      </div>
                      <input
                        ref={keyFile}
                        type="file"
                        accept=".key,.pem"
                        hidden
                        onChange={event => {
                          void loadKey(event.currentTarget.files?.[0]);
                          event.currentTarget.value = '';
                        }}
                      />
                      <textarea
                        id={id + '-secret'}
                        required
                        spellCheck={false}
                        autoComplete="off"
                        rows={3}
                        maxLength={16384}
                        placeholder={t('setup.pem')}
                        className="block w-full px-3 py-2 text-sm font-mono border border-border rounded-lg shadow-slot bg-app-bg focus-visible:ring-2 focus-visible:ring-primary"
                        {...register('secret', { onChange: () => setFileError(false) })}
                      />
                      {fileError && (
                        <p role="alert" className="text-error text-sm">
                          {t('setup.invalidKey')}
                        </p>
                      )}
                    </div>
                    {!selected?.country && (
                      <div>
                        <label
                          className="block text-sm font-medium mb-1.5"
                          htmlFor={id + '-country'}
                        >
                          {t('setup.country')} <span aria-hidden="true">*</span>
                        </label>
                        <CountrySelector
                          id={id + '-country'}
                          aria-label={t('setup.country')}
                          value={country ?? ''}
                          disabled={busy}
                          onValueChange={value => {
                            setSelectedCountry(value);
                            changed();
                          }}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <Input
                      id={id + '-secret'}
                      type="password"
                      label={t('setup.accessKey')}
                      required
                      autoComplete="off"
                      maxLength={16384}
                      {...register('secret')}
                    />
                    {!selectedBank && (
                      <Input
                        id={id + '-search'}
                        label={t('setup.search')}
                        help={t('setup.searchHelp')}
                        required
                        maxLength={120}
                        {...register('search')}
                      />
                    )}
                  </>
                )}
              </div>
            )}
            {chooseInstitution && search.data?.length === 0 && (
              <p role="status" className="text-warning text-sm">
                {t(selectedBank ? 'setup.unavailable' : 'setup.noResults')}
              </p>
            )}
            {showResults && search.data && (
              <div className="space-y-2">
                <label className="block text-sm font-medium" htmlFor={id + '-bank'}>
                  {t('setup.institution')}
                </label>
                <BankPicker
                  id={id + '-bank'}
                  label={t('setup.institution')}
                  searchLabel={t('setup.filter')}
                  placeholder={t('setup.choose')}
                  disabled={busy}
                  value={institution}
                  options={search.data}
                  initialSearch={selectedBank}
                  onChange={value => {
                    if (value !== institution && !enable) {
                      resetField('username');
                      resetField('password');
                      resetField('pin');
                    }
                    setInstitution(value);
                    if (connect.error) connect.reset();
                  }}
                />
                {!institution && (
                  <p className="text-sm text-text-secondary break-words" role="status">
                    {selectedBank
                      ? t('setup.chooseBranch', { bank: selectedBank })
                      : t('setup.results', { count: search.data.length })}
                  </p>
                )}
              </div>
            )}
            {!needsSearch && !enable && (!chooseInstitution || !!institution) && (
              <>
                <p className="text-sm text-text-secondary">{t('setup.loginHint')}</p>
                <Input
                  id={id + '-username'}
                  label={t('setup.username')}
                  required
                  autoComplete="off"
                  maxLength={512}
                  {...register('username')}
                />
                <Input
                  id={id + '-password'}
                  type="password"
                  label={t('setup.password')}
                  required
                  autoComplete="off"
                  maxLength={1024}
                  {...register('password')}
                />
                <Input
                  id={id + '-pin'}
                  type="password"
                  label={t('setup.pin')}
                  autoComplete="off"
                  maxLength={128}
                  {...register('pin')}
                />
              </>
            )}
          </>
        )}
      </fieldset>
      {(problem || Object.keys(errors).length > 0) && (
        <p role="alert" className="text-sm text-error">
          {enableLookupFailed
            ? t('setup.enableLookupFailed')
            : t('problem.' + (problem?.message ?? 'INVALID_SETUP'), {
                defaultValue: t('problem.INVALID_SETUP'),
              })}
        </p>
      )}
      <div className="flex flex-wrap gap-2 justify-between pt-2">
        <Button
          type="button"
          disabled={busy}
          variant="ghost"
          onClick={showResults ? changed : onBack}
        >
          <ArrowLeft className="mr-2 size-4" aria-hidden="true" />
          {existing && !showResults ? t('common:cancel') : t('back')}
        </Button>
        <Button
          type="submit"
          isLoading={busy}
          disabled={(enable && needsSearch && !country) || (showResults && !institution)}
        >
          {needsSearch ? (
            <Search className="mr-2 size-4" aria-hidden="true" />
          ) : (
            <ArrowRight className="mr-2 size-4" aria-hidden="true" />
          )}
          {t(
            needsSearch
              ? selectedBank
                ? 'setup.verify'
                : 'setup.find'
              : enable
                ? 'setup.authorize'
                : existing
                  ? 'reconnect'
                  : 'connect'
          )}
        </Button>
      </div>
    </form>
  );
}
