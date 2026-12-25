import { expect, test } from '@playwright/test';
import { loginWithRetry, registerWithRetry } from './helpers/auth';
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

    const username = `value_${language}_${Date.now()}`;
    const credentials = {
      username,
      password: 'PropertyPassword123!',
      masterPassword: 'PropertyMaster123!',
    };
    const registration = await registerWithRetry(page.request, {
      ...credentials,
      email: `${username}@example.invalid`,
      skipSeeding: true,
    });
    expect(registration.status()).toBe(201);
    const login = await loginWithRetry(page.request, credentials);
    expect(login.ok()).toBe(true);
    const auth = await login.json();
    const headers = {
      Authorization: `Bearer ${auth.token}`,
      'X-Encryption-Session': auth.encryptionKey,
      'X-Device-Timezone': await page.evaluate(
        () => Intl.DateTimeFormat().resolvedOptions().timeZone
      ),
    };
    const api = async (method: string, path: string, data?: unknown) => {
      const response = await page.request.fetch(`/api/v1${path}`, { method, headers, data });
      expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
      return response.status() === 204 ? null : response.json();
    };
    await api('POST', '/users/me/onboarding', {
      country: 'FR',
      baseCurrency: 'EUR',
      language,
      dateFormat: 'YYYY-MM-DD',
      numberFormat: language === 'fr' ? '1 234,56' : '1,234.56',
      amountDisplayMode: 'base',
    });
    await page.addInitScript(
      ({ auth, language }) => {
        localStorage.setItem('auth_token', auth.token);
        localStorage.setItem(
          'auth_user',
          JSON.stringify({
            id: auth.userId,
            username: auth.username,
            baseCurrency: 'EUR',
            onboardingComplete: true,
          })
        );
        localStorage.setItem('openfinance_language', language);
        localStorage.setItem('theme', 'dark');
        sessionStorage.setItem('encryption_key', auth.encryptionKey);
        sessionStorage.setItem('encryption_session', auth.encryptionKey);
      },
      { auth, language }
    );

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
    const car = await api('POST', '/assets', {
      name: 'Alpine',
      type: 'VEHICLE',
      quantity: '1',
      purchasePrice: '15000',
      currentPrice: '12000',
      currency: 'EUR',
      acquisitionType: 'PURCHASE',
      purchaseDate: yearsAgo(5),
      condition: 'GOOD',
    });
    const assetPath = `/assets/${car.id}`;
    expect(car.valuationMode).toBe('MANUAL');
    expect(car.automaticValue ?? null).toBeNull();
    expect(await worth(today)).toBe(12000);
    const open = async () => {
      await page.goto(`/assets?highlight=${car.id}`);
      await expect(page.getByRole('dialog', { name: car.name })).toBeVisible();
    };
    const v = labels.valuation;
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const choose = (name: string) => page.getByRole('radio', { name, exact: true });
    const assertHistoryLayout = async () => {
      const dialog = page.getByRole('dialog', { name: car.name });
      const region = dialog.getByRole('region', { name: labels.detail.tabs.valuations });
      await expect(region).toBeVisible();
      await expect(button(v.editAsset)).toBeInViewport({ ratio: 1 });
      await expect(button(v.deleteAsset)).toBeInViewport({ ratio: 1 });
      await expect(button(labels.detail.tabs.valuations)).toBeInViewport({ ratio: 1 });
      expect(await dialog.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    };
    const snap = async (name: string) => {
      const dialog = page.getByRole('dialog').last();
      await dialog.evaluate(async el => {
        await Promise.all(el.getAnimations().map(anim => anim.finished));
      });
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: info.outputPath(`${name}-${language}.png`) });
    };
    await open();
    await button(labels.detail.tabs.valuations).click();
    await expect(button(v.add)).toBeVisible();
    await expect(page.getByText(v.calculation)).toHaveCount(0);
    await assertHistoryLayout();
    await snap('manual');
    await button(v.add).click();
    await page.getByLabel(v.date, { exact: true }).fill(yearsAgo(1));
    await expect(page.getByText(v.older.replace('{{date}}', today))).toBeVisible();
    await page.getByLabel(v.value.replace('{{currency}}', 'EUR'), { exact: true }).fill('13700');
    await snap('backdated');
    await button(v.save).click();
    await expect(page.getByText(v.saved.replace('{{date}}', yearsAgo(1)))).toBeVisible();
    expect(await worth(yearsAgo(2))).toBe(15000);
    expect(await worth(daysAgo(1))).toBe(13700);
    expect(await worth(today)).toBe(12000);

    const edit = (day: string) => button(v.editRow.replace('{{date}}', day));
    const remove = (day: string) => button(v.deleteRow.replace('{{date}}', day));
    const total = page.getByLabel(v.value.replace('{{currency}}', 'EUR'), { exact: true });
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
    await button(v.editAsset).click();
    await choose(v.modes.AUTOMATIC).check();
    const preview = page.getByText(v.today, { exact: true });
    await expect(preview).toBeVisible();
    await expect(preview.locator('..')).toContainText(/10[,\s]?800[,.]00/);
    await expect(
      page.getByText(v.automaticFromValuation.replace('{{date}}', yearsAgo(2)), { exact: false })
    ).toBeVisible();
    await expect(rates).toHaveCount(0);
    await snap('automatic');
    await button(labels.form.updateAsset).click();
    await expect(button(labels.form.updateAsset)).toBeHidden();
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
    await page.getByLabel(v.value.replace('{{currency}}', 'EUR'), { exact: true }).fill('9500');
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
