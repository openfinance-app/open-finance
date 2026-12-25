import { expect, test } from '@playwright/test';
import { createRecordSession } from './helpers/record-session';
import en from '../public/locales/en/assets.json' with { type: 'json' };
import fr from '../public/locales/fr/assets.json' with { type: 'json' };

for (const language of ['en', 'fr'] as const) {
  test(`manual and automatic physical valuations preserve historical net worth (${language})`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({
      width: language === 'fr' ? 390 : 1280,
      height: language === 'fr' ? 844 : 900,
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const labels = language === 'fr' ? fr : en;

    const api = await createRecordSession(page, language, 'value');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const today = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
    const daysAgo = (days: number): string =>
      new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10);
    const yearsAgo = (years: number): string => {
      const d = new Date(today);
      const month = d.getUTCMonth();
      d.setUTCFullYear(d.getUTCFullYear() - years);
      if (month !== d.getUTCMonth()) d.setUTCDate(0);
      return d.toISOString().slice(0, 10);
    };
    const worth = async (date: string): Promise<number> => {
      const rows = await api(
        'GET',
        `/dashboard/networth-history?startDate=${date}&endDate=${date}`
      );
      if (date === today) {
        expect((await api('GET', '/dashboard')).netWorth.netWorth).toBe(rows[0].netWorth);
      }
      return rows[0].netWorth;
    };
    const v = labels.valuation;
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const choose = (name: string) => page.getByRole('radio', { name, exact: true });
    const snap = async (name: string) => {
      const dialog = page.getByRole('dialog').last();
      await dialog.evaluate(async el => {
        await Promise.all(el.getAnimations().map(anim => anim.finished));
      });
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: info.outputPath(`${name}-${language}.png`) });
    };
    const noValuationControls = async () => {
      await expect(choose(v.modes.AUTOMATIC)).toHaveCount(0);
      await expect(choose(v.modes.MANUAL)).toHaveCount(0);
      await expect(page.getByText(v.method, { exact: true })).toHaveCount(0);
      await expect(page.locator('#currentPrice')).toHaveCount(0);
    };

    await page.goto('/assets?group=PHYSICAL');
    await button(labels.addAsset).click();
    await button(labels.ownership.intents.PURCHASE).click();
    await page.locator('#name').fill('Alpine');
    await page.locator('#purchasePrice').fill('15000');
    await page.locator('#purchaseDate').fill(yearsAgo(5));
    await noValuationControls();
    await snap('add-asset');
    await page.getByText(labels.form.physicalDetails, { exact: true }).click();
    await page.locator('#asset-condition').selectOption('GOOD');
    const created = page.waitForResponse(
      response =>
        response.request().method() === 'POST' && response.url().endsWith('/api/v1/assets')
    );
    await button(labels.form.createAsset).click();
    const response = await created;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON()).not.toHaveProperty('currentPrice');
    expect(response.request().postDataJSON()).not.toHaveProperty('valuationMode');
    const car = await response.json();
    const assetPath = `/assets/${car.id}`;
    expect(car.totalValue).toBe(15000);
    expect(car.automaticValue ?? null).toBeNull();
    expect(await worth(today)).toBe(15000);
    const open = async () => {
      await page.goto(`/assets?highlight=${car.id}`);
      await expect(page.getByRole('dialog', { name: car.name })).toBeVisible();
    };
    const assertHistoryLayout = async () => {
      const dialog = page.getByRole('dialog', { name: car.name });
      const region = dialog.getByRole('region', { name: labels.detail.tabs.valuations });
      await expect(region).toBeVisible();
      await expect(button(labels.detail.actions.edit)).toBeInViewport({ ratio: 1 });
      await expect(button(labels.detail.actions.delete)).toBeInViewport({ ratio: 1 });
      await expect(button(labels.detail.tabs.valuations)).toBeInViewport({ ratio: 1 });
      expect(await dialog.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    };
    await button(labels.detail.tabs.valuations).click();
    await expect(page.getByText(v.empty)).toBeVisible();
    expect((await api('GET', assetPath + '/valuations')).entries).toEqual([]);
    await button(v.add).click();
    const total = page.getByLabel(v.value.replace('{{currency}}', 'EUR'), { exact: true });
    await expect(choose(v.modes.MANUAL)).toBeChecked();
    await expect(choose(v.modes.AUTOMATIC)).toBeEnabled();
    await total.fill('12000');
    await button(v.save).click();
    await expect(page.getByText(v.saved.replace('{{date}}', today))).toBeVisible();
    expect(await worth(today)).toBe(12000);
    await expect(page.getByText(v.calculation)).toHaveCount(0);
    await assertHistoryLayout();
    await snap('manual');
    await button(v.add).click();
    await expect(total).toBeFocused();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.getByLabel(v.date, { exact: true }).fill(yearsAgo(1));
    await expect(page.getByText(v.older.replace('{{date}}', today))).toBeVisible();
    await total.fill('13700');
    await snap('backdated');
    await button(v.save).click();
    await expect(page.getByText(v.saved.replace('{{date}}', yearsAgo(1)))).toBeVisible();
    expect(await worth(yearsAgo(2))).toBe(15000);
    expect(await worth(daysAgo(1))).toBe(13700);
    expect(await worth(today)).toBe(12000);

    const edit = (day: string) => button(v.editRow.replace('{{date}}', day));
    const remove = (day: string) => button(v.deleteRow.replace('{{date}}', day));
    const rates = page.getByLabel(/Annual rate|Residual value|Taux annuel|Valeur résiduelle/i);
    await assertHistoryLayout();
    await edit(yearsAgo(1)).click();
    await expect(total).toHaveValue(/13[,\s]?700/);
    await page.getByLabel(v.date, { exact: true }).fill(today);
    await button(v.saveChanges).click();
    await expect(page.getByText(v.duplicate)).toBeVisible();
    await page.getByLabel(v.date, { exact: true }).fill(yearsAgo(2));
    await total.fill('13500');
    await assertHistoryLayout();
    await snap('inline-manual');
    await button(v.saveChanges).click();
    await expect(page.getByText(v.saved.replace('{{date}}', yearsAgo(2)))).toBeVisible();
    await expect(edit(yearsAgo(1))).toHaveCount(0);
    expect(await worth(yearsAgo(3))).toBe(15000);
    expect(await worth(yearsAgo(2))).toBe(13500);
    expect(await worth(today)).toBe(12000);
    await button(labels.detail.actions.edit).click();
    await expect(button(labels.form.updateAsset)).toBeVisible();
    await noValuationControls();
    await snap('edit-asset');
    await page.locator('#name').fill('Alpine GT');
    // Another session can save a new appraisal while this editor still shows older details.
    const valuationsPath = assetPath + '/valuations';
    await api('POST', valuationsPath, {
      effectiveDate: today,
      valuationMode: 'MANUAL',
      value: '12100',
    });
    const updatedRows = (await api('GET', valuationsPath)).entries;
    await button(labels.form.updateAsset).click();
    await expect(button(labels.form.updateAsset)).toBeHidden();
    car.name = 'Alpine GT';
    expect((await api('GET', assetPath)).name).toBe(car.name);
    expect((await api('GET', valuationsPath)).entries).toEqual(updatedRows);
    expect(await worth(today)).toBe(12100);
    await open();
    await button(labels.detail.tabs.valuations).click();
    await edit(today).click();
    await expect(total).toBeFocused();
    await expect(total).toHaveValue(/12[,\s]?100/);
    await expect(total).not.toHaveAttribute('aria-description', /.+/);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await choose(v.modes.AUTOMATIC).check();
    const preview = page.getByText(v.today, { exact: true });
    await expect(preview).toBeVisible();
    await expect(preview.locator('..')).toContainText(/10[,\s]?800[,.]00/);
    await expect(
      page.getByText(v.automaticFromValuation.replace('{{date}}', yearsAgo(2)), { exact: false })
    ).toBeVisible();
    await expect(rates).toHaveCount(0);
    await snap('automatic');
    await button(v.saveChanges).click();
    await expect(page.getByText(v.saved.replace('{{date}}', today))).toBeVisible();
    expect((await api('GET', assetPath)).totalValue).toBe(10800);
    expect(await worth(today)).toBe(10800);
    expect(await worth(daysAgo(1))).toBe(13500);

    await open();
    await button(labels.detail.tabs.valuations).click();
    await expect(
      page.getByText(
        v.activeSince.replace('{{method}}', v.automaticLabel).replace('{{date}}', today)
      )
    ).toBeVisible();
    await assertHistoryLayout();
    const historyPanel = page.getByRole('region', { name: labels.detail.tabs.valuations });
    await expect
      .poll(() => historyPanel.evaluate(el => el.scrollHeight - el.clientHeight))
      .toBeLessThanOrEqual(1);
    await snap('history');
    await page.getByText(v.calculation).click();
    await expect(
      page.getByText(v.valuationAt.replace('{{date}}', yearsAgo(2))).locator('..')
    ).toContainText(/13[,\s]?500/);
    await expect(page.getByText(v.decrease, { exact: true }).locator('..')).toContainText(
      /2[,\s]?700/
    );
    await assertHistoryLayout();
    await snap('calculation');
    await page.getByText(v.calculation).click();
    await edit(yearsAgo(2)).click();
    await expect(page.getByText(v.recalculate)).toBeVisible();
    await total.fill('14000');
    await button(v.saveChanges).click();
    await expect(page.getByText(v.saved.replace('{{date}}', yearsAgo(2)))).toBeVisible();
    expect(await worth(today)).toBe(11200);
    await edit(yearsAgo(2)).click();
    await total.fill('13500');
    await button(v.saveChanges).click();
    await expect(edit(yearsAgo(2))).toBeEnabled();
    expect(await worth(today)).toBe(10800);

    await button(v.add).click();
    await expect(page.getByText(v.replaces)).toBeVisible();
    await total.fill('9500');
    await button(v.save).click();
    await expect(page.getByText(v.saved.replace('{{date}}', today))).toBeVisible();
    expect((await api('GET', assetPath)).valuationMode).toBe('MANUAL');
    expect(await worth(today)).toBe(9500);
    expect(await worth(daysAgo(1))).toBe(13500);
    expect((await api('GET', assetPath + '/valuations')).entries).toHaveLength(2);

    // Reconstruct a depreciating period before both manual valuations.
    await button(v.add).click();
    await choose(v.modes.AUTOMATIC).check();
    await page.getByLabel(v.date, { exact: true }).fill(yearsAgo(4));
    await expect(rates).toHaveCount(0);
    await expect(page.getByText(v.older.replace('{{date}}', yearsAgo(2)))).toBeVisible();
    await button(v.save).click();
    await expect(page.getByText(v.saved.replace('{{date}}', yearsAgo(4)))).toBeVisible();
    const before = new Date(Date.parse(yearsAgo(4)) - 86400000).toISOString().slice(0, 10);
    expect(await worth(before)).toBe(15000);
    expect(await worth(yearsAgo(4))).toBe(12500);
    expect(await worth(yearsAgo(3))).toBeCloseTo(10714.285714, 5);
    expect(await worth(yearsAgo(2))).toBe(13500);
    expect(await worth(today)).toBe(9500);
    await open();
    await button(labels.detail.tabs.valuations).click();
    await expect(page.getByText(v.valueChart.replace('{{currency}}', 'EUR'))).toBeVisible();
    await snap('mixed');
    const originalViewport = page.viewportSize()!;
    // A hidden tooltip can keep its old position and widen the pane after a resize.
    await historyPanel.getByRole('figure').hover();
    await button(labels.detail.tabs.valuations).hover();
    await page.setViewportSize({ width: 320, height: 480 });
    // Wait for the resized tab to become scrollable before sending a keyboard command.
    await expect
      .poll(() => historyPanel.evaluate(el => el.scrollHeight > el.clientHeight))
      .toBe(true);
    await expect(edit(yearsAgo(4))).not.toBeInViewport();
    await historyPanel.press('End');
    await expect(edit(yearsAgo(4))).toBeInViewport({ ratio: 1 });
    await assertHistoryLayout();
    await button(labels.detail.tabs.attachments).click();
    await expect(page.getByRole('region', { name: labels.detail.tabs.attachments })).toBeVisible();
    await button(labels.detail.tabs.valuations).click();
    await expect(edit(yearsAgo(4))).toBeInViewport({ ratio: 1 });
    await page.setViewportSize(originalViewport);
    await edit(yearsAgo(4)).click();
    await expect(rates).toHaveCount(0);
    await expect(page.getByLabel(labels.form.condition, { exact: true })).toHaveCount(0);
    await page.getByLabel(v.date, { exact: true }).fill(yearsAgo(3));
    const historicalTotal = page.getByText(v.estimateAt.replace('{{date}}', yearsAgo(3)));
    await expect(historicalTotal.locator('..')).toContainText(/10[,\s]?714[,.]29/);
    await assertHistoryLayout();
    await snap('inline-automatic');
    await button(v.saveChanges).click();
    await expect(page.getByText(v.saved.replace('{{date}}', yearsAgo(3)))).toBeVisible();
    expect(await worth(yearsAgo(4))).toBe(15000);
    expect(await worth(yearsAgo(3))).toBeCloseTo(10714.285714, 5);
    expect(await worth(today)).toBe(9500);
    await remove(today).click();
    await expect(page.getByText(v.confirmDelete.replace('{{date}}', today))).toBeVisible();
    await button(labels.form.cancel).click();
    expect(await worth(today)).toBe(9500);

    // Another session revises the amount after the confirmation opens.
    await remove(today).click();
    await api('POST', assetPath + '/valuations', {
      effectiveDate: today,
      valuationMode: 'MANUAL',
      value: '9750',
    });
    await button(v.delete).click();
    await expect(page.getByText(v.changed.replace('{{date}}', today))).toBeVisible();
    await expect(button(v.delete)).toHaveCount(0);
    expect(await worth(today)).toBe(9750);

    const deleteDay = async (day: string) => {
      await remove(day).click();
      if (day === today) await snap('delete-confirm');
      await button(v.delete).click();
      await expect(page.getByText(v.deleted.replace('{{date}}', day))).toBeVisible();
      await expect(remove(day)).toHaveCount(0);
    };
    await deleteDay(today);
    expect(await worth(today)).toBe(13500);
    await deleteDay(yearsAgo(2));
    const restored = await api('GET', assetPath);
    expect(restored.valuationMode).toBe('AUTOMATIC');
    expect(restored.depreciationRate ?? null).toBeNull();
    expect(restored.residualPercent ?? null).toBeNull();
    expect(restored.condition).toBe('GOOD');
    expect(await worth(today)).toBeCloseTo(7500, 6);
    await deleteDay(yearsAgo(3));
    await expect(page.getByText(v.empty)).toBeVisible();
    expect(await worth(today)).toBe(15000);
    expect((await api('GET', assetPath + '/valuations')).entries).toHaveLength(0);
    await snap('empty');
    expect(errors).toEqual([]);
  });
}

test('a paid purchase opens at full cost with no valuation on the form or review', async ({
  page,
}, info) => {
  const api = await createRecordSession(page, 'en', 'bought');
  const account = await api('POST', '/accounts', {
    name: 'Purchase checking',
    type: 'CHECKING',
    currency: 'EUR',
    initialBalance: '30000',
    openingDate: '2017-01-01',
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('/assets?group=PHYSICAL');
  await button(en.addAsset).click();
  await button(en.ownership.intents.BUY).click();
  await page.locator('#name').fill('Tiguan');
  await page.locator('#purchasePrice').fill('26000');
  await page.locator('#purchaseDate').fill('2018-01-20');
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.locator('#currentPrice')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('purchase.png') });
  await button(en.ownership.reviewPayment).click();
  await page.locator('#wizard-account').click();
  await page.getByRole('option', { name: /Purchase checking/ }).click();
  await expect(page.getByText(en.valuation.method, { exact: true })).toHaveCount(0);
  await expect(page.getByText(en.valuation.today, { exact: true })).toHaveCount(0);
  await expect(button(en.ownership.confirmPurchase)).toBeEnabled();
  await page.screenshot({ path: info.outputPath('review.png') });
  const purchased = page.waitForResponse(
    response =>
      response.request().method() === 'POST' && response.url().endsWith('/api/v1/assets/purchase')
  );
  await button(en.ownership.confirmPurchase).click();
  const response = await purchased;
  expect(response.status()).toBe(201);
  const { asset } = response.request().postDataJSON();
  expect(asset).not.toHaveProperty('currentPrice');
  expect(asset).not.toHaveProperty('valuationMode');
  const { assetId } = await response.json();
  await expect(page.getByRole('dialog', { name: 'Tiguan' })).toBeVisible();
  await button(en.detail.tabs.valuations).click();
  await expect(page.getByText(en.valuation.empty)).toBeVisible();
  expect((await api('GET', '/accounts/' + account.id)).ownBalance).toBe(4000);
  expect((await api('GET', '/assets/' + assetId)).totalValue).toBe(26000);
  expect((await api('GET', '/dashboard')).netWorth.netWorth).toBe(30000);

  // The first valuation can start on the purchase date and run uninterrupted through today.
  await button(en.valuation.add).click();
  await page.getByLabel(en.valuation.date, { exact: true }).fill('2018-01-20');
  await page.getByRole('radio', { name: en.valuation.modes.AUTOMATIC }).check();
  await button(en.valuation.save).click();
  await expect(page.getByText(en.valuation.saved.replace('{{date}}', '2018-01-20'))).toBeVisible();
  const updated = await api('GET', '/assets/' + assetId);
  expect(updated.valuationMode).toBe('AUTOMATIC');
  expect(updated.totalValue).toBeLessThan(26000);
  expect((await api('GET', '/assets/' + assetId + '/valuations')).entries).toHaveLength(1);
  expect((await api('GET', '/accounts/' + account.id)).ownBalance).toBe(4000);
  expect((await api('GET', '/dashboard')).netWorth.netWorth).toBeCloseTo(
    4000 + updated.totalValue,
    2
  );
});
