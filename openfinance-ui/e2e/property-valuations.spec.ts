import { expect, test } from '@playwright/test';
import { createRecordSession } from './helpers/record-session';
import en from '../public/locales/en/realEstate.json' with { type: 'json' };
import fr from '../public/locales/fr/realEstate.json' with { type: 'json' };
import assetsEn from '../public/locales/en/assets.json' with { type: 'json' };
import assetsFr from '../public/locales/fr/assets.json' with { type: 'json' };

for (const language of ['en', 'fr'] as const) {
  test(`property valuations update the linked asset and historical worth (${language})`, async ({
    page,
  }, info) => {
    test.setTimeout(150_000);
    const mobile = language === 'fr';
    const labels = mobile ? fr : en;
    const asset = mobile ? assetsFr : assetsEn;
    const v = asset.valuation;
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const api = await createRecordSession(page, language, 'estate');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const choice = (name: string) => page.getByRole('button', { name, exact: true });
    const tab = labels.propertyDetail.tab.valuations;
    const snap = async (name: string) => {
      const dialog = page.getByRole('dialog').last();
      await page.mouse.move(2, 2);
      await dialog.evaluate(async el => {
        await Promise.all(el.getAnimations().map(anim => anim.finished));
      });
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: info.outputPath(name + '-' + language + '.png') });
    };
    const checkForm = async () => {
      await expect(page.locator('#currentValue, #wizard-value')).toHaveCount(0);
      await expect(page.getByText(v.method, { exact: true })).toHaveCount(0);
    };
    await page.goto('/real-estate?create=1');
    await choice(labels.createChoice.buy).click();
    await expect(page.locator('#wizard-price')).toBeVisible();
    await checkForm();
    await snap('buy');
    await page.goto('/real-estate?create=1');
    await choice(labels.createChoice.owned).click();
    await page.locator('#name').fill('Lyon');
    await page.locator('#address').fill('69003 Lyon, France');
    await page.locator('#purchasePrice').fill('125300');
    await page.locator('#purchaseDate').fill('2021-08-01');
    await checkForm();
    await snap('create');
    const created = page.waitForResponse(
      r => r.request().method() === 'POST' && r.url().endsWith('/api/v1/real-estate')
    );
    await choice(labels.form.createProperty).click();
    const response = await created;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON()).not.toHaveProperty('currentValue');
    const property = await response.json();
    const path = '/real-estate/' + property.id;
    const rows = path + '/valuations';
    const worth = async (date: string) =>
      (await api('GET', `/dashboard/networth-history?startDate=${date}&endDate=${date}`))[0]
        .netWorth;
    const checkValue = async (value: number) => {
      expect((await api('GET', path)).currentValue).toBe(value);
      expect((await api('GET', path + '/equity')).equity).toBe(value);
      expect((await api('GET', path + '/roi')).currentValue).toBe(value);
      expect((await api('GET', '/assets/' + property.assetId)).totalValue).toBe(value);
      expect((await api('GET', '/dashboard')).netWorth.netWorth).toBe(value);
    };
    const layout = async () => {
      const section = page.getByRole('region', { name: tab });
      await expect(section).toBeVisible();
      expect(await section.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await expect(
        page.locator('footer').getByRole('button', { name: asset.detail.actions.edit, exact: true })
      ).toBeInViewport({ ratio: 1 });
    };
    const date = page.getByLabel(v.date, { exact: true });
    const total = page.getByLabel(v.value.replace('{{currency}}', 'EUR'), { exact: true });
    const edited = (day: string) => choice(v.editRow.replace('{{date}}', day));
    const saved = async (day: string) =>
      expect(page.getByText(v.saved.replace('{{date}}', day))).toBeVisible();
    const manual = '2022-10-01',
      automatic = '2023-04-01';
    await choice(tab).click();
    await expect(page.getByText(v.empty)).toBeVisible();
    await checkValue(125300);
    expect(await worth('2022-11-01')).toBe(125300);
    await choice(v.add).click();
    await expect(total).toBeFocused();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await date.fill(manual);
    await total.fill('279400');
    await layout();
    await snap('manual');
    await choice(v.save).click();
    await saved(manual);
    await checkValue(279400);
    expect(await worth('2022-09-30')).toBe(125300);
    expect(await worth('2022-11-01')).toBe(279400);
    await choice(v.add).click();
    await date.fill(automatic);
    await page.getByRole('radio', { name: v.modes.AUTOMATIC, exact: true }).check();
    const formula = page.locator('summary').filter({ hasText: 'Notaires–INSEE' });
    await formula.click();
    await expect(page.getByText(labels.market.explanation)).toBeVisible();
    await expect(total).toHaveCount(0);
    await layout();
    await snap('preview');
    await choice(v.save).click();
    await saved(automatic);
    const indexed = await api('GET', rows);
    expect(indexed.estimate.series).toBe('010567130');
    expect(indexed.estimate.referenceValue).toBe(279400);
    await checkValue(indexed.estimate.value);
    expect(await worth('2023-03-31')).toBe(279400);
    expect(await worth(automatic)).toBe(274000);
    await layout();
    await snap('history');
    await edited(manual).click();
    await total.fill('139700');
    await choice(v.saveChanges).click();
    await saved(manual);
    await checkValue(indexed.estimate.value / 2);
    expect(await worth(automatic)).toBe(137000);
    await choice(v.deleteRow.replace('{{date}}', automatic)).click();
    await choice(v.delete).click();
    await expect(edited(automatic)).toHaveCount(0);
    await checkValue(139700);
    await choice(asset.detail.actions.edit).click();
    await expect(choice(labels.form.updateProperty)).toBeVisible();
    await checkForm();
    await page.locator('#name').fill('Lyon Centre');
    const savedProperty = page.waitForResponse(
      r => r.request().method() === 'PUT' && r.url().endsWith('/api/v1' + path)
    );
    await choice(labels.form.updateProperty).click();
    expect((await savedProperty).request().postDataJSON()).not.toHaveProperty('currentValue');
    await checkValue(139700);
    expect((await api('GET', rows)).entries).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}
