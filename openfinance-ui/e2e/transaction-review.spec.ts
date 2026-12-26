import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { refreshStoredUser, registerWithRetry, signIn } from './helpers/auth';

for (const language of ['en', 'fr'] as const) {
  test(`notification reviews apply rules, accept bulk edits and preserve posted transactions (${language})`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    const french = language === 'fr';
    const desktop = { width: 1680, height: 900 };
    const mobile = { width: 390, height: 844 };
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const username = 'review_' + randomUUID().replaceAll('-', '');
    const credentials = {
      username,
      password: 'ReviewLogin123!',
      masterPassword: 'ReviewMaster123!',
    };
    const registration = await registerWithRetry(page.request, {
      ...credentials,
      email: username + '@example.invalid',
      skipSeeding: true,
    });
    expect(registration.status()).toBe(201);
    await signIn(page, credentials);
    const headers = await page.evaluate(() => ({
      Authorization:
        'Bearer ' + (localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token')),
      'X-Encryption-Session': sessionStorage.getItem('encryption_session') || '',
      'X-Device-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone,
    }));
    async function api(path: string, data?: unknown) {
      const response = await page.request.fetch('/api/v1' + path, {
        method: data ? 'POST' : 'GET',
        headers,
        data,
      });
      expect(response.ok(), path + ' returned HTTP ' + response.status()).toBe(true);
      return response.status() === 204 ? null : response.json();
    }
    await api('/users/me/onboarding', {
      country: 'FR',
      baseCurrency: 'EUR',
      language,
      dateFormat: 'YYYY-MM-DD',
      numberFormat: french ? '1 234,56' : '1,234.56',
      amountDisplayMode: 'base',
    });
    await refreshStoredUser(page);
    await page.evaluate(locale => localStorage.setItem('openfinance_language', locale), language);
    const date = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
    const account = await api('/accounts', {
      name: 'Household',
      type: 'CHECKING',
      currency: 'EUR',
      initialBalance: 1000,
      openingDate: date,
    });
    const ids: number[] = [];
    for (let index = 1; index <= 30; index++) {
      const transaction = await api('/transactions', {
        accountId: account.id,
        amount: 10,
        currency: 'EUR',
        type: 'EXPENSE',
        description: 'Metro kiosk ' + index,
        date,
      });
      ids.push(transaction.id);
    }
    await api('/transaction-rules', {
      name: 'Metro',
      priority: 0,
      isEnabled: true,
      conditionMatch: 'AND',
      conditions: [{ field: 'DESCRIPTION', operator: 'CONTAINS', value: 'Metro' }],
      actions: [{ actionType: 'SET_CATEGORY', actionValue: 'Travel:Rail' }],
    });

    const bell = page.getByRole('button', { name: /^Notifications \(/ });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const confirm = page
      .getByRole('dialog')
      .getByRole('button', { name: french ? 'Confirmer' : 'Confirm', exact: true });
    const categories = button(
      french ? 'Transactions non catégorisées' : 'Uncategorized Transactions'
    );
    const payees = button(french ? 'Transactions sans bénéficiaire' : 'Transactions Without Payee');
    const checkWidth = async (): Promise<void> => {
      expect(
        await page.getByRole('main').evaluate(main => main.scrollWidth <= main.clientWidth + 1)
      ).toBe(true);
    };
    const first = () => api('/transactions/' + ids[0]);
    await page.setViewportSize(french ? mobile : desktop);
    await page.goto('/dashboard');
    await bell.click();
    await categories.click();
    await expect(page).toHaveURL(/\/transactions\/review\/uncategorized$/);
    await expect(page.getByText('Travel:Rail', { exact: true })).toHaveCount(30);
    await page.reload();
    await expect(page.getByText('Travel:Rail', { exact: true })).toHaveCount(30);
    await checkWidth();
    await page.screenshot({ path: info.outputPath('category-review.png') });
    if (french) {
      await page.getByRole('checkbox', { name: 'Tout sélectionner' }).check();
      await button('Modifier la sélection').click();
      await page
        .getByRole('dialog')
        .getByRole('combobox', { name: 'Catégorie', exact: true })
        .click();
      await page
        .getByRole('combobox', { name: /Rechercher des catégories/ })
        .fill('Voyages:Billets');
      await page.getByRole('option', { name: /Voyages:Billets/ }).click();
      await button('Appliquer à 30').click();
      await expect(page.getByText('Voyages:Billets', { exact: true })).toHaveCount(30);
      await button('Effacer la sélection').click();
    }
    await button(french ? 'Confirmer 30 opérations' : 'Confirm 30 transactions').click();
    await expect(confirm).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(30);
    await page.screenshot({ path: info.outputPath('confirm.png') });
    expect((await first()).categoryId).toBeFalsy();
    await confirm.click();
    await expect(
      page.getByText(
        french
          ? 'Toutes les transactions sont catégorisées.'
          : 'All transactions have been categorized.'
      )
    ).toBeVisible();
    expect((await first()).categoryName).toBe(french ? 'Billets' : 'Rail');

    await page.setViewportSize(french ? desktop : mobile);
    await bell.click();
    await expect(categories).toHaveCount(0);
    await payees.click();
    await expect(page).toHaveURL(/\/transactions\/review\/missing-payee$/);
    await page.getByRole('checkbox', { name: french ? 'Tout sélectionner' : 'Select all' }).check();
    await checkWidth();
    await page.screenshot({ path: info.outputPath('payee-review.png') });
    await button(french ? 'Modifier la sélection' : 'Edit selected').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.screenshot({ path: info.outputPath('bulk-edit.png') });
    await page
      .getByRole('dialog')
      .getByRole('combobox', { name: french ? 'Bénéficiaire' : 'Payee' })
      .click();
    await page
      .getByRole('combobox', { name: french ? 'Rechercher un bénéficiaire' : 'Search payee' })
      .fill('Metro company');
    await page.getByRole('option', { name: /Metro company/ }).click();
    await button(french ? 'Appliquer à 30' : 'Apply to 30').click();
    await button(
      french ? 'Confirmer les 30 opérations sélectionnées' : 'Confirm 30 selected transactions'
    ).click();
    await confirm.click();
    await expect(
      page.getByText(
        french ? 'Toutes les transactions ont un bénéficiaire.' : 'All transactions have a payee.'
      )
    ).toBeVisible();
    expect(await first()).toMatchObject({
      amount: 10,
      description: 'Metro kiosk 1',
      categoryName: french ? 'Billets' : 'Rail',
      payee: 'Metro company',
    });
    expect((await api('/transactions/search')).totalElements).toBe(30);
    expect((await api('/accounts/' + account.id)).ownBalance).toBe(700);
    await bell.click();
    await expect(payees).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
