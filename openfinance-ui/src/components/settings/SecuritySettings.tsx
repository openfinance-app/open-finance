/**
 * SecuritySettings - Security preferences component
 *
 * Implements TASK-6.3.16:
 * - Change login password
 * - Change master password (with re-encryption warning)
 * - Two-factor authentication (future)
 *
 * Requirements: REQ-6.3 (User Settings & Preferences)
 */
import { PasswordInput } from '@/components/ui/PasswordInput';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { STORAGE_KEYS } from '@/constants/storage';
import { useState } from 'react';
import { SECURITY_EXTENDED_MESSAGE_DURATION_MS } from '@/constants/timing';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Lock, Shield, AlertTriangle, Smartphone, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import apiClient from '@/services/apiClient';
import { useAuthContext } from '@/context/AuthContext';
import { useNavigate } from 'react-router';
import { Switch } from '@/components/ui/Switch';
import { useUpdateUserSettings, useUserSettings } from '@/hooks/useUserSettings';

// Validation schemas
const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, 'validation:currentPassword.required'),
    newPassword: z.string().min(8, 'validation:password.minLength'),
    confirmPassword: z.string(),
  })
  .refine(data => data.newPassword === data.confirmPassword, {
    message: 'validation:password.mismatch',
    path: ['confirmPassword'],
  });

const masterPasswordChangeSchema = z
  .object({
    currentMasterPassword: z.string().min(1, 'validation:masterPassword.required'),
    newMasterPassword: z.string().min(8, 'validation:masterPassword.minLengthShort'),
    confirmMasterPassword: z.string(),
  })
  .refine(data => data.newMasterPassword === data.confirmMasterPassword, {
    message: 'validation:masterPassword.mismatch',
    path: ['confirmMasterPassword'],
  });

type PasswordChangeFormData = z.infer<typeof passwordChangeSchema>;
type MasterPasswordChangeFormData = z.infer<typeof masterPasswordChangeSchema>;

// ---------------------------------------------------------------------------
// PasswordStrengthBar — inline strength indicator for new-password fields
// ---------------------------------------------------------------------------
function getPasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  color: string;
} {
  if (!password) return { score: 0, label: '', color: '' };
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
  if (/[0-9]/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  const clamped = Math.min(score, 4) as 0 | 1 | 2 | 3 | 4;
  const map: Record<1 | 2 | 3 | 4, { label: string; color: string }> = {
    1: { label: 'Weak', color: 'bg-red-500' },
    2: { label: 'Fair', color: 'bg-yellow-500' },
    3: { label: 'Good', color: 'bg-blue-500' },
    4: { label: 'Strong', color: 'bg-green-500' },
  };
  if (clamped === 0) return { score: 0, label: '', color: '' };
  return { score: clamped, ...map[clamped] };
}

function PasswordStrengthBar({ password }: { password: string }) {
  const { score, label, color } = getPasswordStrength(password);
  if (!password) return null;
  return (
    <div className="mt-2">
      <div className="flex gap-1 mb-1">
        {[1, 2, 3, 4].map(i => (
          <div
            key={i}
            className={`h-1 flex-1 rounded-full transition-all ${i <= score ? color : 'bg-border'}`}
          />
        ))}
      </div>
      <p
        className={`text-xs ${score <= 1 ? 'text-error' : score === 2 ? 'text-warning' : score === 3 ? 'text-blue-400' : 'text-success'}`}
      >
        {label}
      </p>
    </div>
  );
}

/**
 * Security settings component with password management
 */
export function SecuritySettings() {
  const { clearAuth } = useAuthContext();
  const navigate = useNavigate();
  const { t } = useTranslation('settings');
  const { data: settings, isError: settingsLoadFailed } = useUserSettings();
  const updateSettings = useUpdateUserSettings();
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [showMasterPasswordForm, setShowMasterPasswordForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Show/hide toggles for each password field
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [showCurrentMasterPw, setShowCurrentMasterPw] = useState(false);
  const [showNewMasterPw, setShowNewMasterPw] = useState(false);
  const [showConfirmMasterPw, setShowConfirmMasterPw] = useState(false);

  // Password change form
  const {
    register: registerPassword,
    handleSubmit: handleSubmitPassword,
    formState: { errors: passwordErrors },
    reset: resetPasswordForm,
    watch: watchPassword,
  } = useForm<PasswordChangeFormData>({
    resolver: zodResolver(passwordChangeSchema),
  });
  const newPasswordValue = watchPassword('newPassword') ?? '';

  // Master password change form
  const {
    register: registerMasterPassword,
    handleSubmit: handleSubmitMasterPassword,
    formState: { errors: masterPasswordErrors },
    reset: resetMasterPasswordForm,
    watch: watchMasterPassword,
  } = useForm<MasterPasswordChangeFormData>({
    resolver: zodResolver(masterPasswordChangeSchema),
  });
  const newMasterPasswordValue = watchMasterPassword('newMasterPassword') ?? '';

  const handlePasswordChange = async (data: PasswordChangeFormData) => {
    setIsSubmitting(true);
    setSuccessMessage(null);
    setErrorMessage(null);

    try {
      await apiClient.put('/users/me/password', {
        currentPassword: data.currentPassword,
        newPassword: data.newPassword,
      });

      resetPasswordForm();
      setShowPasswordForm(false);
      clearAuth();
      navigate('/login', {
        replace: true,
        state: { messageKey: 'settings:security.loginPassword.success' },
      });
    } catch (error: any) {
      setErrorMessage(error.response?.data?.message || t('security.masterPassword.failedPassword'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMasterPasswordChange = async (data: MasterPasswordChangeFormData) => {
    setIsSubmitting(true);
    setSuccessMessage(null);
    setErrorMessage(null);

    try {
      const response = await apiClient.put('/users/me/master-password', {
        currentMasterPassword: data.currentMasterPassword,
        newMasterPassword: data.newMasterPassword,
      });

      if (response?.data?.encryptionKey) {
        sessionStorage.setItem(STORAGE_KEYS.ENCRYPTION_SESSION, response.data.encryptionKey);
      }
      setSuccessMessage(t('security.masterPassword.success'));
      resetMasterPasswordForm();
      setShowMasterPasswordForm(false);

      // Auto-clear success message after 8 seconds
      setTimeout(() => setSuccessMessage(null), SECURITY_EXTENDED_MESSAGE_DURATION_MS);
    } catch (error: any) {
      setErrorMessage(
        error.response?.data?.message || t('security.masterPassword.failedMasterPassword')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div>
        <h2 className="plate-label">{t('security.title')}</h2>
        <p className="mt-1 text-sm text-text-secondary">{t('security.description')}</p>
      </div>

      {/* Success Message */}
      {successMessage && (
        <div className="bg-green-500/10 border border-green-500/20 rounded-lg p-4">
          <p className="text-success text-sm flex items-center gap-2">
            <Shield className="h-4 w-4" />
            {successMessage}
          </p>
        </div>
      )}

      {/* Error Message */}
      {errorMessage && (
        <div className="bg-error/10 border border-error/20 rounded-lg p-4">
          <p className="text-error text-sm flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" />
            {errorMessage}
          </p>
        </div>
      )}

      {/* Change Login Password */}
      <div className="bg-surface rounded-lg p-6 border border-border">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-[1_1_15rem]">
            <h3 className="plate-label flex items-center gap-2">
              <Lock className="h-5 w-5 text-primary" />
              {t('security.loginPassword.title')}
            </h3>
            <p className="mt-1 text-sm text-text-secondary">
              {t('security.loginPassword.description')}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant={showPasswordForm ? 'ghost' : 'outline'}
            aria-expanded={showPasswordForm}
            onClick={() => {
              setShowPasswordForm(!showPasswordForm);
              if (showPasswordForm) {
                resetPasswordForm();
                setErrorMessage(null);
              }
            }}
          >
            {showPasswordForm
              ? t('security.loginPassword.cancel')
              : t('security.loginPassword.change')}
          </Button>
        </div>

        {showPasswordForm && (
          <form
            onSubmit={handleSubmitPassword(handlePasswordChange)}
            className="space-y-4 mt-4 pt-4 border-t border-border"
          >
            {/* Current Password */}
            <div>
              <PasswordInput
                id="settings-currentPassword"
                {...registerPassword('currentPassword')}
                label={t('security.loginPassword.currentPassword')}
                placeholder={t('security.loginPassword.currentPasswordPlaceholder')}
                visible={showCurrentPw}
                onToggle={() => setShowCurrentPw(v => !v)}
                toggleLabel={t(
                  showCurrentPw ? 'auth:login.password.hide' : 'auth:login.password.show'
                )}
                autoComplete="current-password"
                error={
                  passwordErrors.currentPassword?.message
                    ? t(passwordErrors.currentPassword.message)
                    : undefined
                }
              />
            </div>

            {/* New Password */}
            <div>
              <PasswordInput
                id="settings-newPassword"
                {...registerPassword('newPassword')}
                label={t('security.loginPassword.newPassword')}
                placeholder={t('security.loginPassword.newPasswordPlaceholder')}
                visible={showNewPw}
                onToggle={() => setShowNewPw(v => !v)}
                toggleLabel={t(showNewPw ? 'auth:login.password.hide' : 'auth:login.password.show')}
                autoComplete="new-password"
                error={
                  passwordErrors.newPassword?.message
                    ? t(passwordErrors.newPassword.message)
                    : undefined
                }
              />
              <PasswordStrengthBar password={newPasswordValue} />
            </div>

            {/* Confirm New Password */}
            <div>
              <PasswordInput
                id="settings-confirmPassword"
                {...registerPassword('confirmPassword')}
                label={t('security.loginPassword.confirmPassword')}
                placeholder={t('security.loginPassword.confirmPasswordPlaceholder')}
                visible={showConfirmPw}
                onToggle={() => setShowConfirmPw(v => !v)}
                toggleLabel={t(
                  showConfirmPw ? 'auth:login.password.hide' : 'auth:login.password.show'
                )}
                autoComplete="new-password"
                error={
                  passwordErrors.confirmPassword?.message
                    ? t(passwordErrors.confirmPassword.message)
                    : undefined
                }
              />
            </div>

            {/* Submit Button */}
            <div className="flex justify-end pt-2">
              <Button type="submit" isLoading={isSubmitting}>
                {isSubmitting
                  ? t('security.loginPassword.submitting')
                  : t('security.loginPassword.submit')}
              </Button>
            </div>
          </form>
        )}
      </div>

      {/* Change Master Password */}
      <div className="bg-surface rounded-lg p-6 border border-border">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-[1_1_15rem]">
            <h3 className="plate-label flex items-center gap-2">
              <Shield className="h-5 w-5 text-error" />
              {t('security.masterPassword.title')}
            </h3>
            <p className="mt-1 text-sm text-text-secondary">
              {t('security.masterPassword.description')}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant={showMasterPasswordForm ? 'ghost' : 'outline'}
            aria-expanded={showMasterPasswordForm}
            onClick={() => {
              setShowMasterPasswordForm(!showMasterPasswordForm);
              if (showMasterPasswordForm) {
                resetMasterPasswordForm();
                setErrorMessage(null);
              }
            }}
          >
            {showMasterPasswordForm
              ? t('security.masterPassword.cancel')
              : t('security.masterPassword.change')}
          </Button>
        </div>

        {/* Warning Box - Always Visible */}
        <div className="bg-error/10 border border-error/20 rounded-lg p-4 mt-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-error flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-error font-semibold text-sm mb-1">
                {t('security.masterPassword.criticalWarningTitle')}
              </p>
              <p className="text-text-primary text-sm">
                {t('security.masterPassword.criticalWarningBody')}
              </p>
            </div>
          </div>
        </div>

        {showMasterPasswordForm && (
          <form
            onSubmit={handleSubmitMasterPassword(handleMasterPasswordChange)}
            className="mt-4 space-y-4 pt-4 border-t border-border"
          >
            {/* Current Master Password */}
            <div>
              <PasswordInput
                id="settings-currentMasterPassword"
                {...registerMasterPassword('currentMasterPassword')}
                label={t('security.masterPassword.currentMasterPassword')}
                placeholder={t('security.masterPassword.currentMasterPasswordPlaceholder')}
                visible={showCurrentMasterPw}
                onToggle={() => setShowCurrentMasterPw(v => !v)}
                toggleLabel={t(
                  showCurrentMasterPw ? 'auth:login.password.hide' : 'auth:login.password.show'
                )}
                autoComplete="current-password"
                error={
                  masterPasswordErrors.currentMasterPassword?.message
                    ? t(masterPasswordErrors.currentMasterPassword.message)
                    : undefined
                }
              />
            </div>

            {/* New Master Password */}
            <div>
              <PasswordInput
                id="settings-newMasterPassword"
                {...registerMasterPassword('newMasterPassword')}
                label={t('security.masterPassword.newMasterPassword')}
                placeholder={t('security.masterPassword.newMasterPasswordPlaceholder')}
                visible={showNewMasterPw}
                onToggle={() => setShowNewMasterPw(v => !v)}
                toggleLabel={t(
                  showNewMasterPw ? 'auth:login.password.hide' : 'auth:login.password.show'
                )}
                autoComplete="new-password"
                error={
                  masterPasswordErrors.newMasterPassword?.message
                    ? t(masterPasswordErrors.newMasterPassword.message)
                    : undefined
                }
              />
              <PasswordStrengthBar password={newMasterPasswordValue} />
            </div>

            {/* Confirm New Master Password */}
            <div>
              <PasswordInput
                id="settings-confirmMasterPassword"
                {...registerMasterPassword('confirmMasterPassword')}
                label={t('security.masterPassword.confirmMasterPassword')}
                placeholder={t('security.masterPassword.confirmMasterPasswordPlaceholder')}
                visible={showConfirmMasterPw}
                onToggle={() => setShowConfirmMasterPw(v => !v)}
                toggleLabel={t(
                  showConfirmMasterPw ? 'auth:login.password.hide' : 'auth:login.password.show'
                )}
                autoComplete="new-password"
                error={
                  masterPasswordErrors.confirmMasterPassword?.message
                    ? t(masterPasswordErrors.confirmMasterPassword.message)
                    : undefined
                }
              />
            </div>

            {/* Additional Warning */}
            <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-lg p-3">
              <p className="text-warning text-xs">
                <strong>Important:</strong> {t('security.masterPassword.rememberNote')}
              </p>
            </div>

            {/* Submit Button */}
            <div className="flex justify-end pt-2">
              <Button type="submit" variant="danger" isLoading={isSubmitting}>
                {isSubmitting
                  ? t('security.masterPassword.submitting')
                  : t('security.masterPassword.submit')}
              </Button>
            </div>
          </form>
        )}
      </div>

      <section className="bg-surface rounded-lg p-6 border border-border">
        <div className="flex items-center justify-between gap-4">
          <h3 className="plate-label">
            <label htmlFor="review-web-searches" className="flex items-center gap-2 cursor-pointer">
              <Search aria-hidden="true" className="h-5 w-5 shrink-0 text-primary" />
              {t('security.webSearch.label')}
            </label>
          </h3>
          <Switch
            id="review-web-searches"
            aria-describedby="review-web-searches-hint"
            checked={settings?.reviewWebSearches ?? false}
            disabled={!settings || updateSettings.isPending}
            onCheckedChange={checked => updateSettings.mutate({ reviewWebSearches: checked })}
          />
        </div>

        <p className="mt-2 text-sm text-text-secondary" id="review-web-searches-hint">
          {t('security.webSearch.hint')}
        </p>
        {(settingsLoadFailed || updateSettings.isError) && (
          <p role="alert" className="mt-3 text-sm text-error">
            {t(settingsLoadFailed ? 'display.loadError' : 'security.webSearch.saveError')}
          </p>
        )}
      </section>

      {/* Two-Factor Authentication (Future) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-6">
        <div className="flex items-center gap-1">
          <h3 className="plate-label flex items-center gap-2">
            <Smartphone className="size-5 shrink-0 text-text-secondary" />
            {t('security.twoFactor.title')}
          </h3>
          <HelpTooltip
            text={`${t('security.twoFactor.description')}. ${t('security.twoFactor.comingSoonNote')}`}
          />
        </div>
        <span className="text-sm font-medium text-text-secondary">
          {t('security.twoFactor.comingSoon')}
        </span>
      </div>
    </div>
  );
}
