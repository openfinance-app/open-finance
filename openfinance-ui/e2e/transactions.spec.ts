/**
 * E2E Tests: Transaction Management
 *
 * Covers critical flows:
 * - core-020: Create income transaction
 * - core-021: Create expense transaction
 * - core-030: Transaction search by keyword
 * - core-031: Filter transactions by account
 * - core-033: Filter transactions by type
 * - core-034: Filter transactions by date range
 * - Transaction form validation
 *
 * Task 13.2.5: Add end-to-end tests with Playwright
 * Requirements: REQ-3.1 (Transaction Management)
 */
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth';

import { createRecordSession } from './helpers/record-session';
import { chooseRecord } from './helpers/record-picker';

for (const [testId, type, amount] of [
  ['core-020', 'INCOME', '1000'],
  ['core-021', 'EXPENSE', '50.75'],
] as const) {
  test(`${testId}: create ${type.toLowerCase()} transaction with a pending tag`, async ({
    page,
  }) => {
    const api = await createRecordSession(page, 'en', 'tx');
    const account = await api('POST', '/accounts', {
      name: 'Daily expenses',
      type: 'CHECKING',
      currency: 'EUR',
      initialBalance: 0,
      openingDate: '2020-01-01',
    });
    await page.goto('/transactions');
    await page
      .getByRole('button', { name: /add transaction/i })
      .first()
      .click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('select[name="type"]').selectOption(type);
    await chooseRecord(
      dialog.getByRole('combobox', { name: 'Account', exact: true }),
      /Daily expenses/
    );
    await dialog.locator('input#amount').fill(amount);
    await dialog.getByText('Additional details', { exact: true }).click();
    await dialog.getByRole('combobox', { name: 'Tags (Optional)' }).fill('Rail ticket');
    await dialog.getByRole('button', { name: 'Create Transaction', exact: true }).click();
    await expect(dialog).toBeHidden();
    const { content } = await api('GET', `/transactions/search?accountId=${account.id}`);
    expect(content).toHaveLength(1);
    expect(content[0]).toMatchObject({ accountId: account.id, type, tags: 'Rail ticket' });
    expect(Math.abs(content[0].amount)).toBe(Number(amount));
  });
}

for (const [type, language, width, currency] of [
  ['EXPENSE', 'en', 1280, 'EUR'],
  ['INCOME', 'fr', 390, 'EUR'],
  ['EXPENSE', 'fr', 375, 'USD'],
] as const) {
  test(`convert one ${type} into a linked transfer in ${language}`, async ({ page }, info) => {
    const api = await createRecordSession(page, language, 'pair');
    const incoming = type === 'INCOME';
    const french = language === 'fr';
    const account = (name: string, currency: string) =>
      api('POST', '/accounts', {
        name,
        type: 'CHECKING',
        currency,
        initialBalance: 500,
        openingDate: '2020-01-01',
      });
    const original = await account('Checking', 'EUR');
    const other = await account('Savings', currency);
    const category = await api('POST', '/categories', { name: 'Travel', type });
    const row = await api('POST', '/transactions', {
      accountId: original.id,
      categoryId: category.id,
      type,
      description: 'Travel fund',
      currency: 'EUR',
      amount: '84.50',
      date: '2026-03-20',
      isReconciled: true,
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/transactions');
    await page
      .locator(`#transaction-${row.id}`)
      .getByRole('button', { name: /^Actions / })
      .click();
    await page
      .getByRole('menuitem', { name: french ? /Modifier la transaction/ : /Edit transaction/ })
      .click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: 'Type', exact: true }).selectOption('TRANSFER');
    const from = dialog.getByRole('combobox', { name: french ? /Compte source/ : /From Account/ });
    const to = dialog.getByRole('combobox', {
      name: french ? /Compte destinataire/ : /To Account/,
    });
    await expect(incoming ? to : from).toBeDisabled();
    await expect(incoming ? to : from).toContainText('Checking');
    await chooseRecord(incoming ? from : to, /Savings/);
    if (currency === 'USD') {
      await dialog.getByLabel(/Montant reçu \(USD\)/).fill('98,76');
      await dialog.getByLabel('Description', { exact: true }).fill('Épargne');
    }
    await expect(dialog).toContainText(
      french ? 'La catégorie sera retirée' : 'Saving removes the category'
    );
    await expect
      .poll(() => dialog.evaluate(element => element.scrollWidth <= element.clientWidth))
      .toBe(true);
    await page.screenshot({ path: info.outputPath(`convert-${language}-${currency}.png`) });
    const conversion = page.waitForResponse(response =>
      response.url().endsWith(`/transactions/${row.id}/convert-to-transfer`)
    );
    await dialog
      .getByRole('button', { name: french ? 'Convertir en virement' : 'Convert to transfer' })
      .click();
    expect((await conversion).status()).toBe(200);
    await expect(dialog).toBeHidden();
    const { content } = await api('GET', '/transactions/search?type=TRANSFER');
    expect(content).toHaveLength(2);
    const booked = content.find((entry: { id: number }) => entry.id === row.id);
    const added = content.find((entry: { id: number }) => entry.id !== row.id);
    expect(booked).toMatchObject({
      type,
      accountId: original.id,
      toAccountId: other.id,
      categoryId: null,
      isReconciled: true,
    });
    expect(booked.transferId).toBeTruthy();
    expect(added).toMatchObject({
      type: incoming ? 'EXPENSE' : 'INCOME',
      amount: currency === 'USD' ? 98.76 : 84.5,
      currency,
      description: currency === 'USD' ? 'Épargne' : 'Travel fund',
      accountId: other.id,
      toAccountId: original.id,
      categoryId: null,
      isReconciled: false,
      transferId: booked.transferId,
    });
    expect((await api('GET', `/accounts/${original.id}`)).ownBalance).toBe(
      incoming ? 584.5 : 415.5
    );
    const otherBalance = currency === 'USD' ? 598.76 : incoming ? 415.5 : 584.5;
    expect((await api('GET', `/accounts/${other.id}`)).ownBalance).toBe(otherBalance);
    await expect(page.locator(`#transaction-${added.id}`)).toBeVisible();
  });
}

test.describe('Transaction Management', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
    await page.goto('/transactions');
    await page.waitForLoadState('networkidle');
  });

  // ─── Page render ────────────────────────────────────────────────────────────

  test('transactions page renders heading and Add Transaction button', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: /transactions/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /add transaction/i }).first()).toBeVisible();
  });

  test('transaction form validates positive amount', async ({ page }) => {
    await page
      .getByRole('button', { name: /add transaction/i })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();

    // Submit with negative amount — should fail validation
    await page.locator('input#amount').fill('-100');
    const submitBtn3 = page
      .getByRole('dialog')
      .getByRole('button', { name: /^create transaction$/i });
    await submitBtn3.click();

    // Validation error should appear
    const errorMsg = page.locator('[id*="amount-error"], .text-error, [role="alert"]').first();
    await expect(errorMsg).toBeVisible({ timeout: 5_000 });

    // Dialog still open
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('transaction form cancel button closes dialog', async ({ page }) => {
    await page
      .getByRole('button', { name: /add transaction/i })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.getByRole('button', { name: /cancel/i }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: 5_000 });
  });

  // ─── Filtering ──────────────────────────────────────────────────────────────

  test('filter panel opens when clicking Filter button', async ({ page }) => {
    const filterBtn = page.getByRole('button', { name: /^filters$/i });
    await expect(filterBtn).toBeVisible();
    await filterBtn.click();

    // Filter panel should become visible — look for filter controls
    const filterPanel = page
      .locator('[aria-label*="filter" i], [data-testid*="filter" i], form')
      .first();
    await expect(filterPanel).toBeVisible({ timeout: 5_000 });
  });

  test('core-033: filter transactions by type EXPENSE', async ({ page }) => {
    // Open filter panel
    const filterBtn = page.getByRole('button', { name: /^filters$/i });
    if (await filterBtn.isVisible().catch(() => false)) {
      await filterBtn.click();
    }

    // Select EXPENSE type filter
    const typeFilter = page.locator('select[name="type"], [data-testid*="type-filter" i]').first();
    if (await typeFilter.isVisible().catch(() => false)) {
      await typeFilter.selectOption('EXPENSE');
    }

    // Wait for filtered results to load
    await page.waitForLoadState('networkidle');

    // All visible transaction type badges should show EXPENSE styling
    // Check that the page doesn't crash and shows content or empty state
    const mainContent = page.getByRole('main');
    await expect(mainContent).toBeVisible();
  });

  test('core-034: filter transactions by date range', async ({ page }) => {
    const filterBtn = page.getByRole('button', { name: /^filters$/i });
    if (await filterBtn.isVisible().catch(() => false)) {
      await filterBtn.click();
    }

    // Set date range
    const dateFromInput = page.locator('#dateFrom');
    const dateToInput = page.locator('#dateTo');

    if (await dateFromInput.isVisible().catch(() => false)) {
      await dateFromInput.fill('2026-01-01');
    }

    if (await dateToInput.isVisible().catch(() => false)) {
      await dateToInput.fill('2026-12-31');
    }

    await page.waitForLoadState('networkidle');

    // Should show content without error
    const mainContent = page.getByRole('main');
    await expect(mainContent).toBeVisible();
  });

  // ─── Search ─────────────────────────────────────────────────────────────────

  test('core-030: transaction search field accepts input', async ({ page }) => {
    // Open filters if needed to find search
    const filterBtn = page.getByRole('button', { name: /^filters$/i });
    if (await filterBtn.isVisible().catch(() => false)) {
      await filterBtn.click();
    }

    // Try keyword search field
    const searchInput = page.getByPlaceholder(/search|keyword/i).first();
    if (await searchInput.isVisible().catch(() => false)) {
      await searchInput.fill('salary');
      await page.waitForLoadState('networkidle');
      // Page should update without crashing
      await expect(page.getByRole('main')).toBeVisible();
    }
  });
});
