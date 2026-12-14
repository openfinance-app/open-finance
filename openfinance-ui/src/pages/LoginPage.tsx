/**
 * LoginPage - User login form
 *
 * Implements TASK-1.3.10:
 * - Form with username, password, master password
 * - Remember me checkbox (optional)
 * - Loading and error states
 * - Dark theme styling (Finary-style)
 *
 * Requirements: REQ-2.1.3, REQ-2.1.4 (User Login & Authentication)
 */
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router';
import { ROUTES } from '@/constants/routes';
import { Lock, User, Shield, AlertCircle, AlertTriangle } from 'lucide-react';
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { AuthHeader } from '@/components/layout/AuthHeader';
import { createLoginSchema, type LoginFormData } from '@/validators/authSchemas';
import { useLogin } from '@/hooks/useAuth';
import { resolveEncryptionEnabled, useSecurityConfig } from '@/hooks/useSecurityConfig';

/**
 * LoginPage component
 * Displays login form with username, password, and master password fields
 */
export default function LoginPage() {
  const { t } = useTranslation(['auth', 'validation']);
  const [showPassword, setShowPassword] = useState(false);
  const [showMasterPassword, setShowMasterPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const loginMutation = useLogin();
  const securityConfig = useSecurityConfig();
  const encryptionEnabled = resolveEncryptionEnabled(securityConfig.data, securityConfig.isError);
  const loginSchema = createLoginSchema(encryptionEnabled);

  // Get success message from navigation state (e.g., after registration).
  // Prefer a translation key (messageKey) so the message renders in the active language;
  // fall back to a raw message string for backwards compatibility.
  const navState = location.state as { messageKey?: string; message?: string } | null;
  const successMessage = navState?.messageKey ? t(navState.messageKey) : navState?.message;

  // Initialize react-hook-form with zod validation
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema) as any,
    mode: 'onSubmit',
  });

  // Sync mutation error → local error state so the error banner always renders
  // on login failure regardless of the submission path.
  useEffect(() => {
    if (loginMutation.isError && loginMutation.error) {
      const error = loginMutation.error as any;
      const msg =
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        error?.message ||
        t('login.failedDefault');
      setLoginError(msg);
    }
  }, [loginMutation.isError, loginMutation.error, t]);

  // Expose a testable submit helper in development so E2E automation can
  // trigger a real login attempt directly via the mutation (bypasses RHF DOM issues).
  useEffect(() => {
    if (import.meta.env.DEV) {
      (window as any).__loginTestHelper = {
        /**
         * Directly invokes the login mutation with the given credentials.
         * On success navigates to /dashboard; on failure sets loginError state
         * which will cause the error banner to render.
         */
        submitLogin: async (username: string, password: string, masterPassword?: string) => {
          setLoginError(null);
          try {
            const result = await loginMutation.mutateAsync({
              username,
              password,
              rememberMe: false,
              ...(encryptionEnabled ? { masterPassword: masterPassword ?? '' } : {}),
            });
            if (!result.onboardingComplete) {
              navigate(ROUTES.ONBOARDING, { replace: true });
            } else {
              navigate(ROUTES.DASHBOARD, { replace: true });
            }
          } catch (error: any) {
            const msg =
              error?.response?.data?.message ||
              error?.response?.data?.error ||
              error?.message ||
              t('login.failedDefault');
            setLoginError(msg);
          }
        },
      };
      return () => {
        delete (window as any).__loginTestHelper;
      };
    }
  }, [encryptionEnabled, loginMutation, navigate, t]);

  /**
   * Handle form submission
   * Maps form data to API request format
   */
  const handleFormSubmit = async (data: LoginFormData) => {
    // Clear any previous errors
    setLoginError(null);

    try {
      const loginResult = await loginMutation.mutateAsync({
        username: data.username,
        password: data.password,
        rememberMe: data.rememberMe || false,
        ...(encryptionEnabled ? { masterPassword: data.masterPassword } : {}),
      });
      // Redirect to onboarding for first-time users; otherwise go to the
      // originally requested page or the dashboard.
      if (!loginResult.onboardingComplete) {
        navigate(ROUTES.ONBOARDING, { replace: true });
      } else {
        const from = (location.state as any)?.from?.pathname || ROUTES.DASHBOARD;
        navigate(from, { replace: true });
      }
    } catch (error: any) {
      // Extract error message and store in state for display
      const errorMessage =
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        error?.message ||
        t('login.failedDefault');

      setLoginError(errorMessage);
    }
  };

  // Extract error message from API response or local state
  const getErrorMessage = (): string | null => {
    // First check local error state (set explicitly in catch block)
    if (loginError) {
      return loginError;
    }

    // Fallback to mutation error state (may not persist across re-renders)
    if (loginMutation.isError && loginMutation.error) {
      const error = loginMutation.error as any;
      return (
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        error?.message ||
        t('login.failedDefault')
      );
    }
    return null;
  };

  const errorMessage = getErrorMessage();
  const liveDemo = securityConfig.data?.liveDemoEnabled === true;

  return (
    <div className="relative isolate flex min-h-dvh items-center justify-center overflow-hidden bg-background px-4 py-4 sm:py-8">
      {/* Guilloché medallion field behind the vault door */}
      <div
        aria-hidden="true"
        className="bg-guilloche pointer-events-none absolute -z-10 left-1/2 top-1/2 h-[880px] w-[880px] -translate-x-1/2 -translate-y-1/2 [mask-image:radial-gradient(closest-side,black_20%,transparent_72%)]"
      />
      <div className="w-full max-w-md">
        <AuthHeader
          title={
            securityConfig.isLoading
              ? 'OpenFinance'
              : t(liveDemo ? 'login.demoTitle' : 'login.title')
          }
          subtitle={!securityConfig.isLoading && !liveDemo ? t('login.subtitle') : undefined}
        />

        {/* Login Form — the vault door plate */}
        {securityConfig.isLoading ? (
          <p role="status" className="text-center text-text-secondary">
            {t('common:loading')}
          </p>
        ) : (
          <div
            className={
              liveDemo
                ? 'space-y-4'
                : 'space-y-4 bg-surface rounded-[var(--radius-card)] p-4 sm:p-6 border border-border shadow-plate-lift'
            }
          >
            {/* Success Message (e.g., after registration) */}
            {successMessage && (
              <div className="bg-success/10 border border-success rounded-lg p-3 text-success text-sm flex gap-2">
                <AlertCircle className="h-5 w-5 flex-shrink-0" />
                <span>{successMessage}</span>
              </div>
            )}

            {/* Global Error Message */}
            {errorMessage && (
              <div
                className="bg-error/10 border border-error rounded-lg p-3 text-error text-sm flex gap-2"
                role="alert"
                aria-live="assertive"
                data-testid="login-error-message"
              >
                <AlertCircle className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            {liveDemo ? (
              <Button
                className="w-full"
                size="lg"
                isLoading={loginMutation.isPending}
                type="button"
                disabled={loginMutation.isPending}
                onClick={() =>
                  handleFormSubmit({
                    username: 'demo',
                    password: 'demo123',
                    masterPassword: 'master123',
                    rememberMe: false,
                  })
                }
              >
                {t('login.openDemo')}
              </Button>
            ) : (
              <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-4">
                {/* Username Field */}
                <div>
                  <Input
                    id="username"
                    {...register('username')}
                    label={t('login.username.label')}
                    type="text"
                    placeholder={t('login.username.placeholder')}
                    icon={<User className="h-5 w-5" />}
                    error={errors.username?.message ? t(errors.username.message) : undefined}
                    autoComplete="username"
                    autoFocus
                  />
                </div>

                {/* Password Field */}
                <div>
                  <PasswordInput
                    id="password"
                    {...register('password')}
                    label={t('login.password.label')}
                    visible={showPassword}
                    onToggle={() => setShowPassword(current => !current)}
                    toggleLabel={showPassword ? t('login.password.hide') : t('login.password.show')}
                    placeholder="••••••••"
                    icon={<Lock className="h-5 w-5" />}
                    error={errors.password?.message ? t(errors.password.message) : undefined}
                    autoComplete="current-password"
                  />
                </div>

                {/* Master Password Field */}
                {encryptionEnabled && (
                  <div>
                    <PasswordInput
                      id="masterPassword"
                      {...register('masterPassword')}
                      label={t('login.masterPassword.label')}
                      visible={showMasterPassword}
                      onToggle={() => setShowMasterPassword(current => !current)}
                      toggleLabel={
                        showMasterPassword
                          ? t('login.masterPassword.hide')
                          : t('login.masterPassword.show')
                      }
                      placeholder="••••••••••••"
                      icon={<Shield className="size-5 text-primary" aria-hidden="true" />}
                      error={
                        errors.masterPassword?.message
                          ? t(errors.masterPassword.message)
                          : undefined
                      }
                      autoComplete="current-password"
                      help={t('login.masterPassword.helper')}
                    />
                  </div>
                )}

                {/* Remember Me Checkbox */}
                <div>
                  <label className="flex items-center gap-2 text-sm text-text-primary select-none">
                    <input
                      {...register('rememberMe')}
                      type="checkbox"
                      id="remember-me"
                      aria-describedby="remember-me-warning"
                      data-testid="remember-me-checkbox"
                    />
                    {t('login.rememberMe.label')}
                  </label>
                  <p
                    id="remember-me-warning"
                    className="ml-6 flex items-start gap-1.5 text-xs text-text-secondary"
                  >
                    <AlertTriangle
                      className="h-3.5 w-3.5 mt-px shrink-0 text-warning"
                      aria-hidden="true"
                    />
                    <span>{t('login.rememberMe.warning')}</span>
                  </p>
                </div>

                {/* Submit Button */}
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  isLoading={isSubmitting || loginMutation.isPending}
                  disabled={isSubmitting || loginMutation.isPending}
                >
                  {isSubmitting || loginMutation.isPending
                    ? t('login.submitting')
                    : t('login.submit')}
                </Button>
              </form>
            )}

            {!liveDemo && securityConfig.data?.registrationEnabled !== false && (
              <div className="mt-5 text-center">
                <p className="text-text-secondary text-sm">
                  {t('login.noAccount')}{' '}
                  <Link to={ROUTES.REGISTER} className="text-link inline-block font-medium">
                    {t('login.createAccount')}
                  </Link>
                </p>
              </div>
            )}
          </div>
        )}

        {/* Security Notice */}
        {!securityConfig.isLoading && !liveDemo && encryptionEnabled && (
          <div className="mt-4 flex items-center justify-center gap-1.5 text-sm text-text-secondary">
            <Shield className="size-4 text-primary" aria-hidden="true" />
            {t('login.secureLogin.title')}
            <HelpTooltip text={t('login.secureLogin.description')} />
          </div>
        )}
      </div>
    </div>
  );
}
