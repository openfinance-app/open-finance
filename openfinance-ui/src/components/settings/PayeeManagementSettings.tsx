import { ValidatedForm } from '@/components/ui/ValidatedForm';
import { useRecordAction } from '@/hooks/useRecordAction';
import { QueryError } from '@/components/ui/QueryError';
import { LogoUploadField } from '@/components/settings/LogoUploadField';
import { PageHeader } from '@/components/layout/PageHeader';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { useViewState } from '@/hooks/useViewState';
import { BulkSelection, BulkToolbar, SelectionCheckbox } from '@/components/bulk/BulkSelection';
import { Link } from 'react-router';
import { buildTransactionsLink } from '@/utils/navigation';
import { createSearchMatcher } from '@/utils/searchMatch';
/**
 * PayeeManagementSettings component
 *
 * Settings section for managing payees.
 * Users can view, add, edit, delete, and toggle visibility of payees.
 */

import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  User,
  Plus,
  Pencil,
  Trash2,
  Eye,
  EyeOff,
  FolderOpen,
  ArrowUpDown,
  ChevronDown,
  Check,
  Search,
} from 'lucide-react';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { FormDialog, FormDismissButton } from '@/components/ui/FormDialog';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { CategorySelect } from '@/components/ui/CategorySelect';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/DropdownMenu';
import {
  usePayees,
  useCreatePayee,
  useUpdatePayee,
  useDeletePayee,
  useTogglePayeeActive,
} from '@/hooks/usePayees';
import type { Payee, PayeeRequest } from '@/types/payee';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useAuthContext } from '@/context/AuthContext';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { cn } from '@/lib/utils';

const MAX_LOGO_SIZE = 500 * 1024; // 500KB
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

type SortOption = 'name' | 'transactions' | 'amount';

export function PayeeManagementSettings() {
  const { t } = useTranslation('payees');
  useDocumentTitle(t('title'));
  const { baseCurrency } = useAuthContext();
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(baseCurrency);
  const { data: payees, isLoading, error, refetch, isFetching } = usePayees();
  const createPayee = useCreatePayee();
  const updatePayee = useUpdatePayee();
  const deletePayee = useDeletePayee();
  const togglePayeeActive = useTogglePayeeActive();

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingPayee, setEditingPayee] = useState<Payee | null>(null);
  const [deletingPayee, setDeletingPayee] = useState<Payee | null>(null);
  const [formData, setFormData] = useState<PayeeRequest & { categoryId?: number }>({
    name: '',
    logo: '',
    categoryId: undefined,
  });
  const [searchQuery, setSearchQuery] = useViewState(`payees:searchQuery`, '');
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useViewState(`payees:showInactive`, false);
  const [sortBy, setSortBy] = useViewState<SortOption>(`payees:sortBy`, 'name');
  const [nameError, setNameError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [showAllSystem, setShowAllSystem] = useViewState(`payees:showAllSystem`, false);
  const [showAllCustom, setShowAllCustom] = useViewState(`payees:showAllCustom`, false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Filter payees by search query
  const matches = createSearchMatcher(searchQuery);
  const filteredPayees = payees
    ?.filter(p => (showInactive || p.isActive) && matches(p.name, p.category, p.categoryName))
    ?.sort((a, b) => {
      switch (sortBy) {
        case 'transactions':
          return (b.transactionCount || 0) - (a.transactionCount || 0);
        case 'amount':
          return new ExactDecimal(decimalValue(b, 'totalAmount') ?? 0).comparedTo(
            decimalValue(a, 'totalAmount') ?? 0
          );
        case 'name':
        default:
          return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      }
    });

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setLogoError(null);

    if (!file) return;

    // Validate file type
    if (!ALLOWED_TYPES.includes(file.type)) {
      setLogoError(t('form.logoInvalidType'));
      return;
    }

    // Validate file size
    if (file.size > MAX_LOGO_SIZE) {
      setLogoError(t('form.logoTooLarge'));
      return;
    }

    // Read file as base64
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = reader.result as string;
      setLogoPreview(base64);
      setFormData(prev => ({ ...prev, logo: base64 }));
    };
    reader.onerror = () => {
      setLogoError(t('form.logoReadError'));
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogo = () => {
    setLogoPreview(null);
    setLogoError(null);
    setFormData(prev => ({ ...prev, logo: '' }));
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const openCreateForm = () => {
    setEditingPayee(null);
    setFormData({ name: '', logo: '', categoryId: undefined });
    setLogoPreview(null);
    setLogoError(null);
    setNameError(undefined);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (payee: Payee) => {
    setEditingPayee(payee);
    setFormData({
      name: payee.name,
      logo: payee.logo || '',
      categoryId: payee.categoryId,
    });
    setLogoPreview(payee.logo || null);
    setLogoError(null);
    setNameError(undefined);
    setFormError(null);
    setIsFormOpen(true);
  };

  const busy = createPayee.isPending || updatePayee.isPending;
  const dirty =
    formData.name !== (editingPayee?.name ?? '') ||
    (formData.logo ?? '') !== (editingPayee?.logo ?? '') ||
    (formData.categoryId ?? null) !== (editingPayee?.categoryId ?? null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = formData.name.trim();
    if (!name) {
      setFormError(null);
      setNameError(t('nameRequired'));
      return;
    }
    setNameError(undefined);
    setFormError(null);

    try {
      if (editingPayee) {
        await updatePayee.mutateAsync({
          id: editingPayee.id,
          data: { ...formData, name, categoryId: formData.categoryId ?? null },
        });
      } else {
        await createPayee.mutateAsync({ ...formData, name });
      }
      setIsFormOpen(false);
      setEditingPayee(null);
    } catch (error: unknown) {
      const axiosError = error as { response?: { status?: number; data?: { message?: string } } };
      const status = axiosError?.response?.status;
      if (status === 409) {
        setNameError(t('form.duplicateName'));
      } else {
        const serverMsg = axiosError?.response?.data?.message;
        setFormError(serverMsg || t('form.saveFailed'));
      }
    }
  };

  const deletion = useRecordAction(deletePayee, t('deleteDialog.error'));
  const handleDelete = () => {
    if (deletingPayee) void deletion.run(deletingPayee.id, () => setDeletingPayee(null));
  };

  const toggle = useRecordAction(togglePayeeActive, t('toggleError'));

  const systemPayees = filteredPayees?.filter(p => p.isSystem) || [];
  const customPayees = filteredPayees?.filter(p => !p.isSystem) || [];

  return (
    <BulkSelection
      resource="payees"
      items={customPayees
        .slice(0, showAllCustom ? undefined : 12)
        .map(item => ({ id: item.id, label: item.name }))}
      scopeKey={JSON.stringify([searchQuery, showInactive, sortBy, showAllCustom])}
      className="space-y-6"
    >
      {/* Header */}
      <PageHeader
        title={t('title')}
        help={t('description')}
        actions={
          <Button variant="primary" onClick={openCreateForm}>
            <Plus className="h-4 w-4 mr-2" />
            {t('addPayee')}
          </Button>
        }
      />

      {/* Search and Filter */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-4">
        <div className="relative min-w-0 flex-[1_1_16rem]">
          <Input
            type="text"
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="pl-10"
          />
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted" />
        </div>
        <Button
          variant={showInactive ? 'secondary' : 'ghost'}
          onClick={() => setShowInactive(!showInactive)}
          className="gap-2"
        >
          <EyeOff className="h-4 w-4" />
          {showInactive ? t('hideHidden') : t('showHidden')}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="gap-2">
              <ArrowUpDown className="h-4 w-4" />
              <span>
                {t('sortBy', {
                  field: t(
                    sortBy === 'name'
                      ? 'sortName'
                      : sortBy === 'transactions'
                        ? 'sortTransactions'
                        : 'sortAmount'
                  ),
                })}
              </span>
              <ChevronDown className="h-4 w-4 opacity-50" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[180px]">
            <DropdownMenuItem
              onClick={() => setSortBy('name')}
              className="flex items-center justify-between"
            >
              {t('sortName')}
              {sortBy === 'name' && <Check className="h-4 w-4" />}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setSortBy('transactions')}
              className="flex items-center justify-between"
            >
              {t('transactionCount')}
              {sortBy === 'transactions' && <Check className="h-4 w-4" />}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setSortBy('amount')}
              className="flex items-center justify-between"
            >
              {t('totalAmount')}
              {sortBy === 'amount' && <Check className="h-4 w-4" />}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <BulkToolbar />

      {error ? (
        <QueryError message={t('loadError')} onRetry={refetch} retrying={isFetching} />
      ) : isLoading ? (
        <div className="space-y-4">
          <LoadingSkeleton className="h-12" />
          <LoadingSkeleton className="h-24" />
          <LoadingSkeleton className="h-24" />
        </div>
      ) : (
        <>
          {/* Custom Payees Section */}
          <div className="space-y-4">
            <h3 className="text-lg font-medium text-text-primary">{t('custom.title')}</h3>
            {customPayees.length === 0 ? (
              <Card className="p-6 text-center">
                <User className="h-12 w-12 mx-auto text-text-muted mb-3" />
                {searchQuery ? (
                  <p className="text-text-secondary">
                    {t('custom.noSearchResults', { query: searchQuery })}
                  </p>
                ) : (
                  <>
                    <p className="text-text-secondary">{t('custom.empty')}</p>
                    <Button variant="secondary" className="mt-4" onClick={openCreateForm}>
                      <Plus className="h-4 w-4 mr-2" />
                      {t('custom.addFirst')}
                    </Button>
                  </>
                )}
              </Card>
            ) : (
              <>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4">
                  {customPayees.slice(0, showAllCustom ? undefined : 12).map(payee => (
                    <Card key={payee.id} className="selection-item record-card p-4">
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                        <div
                          className={cn(
                            'flex flex-[1_1_10rem] min-w-0 items-start gap-3',
                            !payee.isActive && 'opacity-50'
                          )}
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                            {payee.logo ? (
                              <img
                                src={payee.logo}
                                alt=""
                                className="h-8 w-8 rounded object-contain bg-white"
                              />
                            ) : (
                              <User className="h-5 w-5 text-primary" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <h4 className="font-display text-base uppercase tracking-[0.06em] text-text-primary break-words">
                              {payee.name}
                            </h4>
                            {payee.categoryName ? (
                              <p className="text-xs text-text-muted flex items-center gap-1">
                                <FolderOpen className="h-3 w-3" />
                                {payee.categoryName}
                              </p>
                            ) : null}

                            <div className="mt-2 flex flex-wrap gap-2">
                              <Link
                                className="text-link inline-flex min-h-6 items-center text-xs"
                                to={buildTransactionsLink({ payee: payee.name, payeeExact: true })}
                                aria-label={t('viewTransactions', { name: payee.name })}
                              >
                                {t('transactions', { count: payee.transactionCount || 0 })}
                              </Link>
                              <span className="text-xs px-1.5 py-0.5 rounded-full bg-primary/5 text-primary border border-primary/10">
                                <ConvertedAmount
                                  amount={
                                    (decimalValue(payee, 'totalAmount') ?? payee.totalAmount) || 0
                                  }
                                  currency={baseCurrency}
                                  isConverted={false}
                                  secondaryAmount={convert(
                                    (decimalValue(payee, 'totalAmount') ?? payee.totalAmount) || 0
                                  )}
                                  secondaryCurrency={secCurrency}
                                  secondaryExchangeRate={secondaryExchangeRate}
                                  inline
                                />
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="selection-actions ml-auto flex shrink-0 items-center gap-1">
                          <SelectionCheckbox id={payee.id} />
                          <RecordActionsMenu
                            name={payee.name}
                            actions={[
                              {
                                label: t('common:edit'),
                                icon: Pencil,
                                onSelect: () => openEditForm(payee),
                              },
                              {
                                label: t('common:delete'),
                                icon: Trash2,
                                onSelect: () => setDeletingPayee(payee),
                                destructive: true,
                              },
                            ]}
                          />
                        </div>
                      </div>
                    </Card>
                  ))}
                </div>
                {customPayees.length > 12 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full text-primary"
                    aria-expanded={showAllCustom}
                    type="button"
                    onClick={() => setShowAllCustom(prev => !prev)}
                  >
                    {showAllCustom
                      ? t('custom.showFewer')
                      : t('custom.andMore', { count: customPayees.length - 12 })}
                  </Button>
                )}
              </>
            )}
          </div>

          {/* System Payees Section */}
          <div className="space-y-4">
            <div className="flex items-center gap-1">
              <h3 className="text-lg font-medium text-text-primary">
                {t('system.title', { count: systemPayees.length })}
              </h3>
              <HelpTooltip text={t('system.description')} />
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4">
              {systemPayees.slice(0, showAllSystem ? undefined : 12).map(payee => (
                <Card key={payee.id} className="record-card p-4">
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                        {payee.logo ? (
                          <img
                            src={payee.logo}
                            alt=""
                            className="h-8 w-8 rounded object-contain bg-white"
                          />
                        ) : (
                          <User className="h-5 w-5 text-primary" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h4
                          className={
                            payee.isActive
                              ? 'font-medium text-text-primary'
                              : 'font-medium text-text-secondary'
                          }
                        >
                          {payee.name}
                        </h4>
                        {payee.categoryName && (
                          <p className="text-xs text-text-muted">{payee.categoryName}</p>
                        )}
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          <Link
                            className="text-link inline-flex min-h-6 items-center text-xs"
                            to={buildTransactionsLink({ payee: payee.name, payeeExact: true })}
                            aria-label={t('viewTransactions', { name: payee.name })}
                          >
                            {t('transactions', { count: payee.transactionCount || 0 })}
                          </Link>
                          <span className="text-xs text-text-muted">
                            <ConvertedAmount
                              amount={
                                (decimalValue(payee, 'totalAmount') ?? payee.totalAmount) || 0
                              }
                              currency={baseCurrency}
                              isConverted={false}
                              secondaryAmount={convert(
                                (decimalValue(payee, 'totalAmount') ?? payee.totalAmount) || 0
                              )}
                              secondaryCurrency={secCurrency}
                              secondaryExchangeRate={secondaryExchangeRate}
                              inline
                            />
                          </span>
                        </div>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => void toggle.run(payee.id)}
                      disabled={togglePayeeActive.isPending}
                      isLoading={toggle.pendingId === payee.id}
                      aria-label={payee.isActive ? t('system.hidePayee') : t('system.showPayee')}
                      title={payee.isActive ? t('system.hidePayee') : t('system.showPayee')}
                    >
                      {payee.isActive ? (
                        <Eye className="h-4 w-4 text-text-muted" />
                      ) : (
                        <EyeOff className="h-4 w-4 text-text-muted" />
                      )}
                    </Button>
                  </div>
                  {toggle.errorFor(payee.id) && (
                    <p role="alert" className="mt-2 text-sm text-error">
                      {toggle.errorFor(payee.id)}
                    </p>
                  )}
                </Card>
              ))}
            </div>
            {systemPayees.length > 12 && (
              <Button
                variant="ghost"
                size="sm"
                className="w-full text-primary"
                aria-expanded={showAllSystem}
                type="button"
                onClick={() => setShowAllSystem(prev => !prev)}
              >
                {showAllSystem
                  ? t('system.showFewer')
                  : t('system.andMore', { count: systemPayees.length - 12 })}
              </Button>
            )}
          </div>
        </>
      )}

      {/* Create/Edit Form Dialog */}
      <FormDialog
        dirty={dirty}
        busy={busy}
        open={isFormOpen}
        onOpenChange={open => {
          setIsFormOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <DialogContent className="sm:max-w-[450px]">
          <DialogHeader>
            <DialogTitle>{editingPayee ? t('form.editTitle') : t('form.addTitle')}</DialogTitle>
          </DialogHeader>
          <ValidatedForm noValidate onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="payeeName"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t('form.name')}
              </label>
              <Input
                id="payeeName"
                error={nameError}
                value={formData.name}
                onChange={e => {
                  setNameError(undefined);
                  setFormError(null);
                  setFormData({ ...formData, name: e.target.value });
                }}
                placeholder={t('form.namePlaceholder')}
                maxLength={100}
                required
              />
            </div>

            <div>
              <div className="flex items-center gap-1 mb-1.5">
                <label
                  htmlFor="payeeCategory"
                  className="block text-sm font-medium text-text-primary"
                >
                  {t('form.category')}
                </label>
                <HelpTooltip text={t('form.categoryHelp')} />
              </div>
              <CategorySelect
                id="payeeCategory"
                value={formData.categoryId}
                onValueChange={value => setFormData({ ...formData, categoryId: value })}
                placeholder={t('form.categoryPlaceholder')}
                allowNone={true}
              />
            </div>

            <LogoUploadField
              namespace="payees"
              id="logo-upload-payee"
              inputRef={fileInputRef}
              accept={ALLOWED_TYPES.join(',')}
              preview={logoPreview}
              error={logoError}
              onUpload={handleLogoUpload}
              onRemove={handleRemoveLogo}
            />

            <div className="flex justify-end gap-3 pt-4">
              {formError && (
                <p role="alert" className="flex-1 text-sm text-error self-center">
                  {formError}
                </p>
              )}
              <FormDismissButton
                variant="ghost"
                onDismiss={() => setIsFormOpen(false)}
                disabled={busy}
              >
                {t('form.cancel')}
              </FormDismissButton>
              <Button type="submit" variant="primary" isLoading={busy}>
                {editingPayee ? t('form.update') : t('form.create')}
              </Button>
            </div>
          </ValidatedForm>
        </DialogContent>
      </FormDialog>

      <ConfirmationDialog
        open={!!deletingPayee}
        onOpenChange={open => {
          if (!open) {
            deletion.clearError();
            setDeletingPayee(null);
          }
        }}
        error={deletion.errorFor(deletingPayee?.id)}
        title={t('deleteDialog.title')}
        description={t('deleteDialog.description', { name: deletingPayee?.name })}
        confirmText={t('deleteDialog.confirm')}
        cancelText={t('deleteDialog.cancel')}
        onConfirm={handleDelete}
        loading={deletePayee.isPending}
        reversible
      />
    </BulkSelection>
  );
}
