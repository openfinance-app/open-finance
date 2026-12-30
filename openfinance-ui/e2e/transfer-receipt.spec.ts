import { expect, test } from '@playwright/test';
import { createRecordSession } from './helpers/record-session';

test('link sale proceeds and units from the receiving account, then record the actual fee', async ({
  page,
}) => {
  const api = await createRecordSession(page, 'en', 'unitsale');
  const date = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
  const currency = 'EUR';
  const createAccount = (name: string, type: string) =>
    api('POST', '/accounts', {
      name,
      type,
      currency,
      initialBalance: 0,
      openingDate: '2020-01-01',
    });
  const source = await createAccount('Broker', 'INVESTMENT');
  const bank = await createAccount('Checking', 'CHECKING');
  const holding = await api('POST', '/assets', {
    name: 'Bond',
    type: 'BOND',
    quantity: 10,
    purchasePrice: 40,
    currentPrice: 45,
    purchaseDate: '2020-01-02',
    currency,
    accountId: source.id,
  });
  const sale = await api('POST', '/transactions/transfer', {
    accountId: source.id,
    toAccountId: bank.id,
    type: 'TRANSFER',
    amount: 90,
    currency,
    date,
    description: 'Sale of two units',
    investment: { operation: 'REMOVE', assetId: holding.id, pricing: 'QUANTITY', quantity: '2' },
  });
  const { content } = await api('GET', '/transactions/search?accountId=' + bank.id);
  const receipt = content.find((row: { type: string }) => row.type === 'INCOME');
  await page.goto('/transactions?accountId=' + bank.id);
  await page
    .locator('#transaction-' + receipt.id)
    .getByRole('button', { name: /^Actions / })
    .click();
  await page.getByRole('menuitem', { name: /^Edit transfer/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel(/units sold/i)).toHaveValue('2');
  const pricing = '/transactions/transfers/' + sale.transferId + '/pricing';
  const transfer = '/transactions/transfers/' + sale.transferId;
  await expect(dialog.getByText('From recorded amounts')).toBeVisible();
  await dialog.getByLabel(/sale proceeds/i).fill('135');
  await expect(dialog.getByLabel(/units sold/i)).toHaveValue('3');
  await dialog.getByRole('button', { name: 'Update Transaction' }).click();
  await expect(dialog).toBeHidden();
  expect(await api('GET', transfer)).toMatchObject({
    investmentQuantity: -3,
    investmentPrice: 45,
    transferAmount: 135,
  });
  expect((await api('GET', '/assets/' + holding.id)).quantity).toBe(7);
  expect((await api('GET', '/accounts/' + bank.id)).ownBalance).toBe(135);
  await page
    .locator('#transaction-' + receipt.id)
    .getByRole('button', { name: /^Actions / })
    .click();
  await page.getByRole('menuitem', { name: /^Edit transfer/ }).click();
  await dialog.getByLabel(/units sold/i).fill('2');
  await expect(dialog.getByLabel(/sale proceeds/i)).toHaveValue('90');
  await dialog.getByLabel(/trade calculation/i).selectOption('price');
  // A rounded bank credit cannot be used to reconstruct the precise execution price.
  await dialog.getByLabel(/price per unit/i).fill('47.001');
  await dialog.getByLabel(/^Fee /i).fill('2');
  await expect(dialog.getByLabel(/sale proceeds/i)).toHaveValue('92');
  await dialog.getByRole('button', { name: 'Update Transaction' }).click();
  await expect(dialog).toBeHidden();
  expect(await api('GET', transfer)).toMatchObject({
    investmentQuantity: -2,
    investmentPrice: 47.001,
    transferAmount: 92,
  });
  expect(await api('GET', pricing)).toMatchObject({ rate: 47.001, fee: 2, source: 'MANUAL' });
  expect((await api('GET', '/assets/' + holding.id)).quantity).toBe(8);
  expect((await api('GET', '/accounts/' + bank.id)).ownBalance).toBe(92);
  await page
    .locator('#transaction-' + receipt.id)
    .getByRole('button', { name: /^Actions / })
    .click();
  await page.getByRole('menuitem', { name: /^Edit transfer/ }).click();
  await dialog.getByLabel(/trade calculation/i).selectOption('price');
  await expect(dialog.getByLabel(/price per unit/i)).toHaveValue('47.001');
  await expect(dialog.getByLabel(/^Fee /i)).toHaveValue('2');
  await expect(dialog.getByLabel(/sale proceeds/i)).toHaveValue('92');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

// Synthetic imported receipt with a sale in USD and a next-day settlement in EUR.
for (const width of [1280, 390]) {
  for (const theme of ['dark', 'light']) {
    test(`incoming transfer preserves the source and shows its receipt at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      const language = width === 390 ? 'fr' : 'en';
      const french = language === 'fr';
      const user = {
        id: 1,
        username: 'receipt-preview',
        email: 'receipt@example.invalid',
        baseCurrency: 'EUR',
        onboardingComplete: true,
      };
      const source = {
        id: 1,
        userId: 1,
        accountId: 1,
        toAccountId: 2,
        accountName: 'Bitcoin',
        toAccountName: 'Prediction account',
        type: 'EXPENSE',
        amount: 377.6497915456392,
        currency: 'EUR',
        date: '2026-06-24',
        transferId: 'receipt-preview',
        transferDate: '2026-06-25',
        transferAmount: 392.531046206336,
        transferCurrency: 'EUR',
        transferOriginalAmount: 439.36,
        transferOriginalCurrency: 'USD',
        transferConversionRate: 0.8934155276,
        assetId: 9,
        investmentQuantity: -0.00589432,
        investmentCash: false,
        exactValues: { amount: '377.6497915456392', investmentQuantity: '-0.00589432' },
        description: 'Synthetic transfer receipt',
        isReconciled: false,
        createdAt: '2026-06-24',
      };
      const receipt = {
        ...source,
        id: 2,
        accountId: 2,
        toAccountId: 1,
        accountName: source.toAccountName,
        toAccountName: source.accountName,
        type: 'INCOME',
        date: source.transferDate,
        transferDate: source.date,
        amount: source.transferAmount,
        originalAmount: source.transferOriginalAmount,
        originalCurrency: 'USD',
        conversionRate: source.transferConversionRate,
        transferAmount: source.amount,
        transferOriginalAmount: undefined,
        transferOriginalCurrency: undefined,
        assetId: undefined,
        investmentQuantity: undefined,
        exactValues: { amount: '392.531046206336' },
      };
      let saved: Record<string, unknown> | undefined;
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript(
        ({ user, language, theme }) => {
          localStorage.setItem('auth_token', 'ui-test-token');
          localStorage.setItem('auth_user', JSON.stringify(user));
          localStorage.setItem('openfinance_language', language);
          localStorage.setItem('theme', theme);
          sessionStorage.setItem('encryption_enabled', 'false');
        },
        { user, language, theme }
      );
      await page.route('**/api/v1/**', async route => {
        const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
        let body: unknown = [];
        if (path === '/users/me') body = user;
        else if (path === '/users/me/base-currency') body = { baseCurrency: 'EUR' };
        else if (path === '/users/me/settings')
          body = {
            userId: 1,
            theme,
            language,
            numberFormat: french ? '1 234,56' : '1,234.56',
            dateFormat: 'YYYY-MM-DD',
            amountDisplayMode: 'base',
          };
        else if (path === '/config/security') body = { encryptionEnabled: false };
        else if (path === '/bank-connections')
          body = { configured: false, connections: [], reviews: [], unconfirmedByAccount: {} };
        else if (path === '/accounts')
          body = [source.accountName, source.toAccountName].map((name, index) => ({
            id: index + 1,
            userId: 1,
            name,
            type: 'INVESTMENT',
            currency: 'EUR',
            balance: 0,
            isActive: true,
          }));
        else if (path === '/assets')
          body = [{ id: 9, accountId: 1, name: 'Bitcoin', type: 'CRYPTO', currency: 'EUR' }];
        else if (path === '/transactions/search') body = [receipt];
        else if (path === '/transactions/transfers/receipt-preview/pricing')
          body = {
            date: source.date,
            source: 'HISTORICAL',
            recordedSource: 'RECORDED',
            recordedRate: 74539.5567258,
            rate: 61133.05295305699,
            historicalRate: 61133.05295305699,
            discrepancy: true,
            fee: 0,
            cashDecimals: 2,
            maximumSent: 0.00589432,
            exactValues: {
              rate: '61133.0529530569912681921875',
              historicalRate: '61133.0529530569912681921875',
            },
          };
        else if (path === '/transactions/transfers/receipt-preview') {
          if (route.request().method() === 'PUT') saved = route.request().postDataJSON();
          body = source;
        } else if (path === '/history/exists') body = { exists: false };
        await route.fulfill({ json: body });
      });
      await page.goto('/transactions');
      await page
        .locator('#transaction-2')
        .getByRole('button', { name: /^Actions / })
        .click();
      await page
        .getByRole('menuitem', { name: french ? /^Modifier le virement/ : /^Edit transfer/ })
        .click();
      const dialog = page.getByRole('dialog');
      const recorded = dialog
        .locator('dl')
        .filter({ hasText: french ? 'Montant reçu enregistré' : 'Recorded receipt' });
      await expect(recorded).toContainText(french ? '439,36 USD' : '439.36 USD');
      await expect(recorded).toContainText(french ? '392,53 EUR' : '392.53 EUR');
      await expect(dialog.locator('#date')).toHaveValue('2026-06-24');
      await expect(dialog.locator('#receiptDate')).toHaveValue('2026-06-25');
      await expect(dialog.locator('#sentQuantity')).toHaveValue(
        french ? '0,00589432' : '0.00589432'
      );
      await expect(dialog.locator('#receivedAmount')).toHaveValue(french ? '439,36' : '439.36');
      const submit = dialog.locator('button[type="submit"]');
      await expect(dialog.getByRole('note')).toContainText(french ? '21,9' : '21.9');
      if (theme === 'light') {
        await dialog.locator('#receivedAmount').fill(french ? '440,36' : '440.36');
        await expect(submit).toBeDisabled();
        await expect(dialog.getByRole('alert')).toContainText(french ? 'au maximum' : 'at most');
        await dialog
          .getByRole('button', {
            name: french ? 'Rétablir les montants enregistrés' : 'Restore recorded amounts',
          })
          .click();
        await dialog
          .getByRole('combobox', { name: french ? 'Calcul de l’échange' : 'Trade calculation' })
          .selectOption('actual');
        await dialog.locator('#receivedAmount').fill(french ? '440,36' : '440.36');
        await dialog.locator('#receivedAmount').blur();
      }
      const preview =
        theme === 'light'
          ? dialog.locator('dl').filter({ hasText: french ? '393,42 EUR' : '393.42 EUR' })
          : recorded;
      await expect(preview).toBeVisible();
      await dialog.locator('#sentQuantity').scrollIntoViewIfNeeded();
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.screenshot({
        path: info.outputPath(`price-${width}-${theme}.png`),
        fullPage: true,
      });
      await preview.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath(`receipt-${width}-${theme}.png`),
        fullPage: true,
      });
      expect(await preview.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (theme === 'dark') {
        const estimate = dialog.getByRole('button', {
          name: french ? /Appliquer l’estimation/ : /Apply estimate/,
        });
        await expect(estimate).toContainText(french ? '360,34 USD' : '360.34 USD');
        await estimate.click();
        await expect(dialog.locator('#receivedAmount')).toHaveValue(french ? '360,34' : '360.34');
        await expect(submit).toBeEnabled();
        await dialog
          .getByRole('button', {
            name: french ? 'Rétablir les montants enregistrés' : 'Restore recorded amounts',
          })
          .click();
        await expect(dialog.locator('#receivedAmount')).toHaveValue(french ? '439,36' : '439.36');
      }
      await dialog.locator('#description').fill('Metadata edit');
      await dialog.locator('button[type="submit"]').click();
      await expect(dialog).toHaveCount(0);
      expect(saved).toMatchObject({
        fromAccountId: 1,
        toAccountId: 2,
        amount: '377.6497915456392',
        currency: 'EUR',
        investment: { assetId: 9, operation: 'REMOVE', quantity: '0.00589432' },
      });
      expect(saved?.receivedAmount).toBe(theme === 'light' ? '440.36' : '439.36');
      if (theme === 'light')
        expect(saved?.execution).toMatchObject({ source: 'MANUAL', fixed: 'BOTH', fee: '0' });
      else expect(saved?.execution).toBeUndefined();
      expect(saved?.date).toBe('2026-06-24');
      expect(saved?.receiptDate).toBeUndefined();
      expect(saved?.originalCurrency).toBeUndefined();
      expect(errors).toEqual([]);
    });
  }
}
