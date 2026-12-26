import { chooseRecord } from './helpers/record-picker';
import { expect, test } from '@playwright/test';
import { createRecordSession } from './helpers/record-session';

test.use({ hasTouch: true });

test('saving a property cost opens its group and cancelling keeps the previous selection', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await createRecordSession(page, 'en', 'costs');
  const currency = 'EUR';
  const account = await api('POST', '/accounts', {
    name: 'Property expenses',
    type: 'CHECKING',
    currency,
    initialBalance: '10000',
    openingDate: '2021-01-01',
  });
  const property = await api('POST', '/real-estate', {
    name: 'Riverside',
    propertyType: 'RESIDENTIAL',
    address: 'Rue du Centre',
    purchasePrice: '200000',
    purchaseDate: '2022-01-01',
    currency,
  });
  await page.goto('/real-estate?highlight=' + property.id);
  const dialog = page.getByRole('dialog', { name: property.name });
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const costs = button('Costs & payments');
  const maintenance = button('Maintenance');
  const improvements = button('Capitalized');
  const add = button('Add cost');
  const save = async (description: string, type: 'MAINTENANCE' | 'CAPITAL_IMPROVEMENT') => {
    await add.tap();
    await dialog.getByLabel('What was this cost for?', { exact: true }).selectOption(type);
    await dialog.getByLabel('Description', { exact: true }).fill(description);
    await dialog.getByLabel('Amount (EUR)', { exact: true }).fill('200');
    await chooseRecord(dialog.getByLabel('Paid from', { exact: true }), account.name);
    await button('Save expense').tap();
    await expect(dialog.getByRole('link', { name: new RegExp(description) })).toBeInViewport();
  };

  await costs.tap();
  await save('Window repair', 'MAINTENANCE');
  await maintenance.tap();
  await add.tap();
  await button('Cancel').tap();
  await expect(maintenance).toHaveAttribute('aria-expanded', 'false');
  await save('Loft insulation', 'CAPITAL_IMPROVEMENT');
  await expect(improvements).toHaveAttribute('aria-expanded', 'true');
  await expect(maintenance).toHaveAttribute('aria-expanded', 'false');
  await save('Lock repair', 'MAINTENANCE');
  await button('Overview').tap();
  await costs.tap();
  await expect(improvements).toHaveAttribute('aria-expanded', 'true');
  await expect(maintenance).toHaveAttribute('aria-expanded', 'true');
  expect((await api('GET', '/transactions/search?realEstateId=' + property.id)).totalElements).toBe(
    3
  );
});
