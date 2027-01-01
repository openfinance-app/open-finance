import { expect, test, type Page } from '@playwright/test';
import Decimal from 'decimal.js';
import { loginAs, refreshStoredUser, registerWithRetry } from './helpers/auth';
import accountEn from '../public/locales/en/accounts.json' with { type: 'json' };
import accountFr from '../public/locales/fr/accounts.json' with { type: 'json' };
import budgetEn from '../public/locales/en/budgets.json' with { type: 'json' };
import budgetFr from '../public/locales/fr/budgets.json' with { type: 'json' };
import dashboardEn from '../public/locales/en/dashboard.json' with { type: 'json' };
import dashboardFr from '../public/locales/fr/dashboard.json' with { type: 'json' };
import commonEn from '../public/locales/en/common.json' with { type: 'json' };
import commonFr from '../public/locales/fr/common.json' with { type: 'json' };

async function api<T>(page: Page, path: string, method = 'GET', body?: unknown): Promise<T> {
  return page.evaluate(
    async ({ path, method, body }) => {
      const response = await fetch(`/api/v1${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token')}`,
          'X-Encryption-Session': sessionStorage.getItem('encryption_session') || '',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}`);
      return response.json();
    },
    { path, method, body }
  );
}

for (const language of ['en', 'fr'] as const) {
  test(`monthly budget history and editable interest value dates (${language})`, async ({
    page,
    request,
  }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1280, height: 1100 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const a = language === 'fr' ? accountFr : accountEn;
    const b = language === 'fr' ? budgetFr : budgetEn;
    const d = language === 'fr' ? dashboardFr : dashboardEn;
    const c = language === 'fr' ? commonFr : commonEn;
    // Anchor every fixture date to the run date: the current month is always
    // the 11th monthly budget period and the current year always the interest
    // projection year, so the expectations below hold on any run date.
    const now = new Date();
    const currentYear = now.getFullYear();
    const isoDate = (date: Date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
        date.getDate()
      ).padStart(2, '0')}`;
    const monthStart = (offset: number) =>
      new Date(now.getFullYear(), now.getMonth() - 10 + offset, 1);
    const monthEnd = (offset: number) =>
      new Date(now.getFullYear(), now.getMonth() - 10 + offset + 1, 0);
    const budgetStartDate = isoDate(monthStart(0));
    const username = `periods_${language}_${Date.now()}`;
    const credentials = { username, password: 'Password123!', masterPassword: 'RealMaster123!' };
    expect(
      (
        await registerWithRetry(request, {
          ...credentials,
          email: `${username}@example.invalid`,
          skipSeeding: true,
        })
      ).status()
    ).toBe(201);
    await loginAs(page, credentials);
    await api(page, '/users/me/onboarding', 'POST', {
      country: 'FR',
      baseCurrency: 'EUR',
      secondaryCurrency: '',
      language,
      dateFormat: 'DD/MM/YYYY',
      numberFormat: '1,234.56',
      amountDisplayMode: 'base',
    });
    await api(page, '/users/me/base-currency', 'PUT', { baseCurrency: 'EUR' });
    await refreshStoredUser(page);
    const category = await api<{ id: number }>(page, '/categories', 'POST', {
      name: 'Alimentation',
    });
    const cash = await api<{ id: number }>(page, '/accounts', 'POST', {
      name: 'Budget cash',
      type: 'CHECKING',
      currency: 'EUR',
      initialBalance: '10000',
      openingDate: budgetStartDate,
    });
    const expiredCategory = await api<{ id: number }>(page, '/categories', 'POST', {
      name: 'Previous allowance',
    });
    await api(page, '/budgets', 'POST', {
      categoryId: expiredCategory.id,
      amount: '300',
      currency: 'EUR',
      period: 'MONTHLY',
      startDate: isoDate(monthStart(-1)),
      endDate: isoDate(monthEnd(-1)),
      rollover: false,
    });
    await page.goto('/budget');
    await expect(page.getByText(b.summary.noActiveBudgets, { exact: true })).toBeVisible();
    await expect(
      page.getByText(b.summary.activeCount.replace('{{active}}', '0').replace('{{total}}', '1'), {
        exact: true,
      })
    ).toBeVisible();
    await expect(
      page.getByRole('button', {
        name: b.card.viewHistory.replace('{{category}}', 'Previous allowance'),
      })
    ).toBeVisible();
    const summaryAllowance = page
      .getByText(b.summary.totalBudgeted, { exact: true })
      .locator('../..');
    await expect(summaryAllowance).toContainText('€0.00');
    await page.screenshot({
      path: testInfo.outputPath(`budget-no-active-${language}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    const amounts = [
      '440.35',
      '380.34',
      '464.76',
      '437.19',
      '569.745026627097949218',
      '594.17',
      '645.98',
      '548.36',
      '761.23',
      '154.44',
    ];
    for (const [month, amount] of amounts.entries()) {
      await api(page, '/transactions', 'POST', {
        accountId: cash.id,
        categoryId: category.id,
        amount,
        currency: 'EUR',
        type: 'EXPENSE',
        date: isoDate(monthStart(month)),
      });
    }
    const budget = await api<{ id: number }>(page, '/budgets', 'POST', {
      categoryId: category.id,
      amount: '300',
      currency: 'EUR',
      period: 'MONTHLY',
      startDate: budgetStartDate,
      endDate: isoDate(monthEnd(11)),
      rollover: true,
      recurring: true,
    });
    const history = await api<{ history: unknown[]; totalBudgeted: number }>(
      page,
      `/budgets/${budget.id}/history`
    );
    expect(history.history).toHaveLength(12);
    expect(history.totalBudgeted).toBe(3600);
    await page.goto('/budget');
    await expect(page.getByText(b.summary.noActiveBudgets, { exact: true })).not.toBeVisible();
    await expect(
      page.getByText(b.summary.activeCount.replace('{{active}}', '1').replace('{{total}}', '2'), {
        exact: true,
      })
    ).toBeVisible();
    // Current period allowance: €300 plus the 10th period's €145.56 rollover.
    await expect(summaryAllowance).toContainText('€445.56');
    await page
      .getByRole('button', { name: b.card.viewHistory.replace('{{category}}', 'Alimentation') })
      .click();
    const breakdown = page.getByRole('button', {
      name: b.detail.periodBreakdown_other.replace('{{count}}', '12'),
    });
    await expect(breakdown).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('table')).not.toBeVisible();
    await expect(page.getByText(b.detail.allowanceExplanation, { exact: true })).not.toBeVisible();
    await page.getByRole('button', { name: b.detail.allowanceExplanation, exact: true }).focus();
    const allowanceTooltip = page
      .getByRole('tooltip')
      .filter({ hasText: b.detail.allowanceExplanation });
    await expect(allowanceTooltip).toBeVisible();
    await expect(breakdown).toHaveAttribute('aria-expanded', 'false');
    await breakdown.focus();
    await expect(allowanceTooltip).not.toBeVisible();
    // Twelve allowance bars plus spending bars for the eleven non-future periods.
    await expect(page.locator('.recharts-bar-rectangle')).toHaveCount(23);
    await expect
      .poll(async () =>
        page
          .locator('.recharts-bar-rectangle')
          .evaluateAll(bars => bars.filter(bar => bar.getBoundingClientRect().height > 60).length)
      )
      .toBe(21);
    let previousHeights = '';
    let stableSamples = 0;
    await expect
      .poll(
        async () => {
          const heights = await page
            .locator('.recharts-bar-rectangle')
            .evaluateAll(bars =>
              JSON.stringify(bars.map(bar => bar.getBoundingClientRect().height))
            );
          stableSamples = heights === previousHeights ? stableSamples + 1 : 0;
          previousHeights = heights;
          return stableSamples;
        },
        { intervals: [100] }
      )
      .toBeGreaterThanOrEqual(3);
    await page.screenshot({
      path: testInfo.outputPath(`budget-collapsed-${language}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await breakdown.click();
    await expect(page.getByRole('table').getByRole('row')).toHaveCount(13);
    await expect(page.getByRole('columnheader', { name: b.card.carryover })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: b.detail.columns.result })).toBeVisible();
    const firstPeriod = page.getByRole('table').getByRole('row').nth(1);
    const firstResult = firstPeriod.getByRole('cell').nth(1);
    await expect(firstPeriod.getByRole('cell')).toHaveCount(5);
    const overBudgetPercent = b.detail.overBudgetPercent.replace('{{percent}}', '46.8');
    await expect(firstResult).toContainText(overBudgetPercent);
    await expect(firstResult).toContainText('€140.35');
    const tenthPeriodResult = page
      .getByRole('table')
      .getByRole('row')
      .nth(10)
      .getByRole('cell')
      .nth(1);
    await expect(tenthPeriodResult).toContainText(b.card.remaining);
    await expect(tenthPeriodResult).toContainText('€145.56');
    await page.locator('.recharts-bar-rectangle').nth(12).hover();
    const spendingTooltip = page.getByRole('tooltip').filter({ hasText: overBudgetPercent });
    await expect(spendingTooltip).toContainText('€140.35');
    await page.screenshot({
      path: testInfo.outputPath(`budget-overage-tooltip-${language}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('heading', { name: b.detail.spendingByPeriod }).hover();
    await page.screenshot({
      path: testInfo.outputPath(`budget-months-${language}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await firstResult.scrollIntoViewIfNeeded();
    const tableViewport = page.getByRole('table').locator('..');
    await tableViewport.evaluate(element => {
      element.scrollLeft = 0;
    });
    const visibleTableBounds = await tableViewport.boundingBox();
    const resultBounds = await firstResult.boundingBox();
    expect(visibleTableBounds).not.toBeNull();
    expect(resultBounds).not.toBeNull();
    expect(resultBounds!.x + resultBounds!.width).toBeLessThanOrEqual(
      visibleTableBounds!.x + visibleTableBounds!.width + 1
    );
    await page.screenshot({
      path: testInfo.outputPath(`budget-periods-mobile-${language}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 1280, height: 1100 });

    // The balance is fully eligible from Jan 1 of the projection year, so the
    // annual projection is balance * sum(rate * segment days) / 365 (ACTUAL_365).
    const projectionBalance = new Decimal('23445.16');
    const rateSchedule = [
      { from: `${currentYear - 1}-08-01`, rate: '0.017' },
      { from: `${currentYear}-02-01`, rate: '0.015' },
      { from: `${currentYear}-08-01`, rate: '0.017' },
    ];
    const daysBetween = (from: string, to: string) =>
      Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
    const annualProjection = (extra?: { from: string; rate: string }) => {
      const schedule = [...rateSchedule, ...(extra ? [extra] : [])].sort((x, y) =>
        x.from.localeCompare(y.from)
      );
      const yearStart = `${currentYear}-01-01`;
      const nextYearStart = `${currentYear + 1}-01-01`;
      const boundaries = [
        yearStart,
        ...schedule.map(s => s.from).filter(f => f > yearStart && f < nextYearStart),
        nextYearStart,
      ];
      let weighted = new Decimal(0);
      for (let i = 0; i < boundaries.length - 1; i++) {
        const rate = schedule.filter(s => s.from <= boundaries[i]).at(-1)!.rate;
        weighted = weighted.plus(
          new Decimal(rate).mul(daysBetween(boundaries[i], boundaries[i + 1]))
        );
      }
      return `€${projectionBalance.mul(weighted).div(365).toFixed(2)}`;
    };
    const expectedProjection = annualProjection();
    const flatCurrentRateProjection = `€${projectionBalance
      .mul('0.017')
      .mul(daysBetween(`${currentYear}-01-01`, `${currentYear + 1}-01-01`))
      .div(365)
      .toFixed(2)}`;

    const savings = await api<{ id: number }>(page, '/accounts', 'POST', {
      name: 'Fortnight savings',
      type: 'SAVINGS',
      currency: 'EUR',
      initialBalance: '0',
      openingDate: `${currentYear - 2}-12-20`,
      isInterestEnabled: true,
      interestPeriod: 'ANNUAL',
    });
    for (const [date, amount] of [
      [`${currentYear - 2}-12-20`, '22950'],
      [`${currentYear - 1}-12-31`, '495.16'],
    ]) {
      await api(page, '/transactions', 'POST', {
        accountId: savings.id,
        amount,
        currency: 'EUR',
        type: 'INCOME',
        date,
      });
    }
    for (const [validFrom, rate] of [
      [`${currentYear - 2}-02-01`, '3'],
      [`${currentYear - 1}-02-01`, '2.4'],
      [`${currentYear - 1}-08-01`, '1.7'],
      [`${currentYear}-02-01`, '1.5'],
      [`${currentYear}-08-01`, '1.7'],
    ]) {
      await api(page, `/accounts/${savings.id}/interest-variations`, 'POST', {
        rate,
        validFrom,
        taxRate: '0',
        creditValueDateMode:
          validFrom === `${currentYear - 1}-08-01` ? 'TRANSACTION_DATE' : 'FORTNIGHT',
        debitValueDateMode: 'FORTNIGHT',
        dayCountBasis: 'ACTUAL_365',
      });
    }
    await page.goto('/accounts');
    const card = page.getByText('Fortnight savings', { exact: true }).locator('../../../../..');
    await expect(card.getByText(a.card.totalEarned, { exact: true })).toBeVisible();
    await expect(card.getByText(expectedProjection, { exact: true })).toBeVisible();
    await page.getByText('Fortnight savings', { exact: true }).click();
    await page.getByRole('button', { name: a.detail.interest, exact: true }).click();
    const interest = page
      .getByRole('heading', { name: a.interest.historyTitle })
      .locator('../../..');
    const rateDate = new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const rateRow = (date: Date) =>
      interest.getByRole('row', { name: c.actionsFor.replace('{{name}}', rateDate.format(date)) });
    await expect(interest.getByRole('combobox')).toHaveCount(0);
    await expect(interest.getByRole('button', { name: /^Actions / })).toHaveCount(5);
    const projection = interest.getByText(a.interest.projectedNet, { exact: true }).locator('..');
    const earned = interest.getByText(a.interest.earnedSoFar, { exact: true }).locator('..');
    const lifetime = interest.getByText(a.interest.totalEarned, { exact: true }).locator('..');
    await expect(projection).toContainText(expectedProjection);
    await expect(interest.getByText(flatCurrentRateProjection, { exact: true })).toHaveCount(0);
    // The previous August row is now visible in the complete rate history.
    await rateRow(new Date(currentYear - 1, 7, 1))
      .getByRole('button')
      .click();
    await page.getByRole('menuitem', { name: a.interest.editRate, exact: true }).click();
    await page
      .getByRole('combobox', { name: a.interest.creditValueDateMode, exact: true })
      .selectOption('FORTNIGHT');
    await page.getByRole('button', { name: a.interest.addDialog.saveRate, exact: true }).click();
    await expect(page.getByRole('dialog', { name: a.interest.editRate, exact: true })).toHaveCount(
      0
    );
    const summary = await api<{
      estimate: number;
      yearToDate: number;
      historicalAccumulated: number;
    }>(page, `/accounts/${savings.id}/interest-estimate`);
    // The API preserves precision; the visible projection is rounded to cents.
    expect(summary.estimate).toBeCloseTo(Number(expectedProjection.slice(1)), 2);
    expect(summary.historicalAccumulated).toBeGreaterThan(summary.yearToDate);
    const money = (value: number) => `€${value.toFixed(2)}`;
    await expect(earned).toContainText(money(summary.yearToDate));
    await expect(lifetime).toContainText(money(summary.historicalAccumulated));
    await testInfo.attach('interest-summary', {
      body: JSON.stringify(summary, null, 2),
      contentType: 'application/json',
    });

    const dashboardCard = page
      .getByRole('heading', { name: d.estimatedInterest.title, exact: true })
      .locator('../../..');
    const annualLabel = d.estimatedInterest.projectedCurrentYear.replace(
      '{{year}}',
      String(currentYear)
    );
    const dashboardRow = dashboardCard.getByRole('button', {
      name: d.estimatedInterest.viewDetails.replace('{{account}}', 'Fortnight savings'),
    });
    const visitDashboard = async (expected: string) => {
      await page.getByRole('button', { name: c.aria.closeModal, exact: true }).click();
      await page.locator('a[href="/dashboard"]').first().click();
      await page
        .getByRole('group', { name: c.periodSelector.label })
        .getByRole('button', { name: c.periodSelector.presets.YTD, exact: true })
        .click();
      await expect(dashboardCard.getByText(`${annualLabel}:`)).toContainText(expected);
      await expect(dashboardRow).toContainText(expected);
      await expect(dashboardRow).toContainText(money(summary.yearToDate));
    };
    const returnToInterest = async () => {
      await dashboardRow.click();
      await page.getByRole('button', { name: a.detail.interest, exact: true }).click();
    };
    // Warm the dashboard cache before mutations; navigating in the app must show updated values.
    await visitDashboard(expectedProjection);
    await dashboardCard.scrollIntoViewIfNeeded();
    await dashboardCard.screenshot({
      path: testInfo.outputPath(`dashboard-interest-${language}.png`),
    });
    await page
      .getByRole('group', { name: c.periodSelector.label })
      .getByRole('button', { name: c.periodSelector.presets.MTD, exact: true })
      .click();
    await expect(dashboardCard.getByText(`${annualLabel}:`)).toContainText(expectedProjection);
    const monthEarned = await api<{ totalEarned: number }>(
      page,
      `/dashboard/estimated-interest?startDate=${isoDate(new Date(currentYear, now.getMonth(), 1))}&endDate=${isoDate(now)}`
    );
    await expect(dashboardRow).toContainText(money(monthEarned.totalEarned));
    await returnToInterest();

    // A future rate affects only the remaining calendar-year projection.
    const tomorrow = new Date(currentYear, now.getMonth(), now.getDate() + 1);
    // Keep the extra rate off scheduled Feb/Aug changeovers, where two
    // variations would otherwise share one validFrom date.
    while ([`${currentYear}-02-01`, `${currentYear}-08-01`].includes(isoDate(tomorrow))) {
      tomorrow.setDate(tomorrow.getDate() + 1);
    }
    const futureDate = `${String(tomorrow.getDate()).padStart(2, '0')}/${String(tomorrow.getMonth() + 1).padStart(2, '0')}/${tomorrow.getFullYear()}`;
    const projectedWithExtraRate = (rate: string) =>
      annualProjection({ from: isoDate(tomorrow), rate });
    // The new rate can precede the scheduled February and August changes.
    const futureRow = rateRow(tomorrow);
    await interest.getByRole('button', { name: a.interest.addRate, exact: true }).click();
    await page.getByLabel(a.interest.addDialog.effectiveDate, { exact: false }).fill(futureDate);
    await page.getByLabel(a.interest.addDialog.interestRate, { exact: false }).fill('2');
    await page.getByRole('button', { name: a.interest.addDialog.saveRate, exact: true }).click();
    await expect(futureRow.getByRole('cell', { name: '2.00%', exact: true })).toBeVisible();
    await expect(projection).toContainText(projectedWithExtraRate('0.02'));
    await visitDashboard(projectedWithExtraRate('0.02'));
    await returnToInterest();
    await expect(earned).toContainText(money(summary.yearToDate));
    await expect(lifetime).toContainText(money(summary.historicalAccumulated));
    await futureRow.getByRole('button').click();
    await page.getByRole('menuitem', { name: a.interest.editRate, exact: true }).click();
    await page.getByLabel(a.interest.addDialog.interestRate, { exact: false }).fill('2.5');
    await page.getByRole('button', { name: a.interest.addDialog.saveRate, exact: true }).click();
    await expect(futureRow.getByRole('cell', { name: '2.50%', exact: true })).toBeVisible();
    await expect(projection).toContainText(projectedWithExtraRate('0.025'));
    await visitDashboard(projectedWithExtraRate('0.025'));
    await returnToInterest();
    await futureRow.getByRole('button').click();
    await page.getByRole('menuitem', { name: a.interest.deleteRate, exact: true }).click();
    await page
      .getByRole('dialog', { name: a.interest.deleteRate })
      .getByRole('button', { name: c.delete, exact: true })
      .click();
    await expect(futureRow).toHaveCount(0);
    await expect(projection).toContainText(expectedProjection);
    await visitDashboard(expectedProjection);
    await returnToInterest();
    await expect(earned).toContainText(money(summary.yearToDate));
    await expect(lifetime).toContainText(money(summary.historicalAccumulated));
    expect((await api<{ ownBalance: number }>(page, `/accounts/${savings.id}`)).ownBalance).toBe(
      23445.16
    );
    expect(await api<unknown[]>(page, `/transactions?accountId=${savings.id}`)).toHaveLength(2);
    await page.getByRole('heading', { name: a.interest.historyTitle }).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath(`interest-summary-${language}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(interest.getByRole('combobox')).toHaveCount(0);
    await expect(projection).toContainText(expectedProjection);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    const addRateBounds = await page
      .getByRole('button', { name: a.interest.addRate, exact: true })
      .boundingBox();
    expect(addRateBounds).not.toBeNull();
    expect(addRateBounds!.x + addRateBounds!.width).toBeLessThanOrEqual(374);
    await page.screenshot({
      path: testInfo.outputPath(`interest-mobile-${language}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await page.goto('/accounts');
    await page.setViewportSize({ width: 1280, height: 1100 });
    await expect(card.getByText(a.card.totalEarned, { exact: true })).toBeVisible();
    await expect(
      card.getByText(money(summary.historicalAccumulated), { exact: true })
    ).toBeVisible();
    await expect(card.getByText(expectedProjection, { exact: true })).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`interest-card-${language}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await page.locator('a[href="/dashboard"]').first().click();
    await page
      .getByRole('group', { name: c.periodSelector.label })
      .getByRole('button', { name: c.periodSelector.presets.YTD, exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dashboardRow).toContainText(expectedProjection);
    await dashboardCard.scrollIntoViewIfNeeded();
    await dashboardCard.screenshot({
      path: testInfo.outputPath(`dashboard-interest-mobile-${language}.png`),
    });
  });
}
