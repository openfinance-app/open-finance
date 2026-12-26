import { chooseRecord } from './helpers/record-picker';
import { test, expect, type Page } from '@playwright/test';
import { loginAs, registerWithRetry } from './helpers/auth';

const month = (offset: number) => {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
};

async function api(page: Page, path: string, body?: unknown, method = 'GET') {
  const result = await page.evaluate(
    async ({ path, body, method }) => {
      const response = await fetch(`/api/v1${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token')}`,
          'X-Encryption-Session': sessionStorage.getItem('encryption_session') || '',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, text: await response.text() };
    },
    { path, body, method }
  );
  expect(result.status, result.text).toBeLessThan(300);
  return result.text ? JSON.parse(result.text) : null;
}

test.beforeEach(async ({ page, request }) => {
  const username = `audit_browser_${Date.now()}`;
  const credentials = { username, password: 'Password123!', masterPassword: 'RealMaster123!' };
  const registration = await registerWithRetry(request, {
    ...credentials,
    email: `${username}@example.invalid`,
    skipSeeding: true,
  });
  expect(registration.status()).toBe(201);
  await loginAs(page, credentials);
  await api(page, '/users/me/base-currency', { baseCurrency: 'EUR' }, 'PUT');
});

async function fixtures(page: Page) {
  const account = await api(
    page,
    '/accounts',
    {
      name: 'Audit cash',
      type: 'CHECKING',
      currency: 'EUR',
      initialBalance: 1000,
      openingDate: month(-3),
    },
    'POST'
  );
  const property = await api(
    page,
    '/real-estate',
    {
      name: 'Audit property',
      propertyType: 'RESIDENTIAL',
      address: 'Test address',
      purchasePrice: 1000,
      currentValue: 1000,
      purchaseDate: month(-3),
      currency: 'EUR',
    },
    'POST'
  );
  return { account, property };
}

async function expenseForm(page: Page, date: string, amount: string) {
  await page.goto('/transactions');
  await page
    .getByRole('button', { name: /add transaction/i })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('select[name="type"]').selectOption('EXPENSE');
  await dialog.getByRole('combobox', { name: /^Account\s*\*?$/ }).click();
  await page.getByRole('option', { name: /Audit cash/ }).click();
  await dialog.locator('#amount').fill(amount);
  const [year, m, day] = date.split('-');
  await dialog.locator('#date').fill(`${m}/${day}/${year}`);
  return dialog;
}

test('linked operation stays fully reachable above the transaction footer', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/transactions');
  await page
    .getByRole('button', { name: /add transaction/i })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  const summary = dialog.locator('summary').filter({ hasText: 'Linked operation' });
  const footer = dialog.locator('.form-actions');
  await expect(summary).toBeVisible();

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 850, height: 600 },
    { width: 375, height: 667 },
  ]) {
    await page.setViewportSize(viewport);
    await summary.scrollIntoViewIfNeeded();
    await expect
      .poll(async () => {
        const row = (await summary.boundingBox())!;
        return (await footer.boundingBox())!.y - row.y - row.height;
      })
      .toBeGreaterThanOrEqual(0);
    await summary.focus();
    await page.keyboard.press('Enter');
    const operation = dialog.getByLabel('Operation', { exact: true });
    await operation.scrollIntoViewIfNeeded();
    await expect(operation).toBeInViewport({ ratio: 1 });
    expect(
      await operation.evaluate(el => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 1));
      })
    ).toBe(true);
    await summary.click();
    await expect(operation).toBeHidden();
    await expect(footer.getByRole('button', { name: /create transaction/i })).toBeInViewport({
      ratio: 1,
    });
    await testInfo.attach(`linked-operation-${viewport.width}`, {
      body: await dialog.screenshot(),
      contentType: 'image/png',
    });
  }
});

test('dated improvements entered through the form preserve wealth in either date order', async ({
  page,
}) => {
  const { property } = await fixtures(page);
  for (const [date, amount] of [
    [month(-1), '200'],
    [month(-2), '100'],
  ]) {
    const dialog = await expenseForm(page, date, amount);
    await dialog.getByText('Linked operation', { exact: true }).click();
    await dialog.getByLabel('Operation', { exact: true }).selectOption('CAPITAL_IMPROVEMENT');
    await chooseRecord(
      dialog.getByLabel('Property or physical asset', { exact: true }),
      property.name
    );
    await dialog
      .getByRole('checkbox', { name: 'Also update the estimated market value', exact: true })
      .check();
    await dialog.getByRole('button', { name: /^create transaction$/i }).click();
    await expect(dialog).not.toBeVisible();
  }
  const rows = await api(
    page,
    `/dashboard/networth-history?startDate=${month(-2)}&endDate=${month(-1)}&recalculate=true`
  );
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(row.netWorth).toBe(2000);
  await page.goto('/dashboard');
  await expect(page.getByText('2,000.00', { exact: false }).first()).toBeVisible();
});

test('a property valuation refreshes the dashboard and linked asset', async ({ page }) => {
  const { property } = await fixtures(page);
  await api(page, '/dashboard/summary');
  await page.goto('/real-estate?highlight=' + property.id);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Value history' }).click();
  await dialog.getByRole('button', { name: /Edit valuation for/ }).click();
  await dialog.getByLabel('Total value (EUR)').fill('1500');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog.getByText(/Valuation saved for/)).toBeVisible();
  expect((await api(page, `/assets/${property.assetId}`)).currentPrice).toBe(1500);
  expect((await api(page, '/dashboard/summary')).netWorth.netWorth).toBe(2500);
  await page.goto('/dashboard');
  await expect(page.getByText('2,500.00', { exact: false }).first()).toBeVisible();
});

test('closing an account through its action preserves earlier history', async ({ page }) => {
  await fixtures(page);
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Actions for Audit cash', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Close account', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /close account/i })
    .click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const rows = await api(
    page,
    `/dashboard/networth-history?startDate=${month(-3)}&endDate=${month(-3)}&recalculate=true`
  );
  expect(rows[0].netWorth).toBe(2000);
  expect((await api(page, '/dashboard/summary')).netWorth.netWorth).toBe(2000);
});

test('a repayment before origination is rejected through the transaction form', async ({
  page,
}) => {
  const { account } = await fixtures(page);
  const loan = await api(
    page,
    '/liabilities',
    {
      name: 'Audit loan',
      type: 'PERSONAL_LOAN',
      principal: 1000,
      currentBalance: 1000,
      currency: 'EUR',
      startDate: month(-1),
      interestRate: 0,
    },
    'POST'
  );
  const dialog = await expenseForm(page, month(-2), '100');
  await dialog.getByText('Linked operation', { exact: true }).click();
  await dialog.getByLabel('Operation', { exact: true }).selectOption('LOAN_PAYMENT');
  await dialog.getByLabel('Loan', { exact: true }).click();
  await page.getByRole('option', { name: /Audit loan/ }).click();
  await dialog.getByRole('button', { name: 'Enter actual breakdown', exact: true }).click();
  await dialog
    .getByRole('combobox', { name: 'Loan component 1', exact: true })
    .selectOption('PRINCIPAL');
  await dialog
    .getByRole('combobox', { name: 'Loan component 2', exact: true })
    .selectOption('PRINCIPAL');
  await dialog.getByLabel('Split 1 amount', { exact: true }).fill('50');
  await dialog.getByLabel('Split 2 amount', { exact: true }).fill('50');
  const rejected = page.waitForResponse(
    r => r.url().endsWith('/transactions') && r.request().method() === 'POST'
  );
  await dialog.getByRole('button', { name: /^create transaction$/i }).click();
  const response = await rejected;
  expect(response.status()).toBe(400);
  const alert = dialog.getByRole('alert').filter({ hasText: (await response.json()).message });
  await expect(alert).toBeVisible();
  const submit = dialog.getByRole('button', { name: /^create transaction$/i });
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 667 },
  ]) {
    await page.setViewportSize(viewport);
    // The error should be readable while the user is editing anywhere in the form.
    for (const top of [0, 100000]) {
      await dialog.locator('.finance-form-fields').evaluate((node, scrollTop) => {
        node.scrollTop = scrollTop;
      }, top);
      await expect(alert).toBeInViewport({ ratio: 1 });
      await expect(submit).toBeInViewport({ ratio: 1 });
      const bounds = (await alert.boundingBox())!;
      expect(bounds.y + bounds.height).toBeLessThanOrEqual((await submit.boundingBox())!.y);
      expect(
        await alert.evaluate(node => {
          const box = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 2));
        })
      ).toBe(true);
    }
  }
  expect((await api(page, `/accounts/${account.id}`)).ownBalance).toBe(1000);
  expect((await api(page, `/liabilities/${loan.id}`)).currentBalance).toBe(1000);
});
