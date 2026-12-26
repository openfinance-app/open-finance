import { ValidatedForm } from '@/components/ui/ValidatedForm';
import { useRecordAction } from '@/hooks/useRecordAction';
import { QueryError } from '@/components/ui/QueryError';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { LogoUploadField } from '@/components/settings/LogoUploadField';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
/**
 * InstitutionManagementSettings component
 *
 * Settings section for managing financial institutions.
 * Users can view, add, edit, and delete custom institutions.
 */

import { useState, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { InstitutionIcon } from '@/components/icons/financial-icons';
import { PageHeader } from '@/components/layout/PageHeader';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { FormDialog, FormDismissButton } from '@/components/ui/FormDialog';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import {
  useInstitutions,
  useCreateInstitution,
  useUpdateInstitution,
  useDeleteInstitution,
} from '@/hooks/useInstitutions';
import type { Institution, InstitutionRequest } from '@/types/institution';
import { CountrySelector, ALL_COUNTRIES } from '@/components/common/CountrySelector';
import { createSearchMatcher } from '@/utils/searchMatch';

const MAX_LOGO_SIZE = 500 * 1024; // 500KB
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

export function InstitutionManagementSettings() {
  const { data: institutions, isLoading, error, refetch, isFetching } = useInstitutions();
  const createInstitution = useCreateInstitution();
  const updateInstitution = useUpdateInstitution();
  const deleteInstitution = useDeleteInstitution();
  const { t } = useTranslation('institutions');
  useDocumentTitle(t('title'));

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingInstitution, setEditingInstitution] = useState<Institution | null>(null);
  const [deletingInstitution, setDeletingInstitution] = useState<Institution | null>(null);
  const [formData, setFormData] = useState<InstitutionRequest>({
    name: '',
    bic: '',
    country: 'FR',
    logo: '',
  });
  const [searchParams, setSearchParams] = useSearchParams();
  const searchQuery = searchParams.get('search') ?? '';
  const setSearchQuery = (value: string): void => {
    setSearchParams(
      previous => {
        const next = new URLSearchParams(previous);
        if (value) next.set('search', value);
        else next.delete('search');
        return next;
      },
      { replace: true }
    );
  };
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [bicError, setBicError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showAllSystem, setShowAllSystem] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Filter institutions by search query
  const matches = createSearchMatcher(searchQuery);
  const filteredInstitutions = institutions?.filter(inst => matches(inst.name, inst.bic));

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setLogoError(null);
    setFormError(null);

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

    // Read file as base64 — use functional update to avoid stale closure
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

  const validateBic = (value: string) => {
    if (!value) {
      setBicError(null);
      return;
    }
    if (value.length !== 8 && value.length !== 11) {
      setBicError(t('form.bicLengthError'));
    } else {
      setBicError(null);
    }
  };

  const openCreateForm = () => {
    setEditingInstitution(null);
    setFormData({ name: '', bic: '', country: 'FR', logo: '' });
    setLogoPreview(null);
    setLogoError(null);
    setBicError(null);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (inst: Institution) => {
    setEditingInstitution(inst);
    setFormData({
      name: inst.name,
      bic: inst.bic || '',
      country: inst.country || '',
      logo: inst.logo || '',
    });
    // Show existing logo or local preview
    setLogoPreview(inst.logo || null);
    setLogoError(null);
    setBicError(null);
    setFormError(null);
    setIsFormOpen(true);
  };

  const nameError = formError === t('form.nameRequired') ? formError : undefined;
  const busy = createInstitution.isPending || updateInstitution.isPending;
  const dirty =
    formData.name !== (editingInstitution?.name ?? '') ||
    (formData.logo ?? '') !== (editingInstitution?.logo ?? '') ||
    formData.bic !== (editingInstitution?.bic ?? '') ||
    formData.country !== (editingInstitution ? (editingInstitution.country ?? '') : 'FR');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    // Sanitize: send undefined for empty optional fields to satisfy backend @Size constraints
    const trimmedName = formData.name.trim();
    const trimmedBic = formData.bic?.trim() || undefined;
    const sanitizedCountry = formData.country || undefined;

    // Client-side guard: prevent whitespace-only name from reaching the backend
    if (!trimmedName) {
      setFormError(t('form.nameRequired'));
      return;
    }

    // Client-side BIC format validation before submit
    if (trimmedBic && trimmedBic.length !== 8 && trimmedBic.length !== 11) {
      setBicError(t('form.bicLengthError'));
      return;
    }

    const requestData: InstitutionRequest = {
      name: trimmedName,
      bic: trimmedBic,
      country: sanitizedCountry,
      logo: formData.logo || undefined,
    };

    try {
      if (editingInstitution) {
        await updateInstitution.mutateAsync({
          id: editingInstitution.id,
          data: requestData,
        });
      } else {
        await createInstitution.mutateAsync(requestData);
      }
      setIsFormOpen(false);
      setEditingInstitution(null);
    } catch (error: any) {
      const responseData = error?.response?.data;
      // Show field-level validation errors when available
      if (responseData?.validationErrors) {
        const fieldErrors = Object.entries(responseData.validationErrors as Record<string, string>)
          .map(([field, msg]) => `${field}: ${msg}`)
          .join('; ');
        setFormError(fieldErrors);
      } else {
        setFormError(responseData?.message || t('loadError'));
      }
    }
  };

  const deletion = useRecordAction(deleteInstitution, t('deleteDialog.error'));
  const handleDelete = () => {
    if (deletingInstitution)
      void deletion.run(deletingInstitution.id, () => setDeletingInstitution(null));
  };

  const header = (
    <PageHeader
      title={t('title')}
      description={t('description')}
      actions={
        !error && (
          <Button variant="primary" onClick={openCreateForm} disabled={isLoading}>
            <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
            {t('addInstitution')}
          </Button>
        )
      }
    />
  );

  const allCustomInstitutions = institutions?.filter(inst => !inst.isSystem) || [];
  const systemInstitutions = filteredInstitutions?.filter(inst => inst.isSystem) || [];
  const customInstitutions = filteredInstitutions?.filter(inst => !inst.isSystem) || [];

  return (
    <div className="space-y-6 xl:p-8">
      {header}

      {/* Search */}
      <div className="relative">
        <Input
          type="text"
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchInstitution')}
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          className="pl-10"
        />
        <InstitutionIcon
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4 text-text-muted"
          aria-hidden="true"
        />
      </div>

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
          {/* Custom Institutions Section */}
          <div className="space-y-4">
            <h2 className="text-lg font-medium text-text-primary">{t('custom.title')}</h2>
            {customInstitutions.length === 0 ? (
              allCustomInstitutions.length === 0 ? (
                <Card className="p-6 text-center">
                  <InstitutionIcon
                    className="size-12 mx-auto text-text-muted mb-3"
                    aria-hidden="true"
                  />
                  <p className="text-text-secondary">{t('custom.empty')}</p>
                  <Button variant="secondary" className="mt-4" onClick={openCreateForm}>
                    <Plus className="h-4 w-4 mr-2" />
                    {t('custom.addFirst')}
                  </Button>
                </Card>
              ) : (
                <Card className="p-6 text-center">
                  <InstitutionIcon
                    className="size-12 mx-auto text-text-muted mb-3"
                    aria-hidden="true"
                  />
                  <p className="text-text-secondary">{t('custom.noResults')}</p>
                </Card>
              )
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4">
                {customInstitutions.map(inst => (
                  <Card key={inst.id} className="record-item p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-[1_1_9rem] items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                          {inst.logo ? (
                            <img
                              src={inst.logo}
                              alt=""
                              className="h-8 w-8 rounded object-contain bg-white"
                            />
                          ) : (
                            <InstitutionIcon className="size-5 text-primary" aria-hidden="true" />
                          )}
                        </div>
                        <div className="min-w-0 [overflow-wrap:anywhere]">
                          <h3 className="font-display text-base uppercase tracking-[0.06em] text-text-primary">
                            {inst.name}
                          </h3>
                          {inst.bic && <p className="text-xs text-text-muted">{inst.bic}</p>}
                          {inst.country && (
                            <p className="text-xs text-text-muted">
                              {ALL_COUNTRIES.find(c => c.code === inst.country)?.name ||
                                inst.country}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="ml-auto flex shrink-0 gap-1">
                        <RecordActionsMenu
                          name={inst.name}
                          actions={[
                            {
                              label: t('common:edit'),
                              icon: Pencil,
                              onSelect: () => openEditForm(inst),
                            },
                            {
                              label: t('common:delete'),
                              icon: Trash2,
                              onSelect: () => setDeletingInstitution(inst),
                              destructive: true,
                            },
                          ]}
                        />
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>

          {/* System Institutions Section */}
          <div className="space-y-4">
            <div className="flex items-center gap-1">
              <h2 className="text-lg font-medium text-text-primary">
                {t('system.title', { count: systemInstitutions.length })}
              </h2>
              <HelpTooltip text={t('system.description')} />
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4">
              {systemInstitutions.slice(0, showAllSystem ? undefined : 12).map(inst => (
                <Card key={inst.id} className="p-4 opacity-75">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                      {inst.logo ? (
                        <img
                          src={inst.logo}
                          alt=""
                          className="h-8 w-8 rounded object-contain bg-white"
                        />
                      ) : (
                        <InstitutionIcon className="size-5 text-primary" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <h3 className="font-medium text-text-primary">{inst.name}</h3>
                      {inst.bic && <p className="text-xs text-text-muted">{inst.bic}</p>}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
            {systemInstitutions.length > 12 && (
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
                  : t('system.andMore', { count: systemInstitutions.length - 12 })}
              </Button>
            )}
          </div>
        </>
      )}

      {/* Create/Edit Form Dialog */}
      <FormDialog dirty={dirty} busy={busy} open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent className="sm:max-w-[450px]">
          <DialogHeader>
            <DialogTitle>
              {editingInstitution ? t('form.editTitle') : t('form.addTitle')}
            </DialogTitle>
          </DialogHeader>
          <ValidatedForm noValidate onSubmit={handleSubmit} className="space-y-4">
            {formError && !nameError && (
              <div
                role="alert"
                className="p-3 bg-error/10 border border-error/20 rounded-lg text-sm text-error"
              >
                {formError}
              </div>
            )}
            <div>
              <label
                htmlFor="institutionName"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t('form.name')}
              </label>
              <Input
                id="institutionName"
                error={nameError}
                value={formData.name}
                onChange={e => {
                  setFormData({ ...formData, name: e.target.value });
                  setFormError(null);
                }}
                placeholder={t('form.namePlaceholder')}
                required
              />
            </div>

            <div>
              <Input
                id="institutionBic"
                label={t('form.bic')}
                helperText={t('form.bicHelp')}
                error={bicError ?? undefined}
                value={formData.bic}
                onChange={e => {
                  const value = e.target.value.toUpperCase();
                  setFormData({ ...formData, bic: value });
                  setBicError(null);
                  setFormError(null);
                }}
                onBlur={e => validateBic(e.target.value)}
                placeholder={t('form.bicPlaceholder')}
                maxLength={11}
              />
            </div>

            <div>
              <label
                htmlFor="institutionCountry"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t('form.country')}
              </label>
              <CountrySelector
                id="institutionCountry"
                value={formData.country ?? ''}
                onValueChange={value => {
                  setFormData({ ...formData, country: value });
                  setFormError(null);
                }}
              />
            </div>

            <LogoUploadField
              namespace="institutions"
              id="logo-upload"
              inputRef={fileInputRef}
              accept={ALLOWED_TYPES.join(',')}
              preview={logoPreview}
              error={logoError}
              onUpload={handleLogoUpload}
              onRemove={handleRemoveLogo}
            />

            <div className="flex justify-end gap-3 pt-4">
              <FormDismissButton
                variant="ghost"
                onDismiss={() => setIsFormOpen(false)}
                disabled={busy}
              >
                {t('form.cancel')}
              </FormDismissButton>
              <Button
                type="submit"
                variant="primary"
                isLoading={busy}
                disabled={!!logoError || !!bicError}
              >
                {editingInstitution ? t('form.update') : t('form.create')}
              </Button>
            </div>
          </ValidatedForm>
        </DialogContent>
      </FormDialog>

      {/* Delete Confirmation Dialog */}
      <ConfirmationDialog
        open={!!deletingInstitution}
        onOpenChange={open => {
          if (!open) {
            deletion.clearError();
            setDeletingInstitution(null);
          }
        }}
        error={deletion.errorFor(deletingInstitution?.id)}
        title={t('deleteDialog.title')}
        description={t('deleteDialog.description', { name: deletingInstitution?.name })}
        confirmText={t('deleteDialog.confirm')}
        cancelText={t('deleteDialog.cancel')}
        onConfirm={handleDelete}
        loading={deleteInstitution.isPending}
      />
    </div>
  );
}
