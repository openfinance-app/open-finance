import { expect, test } from '@playwright/test';
import { createRecordSession } from './helpers/record-session';
import en from '../public/locales/en/common.json' with { type: 'json' };
import fr from '../public/locales/fr/common.json' with { type: 'json' };

for (const language of ['en', 'fr'] as const) {
  test(`record details keep their actions visible and confirm deletion (${language})`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    const viewport = language === 'fr' ? { width: 320, height: 568 } : { width: 923, height: 798 };
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const labels = language === 'fr' ? fr : en;
    const api = await createRecordSession(page, language, 'details');
    const today = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
    const year = today.slice(0, 4);
    const currency = 'EUR';
    const account = await api('POST', '/accounts', {
      name: 'Daily expenses',
      type: 'CHECKING',
      currency,
      initialBalance: '0',
      openingDate: '2020-01-01',
    });
    const expense = { accountId: account.id, type: 'EXPENSE', amount: '50', currency };
    const transaction = await api('POST', '/transactions', {
      ...expense,
      date: today,
      description: 'Train ticket',
    });
    const category = await api('POST', '/categories', { name: 'Travel' });
    await api('POST', '/recurring-transactions', {
      ...expense,
      categoryId: category.id,
      description: 'Rail pass',
      frequency: 'MONTHLY',
      nextOccurrence: '2099-01-01',
    });
    const budget = await api('POST', '/budgets', {
      categoryId: category.id,
      amount: '300',
      currency,
      period: 'MONTHLY',
      startDate: year + '-01-01',
      endDate: year + '-12-31',
      rollover: true,
      recurring: true,
    });
    const loan = await api('POST', '/liabilities', {
      name: 'Vehicle loan',
      type: 'LOAN',
      principal: '1000',
      currentBalance: '1000',
      currency,
      startDate: '2020-01-01',
    });
    const asset = await api('POST', '/assets', {
      name: 'Tiguan',
      type: 'VEHICLE',
      quantity: '1',
      purchasePrice: '26000',
      currentPrice: '26000',
      currency,
      purchaseDate: '2018-01-20',
    });
    const property = await api('POST', '/real-estate', {
      name: 'Riverside',
      propertyType: 'RESIDENTIAL',
      address: 'Rue du Centre',
      purchasePrice: 123000,
      currentValue: 165000,
      purchaseDate: '2020-04-04',
      currency,
    });
    const deletes: string[] = [];
    page.on('request', request => {
      if (request.method() === 'DELETE') deletes.push(request.url());
    });
    const dialog = page.getByRole('dialog').filter({ has: page.locator('footer') });
    const footer = dialog.locator('footer');
    const button = (name: string) => footer.getByRole('button', { name, exact: true });
    const frame = () =>
      dialog.evaluate(async el => {
        await document.fonts.ready;
        await Promise.all(el.getAnimations().map(animation => animation.finished.catch(() => {})));
        const { x, y, width, height } = el.getBoundingClientRect();
        return {
          x,
          y,
          width,
          height,
          tabs: el.querySelector(':scope > nav')?.getBoundingClientRect().top,
          footer: el.querySelector('footer')!.getBoundingClientRect().top,
        };
      });
    const detailHeight = Math.min(704, viewport.height - 32);

    for (const path of [
      '/assets?highlight=' + asset.id,
      '/accounts?highlight=' + account.id,
      '/budget?open=' + budget.id,
      '/liabilities?highlight=' + loan.id,
      '/real-estate?highlight=' + property.id,
      '/transactions?highlight=' + transaction.id,
      '/recurring-transactions',
    ]) {
      await test.step(path, async () => {
        const open = async () => {
          await page.goto(path);
          if (path === '/recurring-transactions') {
            await page.getByText('Rail pass', { exact: true }).first().click();
          }
          await expect(button(labels.edit)).toBeEnabled();
        };
        await open();
        for (const name of [labels.delete, labels.close, labels.edit]) {
          await expect(button(name)).toBeInViewport({ ratio: 1 });
        }
        await expect
          .poll(() =>
            dialog.evaluate(el => {
              const body = el.querySelector('footer')!.previousElementSibling!;
              return Math.max(
                el.scrollHeight - el.clientHeight,
                el.scrollWidth - el.clientWidth,
                body.scrollWidth - body.clientWidth
              );
            })
          )
          .toBeLessThanOrEqual(1);
        const initial = await frame();
        expect.soft(initial.height).toBe(detailHeight);
        expect.soft(initial.y).toBeGreaterThanOrEqual(16);
        const record = path.split('?')[0].slice(1);
        await page.screenshot({
          path: info.outputPath(record + '-overview.png'),
          animations: 'disabled',
        });
        if (record === 'assets' && language === 'en') {
          const gap = await footer.evaluate(
            el =>
              el.getBoundingClientRect().top -
              el.previousElementSibling!.lastElementChild!.getBoundingClientRect().bottom
          );
          expect.soft(gap).toBeGreaterThanOrEqual(12);
          expect.soft(gap).toBeLessThanOrEqual(24);
        }
        const tabs = dialog.locator(':scope > nav button[aria-pressed]');
        const count = await tabs.count();
        if (record !== 'budget') expect(count).toBeGreaterThanOrEqual(2);
        await footer.evaluate(el => {
          const body = el.previousElementSibling!;
          body.scrollTop = body.scrollHeight;
        });
        expect(await frame()).toEqual(initial);
        for (let index = 1; index <= count; index++) {
          const tab = tabs.nth(index % count);
          await tab.click();
          await expect(tab).toHaveAttribute('aria-pressed', 'true');
          await expect(tab).toBeInViewport({ ratio: 1 });
          expect.soft(await frame()).toEqual(initial);
          if (record === 'real-estate' && language === 'en' && index === count - 1) {
            await page.setViewportSize({ width: 640, height: 1050 });
            expect.soft((await frame()).height).toBeCloseTo(950.4, 1);
            await page.setViewportSize({ width: 390, height: 844 });
            await expect(tab).toBeInViewport({ ratio: 1 });
            await page.setViewportSize(viewport);
          }
        }
        await button(labels.edit).click();
        const editor = page
          .getByRole('dialog')
          .filter({ has: page.locator('form') })
          .last();
        await expect(editor).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(editor).toBeHidden();

        await open();
        await button(labels.delete).click();
        await expect(page.getByText(labels.confirmDialog.undoHint, { exact: true })).toBeVisible();
        const cancel = page.getByRole('button', { name: labels.cancel, exact: true }).last();
        await expect(cancel).toBeVisible();
        await cancel.click();
        await expect(cancel).toBeHidden();
        expect(deletes).toEqual([]);
      });
    }
  });
}
