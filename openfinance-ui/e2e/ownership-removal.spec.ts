import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createRecordSession } from './helpers/record-session';
import en from '../public/locales/en/common.json' with { type: 'json' };
import fr from '../public/locales/fr/common.json' with { type: 'json' };

test('Archive preserves earlier years and Delete removes a mistaken property from saved totals', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 923, height: 798 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const api = await createRecordSession(page, 'en', 'correct');
  const year = Number(await page.evaluate(() => new Date().getFullYear()));
  const currency = 'EUR';
  const openingDate = `${year - 2}-01-01`;
  await api('POST', '/accounts', {
    name: 'Current',
    type: 'CHECKING',
    currency,
    initialBalance: '1000',
    openingDate,
  });
  const home = await api('POST', '/real-estate', {
    name: 'Home test',
    propertyType: 'RESIDENTIAL',
    address: 'Example street',
    purchasePrice: '100000',
    currentValue: '100000',
    purchaseDate: `${year - 2}-12-25`,
    currency,
  });
  const annual = async () =>
    (await api('GET', '/dashboard/yearly-balance')).netWorth.map((point: { amount: number }) =>
      Number(point.amount)
    );
  expect(await annual()).toEqual([101000, 101000, 101000]);
  await page.goto('/real-estate?highlight=' + home.id);
  const footer = page
    .locator('footer')
    .filter({ has: page.getByRole('button', { name: en.delete, exact: true }) });
  await footer.getByRole('button', { name: en.ownership.archive, exact: true }).click();
  const archive = page.getByRole('dialog', {
    name: en.ownership.archiveTitle['real-estate'],
    exact: true,
  });
  await expect(archive).toBeVisible();
  const date = archive.getByLabel(en.ownership.effectiveDate, { exact: true });
  await date.fill(`${year - 3}-01-01`);
  await archive.getByRole('button', { name: en.ownership.archive, exact: true }).click();
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  await date.fill(`${year}-01-01`);
  await archive.screenshot({ path: info.outputPath('archive.png'), animations: 'disabled' });
  await archive.getByRole('button', { name: en.ownership.archive, exact: true }).click();
  await expect(archive).toBeHidden();
  expect(await annual()).toEqual([101000, 101000, 1000]);
  const filters = page.getByRole('button', { name: 'Filters', exact: true });
  if (!(await page.locator('#propertyStatus').isVisible())) await filters.click();
  await page.locator('#propertyStatus').selectOption('inactive');
  const menu = page.getByRole('button', { name: 'Actions for Home test', exact: true });
  await menu.click();
  await expect(page.getByRole('menuitem', { name: en.ownership.restore })).toBeVisible();
  await page.getByRole('menuitem', { name: en.aria.deleteProperty }).click();
  const deletion = page.getByRole('dialog', { name: 'Delete Property', exact: true });
  await expect(deletion).toContainText(en.confirmDialog.undoHint);
  await deletion.screenshot({ path: info.outputPath('delete.png'), animations: 'disabled' });
  await deletion.getByRole('button', { name: en.delete, exact: true }).click();
  await expect(deletion).toBeHidden();
  await expect(menu).toHaveCount(0);
  expect(await annual()).toEqual([1000, 1000, 1000]);
  expect(await api('GET', '/real-estate?includeInactive=true')).toEqual([]);
  const entry = (await api('GET', '/history?entityType=REAL_ESTATE&size=10')).content[0];
  expect(entry.operationType).toBe('DELETE');
  await api('POST', '/history/' + entry.id + '/undo');
  expect(await annual()).toEqual([101000, 101000, 1000]);
  await api('POST', '/history/' + entry.id + '/redo');
  expect(await annual()).toEqual([1000, 1000, 1000]);
});

for (const resource of ['assets', 'real-estate'] as const) {
  test(`Undo the complete financed purchase from ${resource}`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const home = resource === 'real-estate';
    const labels = home ? fr : en;
    await page.setViewportSize(home ? { width: 320, height: 568 } : { width: 1000, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const api = await createRecordSession(page, home ? 'fr' : 'en', 'rollback');
    const currency = 'EUR';
    const startDate = '2024-01-01';
    const account = await api('POST', '/accounts', {
      name: 'Current',
      type: 'CHECKING',
      currency,
      initialBalance: '1000',
      openingDate: startDate,
    });
    const item = {
      currency,
      name: home ? 'Appartement' : 'Vehicle',
      purchaseDate: startDate,
      purchasePrice: '150',
      currentValue: '150',
    };
    const loan = {
      name: 'Loan',
      type: home ? 'MORTGAGE' : 'LOAN',
      principal: '100',
      currentBalance: '0',
      currency,
      startDate,
      interestRate: '0',
    };
    const result = await api('POST', '/' + resource + '/purchase', {
      operationId: randomUUID(),
      accountId: account.id,
      loanAmount: '100',
      route: home ? 'DIRECT' : 'ACCOUNT',
      ...(home
        ? {
            property: { ...item, propertyType: 'RESIDENTIAL', address: 'Example street' },
            newMortgage: loan,
            downPayment: '50',
            paymentDescription: 'Example purchase',
          }
        : {
            asset: {
              ...item,
              type: 'VEHICLE',
              quantity: '1',
              acquisitionType: 'PURCHASE',
              currentPrice: '150',
            },
            newLoan: loan,
          }),
    });
    const id = home ? result.propertyId : result.assetId;
    const missing: string[] = [];
    page.on('response', response => {
      const path = new URL(response.url()).pathname;
      if (
        response.status() === 404 &&
        /^\/api\/v1\/(real-estate|assets|liabilities)\/\d+/.test(path)
      )
        missing.push(path);
    });
    const balance = async () => Number((await api('GET', '/accounts/' + account.id)).ownBalance);
    expect(await balance()).toBe(950);
    await page.goto('/' + resource + '?highlight=' + id);
    const undo = labels.ownership.undoPurchase;
    const footer = page
      .locator('footer')
      .filter({ has: page.getByRole('button', { name: undo, exact: true }) });
    const direct = footer.getByRole('button', { name: undo, exact: true });
    await expect(direct).toBeInViewport({ ratio: 1 });
    for (const width of [640, 768, home ? 320 : 1000]) {
      await page.setViewportSize({ width, height: home ? 568 : 800 });
      const centers = await footer.getByRole('button').evaluateAll(buttons =>
        buttons.map(button => {
          const { top, height } = button.getBoundingClientRect();
          return top + height / 2;
        })
      );
      expect(centers).toHaveLength(5);
      expect(Math.max(...centers) - Math.min(...centers), 'footer at ' + width).toBeLessThan(2);
    }
    await footer.screenshot({ path: info.outputPath('actions.png'), animations: 'disabled' });
    if (home) {
      await page.getByText('Frais et paiements', { exact: true }).click();
      await direct.click();
    } else {
      await page.getByText('Linked debt', { exact: true }).first().click();
      await footer.getByRole('button', { name: labels.delete, exact: true }).click();
      const blocked = page.getByRole('dialog', {
        name: labels.ownership.cannotDelete,
        exact: true,
      });
      await expect(blocked.getByRole('button', { name: labels.delete, exact: true })).toHaveCount(
        0
      );
      await blocked
        .getByRole('button', { name: labels.ownership.reviewPurchase, exact: true })
        .click();
    }
    const confirmation = page.getByRole('dialog', { name: undo, exact: true });
    await expect(confirmation).toContainText(labels.ownership.payment.CREATED);
    await expect(confirmation).toContainText(labels.ownership.financing.NEW_LOAN);
    expect(await balance()).toBe(950);
    await confirmation.screenshot({ path: info.outputPath('undo.png'), animations: 'disabled' });
    await confirmation.getByRole('button', { name: undo, exact: true }).click();
    await expect(confirmation).toBeHidden();
    await expect(footer).toHaveCount(0);
    expect(await balance()).toBe(1000);
    expect(await api('GET', '/liabilities')).toEqual([]);
    expect((await api('GET', '/assets/search')).content).toEqual([]);
    expect(
      (await api('GET', '/dashboard/yearly-balance')).netWorth.every(
        (row: { amount: number }) => Number(row.amount) === 1000
      )
    ).toBe(true);
    expect(missing).toEqual([]);
  });
}

test('Archiving a vehicle or a debt hides it and keeps its value until deletion', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const api = await createRecordSession(page, 'en', 'archive');
  const currency = 'EUR';
  const startDate = '2024-01-01';
  const car = await api('POST', '/assets', {
    name: 'Car',
    type: 'VEHICLE',
    quantity: '1',
    purchasePrice: '150',
    currentPrice: '150',
    purchaseDate: startDate,
    currency,
  });
  const loan = await api('POST', '/liabilities', {
    name: 'Independent loan',
    type: 'LOAN',
    principal: '100',
    currentBalance: '100',
    startDate,
    currency,
    interestRate: '0',
  });
  const worth = async () => Number((await api('GET', '/dashboard')).netWorth.netWorth);
  expect(await worth()).toBe(50);
  for (const resource of ['assets', 'liabilities'] as const) {
    const asset = resource === 'assets';
    const record = asset ? car : loan;
    await page.goto('/' + resource);
    const menu = page.getByRole('button', { name: 'Actions for ' + record.name, exact: true });
    const dialog = page.getByRole('dialog');
    await menu.click();
    await page.getByRole('menuitem', { name: en.ownership.archive, exact: true }).click();
    await dialog.getByRole('button', { name: en.ownership.archive, exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(menu).toHaveCount(0);
    expect(await worth()).toBe(asset ? 50 : -100);
    const status = page.locator(asset ? '#asset-status' : '#liability-status');
    if (!(await status.isVisible()))
      await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await status.selectOption(asset ? 'ARCHIVED' : 'archived');
    await menu.click();
    await page.getByRole('menuitem', { name: en.ownership.restore, exact: true }).click();
    await dialog.getByRole('button', { name: en.ownership.restore, exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(menu).toHaveCount(0);
    await status.selectOption(asset ? 'OWNED' : 'active');
    await expect(menu).toBeVisible();
    expect(await worth()).toBe(asset ? 50 : -100);
    await page.goto('/' + resource + '?highlight=' + record.id);
    if (asset) await page.getByText('Value history', { exact: true }).click();
    await page.locator('footer').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText(en.confirmDialog.undoHint)).toBeVisible();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).last().click();
    await expect(dialog).toHaveCount(0);
    await expect(menu).toHaveCount(0);
    expect(await worth()).toBe(asset ? -100 : 0);
  }
});

test('Account deletion defaults to undoable correction and requires opt-in to purge payments', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 768 });
  const api = await createRecordSession(page, 'en', 'account');
  await api('PUT', '/users/me/settings', { theme: 'light' });
  const account = await api('POST', '/accounts', {
    name: 'Correction',
    type: 'CHECKING',
    currency: 'EUR',
    initialBalance: '250',
    openingDate: '2024-01-01',
  });
  const accountPath = '/accounts/' + account.id;
  const worth = async () => Number((await api('GET', '/dashboard')).netWorth.netWorth);
  const menu = page.getByRole('button', { name: 'Actions for Correction', exact: true });
  const confirm = page.getByRole('dialog');
  const start = async () => {
    await menu.click();
    await page.getByRole('menuitem', { name: en.aria.deleteAccount, exact: true }).click();
    await expect(confirm).toContainText(en.confirmDialog.undoHint);
  };
  const purge = confirm.getByRole('checkbox', { name: en.ownership.includeTransactions });
  const requests: string[] = [];
  page.on('request', request => {
    if (request.method() === 'DELETE') requests.push(new URL(request.url()).pathname);
  });
  await page.goto('/accounts');
  await expect(page.locator('html')).toHaveClass(/light/);
  expect(await worth()).toBe(250);
  await start();
  await expect(purge).not.toBeChecked();
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirm.screenshot({ path: info.outputPath('account-delete.png'), animations: 'disabled' });
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(confirm).toBeHidden();
  expect(requests).toEqual(['/api/v1' + accountPath]);
  expect(await worth()).toBe(0);
  const deletion = (await api('GET', '/history?entityType=ACCOUNT&size=10')).content[0];
  expect(deletion.operationType).toBe('DELETE');
  await api('POST', '/history/' + deletion.id + '/undo');
  expect(await worth()).toBe(250);
  await api('POST', '/transactions', {
    accountId: account.id,
    description: 'Sample payment',
    amount: '20',
    currency: 'EUR',
    type: 'EXPENSE',
    date: '2024-01-02',
  });
  expect(await worth()).toBe(230);
  await page.reload();
  await start();
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(confirm).toHaveAccessibleName('Action Failed');
  await expect(confirm).toContainText(/1 active transaction/i);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  expect(await worth()).toBe(230);
  await start();
  await purge.check();
  await expect(confirm).not.toContainText(en.confirmDialog.undoHint);
  await expect(confirm).toContainText('Operation History cannot undo');
  await confirm.screenshot({ path: info.outputPath('account-purge.png'), animations: 'disabled' });
  await confirm.getByRole('button', { name: 'Delete Permanently', exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(menu).toHaveCount(0);
  expect(requests).toEqual([
    '/api/v1' + accountPath,
    '/api/v1' + accountPath,
    '/api/v1' + accountPath + '/permanent',
  ]);
  expect(await worth()).toBe(0);
});
