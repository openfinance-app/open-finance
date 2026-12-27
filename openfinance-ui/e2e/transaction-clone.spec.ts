import { expect, test, type Page } from '@playwright/test';
import { createRecordSession } from './helpers/record-session';

test.use({ timezoneId: 'Pacific/Auckland' });

async function setup(page: Page, language: 'en' | 'fr') {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const api = await createRecordSession(page, language, 'clone');
  const today = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
  const account = (name: string) =>
    api('POST', '/accounts', {
      name,
      type: 'CHECKING',
      initialBalance: 500,
      currency: 'EUR',
      openingDate: '2020-01-01',
    });
  const checking = await account('Checking');
  const openMenu = async (id: number) => {
    await page
      .locator(`#transaction-${id}`)
      .getByRole('button', { name: /^Actions / })
      .click();
  };
  const dialog = page.getByRole('dialog');
  const save = async () => {
    await dialog
      .getByRole('button', {
        name: language === 'fr' ? 'Créer la transaction' : 'Create Transaction',
      })
      .click();
    await expect(dialog).toBeHidden();
  };
  return { api, today, account, checking, openMenu, dialog, save };
}

for (const [type, language] of [
  ['EXPENSE', 'en'],
  ['INCOME', 'fr'],
] as const) {
  test(`clone an ${type} for today in ${language} without changing the original`, async ({
    page,
  }, info) => {
    const french = language === 'fr';
    await page.setViewportSize({ width: french ? 375 : 1280, height: 900 });
    const { api, today, checking, openMenu, dialog, save } = await setup(page, language);
    const category = await api('POST', '/categories', { name: 'Books', type });
    await api('POST', '/payees', { name: 'City Books', categoryId: category.id });
    const details = {
      accountId: checking.id,
      type,
      amount: 24.75,
      currency: 'EUR',
      description: 'Reading club',
      notes: 'Paperbacks',
      tags: 'library',
      payee: 'City Books',
      paymentMethod: 'DEBIT_CARD',
      date: '2022-10-12',
      isReconciled: true,
    };
    const original = await api('POST', '/transactions', details);
    expect(original.categoryId).toBe(category.id);
    // The expense was deliberately uncategorized despite the payee's default.
    if (type === 'EXPENSE') {
      await api('PUT', `/transactions/${original.id}`, { ...details, categoryId: null });
    }
    const categoryId = type === 'EXPENSE' ? null : category.id;
    await page.goto('/transactions');
    await openMenu(original.id);
    const clone = page.getByRole('menuitem', {
      name: french ? 'Dupliquer la transaction' : 'Clone transaction',
    });
    await expect(clone).toBeVisible();
    await page.screenshot({
      path: info.outputPath(`clone-menu-${language}.png`),
      animations: 'disabled',
    });
    await clone.press('Enter');
    await expect(dialog).toHaveAccessibleName(
      french ? 'Créer une transaction' : 'Create Transaction'
    );
    await expect(dialog.locator('#date')).toHaveValue(today);
    await expect(dialog.locator('#transaction-type')).toHaveValue(type);
    await expect(dialog.locator('#description')).toHaveValue(details.description);
    await expect(dialog.locator('#notes')).toHaveValue(details.notes);
    await expect(dialog.locator('#paymentMethod')).toHaveValue(details.paymentMethod);
    await expect(dialog.getByText('library', { exact: true })).toBeVisible();
    await expect
      .poll(() => dialog.evaluate(element => element.scrollWidth <= element.clientWidth))
      .toBe(true);
    await page.screenshot({
      path: info.outputPath(`clone-form-${language}.png`),
      animations: 'disabled',
    });
    await dialog.getByRole('button', { name: french ? 'Annuler' : 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(`#transaction-${original.id} [data-record-actions]`)).toBeFocused();
    expect((await api('GET', '/transactions/search')).content).toHaveLength(1);
    await openMenu(original.id);
    await clone.click();
    await dialog.locator('#description').fill('Next meeting');
    await save();
    const { content } = await api('GET', '/transactions/search');
    expect(content).toHaveLength(2);
    expect(content.find((row: { id: number }) => row.id === original.id)).toMatchObject({
      ...details,
      categoryId,
    });
    expect(content.find((row: { id: number }) => row.id !== original.id)).toMatchObject({
      ...details,
      categoryId,
      description: 'Next meeting',
      date: today,
      isReconciled: false,
    });
  });
}

test('clone a transfer from its receiving account as a separate pair', async ({ page }) => {
  const { api, today, account, checking, openMenu, dialog, save } = await setup(page, 'en');
  const savings = await account('Savings');
  const move = await api('POST', '/transactions/transfer', {
    accountId: checking.id,
    toAccountId: savings.id,
    type: 'TRANSFER',
    amount: '45',
    currency: 'EUR',
    description: 'Weekly savings',
    date: '2023-02-01',
  });
  const url = '/transactions/search?type=TRANSFER';
  const incoming = (await api('GET', url)).content.find(
    (row: { type: string }) => row.type === 'INCOME'
  );
  await page.goto(`/transactions?accountId=${savings.id}`);
  await openMenu(incoming.id);
  await page.getByRole('menuitem', { name: 'Clone transfer' }).click();
  await expect(dialog.locator('#accountId')).toContainText('Checking');
  await expect(dialog.locator('#toAccountId')).toContainText('Savings');
  await save();
  const { content } = await api('GET', url);
  expect(content).toHaveLength(4);
  const copies = content.filter(
    (row: { transferId: string }) => row.transferId !== move.transferId
  );
  expect(copies).toHaveLength(2);
  expect(copies[0].transferId).toBeTruthy();
  expect(copies[0].transferId).toBe(copies[1].transferId);
  expect(copies).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'EXPENSE', accountId: checking.id, date: today, amount: 45 }),
      expect.objectContaining({ type: 'INCOME', accountId: savings.id, date: today, amount: 45 }),
    ])
  );
});

test('clone a full split payment from its linked entry with a fresh counterpart', async ({
  page,
}) => {
  const { api, today, account, checking, openMenu, save } = await setup(page, 'en');
  const deposit = await account('Deposit');
  const fee = await api('POST', '/categories', { name: 'Fees', type: 'EXPENSE' });
  const original = await api('POST', '/transactions', {
    accountId: checking.id,
    type: 'EXPENSE',
    currency: 'EUR',
    amount: '100',
    description: 'Deposit and fee',
    date: '2023-02-01',
    splits: [
      { amount: '20', categoryId: fee.id },
      { amount: '80', toAccountId: deposit.id },
    ],
  });
  const getPayment = (id: number) => api('GET', `/transactions/${id}`);
  const linkedId = (await getPayment(original.id)).splits[1].transferTransactionId;
  await page.goto('/transactions');
  await openMenu(linkedId);
  await page.getByRole('menuitem', { name: 'Clone full payment' }).click();
  await save();
  const { content } = await api('GET', `/transactions/search?accountId=${checking.id}`);
  expect(content).toHaveLength(2);
  const copy = content.find((row: { id: number }) => row.id !== original.id);
  expect(copy.date).toBe(today);
  expect(copy.splits[0]).toMatchObject({ amount: 20, categoryId: fee.id });
  const newLinkedId = copy.splits[1].transferTransactionId;
  expect(newLinkedId).not.toBe(linkedId);
  expect(await getPayment(newLinkedId)).toMatchObject({
    amount: 80,
    accountId: deposit.id,
    splitParentId: copy.id,
  });
  expect((await getPayment(original.id)).splits[1].transferTransactionId).toBe(linkedId);
});
