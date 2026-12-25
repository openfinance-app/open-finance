import { expect, type Page } from '@playwright/test';
import { loginWithRetry, registerWithRetry } from './auth';

// Each run owns a new, empty portfolio. Use the same session for browser and API requests.
export async function createRecordSession(page: Page, language: 'en' | 'fr', prefix: string) {
  const username = `${prefix}_${language}_${Date.now()}`;
  const credentials = {
    username,
    password: 'RecordPassword123!',
    masterPassword: 'RecordMaster123!',
  };
  const registration = await registerWithRetry(page.request, {
    ...credentials,
    email: `${username}@example.invalid`,
    skipSeeding: true,
  });
  expect(registration.status()).toBe(201);
  const login = await loginWithRetry(page.request, credentials);
  expect(login.ok()).toBe(true);
  const auth = await login.json();
  const headers = {
    Authorization: `Bearer ${auth.token}`,
    ...(auth.encryptionKey && { 'X-Encryption-Session': auth.encryptionKey }),
    'X-Device-Timezone': await page.evaluate(
      () => Intl.DateTimeFormat().resolvedOptions().timeZone
    ),
  };
  const api = async (method: string, path: string, data?: unknown) => {
    const response = await page.request.fetch(`/api/v1${path}`, { method, headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.status() === 204 ? null : response.json();
  };
  await api('POST', '/users/me/onboarding', {
    country: 'FR',
    baseCurrency: 'EUR',
    language,
    dateFormat: 'YYYY-MM-DD',
    numberFormat: language === 'fr' ? '1 234,56' : '1,234.56',
    amountDisplayMode: 'base',
  });
  await page.addInitScript(
    ({ auth, language }) => {
      localStorage.setItem('auth_token', auth.token);
      localStorage.setItem(
        'auth_user',
        JSON.stringify({
          id: auth.userId,
          username: auth.username,
          baseCurrency: 'EUR',
          onboardingComplete: true,
        })
      );
      localStorage.setItem('openfinance_language', language);
      localStorage.setItem('theme', 'dark');
      sessionStorage.setItem('encryption_enabled', String(Boolean(auth.encryptionKey)));
      if (auth.encryptionKey) {
        sessionStorage.setItem('encryption_key', auth.encryptionKey);
        sessionStorage.setItem('encryption_session', auth.encryptionKey);
      }
    },
    { auth, language }
  );
  return api;
}
