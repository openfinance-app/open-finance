import { randomUUID } from 'node:crypto';
import { chooseRecord } from './helpers/record-picker';
import { expect, test } from '@playwright/test';
import { createRecordSession } from './helpers/record-session';

test.use({ hasTouch: true });

test('recording a loan payment reopens Payments only after saving', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await createRecordSession(page, 'en', 'repayment');
  const currency = 'EUR';
  const account = await api('POST', '/accounts', {
    name: 'Current account',
    type: 'CHECKING',
    currency,
    initialBalance: '2000',
    openingDate: '2021-01-01',
  });
  const loan = await api('POST', '/liabilities', {
    name: 'Home loan',
    type: 'LOAN',
    principal: '1000',
    currentBalance: '1000',
    startDate: '2023-01-01',
    currency,
  });
  await api('POST', '/transactions', {
    accountId: account.id,
    amount: '125',
    date: '2024-01-03',
    type: 'EXPENSE',
    currency,
    description: 'First instalment',
    liabilityId: loan.id,
    movementType: 'REPAYMENT',
    principalAmount: '100',
  });
  // Hold just the first history request so the user can start typing before it returns.
  let releaseHistory!: () => void;
  const historyReady = new Promise<void>(resolve => {
    releaseHistory = resolve;
  });
  await page.route(
    `**/api/v1/liabilities/${loan.id}/transactions`,
    async route => {
      await historyReady;
      await route.continue();
    },
    { times: 1 }
  );
  await page.goto('/liabilities?highlight=' + loan.id);
  const dialog = page.getByRole('dialog');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const payments = button('Payments');
  const record = button('Record a loan payment');
  const amount = dialog.getByLabel('Total payment', { exact: true });
  await button('Linked Payments').tap();
  await record.tap();
  await amount.fill('100');
  await expect(payments).toHaveCount(0);
  releaseHistory();
  await expect(payments).toHaveAccessibleDescription('1 entry');
  await expect(amount).toBeFocused();
  await expect(amount).toHaveValue('100');
  await button('Cancel').tap();
  await payments.tap();
  await record.tap();
  await button('Cancel').tap();
  await expect(payments).toHaveAttribute('aria-expanded', 'false');
  await record.tap();
  await chooseRecord(dialog.getByLabel('Paid from', { exact: true }), account.name);
  await amount.fill('100');
  const principal = dialog.getByLabel('Principal repaid', { exact: true });
  await principal.fill('120');
  await button('Confirm payment').tap();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(payments).toHaveAttribute('aria-expanded', 'false');
  await principal.fill('80');
  await expect(dialog.getByText('€820.00', { exact: true })).toBeVisible();
  await button('Confirm payment').tap();
  await expect(payments).toHaveAccessibleDescription('2 entries');
  await expect(payments).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.getByRole('link', { name: 'Loan payment: Home loan' })).toBeInViewport();
  await expect(dialog.getByRole('link', { name: 'First instalment' })).toBeVisible();
  expect((await api('GET', '/liabilities/' + loan.id)).currentBalance).toBe(820);
});

test('correct a down payment and its direct financing in one save', async ({ page }) => {
  const api = await createRecordSession(page, 'en', 'downpayment');
  const date = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
  const currency = 'EUR';
  const account = await api('POST', '/accounts', {
    name: 'Checking',
    type: 'CHECKING',
    currency,
    initialBalance: 1000,
    openingDate: '2020-01-01',
  });
  const purchase = await api('POST', '/real-estate/purchase', {
    operationId: randomUUID(),
    accountId: account.id,
    route: 'DIRECT',
    downPayment: 200,
    loanAmount: 800,
    property: {
      name: 'Residence',
      address: 'Example Street',
      propertyType: 'RESIDENTIAL',
      purchasePrice: 1000,
      purchaseDate: date,
      acquisitionType: 'PURCHASE',
      isActive: true,
      currency,
    },
    newMortgage: {
      name: 'Mortgage',
      type: 'MORTGAGE',
      principal: 800,
      currentBalance: 0,
      startDate: date,
      currency,
    },
  });
  const { content } = await api('GET', '/transactions/search?accountId=' + account.id);
  expect(content).toHaveLength(1);
  await page.goto('/transactions');
  await page
    .locator('#transaction-' + content[0].id)
    .getByRole('button', { name: /^Actions / })
    .click();
  await page.getByRole('menuitem', { name: /^Edit transaction/ }).click();
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: 'Update Transaction' });
  await dialog.locator('#amount').fill('250');
  const financing = dialog.getByRole('radio', { name: /adjust the loan balance/i });
  await expect(financing).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(financing).toHaveAccessibleName(/800.*750/);
  await financing.check();
  await save.click();
  await expect(dialog).toBeHidden();
  expect((await api('GET', '/accounts/' + account.id)).ownBalance).toBe(750);
  expect((await api('GET', '/liabilities/' + purchase.mortgageId)).currentBalance).toBe(750);
  expect((await api('GET', '/real-estate/' + purchase.propertyId)).purchasePrice).toBe(1000);
});
