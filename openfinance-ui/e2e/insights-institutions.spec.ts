import { expect, test, type Page } from '@playwright/test';
import { loginAs, registerWithRetry } from './helpers/auth';
import dashboardEn from '../public/locales/en/dashboard.json' with { type: 'json' };
import dashboardFr from '../public/locales/fr/dashboard.json' with { type: 'json' };
import commonEn from '../public/locales/en/common.json' with { type: 'json' };
import commonFr from '../public/locales/fr/common.json' with { type: 'json' };
import transactionsFr from '../public/locales/fr/transactions.json' with { type: 'json' };

async function api<T>(page: Page, path: string, body?: unknown): Promise<T> {
  const result = await page.evaluate(
    async ({ path, body }) => {
      const response = await fetch(`/api/v1${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token')}`,
          'X-Encryption-Session': sessionStorage.getItem('encryption_session') || '',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, body }
  );
  expect(result.status).toBeLessThan(300);
  return result.body as T;
}

test.beforeEach(async ({ page, request }) => {
  const username = `cards_${Date.now()}`;
  const credentials = { username, password: 'Password123!', masterPassword: 'RealMaster123!' };
  const registration = await registerWithRetry(request, {
    ...credentials,
    email: `${username}@example.invalid`,
    skipSeeding: true,
  });
  expect(registration.status()).toBe(201);
  await loginAs(page, credentials);
});

async function useFrench(page: Page) {
  await api(page, '/users/me/onboarding', {
    country: 'FR',
    baseCurrency: 'EUR',
    secondaryCurrency: '',
    language: 'fr',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    amountDisplayMode: 'base',
  });
}

test('opens the payment from an unusual transaction alert and filters split payments in French', async ({
  page,
}, testInfo) => {
  await useFrench(page);
  await page.setViewportSize({ width: 1455, height: 915 });
  const account = await api<{ id: number }>(page, '/accounts', {
    name: 'Compte courant',
    type: 'CHECKING',
    currency: 'EUR',
    initialBalance: 500,
  });
  const expense = {
    accountId: account.id,
    type: 'EXPENSE',
    currency: 'EUR',
    date: new Date().toISOString().slice(0, 10),
  };
  const category = (name: string) => api<{ id: number }>(page, '/categories', { name });
  const software = await category('Logiciels');
  const streaming = await category('Services de streaming');
  const supplies = await category('Articles ménagers');
  await api(page, '/transactions', { ...expense, amount: 5, description: 'Autre dépense' });
  const payment = await api<{ id: number }>(page, '/transactions', {
    ...expense,
    amount: 100,
    description: 'Facture carte',
    categoryId: software.id,
    splits: [
      { amount: 10, categoryId: streaming.id },
      { amount: 90, categoryId: supplies.id },
    ],
  });
  // The detector normally runs on a schedule. All transaction requests use the real API.
  const alert = {
    id: 937,
    type: 'UNUSUAL_TRANSACTION',
    transactionId: payment.id,
    priority: 'HIGH',
    dismissed: false,
    title: 'Transaction inhabituellement élevée détectée',
    description: 'Vérifiez cette transaction si elle vous semble inattendue.',
    createdAt: new Date().toISOString(),
  };
  await page.route('**/api/v1/insights/top/3', route => route.fulfill({ json: [alert] }));
  await page.reload();
  const card = page.locator('.react-grid-item').filter({ hasText: alert.title });
  const link = { name: dashboardFr.transactions.viewTransaction };
  await card.screenshot({ path: testInfo.outputPath('unusual-transaction.png') });
  await card.getByRole('button', { name: alert.title }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(alert.description);
  await expect(dialog.getByRole('link', link)).toHaveAttribute(
    'href',
    `/transactions?recordId=${payment.id}`
  );
  await page.keyboard.press('Escape');
  await card.getByRole('link', link).click();
  await expect(dialog).toContainText('Facture carte');
  await expect(dialog).not.toContainText('Logiciels');
  await dialog.getByRole('button', { name: transactionsFr.detail.tabs.splits }).click();
  await expect(dialog).toContainText('Services de streaming');
  await expect(dialog).toContainText('Articles ménagers');
  await page.keyboard.press('Escape');

  const filters = page.getByRole('region', { name: commonFr.formLayout.filterResults });
  await filters.getByRole('button', { name: commonFr.formLayout.reset }).click();
  await expect(page.getByText('Autre dépense', { exact: true })).toBeVisible();
  await filters.getByText(commonFr.formLayout.moreFilters, { exact: true }).click();
  const keys = transactionsFr.filterKeys;
  const boxes = [keys.bankSynced, keys.bankReviewPending, keys.aiReviewPending, keys.hasSplits].map(
    name => filters.getByRole('checkbox', { name })
  );
  for (const width of [1455, 1280]) {
    await page.setViewportSize({ width, height: 915 });
    const positions = await Promise.all(boxes.map(box => box.boundingBox()));
    for (const box of positions) expect(box!.y).toBeCloseTo(positions[0]!.y, 0);
    await filters.screenshot({ path: testInfo.outputPath(`transaction-filters-${width}.png`) });
  }
  await boxes[3].check();
  await expect(page.getByText('Autre dépense', { exact: true })).toHaveCount(0);
  const row = page.locator(`#transaction-${payment.id}`);
  await row.getByRole('button', { name: commonFr.aria.toggleSplitDetails }).click();
  await expect(row).toContainText('Services de streaming');
  await expect(row).toContainText('Articles ménagers');
  await expect(row).not.toContainText('Logiciels');
  await row.screenshot({ path: testInfo.outputPath('split-payment.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(boxes[3]).toBeChecked();
  for (const box of boxes) {
    const bounds = await box.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  }
  await boxes[2].evaluate(box => box.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.screenshot({ path: testInfo.outputPath('transaction-filters-mobile.png') });
  await boxes[3].uncheck();
  await expect(page.getByText('Autre dépense', { exact: true })).toBeVisible();
});

test('keeps the French empty state and partial refresh inside a resized insights card', async ({
  page,
}, testInfo) => {
  const labels = dashboardFr.insightsCard;
  await useFrench(page);
  await page.route('**/api/v1/insights/generate', route =>
    route.fulfill({ json: [], headers: { 'X-Insights-Unavailable-Sources': 'REGION_COMPARISON' } })
  );
  await page.reload();
  const tile = page.locator('.react-grid-item').filter({
    has: page.getByRole('heading', { name: labels.title, exact: true }),
  });
  const generate = tile.getByRole('button', { name: labels.generate });
  await generate.click();
  const notice = tile.getByRole('status');
  await expect(notice).toHaveText(labels.partialRefresh);
  for (const [viewport, width, height] of [
    [1440, 410, 264],
    [390, 320, 208],
  ]) {
    await page.setViewportSize({ width: viewport, height: 900 });
    await tile.evaluate(
      (el, [w, h]) => {
        el.style.width = w + 'px';
        el.style.height = h + 'px';
      },
      [width, height]
    );
    await expect
      .poll(() =>
        tile.evaluate(el => [el.getBoundingClientRect().width, el.getBoundingClientRect().height])
      )
      .toEqual([width, height]);
    await tile.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    for (const item of [generate, tile.getByText(labels.noInsights), notice]) {
      const box = await item.boundingBox();
      const frame = await tile.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(frame!.x);
      expect(box!.x + box!.width).toBeLessThanOrEqual(frame!.x + frame!.width + 1);
      expect(box!.y).toBeGreaterThanOrEqual(frame!.y);
      expect(box!.y + box!.height).toBeLessThanOrEqual(frame!.y + frame!.height + 1);
    }
    await testInfo.attach(`empty-insights-${width}`, {
      body: await tile.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
});

for (const width of [1280, 390]) {
  test.describe(width < 640 ? 'Touch' : 'Desktop', () => {
    test.use({ hasTouch: width < 640 });

    test(`clear all insights from the card at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const language = width === 390 ? 'fr' : 'en';
      const labels = (language === 'fr' ? dashboardFr : dashboardEn).insightsCard;
      const common = language === 'fr' ? commonFr : commonEn;
      if (language === 'fr') await useFrench(page);
      for (let index = 1; index <= 4; index++) {
        await api(page, '/accounts', {
          name: `Card checking ${index}`,
          type: 'CHECKING',
          currency: 'EUR',
          initialBalance: 25,
        });
      }
      const generated = await api<{ type: string }[]>(page, '/insights/generate', {});
      expect(generated).toHaveLength(4);
      let clearRequests = 0;
      page.on('request', request => {
        if (request.method() === 'POST' && request.url().endsWith('/insights/dismiss-all'))
          clearRequests++;
      });
      await page.reload();
      const title = language === 'fr' ? 'Solde de compte faible' : 'Low Account Balance';
      const rows = page.getByRole('heading', { name: title, exact: true });
      await expect(rows).toHaveCount(3);
      await rows
        .first()
        .evaluate(row => row.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expect(
        page.getByText(language === 'fr' ? '3 sur 4' : '3 of 4', { exact: true })
      ).toBeVisible();
      await rows.first().click();
      const detail = page.getByRole('dialog', { name: title });
      await expect(detail).toContainText(
        language === 'fr' ? 'Le solde de votre compte' : 'account balance is low'
      );
      await page.keyboard.press('Escape');
      await page
        .getByRole('heading', { name: labels.title, exact: true })
        .evaluate(heading => heading.scrollIntoView({ block: 'center' }));
      await page.screenshot({
        path: testInfo.outputPath('insights-card.png'),
        animations: 'disabled',
      });

      await page.getByRole('button', { name: labels.dismiss, exact: true }).first().click();
      await expect(
        page.getByText(language === 'fr' ? '3 au total' : '3 total', { exact: true })
      ).toBeVisible();
      const clear = page.getByRole('button', { name: labels.clearAll, exact: true });
      await clear.click();
      const confirmation = page.getByRole('dialog');
      await expect(confirmation).toContainText(labels.clearDescription);
      await page.screenshot({
        path: testInfo.outputPath('insights-confirmation.png'),
        animations: 'disabled',
      });
      await confirmation.getByRole('button', { name: common.cancel, exact: true }).click();
      expect(clearRequests).toBe(0);
      await clear.click();
      await confirmation.getByRole('button', { name: labels.clearConfirm, exact: true }).click();
      await expect(page.getByText(labels.noInsights, { exact: true })).toBeVisible();
      expect(clearRequests).toBe(1);
      await page.screenshot({
        path: testInfo.outputPath('insights-cleared.png'),
        animations: 'disabled',
      });
    });

    test(`institution settings link and None persist at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const name = 'Card Bank & Trust';
      const institution = await api<{ id: number }>(page, '/institutions', { name, country: 'FR' });
      const account = await api<{ id: number }>(page, '/accounts', {
        name: 'Card checking',
        type: 'CHECKING',
        currency: 'EUR',
        initialBalance: 1000,
        institutionId: institution.id,
      });
      const openAccount = async (): Promise<void> => {
        await page.goto('/accounts');
        await page.getByText('Card checking', { exact: true }).click();
        await expect(
          page.getByRole('dialog', { name: 'Card checking', exact: true })
        ).toBeVisible();
      };
      await openAccount();
      await page.screenshot({
        path: testInfo.outputPath('account-institution.png'),
        animations: 'disabled',
      });
      const links = page.getByRole('link', { name, exact: true });
      await expect(links).toHaveCount(2);
      await links.first().click();
      await expect(page).toHaveURL(/\/institutions\?/);
      await expect(
        page.getByRole('textbox', { name: 'Search institution', exact: true })
      ).toHaveValue(name);
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();

      await openAccount();
      if (width < 640) {
        const details = page.getByRole('dialog', { name: 'Card checking', exact: true });
        await details.getByRole('button', { name: commonEn.aria.closeModal, exact: true }).click();
        await expect(details).not.toBeVisible();
        await page.getByRole('button', { name: 'Actions for Card checking', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Edit account', exact: true }).click();
      } else {
        await page.getByRole('button', { name: 'Edit', exact: true }).click();
      }
      const dialog = page.getByRole('dialog');
      const selector = dialog.getByRole('combobox', { name: 'Institution (Optional)' });
      await selector.click();
      await page.getByRole('option', { name: 'None', exact: true }).click();
      await expect(selector).toContainText('None');
      const saved = page.waitForResponse(
        response =>
          response.url().endsWith(`/accounts/${account.id}`) &&
          response.request().method() === 'PUT'
      );
      await dialog.getByRole('button', { name: 'Update Account', exact: true }).click();
      const response = await saved;
      expect(response.status()).toBe(200);
      expect(response.request().postDataJSON().institutionId).toBeNull();
      const persisted = await api<{ institution: unknown; balance: number }>(
        page,
        `/accounts/${account.id}`
      );
      expect(persisted.institution).toBeNull();
      expect(persisted.balance).toBe(1000);
      await page.reload();
      await page.getByText('Card checking', { exact: true }).click();
      await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
      await page.screenshot({
        path: testInfo.outputPath('account-no-institution.png'),
        animations: 'disabled',
      });
    });
  });
}

test('opening a holdings list keeps currency tooltips closed until the amount is focused or hovered', async ({
  page,
}, testInfo) => {
  await api(page, '/users/me/onboarding', {
    country: 'FR',
    baseCurrency: 'EUR',
    secondaryCurrency: 'XOF',
    language: 'en',
    dateFormat: 'DD/MM/YYYY',
    numberFormat: '1,234.56',
    amountDisplayMode: 'base',
  });
  const bank = await api<{ id: number }>(page, '/institutions', {
    name: 'Focus bank',
    country: 'FR',
  });
  for (const name of ['Checking', 'Savings']) {
    await api(page, '/accounts', {
      name,
      type: 'CHECKING',
      currency: 'EUR',
      initialBalance: 100,
      institutionId: bank.id,
    });
  }
  await page.goto('/dashboard');
  const trigger = page.getByRole('button', { name: /Focus bank.*2 items/ });
  await expect(trigger.locator('[aria-describedby][tabindex="0"]')).toBeVisible();
  await trigger.getByText('Focus bank', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Focus bank' });
  const title = dialog.getByRole('heading', { name: 'Focus bank' });
  const firstRecord = dialog.getByRole('link').first();
  const amount = firstRecord.locator('[aria-describedby][tabindex="0"]');
  const tooltip = page.getByRole('tooltip');
  await expect(title).toBeFocused();
  await expect(tooltip).toHaveCount(0);
  await dialog.screenshot({ path: testInfo.outputPath('holdings-on-open.png') });
  await page.keyboard.press('Tab');
  await expect(firstRecord).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(amount).toBeFocused();
  await expect(tooltip).toContainText('XOF');
  await page.keyboard.press('Tab');
  await expect(tooltip).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title).toBeFocused();
  await expect(tooltip).toHaveCount(0);
  await amount.hover();
  await expect(tooltip).toContainText('XOF');
});

test('dashboard contributing records open filtered details and mixed groups', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const today = new Date().toISOString().slice(0, 10);
  const bank = await api<{ id: number }>(page, '/institutions', {
    name: 'Hello bank',
    country: 'FR',
    logo: '/logos/institutions/hellobank.png',
  });
  for (let index = 1; index <= 4; index++) {
    await api(page, '/accounts', {
      name: `XOF account ${index}`,
      type: 'CHECKING',
      currency: 'XOF',
      initialBalance: 655957,
      openingDate: today,
      institutionId: index <= 3 ? bank.id : null,
    });
  }
  const market = await api<{ id: number }>(page, '/accounts', {
    name: 'Polymarket',
    type: 'SAVINGS',
    openingDate: today,
    isInterestEnabled: true,
    interestPeriod: 'QUARTERLY',
    interestRate: 3,
    currency: 'USD',
    initialBalance: 300,
  });
  const loan = await api<{ id: number }>(page, '/liabilities', {
    name: 'Hello mortgage',
    type: 'LOAN',
    currency: 'USD',
    principal: 5000,
    currentBalance: 4500,
    minimumPayment: 50,
    interestRate: 4,
    startDate: today.slice(0, 4) + '-01-01',
    institutionId: bank.id,
  });
  await api(page, '/real-estate', {
    name: 'XOF property',
    propertyType: 'RESIDENTIAL',
    address: 'Test address',
    purchasePrice: 655957,
    currentValue: 655957,
    purchaseDate: today,
    currency: 'XOF',
  });
  const expense = {
    accountId: market.id,
    type: 'EXPENSE',
    amount: 5,
    currency: 'USD',
    date: today,
  };
  await api(page, '/transactions', { ...expense, description: 'Other expense' });
  const movement = await api<{ id: number }>(page, '/transactions', {
    ...expense,
    description: 'Selected expense',
  });

  const card = (name: string) =>
    page
      .locator('.react-grid-item')
      .filter({ has: page.getByRole('heading', { name, exact: true }) });
  const cash = card(dashboardEn.currencyBreakdown.title);
  const institution = card(dashboardEn.institutionBreakdown.title);
  const allocation = card(dashboardEn.netWorthAllocation.title);
  const interest = card(dashboardEn.estimatedInterest.title);
  const dialog = page.getByRole('dialog');
  const filteredDetail = async (
    endpoint: string,
    id: number,
    name: string,
    click: () => Promise<void>
  ) => {
    const filtered = page.waitForResponse(response => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/v1/' + endpoint && url.searchParams.get('recordId') === String(id)
      );
    });
    await click();
    const response = await filtered;
    expect(response.ok()).toBeTruthy();
    const result = await response.json();
    expect(result.content.map((item: { id: number }) => item.id)).toEqual([id]);
    await expect(dialog).toContainText(name);
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('button', {
        name:
          'Remove filter: Selected ' +
          (endpoint === 'accounts/search'
            ? 'account'
            : endpoint === 'liabilities/paged'
              ? 'liability'
              : 'transaction'),
      })
    ).toBeVisible();
  };
  await page.goto('/dashboard');
  const bankRow = institution.getByRole('button', { name: /Hello bank/ });
  const count = bankRow.getByText('(4 items)', { exact: true });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(count).toBeVisible();
    await bankRow.scrollIntoViewIfNeeded();
    const [logo, name, items] = await Promise.all(
      [bankRow.locator('img'), bankRow.getByText('Hello bank', { exact: true }), count].map(
        element => element.boundingBox()
      )
    );
    expect(items!.x).toBeGreaterThanOrEqual(name!.x + name!.width);
    expect(items!.y + items!.height / 2).toBeCloseTo(logo!.y + logo!.height / 2, 0);
    await bankRow.screenshot({ path: testInfo.outputPath(`institution-row-${width}.png`) });
  }
  await bankRow.click();
  await expect(dialog.getByRole('link')).toHaveCount(4);
  const bankLogos = dialog.locator('a img[src="/logos/institutions/hellobank.png"][alt=""]');
  await expect(bankLogos).toHaveCount(4);
  await expect
    .poll(() =>
      bankLogos.evaluateAll(images =>
        images.every(image => (image as HTMLImageElement).naturalWidth > 0)
      )
    )
    .toBe(true);
  await dialog.screenshot({ path: testInfo.outputPath('institution-contributors.png') });
  await expect(dialog.getByRole('heading', { name: '3 accounts' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '1 liability' })).toBeVisible();
  await filteredDetail('liabilities/paged', loan.id, 'Hello mortgage', () =>
    dialog.getByRole('link', { name: /Hello mortgage/ }).click()
  );

  await page.goto('/dashboard');
  await filteredDetail('accounts/search', market.id, 'Polymarket', () =>
    cash.getByRole('button', { name: /holdings in USD/ }).click()
  );
  await page.goto('/dashboard');
  await cash.getByRole('button', { name: /holdings in XOF/ }).click();
  await expect(dialog.getByRole('link')).toHaveCount(5);
  await expect(bankLogos).toHaveCount(3);
  await expect(dialog.getByRole('link', { name: /XOF account 4/ }).locator('img')).toHaveCount(0);
  await expect(dialog.getByRole('heading', { name: '4 accounts' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '1 asset' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('currency-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog).toBeInViewport();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('currency-mobile.png') });
  await dialog.getByRole('link', { name: /XOF property/ }).click();
  await expect(page).toHaveURL(/\/real-estate/);
  await expect(dialog).toContainText('XOF property');

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/dashboard');
  const cashAllocation = allocation.getByRole('button', { name: /Cash & Savings/i });
  await expect(cashAllocation).toBeVisible({ timeout: 30_000 });
  await cashAllocation.click();
  await expect(dialog.getByRole('link')).toHaveCount(5);
  await expect(bankLogos).toHaveCount(3);
  await page.keyboard.press('Escape');
  await allocation
    .locator('svg text')
    .filter({ hasText: /^Cash & Savings$/ })
    .click();
  await expect(dialog.getByRole('link', { name: /Polymarket/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await filteredDetail('transactions/search', movement.id, 'Selected expense', () =>
    card(dashboardEn.transactions.title).getByText('Selected expense', { exact: true }).click()
  );
  const summary = page.getByRole('region', { name: 'Matching transactions' });
  await expect(summary.locator('dd').first()).toHaveText('1');
  await expect(page.getByText('Other expense', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Remove filter: Selected transaction' }).click();
  await expect(page.getByText('Other expense', { exact: true })).toBeVisible();

  await page.goto('/dashboard');
  await filteredDetail('accounts/search', market.id, 'Polymarket', () =>
    interest.getByRole('button', { name: /Polymarket/ }).click()
  );
  await page.goto('/dashboard');
  await filteredDetail('liabilities/paged', loan.id, 'Hello mortgage', () =>
    interest.getByRole('button', { name: /Hello mortgage/ }).click()
  );
});

test('interest logos and saved card positions survive reversed response order on reload', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const today = new Date().toISOString().slice(0, 10);
  const savingsLogo = '/logos/institutions/societe-generale.png';
  const loanLogo = '/logos/institutions/hellobank.png';
  const savingsBank = await api<{ id: number }>(page, '/institutions', {
    name: 'Savings bank',
    logo: savingsLogo,
  });
  const lender = await api<{ id: number }>(page, '/institutions', {
    name: 'Lender',
    logo: loanLogo,
  });
  await api(page, '/accounts', {
    name: 'Savings reserve',
    type: 'SAVINGS',
    openingDate: today,
    currency: 'EUR',
    initialBalance: 500,
    institutionId: savingsBank.id,
    isInterestEnabled: true,
    interestPeriod: 'ANNUAL',
    interestRate: 3,
  });
  await api(page, '/liabilities', {
    name: 'Home loan',
    type: 'LOAN',
    startDate: today,
    currency: 'EUR',
    principal: 1500,
    currentBalance: 1500,
    minimumPayment: 25,
    interestRate: 4,
    institutionId: lender.id,
  });
  await page.evaluate(keys => {
    localStorage.setItem(
      'open_finance_dashboard_card_visibility',
      JSON.stringify(
        Object.fromEntries(
          keys.map(key => [key, key === 'estimatedInterest' || key === 'borrowingCapacity'])
        )
      )
    );
    localStorage.setItem(
      'open_finance_dashboard_layouts',
      JSON.stringify({
        lg: [
          { i: 'borrowingCapacity', x: 0, y: 0, w: 7, h: 9 },
          { i: 'estimatedInterest', x: 7, y: 0, w: 5, h: 9 },
        ],
      })
    );
  }, Object.keys(dashboardEn.cards));
  await page.goto('/dashboard');
  const tile = (title: string) =>
    page
      .locator('.react-grid-item')
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const interest = tile(dashboardEn.estimatedInterest.title);
  const capacity = tile(dashboardEn.borrowingCapacity.title);
  const geometry = async () =>
    Promise.all(
      [interest, capacity].map(card =>
        card.evaluate(el => {
          const box = el.getBoundingClientRect();
          const grid = el.parentElement!.getBoundingClientRect();
          return [box.x - grid.x, box.y - grid.y, box.width, box.height].map(Math.round);
        })
      )
    );
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 900 });
    let baseline: number[][] | undefined;
    for (const [late, early] of [
      ['borrowing-capacity', 'estimated-interest'],
      ['estimated-interest', 'borrowing-capacity'],
    ]) {
      const match = '**/api/v1/dashboard/' + late + '*';
      let release!: () => void;
      const gate = new Promise<void>(resolve => {
        release = resolve;
      });
      await page.route(match, async route => {
        await gate;
        await route.continue();
      });
      try {
        const first = page.waitForResponse(response =>
          new URL(response.url()).pathname.endsWith('/dashboard/' + early)
        );
        await page.reload({ waitUntil: 'domcontentloaded' });
        await first;
        await expect(
          page.getByRole('heading', { name: dashboardEn.title, exact: true })
        ).toBeVisible();
        await expect(interest).toHaveCount(0);
        await expect(capacity).toHaveCount(0);
      } finally {
        release();
      }
      await expect(capacity).toBeVisible();
      for (const [name, src] of [
        ['Savings reserve', savingsLogo],
        ['Home loan', loanLogo],
      ]) {
        const logo = interest.getByRole('button', { name: new RegExp(name) }).locator('img');
        await expect(logo).toHaveAttribute('src', src);
        await expect
          .poll(() => logo.evaluate(el => (el as HTMLImageElement).naturalWidth))
          .toBeGreaterThan(0);
      }
      const boxes = await geometry();
      if (baseline) expect(boxes).toEqual(baseline);
      else {
        baseline = boxes;
        if (width === 1600) {
          expect(boxes[0][0]).toBeGreaterThan(boxes[1][0]);
          expect(boxes[0][1]).toBe(boxes[1][1]);
          expect(boxes[0][2]).toBeLessThan(boxes[1][2]);
        } else {
          expect(boxes[0][0]).toBe(boxes[1][0]);
          expect(boxes[0][2]).toBe(boxes[1][2]);
        }
        await interest.screenshot({
          path: testInfo.outputPath('interest-' + width + '.png'),
          animations: 'disabled',
        });
      }
      await page.unroute(match);
    }
  }
});
