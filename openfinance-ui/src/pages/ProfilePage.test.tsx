import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import ProfilePage from '@/pages/ProfilePage';
import i18n from '@/test/i18n-test';

const state = vi.hoisted(() => ({
  profile: {
    id: 1,
    username: 'alice',
    email: 'alice@example.test',
    createdAt: '2025-01-10T12:00:00Z',
  },
  loading: false,
  stale: false,
  retry: vi.fn(),
  error: null as Error | null,
  update: vi.fn(),
}));
vi.mock('@/hooks/useAuth', async importOriginal => ({
  ...(await importOriginal<typeof import('@/hooks/useAuth')>()),
  useGetProfile: () => ({
    data: state.error && !state.stale ? undefined : state.profile,
    isLoading: state.loading,
    error: state.error,
    refetch: state.retry,
  }),
  useUpdateProfile: () => ({ mutateAsync: state.update, isPending: false }),
}));
vi.mock('@/components/settings/ProfileImageUpload', () => ({ ProfileImageUpload: () => null }));
const tr = (key: string) => i18n.t(`profile.${key}`, { ns: 'settings' });
beforeEach(async () => {
  mockAuthentication();
  await i18n.changeLanguage('en');
  state.loading = false;
  state.error = null;
  state.retry.mockReset();
  state.stale = false;
  state.update.mockReset().mockResolvedValue({});
});

describe('profile updates', () => {
  it('submits only the changed email and clears the password after success', async () => {
    renderWithProviders(<ProfilePage />);
    expect(screen.getByText('alice')).toBeInTheDocument();
    const email = screen.getByRole('textbox', { name: tr('emailAddress') });
    const password = screen.getByLabelText(/Current Password/);
    expect(email).toHaveValue('alice@example.test');
    fireEvent.change(email, { target: { value: 'new@example.test' } });
    fireEvent.change(password, { target: { value: 'secret-password' } });
    fireEvent.click(screen.getByRole('button', { name: tr('updateButton') }));
    await waitFor(() =>
      expect(state.update).toHaveBeenCalledWith({
        email: 'new@example.test',
        currentPassword: 'secret-password',
      })
    );
    await screen.findByText(tr('updateSuccess'));
    expect(password).toHaveValue('');
    expect(email).toHaveValue('new@example.test');
  });

  it('does not send unchanged values or invalid email addresses', async () => {
    renderWithProviders(<ProfilePage />);
    fireEvent.change(screen.getByLabelText(/Current Password/), {
      target: { value: 'secret-password' },
    });
    fireEvent.click(screen.getByRole('button', { name: tr('updateButton') }));
    await screen.findByText(tr('noChanges'));
    expect(state.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: tr('emailAddress') }), {
      target: { value: 'invalid' },
    });
    fireEvent.click(screen.getByRole('button', { name: tr('updateButton') }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: tr('updateButton') })).toBeEnabled()
    );
    expect(state.update).not.toHaveBeenCalled();
  });

  it('keeps the edit available when the update fails and never reports success', async () => {
    state.update.mockRejectedValue(new Error('Offline'));
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderWithProviders(<ProfilePage />);
    fireEvent.change(screen.getByRole('textbox', { name: tr('emailAddress') }), {
      target: { value: 'retry@example.test' },
    });
    fireEvent.change(screen.getByLabelText(/Current Password/), {
      target: { value: 'secret-password' },
    });
    fireEvent.click(screen.getByRole('button', { name: tr('updateButton') }));
    await waitFor(() => expect(state.update).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: tr('updateButton') })).toBeEnabled()
    );
    expect(screen.queryByText(tr('updateSuccess'))).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      i18n.t('profile.updateError', { ns: 'errors' })
    );
    expect(screen.getByRole('textbox', { name: tr('emailAddress') })).toHaveValue(
      'retry@example.test'
    );
    errorLog.mockRestore();
  });

  it('preserves an email draft through photo changes, a stale profile and a retry', () => {
    const view = renderWithProviders(<ProfilePage />);
    const email = () => screen.getByRole('textbox', { name: tr('emailAddress') });
    fireEvent.change(email(), { target: { value: 'draft@example.test' } });
    state.profile = { ...state.profile };
    view.rerender(<ProfilePage />);
    expect(email()).toHaveValue('draft@example.test');
    state.stale = true;
    state.error = new Error('Temporary error');
    view.rerender(<ProfilePage />);
    expect(screen.getByRole('button', { name: tr('updateButton') })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(state.retry).toHaveBeenCalledOnce();
    state.error = null;
    view.rerender(<ProfilePage />);
    expect(email()).toHaveValue('draft@example.test');
    expect(screen.getByRole('button', { name: tr('updateButton') })).toBeEnabled();
  });

  it('associates validation feedback with the first invalid field', async () => {
    renderWithProviders(<ProfilePage />);
    const input = screen.getByRole('textbox', { name: tr('emailAddress') });
    fireEvent.change(input, { target: { value: 'invalid' } });
    fireEvent.click(screen.getByRole('button', { name: tr('updateButton') }));
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(i18n.t('validation:email.invalid'));
    expect(state.update).not.toHaveBeenCalled();
  });

  it('shows loading and load errors without an editable form', () => {
    state.loading = true;
    const view = renderWithProviders(<ProfilePage />);
    expect(screen.getByText(i18n.t('profile.loading', { ns: 'errors' }))).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    state.loading = false;
    state.error = new Error('Unavailable');
    view.rerender(<ProfilePage />);
    expect(screen.getByText(i18n.t('profile.loadError', { ns: 'errors' }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(state.retry).toHaveBeenCalledOnce();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
