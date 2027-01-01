import { expect, test } from '@playwright/test';
import { toggleRecords } from './helpers/record-picker';
import { createRecordSession } from './helpers/record-session';

for (const language of ['en', 'fr'] as const) {
  test(`Other opens the exact cash flow selection and category groups combine (${language})`, async ({
    page,
  }, testInfo) => {
    const french = language === 'fr';
    await page.setViewportSize({ width: french ? 390 : 1600, height: 960 });
    const api = await createRecordSession(page, language, 'flows');
    const date = '2026-10-17';
    await page.clock.setFixedTime(new Date(`${date}T12:00:00`));
    const account = (name: string) =>
      api('POST', '/accounts', {
        name,
        type: 'CHECKING',
        currency: 'EUR',
        initialBalance: 2000,
        openingDate: '2025-01-01',
      });
    const { id: accountId } = await account('Checking');
    const { id: toAccountId } = await account('Savings');
    const expense = { accountId, type: 'EXPENSE', date, currency: 'EUR' };
    const category = (name: string, parentId?: number) =>
      api('POST', '/categories', { name, parentId });
    const home = await category('Entretien de la maison et du jardin');
    const bike = await category('Vélo');
    const garden = await category('Jardin', home.id);
    const income = [
      { categoryId: home.id, amount: 1500 },
      { categoryId: bike.id, amount: 5 },
    ];
    for (let i = 0; i < 8; i++) {
      const top = i === 0 ? garden : await category(`Group ${i}`);
      income.push({ categoryId: top.id, amount: i === 7 ? 2 : 25 + i });
      await api('POST', '/transactions', { ...expense, categoryId: top.id, amount: 100 + i });
    }
    // Two small categories share one payment with a top-eight category. An uncategorized
    // payment completes Other. Neither the old payment, income nor transfer should appear.
    await api('POST', '/transactions', {
      ...expense,
      amount: 36.5,
      splits: [
        { categoryId: home.id, amount: 8 },
        { categoryId: bike.id, amount: 4 },
        { categoryId: garden.id, amount: 24.5 },
      ],
    });
    await api('POST', '/transactions', { ...expense, amount: 3.75 });
    await api('POST', '/transactions', {
      ...expense,
      categoryId: bike.id,
      date: '2025-01-01',
      amount: 999,
    });
    await api('POST', '/transactions', {
      ...expense,
      type: 'INCOME',
      amount: income.reduce((sum, split) => sum + split.amount, 0),
      splits: income,
    });
    await api('POST', '/transactions/transfer', {
      ...expense,
      type: 'TRANSFER',
      amount: 20,
      toAccountId,
    });
    await page.goto('/dashboard');
    const chart = french
      ? page.getByRole('list', { name: 'Détails des catégories' })
      : page.getByRole('group', { name: 'Cash flow diagram' });
    const other = chart.getByRole('button', {
      name: french ? 'Voir les opérations des autres dépenses' : 'View other expense transactions',
    });
    const amount = french ? '15,75' : '15.75';
    await expect(other).toContainText(amount);
    const response = page.waitForResponse(r => r.url().includes('/transactions/summary?'));
    await other.click();
    const totals = await response;
    expect(await totals.json()).toMatchObject({
      transactionCount: 2,
      incomeAmount: 0,
      expenseAmount: 15.75,
    });
    expect(Object.fromEntries(new URL(totals.url()).searchParams)).toMatchObject({
      categoryIds: `${home.id},${bike.id}`,
      includeUncategorized: 'true',
      type: 'EXPENSE',
      excludeTransfers: 'true',
      dateFrom: '2026-10-01',
      dateTo: date,
    });
    const panel = page.getByRole('region', {
      name: french ? 'Filtrer les résultats' : 'Filter results',
    });
    const summary = page.getByRole('region', {
      name: french ? 'Transactions correspondantes' : 'Matching transactions',
    });
    const picker = panel.getByRole('combobox', {
      name: french ? 'Catégorie' : 'Category',
      exact: true,
    });
    const include = panel.getByRole('checkbox', {
      name: french ? 'Inclure les sous-catégories' : 'Include subcategories',
    });
    await expect(summary).toContainText(amount);
    await expect(picker).toContainText(french ? '3 catégories' : '3 categories');
    await expect(include).not.toBeChecked();
    for (const width of [1600, 1280, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 960 });
      await expect
        .poll(() => panel.evaluate(node => node.scrollWidth - node.clientWidth))
        .toBeLessThanOrEqual(1);
      if (width === 1600) {
        const preset = await panel
          .getByRole('button', { name: french ? "Aujourd'hui" : 'Today' })
          .boundingBox();
        const box = await include.boundingBox();
        const categoryBox = await picker.boundingBox();
        expect(Math.abs(box!.y + box!.height / 2 - preset!.y - preset!.height / 2)).toBeLessThan(2);
        expect(Math.abs(box!.x - categoryBox!.x)).toBeLessThan(2);
      }
      await panel.screenshot({
        path: testInfo.outputPath(`filters-${language}-${width}.png`),
        animations: 'disabled',
      });
    }
    await page.setViewportSize({ width: french ? 390 : 1600, height: 960 });
    await include.check();
    await expect(summary).toContainText(french ? '140,25' : '140.25');
    await picker.click();
    const list = page.getByRole('listbox');
    await expect(list.getByRole('option', { selected: true })).toHaveCount(3);
    await page.screenshot({
      path: testInfo.outputPath(`picker-${language}.png`),
      animations: 'disabled',
    });
    await list.getByRole('option', { name: /Vélo/ }).click();
    await list.getByRole('option', { name: french ? 'Sans catégorie' : 'Uncategorized' }).click();
    await page.keyboard.press('Escape');
    await expect(summary).toContainText(french ? '132,50' : '132.50');
    await expect(picker).toContainText(home.name);
    const shortcutOffset = () =>
      panel
        .getByRole('button', { name: french ? "Aujourd'hui" : 'Today' })
        .evaluate(
          button =>
            button.getBoundingClientRect().top -
            button.closest('section')!.getBoundingClientRect().top
        );
    const withCategory = await shortcutOffset();
    await panel.screenshot({
      path: testInfo.outputPath(`single-${language}.png`),
      animations: 'disabled',
    });
    await picker.click();
    await list
      .getByRole('option', { name: french ? 'Toutes les catégories' : 'All categories' })
      .click();
    await page.keyboard.press('Escape');
    await expect(include).toHaveCount(0);
    await expect(summary).toContainText(french ? '868,25' : '868.25');
    expect(await shortcutOffset()).toBe(withCategory);

    // The other side has its own ranking. Only two lines from one income payment match.
    await page.goBack();
    const week = page.waitForResponse(response => {
      const url = new URL(response.url());
      return (
        url.pathname.endsWith('/cashflow-sankey') &&
        url.searchParams.get('startDate') === '2026-10-11' &&
        url.searchParams.get('endDate') === date
      );
    });
    await page
      .getByRole('group', { name: french ? 'Période' : 'Time period', exact: true })
      .getByRole('button', { name: french ? '7j' : '7D', exact: true })
      .click();
    expect((await week).ok()).toBe(true);
    const otherIncome = chart.getByRole('button', {
      name: french ? 'Voir les opérations des autres revenus' : 'View other income transactions',
    });
    await expect(otherIncome).toContainText(french ? '7,00' : '7.00');
    const incomeResponse = page.waitForResponse(r => r.url().includes('/transactions/summary?'));
    await otherIncome.click();
    const incomeTotals = await incomeResponse;
    expect(await incomeTotals.json()).toMatchObject({
      transactionCount: 1,
      incomeAmount: 7,
      expenseAmount: 0,
    });
    const params = new URL(incomeTotals.url()).searchParams;
    expect(params.get('categoryIds')).toBe(`${bike.id},${income.at(-1)!.categoryId}`);
    expect(params.get('type')).toBe('INCOME');
    expect(params.has('includeUncategorized')).toBe(false);
    expect(params.get('dateFrom')).toBe('2026-10-11');
    expect(params.get('dateTo')).toBe(date);
    await expect(
      panel.getByRole('button', { name: french ? '7 derniers jours' : 'Last 7 days' })
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(picker).toContainText(french ? '2 catégories' : '2 categories');

    await page.goto('/categories');
    const group = page.getByRole('combobox', {
      name: french ? 'Groupe de catégories' : 'Category group',
    });
    await toggleRecords(group, home.name, bike.name);
    await expect(group).toHaveText(french ? '2 groupes' : '2 groups');
    await expect(page.getByText('Group 1', { exact: true })).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath(`groups-${language}.png`),
      animations: 'disabled',
    });
    await toggleRecords(group, french ? 'Tous les groupes' : 'All groups');
    await expect(page.getByText('Group 1', { exact: true })).toBeVisible();
  });
}
