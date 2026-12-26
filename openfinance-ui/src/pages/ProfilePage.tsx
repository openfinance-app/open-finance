/**
 * User Profile Page
 * Task 4.4.6: Document title management
 *
 * Allows users to view and update their profile information including:
 * - Upload / remove profile image
 * - View username (read-only), email, and account creation date
 * - Update email address
 *
 * Note: Password change has been moved to Security Settings
 */
import { usePreventUnload } from '@/hooks/useFormDraft';
import { apiErrorMessage } from '@/utils/api-error';
import { ValidatedForm } from '@/components/ui/ValidatedForm';
import { Input } from '@/components/ui/Input';
import { QueryError } from '@/components/ui/QueryError';
import { Button } from '@/components/ui/Button';
import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle, AlertCircle } from 'lucide-react';
import { useTranslation, Trans } from 'react-i18next';
import { Link } from 'react-router';
import { ROUTES } from '@/constants/routes';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { updateProfileSchema, type UpdateProfileFormData } from '@/validators/authSchemas';
import { useGetProfile, useUpdateProfile } from '@/hooks/useAuth';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { PageHeader } from '@/components/layout/PageHeader';
import { ProfileImageUpload } from '@/components/settings/ProfileImageUpload';

export default function ProfilePage() {
  const { t } = useTranslation('settings');
  const { t: tErrors } = useTranslation('errors');
  const { date: formatDate } = useDateFormatter();
  useDocumentTitle(t('profile.documentTitle'));
  const {
    data: profile,
    isLoading: isLoadingProfile,
    error: profileError,
    refetch,
    isFetching,
  } = useGetProfile();
  const updateProfile = useUpdateProfile();
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, dirtyFields },
    reset,
  } = useForm<UpdateProfileFormData>({
    resolver: zodResolver(updateProfileSchema),
    defaultValues: {
      email: profile?.email || '',
      currentPassword: '',
    },
  });

  // Preserve a draft on background refresh only. A successful save must clear the password.
  const storedEmail = profile?.email;
  useEffect(() => {
    if (storedEmail != null) {
      reset({ email: storedEmail, currentPassword: '' }, { keepDirtyValues: true });
    }
  }, [storedEmail, reset]);

  usePreventUnload(!!dirtyFields.email);

  const onSubmit = async (data: UpdateProfileFormData) => {
    if (!profile || profileError) return;
    setUpdateError(null);
    setSuccessMessage(null);
    setInfoMessage(null);

    // Build request payload - only email update (password change is in Security Settings)
    const payload: { email?: string; currentPassword: string } = {
      currentPassword: data.currentPassword,
    };

    // Only include email if it changed
    if (data.email && data.email !== profile?.email) {
      payload.email = data.email;
    }

    // Validate that there's something to update
    if (!payload.email) {
      setInfoMessage(t('profile.noChanges'));
      return;
    }

    try {
      await updateProfile.mutateAsync(payload);
      setSuccessMessage(t('profile.updateSuccess'));
      // Reset password field after successful update
      reset({
        email: payload.email || profile?.email || '',
        currentPassword: '',
      });
    } catch (error) {
      setUpdateError(apiErrorMessage(error, tErrors('profile.updateError')));
    }
  };

  if (isLoadingProfile) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-text-secondary">{tErrors('profile.loading')}</div>
      </div>
    );
  }

  const failure = (
    <QueryError message={tErrors('profile.loadError')} onRetry={refetch} retrying={isFetching} />
  );

  if (!profile) {
    return (
      <>
        <PageHeader title={t('profile.title')} />
        {failure}
      </>
    );
  }

  return (
    <div className="container mx-auto sm:px-4 py-8 max-w-2xl [overflow-wrap:anywhere]">
      <PageHeader
        title={t('profile.title')}
        description={
          <Trans
            t={t}
            i18nKey="profile.description"
            components={{
              1: <Link to={ROUTES.SETTINGS} state={{ tab: 'security' }} className="text-link" />,
            }}
          />
        }
      />

      {profileError && failure}

      {/* ── Profile Image Card ─────────────────────────────────────────── */}
      <div className="record-card mt-8 bg-surface rounded-lg shadow-lg border border-border p-4 sm:p-6">
        <h2 className="plate-label mb-4">{t('profile.photoSection')}</h2>
        <ProfileImageUpload currentImage={profile.profileImage} username={profile.username} />
      </div>

      {/* ── Profile Details Form ───────────────────────────────────────── */}
      <div className="mt-6 bg-surface rounded-lg shadow-lg border border-border">
        <ValidatedForm
          noValidate
          onChange={() => {
            setSuccessMessage(null);
            setInfoMessage(null);
            setUpdateError(null);
          }}
          onSubmit={handleSubmit(onSubmit)}
          className="finance-form p-[min(1.5rem,24px)] space-y-6"
        >
          {/* Success Message */}
          {successMessage && (
            <div
              role="status"
              className="p-4 bg-success/10 border border-success/30 rounded-lg text-success flex items-center gap-2"
            >
              <CheckCircle size={20} className="flex-shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* No-changes Info */}
          {infoMessage && (
            <div
              role="status"
              className="p-4 bg-primary/10 border border-primary/30 rounded-lg text-text-secondary flex items-center gap-2"
            >
              <AlertCircle size={20} className="flex-shrink-0" />
              <span>{infoMessage}</span>
            </div>
          )}

          {/* Read-only Information */}
          <div className="space-y-4 pb-6 border-b border-border">
            <h2 className="plate-label">{t('profile.accountInfoSection')}</h2>

            <div>
              <span className="block text-sm font-medium text-text-secondary mb-1">
                {t('profile.username')}
              </span>
              <div className="p-3 bg-surface-elevated rounded-lg text-text-primary">
                {profile.username}
              </div>
            </div>

            <div>
              <span className="block text-sm font-medium text-text-secondary mb-1">
                {t('profile.memberSince')}
              </span>
              <div className="p-3 bg-surface-elevated rounded-lg text-text-primary">
                {formatDate(profile.createdAt)}
              </div>
            </div>
          </div>

          {/* Editable Fields */}
          <div className="space-y-4">
            <h2 className="plate-label">{t('profile.updateSection')}</h2>

            <Input
              type="email"
              id="email"
              autoComplete="email"
              required
              label={t('profile.emailAddress')}
              {...register('email')}
              placeholder={t('profile.emailPlaceholder')}
              error={errors.email?.message && t(errors.email.message)}
              readOnly={isSubmitting}
            />
            <Input
              type="password"
              id="currentPassword"
              autoComplete="current-password"
              required
              label={t('profile.currentPassword')}
              help={t('profile.currentPasswordHint')}
              {...register('currentPassword')}
              placeholder={t('profile.currentPasswordPlaceholder')}
              error={errors.currentPassword?.message && t(errors.currentPassword.message)}
              readOnly={isSubmitting}
            />
          </div>

          {/* Submit Button */}
          <div className="pt-6 border-t border-border">
            {updateError && (
              <p className="mb-3 text-sm text-error" role="alert">
                {updateError}
              </p>
            )}
            <Button
              type="submit"
              disabled={!!profileError}
              isLoading={isSubmitting || updateProfile.isPending}
              className="w-full"
            >
              {t(
                isSubmitting || updateProfile.isPending
                  ? 'profile.updating'
                  : 'profile.updateButton'
              )}
            </Button>
          </div>
        </ValidatedForm>
      </div>
    </div>
  );
}
