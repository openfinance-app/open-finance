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
