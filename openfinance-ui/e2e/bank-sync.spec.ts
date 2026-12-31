import { expect, test, type Page, type TestInfo } from '@playwright/test';

function reviewCard(page: Page) {
  return page.locator('.bg-surface.border.border-border').filter({ has: page.getByRole('table') });
}

async function capture(page: Page, info: TestInfo, step: string) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  expect(
    await page
      .getByRole('dialog')
      .evaluateAll(dialogs => dialogs.every(dialog => dialog.scrollWidth <= dialog.clientWidth + 1))
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath(step + '.png'),
    fullPage: true,
    animations: 'disabled',
  });
}

const user = {
  id: 1,
  username: 'reviewer',
  email: 'review@example.invalid',
  baseCurrency: 'EUR',
  onboardingComplete: true,
};
const current = {
  id: 3,
  name: 'Compte courant',
  type: 'CHECKING',
  currency: 'EUR',
  isActive: true,
  balance: 225.75,
  institution: {
    id: 21,
    name: 'BNP Paribas',
    country: 'FR',
    logo: '/logos/institutions/bnp-paribas.png',
  },
  userId: 1,
};
const remote = {
  key: 'remote',
  name: 'Everyday ••0172',
  currency: 'EUR',
  type: 'CHECKING',
  balance: '213.25',
  balanceAt: '2026-04-04T11:03:00Z',
  unavailable: false,
};

async function signedIn(page: Page, width = 1280, theme = 'light', language = 'en') {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(
    ({ user, language, theme }) => {
      if (window.top !== window) return;
      localStorage.setItem('auth_token', 'bank-ui-test');
      localStorage.setItem('auth_user', JSON.stringify(user));
      localStorage.setItem('openfinance_language', language);
      localStorage.setItem('theme', theme);
      sessionStorage.setItem('encryption_enabled', 'false');
    },
    { user, language, theme }
  );
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/api/v1'.length);
    let body: unknown = [];
    if (path === '/config/security') body = { encryptionEnabled: false };
    else if (path === '/users/me') body = user;
    else if (path === '/users/me/base-currency') body = { baseCurrency: 'EUR' };
    else if (path === '/currencies')
      body = [
        { code: 'EUR', name: 'Euro', symbol: '€', type: 'FIAT', isActive: true },
        { code: 'CAD', name: 'Canadian dollar', symbol: '$', type: 'FIAT', isActive: true },
        { code: 'USD', name: 'US dollar', symbol: '$', type: 'FIAT', isActive: true },
      ];
    else if (path === '/users/me/settings')
      body = {
        userId: 1,
        theme,
        language,
        numberFormat: language === 'fr' ? '1 234,56' : '1,234.56',
        dateFormat: 'YYYY-MM-DD',
        amountDisplayMode: 'base',
      };
    else if (path === '/institutions')
      body = [
        current.institution,
        {
          id: 22,
          name: 'Société Générale',
          country: 'FR',
          logo: '/logos/institutions/societe-generale.png',
        },
        {
          id: 23,
          name: 'Crédit Agricole',
          country: 'FR',
          logo: '/logos/institutions/credit-agricole.png',
        },
        { id: 24, name: 'LCL', country: 'FR', logo: '/logos/institutions/lcl.png' },
        { id: 25, name: 'Boursorama', country: 'FR', logo: '/logos/institutions/boursorama.png' },
      ];
    else if (path === '/accounts')
      body = [
        current,
        { ...current, id: 4, name: 'Wrong currency', currency: 'USD' },
        { ...current, id: 5, name: 'Portfolio', type: 'INVESTMENT' },
      ];
    await route.fulfill({ json: body });
  });
}

for (const width of [1440, 390]) {
  test(`confirming the currency of a new bank account at ${width}px`, async ({ page }, info) => {
    const fr = width === 390;
    await signedIn(page, width, fr ? 'dark' : 'light', fr ? 'fr' : 'en');
    let linked = false;
    await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, route => {
      const request = route.request();
      if (request.method() === 'POST') {
        expect(new URL(request.url()).pathname).toBe('/api/v1/bank-connections/77/accounts');
        expect(request.postDataJSON()).toEqual({
          autoAdd: false,
          accounts: [
            {
              key: remote.key,
              name: remote.name,
              confirmedCurrency: 'CAD',
              type: 'CHECKING',
              since: expect.any(String),
            },
          ],
        });
        linked = true;
        return route.fulfill({ status: 204 });
      }
      const bank = {
        id: 77,
        name: 'Test Bank',
        provider: fr ? 'ENABLE_BANKING' : 'SIMPLEFIN',
        paused: false,
        daily: false,
        lastCount: 0,
        accounts: [
          {
            ...remote,
            currency: linked ? 'CAD' : 'XXX',
            currencyConfirmedManually: linked,
            balance: null,
            balanceAt: null,
            accountId: linked ? 15 : null,
          },
        ],
      };
      return route.fulfill({ json: { configured: true, connections: [bank], reviews: [] } });
    });
    await page.goto('/bank-connections');
    await page
      .getByRole('button', { name: fr ? '1 compte à associer' : '1 account available to link' })
      .click();
    const dialog = page.getByRole('dialog');
    const currency = dialog.getByRole('combobox', {
      name: fr ? /Confirmer la devise/ : /Confirm currency/,
    });
    await expect(currency).toContainText(fr ? 'Choisir la devise' : 'Choose currency');
    await expect(dialog).not.toContainText('XXX');
    await expect(dialog.getByRole('combobox', { name: /OpenFinance/ })).toBeDisabled();
    await capture(page, info, 'currency-missing');
    await currency.click();
    await page.keyboard.type('cad');
    await page.getByRole('option', { name: /CAD/ }).click();
    await dialog.getByRole('combobox', { name: /OpenFinance.*CAD/ }).click();
    await expect(page.getByRole('option', { name: /Compte courant/ })).toHaveCount(0);
    await page
      .getByRole('option', { name: fr ? 'Créer un compte' : 'Create a new account' })
      .click();
    const submit = dialog.getByRole('button', {
      name: fr ? /Associer et synchroniser 1 compte/ : /Link and sync 1 account/,
    });
    await expect(submit).toBeEnabled();
    await capture(page, info, 'currency-confirmed');
    await submit.click();
    await expect(dialog).toContainText(
      fr ? 'CAD · Confirmée manuellement' : 'CAD · Confirmed manually'
    );
    expect(linked).toBe(true);
  });

  test(`French Enable Banking reauthorization filters multi-currency accounts at ${width}px`, async ({
    page,
  }, info) => {
    await signedIn(page, width, 'dark', 'fr');
    await page.addInitScript(() => sessionStorage.setItem('bank-consent-connection', '77'));
    let authorized = false;
    await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, route => {
      const request = route.request();
      if (request.method() === 'POST') {
        expect(new URL(request.url()).pathname).toBe('/api/v1/bank-connections/77/continue');
        expect(request.postDataJSON()).toEqual({ code: 'example', state: 'nonce' });
        authorized = true;
        return route.fulfill({ status: 204 });
      }
      const bank = {
        id: 77,
        name: 'Test Bank',
        provider: 'ENABLE_BANKING',
        paused: false,
        daily: false,
        authorizing: !authorized,
        accounts: authorized
          ? [
              remote,
              {
                ...remote,
                name: 'Multi',
                key: 'multi',
                currency: 'XXX',
                balance: null,
                balanceAt: null,
                sync: { time: '2026-04-04T11:03:00Z', count: 0, problem: 'MULTIPLE_CURRENCIES' },
              },
            ]
          : [],
      };
      return route.fulfill({ json: { configured: true, connections: [bank], reviews: [] } });
    });
    await page.goto('/bank-connections?code=example&state=nonce');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toContainText('La banque indique plusieurs devises');
    await expect(dialog).not.toContainText('XXX');
    await expect(dialog.getByRole('combobox')).toHaveCount(1);
    await dialog.getByRole('combobox', { name: /Everyday .* en EUR/ }).click();
    await expect(page.getByRole('option', { name: /Wrong currency/ })).toHaveCount(0);
    await page.getByRole('option', { name: /Compte courant/ }).click();
    await expect(
      dialog.getByRole('button', { name: /Associer et synchroniser 1 compte/ })
    ).toBeEnabled();
    await capture(page, info, 'currency-after-consent');
  });

  test(`bank links connect account details to the correct provider at ${width}px`, async ({
    page,
  }, info) => {
    const fr = width === 390;
    await signedIn(page, width, fr ? 'light' : 'dark', fr ? 'fr' : 'en');
    const name = fr ? 'Épargne voyage' : 'Travel savings';
    const badge = fr ? 'Synchro bancaire' : 'Bank sync';
    const manage = fr ? 'Gérer la connexion' : 'Manage connection';
    const connected = badge + (fr ? ' · Connectée' : ' · Connected');
    let expired = false;
    const account = {
      ...current,
      id: 4,
      name,
      currency: 'USD',
      type: 'SAVINGS',
      balance: 12500,
      baseCurrency: 'EUR',
      balanceInBaseCurrency: 10000,
      exchangeRate: 0.8,
      isConverted: true,
      institution: { id: 26, name: 'Revolut', logo: '/logos/institutions/revolut.png' },
    };
    const checking = { ...current, name: fr ? 'Compte courant' : 'Household checking' };
    const cash = {
      ...current,
      id: 5,
      name: fr ? 'Espèces' : 'Pocket cash',
      type: 'CASH',
      balance: 80,
      institution: undefined,
    };
    const accounts = [checking, account, cash];
    if (fr) {
      await page.route('**/api/v1/users/me/settings', route =>
        route.fulfill({
          json: {
            userId: 1,
            theme: 'light',
            language: 'fr',
            dateFormat: 'DD/MM/YYYY',
            numberFormat: '1 234,56',
            amountDisplayMode: 'both',
          },
        })
      );
    }
    await page.route(/\/api\/v1\/accounts(?:\?|\/|$)/, route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/search'))
        return route.fulfill({
          json: {
            content: accounts,
            number: 0,
            totalPages: 1,
            totalElements: accounts.length,
            size: 20,
          },
        });
      if (path.endsWith('/4')) return route.fulfill({ json: account });
      if (path.endsWith('/4/balance-history')) return route.fulfill({ json: [] });
      return route.fulfill({ json: accounts });
    });
    await page.route('**/api/v1/bank-connections', route =>
      route.fulfill({
        json: {
          configured: true,
          reviews: [],
          unconfirmedByAccount: {},
          connections: [
            { id: 1, provider: 'SOPHTRON', name: 'Credit Union', accounts: [] },
            {
              id: 9,
              provider: 'SIMPLEFIN',
              name: 'Lunch Flow',
              daily: true,
              problem: expired ? 'EXPIRED' : null,
              lastSync: '2026-04-04T11:04:00Z',
              lastCount: 6,
              accounts: [
                {
                  ...remote,
                  accountId: 3,
                  balance: '225.75',
                  sync: { problem: 'RATE_LIMIT', time: '2026-04-04T11:05:00Z', count: 0 },
                  ledgerBalance: '225.75',
                  difference: '0',
                },
                {
                  ...remote,
                  key: 'reserve',
                  accountId: 4,
                  name: 'Reserve ••1290',
                  type: 'SAVINGS',
                  currency: 'USD',
                  balance: '12625',
                  ledgerBalance: '12500',
                  difference: '125',
                },
              ],
            },
          ],
        },
      })
    );
    await page.goto('/accounts');
    const card = page.locator('.selection-item').filter({ hasText: name });
    const cardBadge = card.getByRole('link', { name: badge });
    await expect(cardBadge.locator('svg')).toBeVisible();
    await expect(cardBadge).toHaveText('');
    await expect(cardBadge).toHaveAccessibleName(new RegExp(connected + '.*' + name));
    await expect(page.getByRole('link', { name: badge })).toHaveCount(2);
    await expect(
      page.getByRole('link', { name: fr ? /Action requise/ : /Needs attention/ })
    ).toHaveCount(1);
    await expect(
      page
        .locator('.selection-item')
        .filter({ hasText: cash.name })
        .getByRole('link', { name: badge })
    ).toHaveCount(0);
    await expect(card).toContainText(fr ? '€10 000,00' : '€10,000.00');
    await capture(page, info, 'account-badges');
    await cardBadge.hover();
    await expect(page.getByRole('tooltip')).toHaveText(connected + ' ' + manage);
    await capture(page, info, 'account-tooltip');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await card.getByRole('button', { name, exact: true }).click();
    const detail = page.getByRole('dialog', { name });
    const detailBadge = detail.getByRole('button', { name: connected, exact: true });
    await expect(detailBadge.locator('svg')).toBeVisible();
    await expect(detailBadge).toHaveText('');
    await capture(page, info, 'account-detail');
    await detailBadge.focus();
    await expect(page.getByRole('tooltip')).toHaveText(connected);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await detail.getByRole('link', { name: manage }).click();
    await expect(page).toHaveURL(/bank-connections\?highlight=4$/);
    await expect(page.getByRole('tab', { name: 'SimpleFIN', selected: true })).toBeVisible();
    const row = page.getByRole('group', { name, exact: true });
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
    await expect(row).toContainText(fr ? '€10 100,00' : '€10,100.00');
    await expect(row).toContainText(fr ? '€10 000,00' : '€10,000.00');
    await expect(row).toContainText(fr ? '€100,00' : '€100.00');
    if (fr) await expect(row).toContainText('$12 625,00');
    else await expect(row).not.toContainText('$12,625.00');
    await capture(page, info, 'linked-bank');
    if (width >= 1280) {
      // The Difference header includes help, and a matching balance includes a checkmark.
      for (const accountName of [checking.name, name]) {
        const group = page.getByRole('group', { name: accountName, exact: true });
        const columns = await group.locator('dt').evaluateAll(headings =>
          headings.map(heading => {
            const label = heading.firstElementChild!.getBoundingClientRect();
            const end = heading.lastElementChild!.getBoundingClientRect();
            const amount = heading.nextElementSibling!.firstElementChild!.getBoundingClientRect();
            return { labelTop: label.top, amountTop: amount.top, offset: end.right - amount.right };
          })
        );
        expect(columns).toHaveLength(3);
        for (const column of columns) {
          expect(column.offset).toBeCloseTo(0, 0);
          expect(column.labelTop).toBeCloseTo(columns[0].labelTop, 0);
          expect(column.amountTop).toBeCloseTo(columns[0].amountTop, 0);
        }
      }
    }
    if (!fr) {
      const balance = row.getByText('€10,100.00');
      await balance.hover();
      await expect(page.getByRole('tooltip')).toContainText('$12,625.00');
      await page.getByRole('button', { name: 'Hide amounts' }).click();
      await balance.hover();
      await expect(balance).toHaveAttribute('aria-hidden', 'true');
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await page.getByRole('button', { name: 'Show amounts' }).click();
    }
    await row.getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(/accounts\?highlight=4$/);
    await expect(detail.getByRole('link', { name: manage })).toBeVisible();

    expired = true;
    await page.goto('/accounts');
    await expect(cardBadge).toHaveAccessibleName(
      fr ? /Reconnexion requise/ : /Reconnection required/
    );
    await expect(cardBadge).toHaveAttribute('href', '/bank-connections?highlight=4');
    await cardBadge.focus();
    await expect(page.getByRole('tooltip')).toContainText(manage);
    await capture(page, info, 'account-reconnect');
    if (fr) await cardBadge.click();
    else await cardBadge.press('Enter');
    await expect(page).toHaveURL(/bank-connections\?highlight=4$/);
    await expect(page.getByRole('tab', { name: /SimpleFIN/, selected: true })).toBeVisible();
    await expect(row).toBeFocused();
    await expect(
      page.getByRole('button', { name: fr ? 'Reconnecter' : 'Reconnect' })
    ).toBeVisible();
    await expect(detail).toHaveCount(0);
    await capture(page, info, 'manage-reconnect');
  });
}

test.describe('Bank sync on touch screens', () => {
  test.use({ hasTouch: true });

  test('one tap on the paused account badge opens its connection', async ({ page }, info) => {
    await signedIn(page, 320, 'dark');
    await page.setViewportSize({ width: 320, height: 720 });
    await page.route('**/api/v1/accounts/search**', route =>
      route.fulfill({
        json: { content: [current], number: 0, totalPages: 1, totalElements: 1, size: 20 },
      })
    );
    await page.route('**/api/v1/bank-connections', route =>
      route.fulfill({
        json: {
          configured: true,
          reviews: [],
          connections: [
            {
              id: 1,
              provider: 'ENABLE_BANKING',
              name: 'BNP Paribas',
              paused: true,
              accounts: [{ ...remote, accountId: current.id }],
            },
          ],
        },
      })
    );
    await page.goto('/accounts');
    const badge = page.getByRole('link', { name: /Bank sync · Paused/ });
    await badge.scrollIntoViewIfNeeded();
    await capture(page, info, 'account-paused');
    await badge.tap();
    await expect(page).toHaveURL(/bank-connections\?highlight=3$/);
    await expect(page.getByRole('group', { name: current.name })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await capture(page, info, 'manage-paused');
  });
});

for (const width of [1280, 390]) {
  test(`opening balance stays editable across a saved review at ${width}px`, async ({
    page,
  }, info) => {
    const fr = width === 390;
    await signedIn(page, width, 'dark', fr ? 'fr' : 'en');
    let saved: string | undefined;
    const draft = {
      id: 8,
      accountId: 3,
      name: 'SimpleFIN · 2026-04-04',
      count: 1,
      importing: false,
    };
    const row = {
      lineNumber: 1,
      referenceNumber: 'bank-reference',
      transactionDate: '2026-04-03',
      description: 'Coffee and bread',
      payee: 'Bakery',
      currency: 'EUR',
      amount: '-14.00',
      tags: [],
      splits: [],
      validationErrors: [],
      potentialDuplicate: false,
    };
    await page.route('**/api/v1/bank-connections', route =>
      route.fulfill({
        json: { configured: true, connections: [], reviews: [draft] },
      })
    );
    await page.route('**/api/v1/import/sessions/8**', async route => {
      const request = route.request();
      if (request.url().endsWith('/review') && request.method() === 'GET')
        return route.fulfill({ json: [row] });
      if (request.method() === 'PUT') saved = request.postDataJSON().bankOpeningBalance;
      return route.fulfill({
        json: {
          ...draft,
          fileFormat: 'BANK',
          fileName: draft.name,
          totalTransactions: 1,
          status: 'REVIEWING',
          readyForReview: true,
          metadata: JSON.stringify({
            fileCurrency: 'EUR',
            bankOpeningBalance: saved,
            bankOpening: {
              date: '2026-04-01',
              reported: '113845.51',
              reportedAt: remote.balanceAt,
              net: '-14.00',
              estimate: '113859.51',
              priorCount: 0,
            },
          }),
        },
      });
    });
    await page.goto('/bank-connections?review=8');
    const amount = page.getByLabel(fr ? 'Solde initial (EUR)' : 'Opening balance (EUR)');
    await expect(amount).toHaveValue(fr ? /^113\s859,51$/ : '113,859.51');
    await capture(page, info, 'opening');
    await amount.fill(fr ? '756,23' : '756.23');
    await page
      .getByRole('button', { name: fr ? 'Enregistrer pour plus tard' : 'Save for later' })
      .click();
    await page
      .getByRole('button', {
        name: fr ? 'Vérifier les opérations' : 'Review transactions',
        exact: true,
      })
      .click();
    expect(saved).toBe('756.23');
    await expect(amount).toHaveValue(fr ? '756,23' : '756.23');
    await page
      .getByRole('button', {
        name: fr ? 'Comptabiliser 1 opération' : 'Post 1 transaction',
        exact: true,
      })
      .click();
    await expect(page.getByRole('dialog')).toContainText(fr ? '756,23' : '756.23');
    await capture(page, info, 'confirm-opening');
  });
}

// Only the API transport is simulated. The actual register, review editor, and ledger are rendered.
for (const width of [1440, 1280, 390]) {
  for (const theme of ['dark', 'light']) {
    test(`bank review is editable and approval clears the badge without losing the source at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      const fr = width === 390 || (width === 1440 && theme === 'light');
      const language = fr ? 'fr' : 'en';
      const row = {
        lineNumber: 1,
        referenceNumber: 'bank-reference',
        payee: 'Green Bakery',
        category: 'Bakeries',
        description: 'Coffee and bread',
        memo: '',
        transactionDate: '2026-04-03',
        currency: 'EUR',
        amount: '-12.5',
        tags: [],
        splits: [],
        validationErrors: ['RULE_MATCH: Bakery purchases'],
        potentialDuplicate: false,
      };
      const older = {
        ...row,
        lineNumber: 2,
        referenceNumber: 'duplicate',
        description: 'Earlier purchase',
        payee: 'Corner Deli',
        amount: '-7.80',
        potentialDuplicate: true,
        validationErrors: ['DUPLICATE: Earlier transaction'],
      };
      const review = {
        accountId: 3,
        id: 7,
        count: 2,
        name: 'SimpleFIN · 2026-04-04',
        importing: false,
      };
      let connected = false;
      let mapped = false;
      let status = 'PARSED';
      let saved: [typeof row, typeof older] = [row, older];
      let posted = false;
      let skipDuplicates = false;
      let filtered = false;
      const errors: string[] = [];
      page.on('pageerror', err => errors.push(err.message));
      await signedIn(page, width, theme, language);
      await page.route('**/api/v1/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.slice('/api/v1'.length);
        const method = request.method();
        let body: unknown = [];
        if (path === '/categories') {
          body = [
            { id: 1, name: 'Food' },
            { id: 2, name: 'Bakeries', parentId: 1 },
          ];
        } else if (path === '/bank-connections' && method === 'POST') {
          expect(request.postDataJSON()).toEqual({ provider: 'SIMPLEFIN', secret: 'test-token' });
          connected = true;
          body = { id: 12, redirectUrl: null };
        } else if (path === '/bank-connections/12/accounts') {
          expect(request.postDataJSON().accounts).toEqual([
            { key: 'remote', accountId: 3, since: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
          ]);
          mapped = true;
        } else if (path === '/bank-connections') {
          body = {
            configured: true,
            reviews: mapped && !posted ? [review] : [],
            connections: connected
              ? [
                  {
                    id: 12,
                    name: 'Lunch Flow',
                    provider: 'SIMPLEFIN',
                    daily: false,
                    paused: false,
                    polling: false,
                    authorizing: false,
                    lastCount: mapped ? 2 : 0,
                    lastSync: '2026-04-04T11:04:00Z',
                    accounts: [
                      mapped
                        ? {
                            ...remote,
                            accountId: 3,
                            ledgerBalance: '225.75',
                            difference: '-12.5',
                            earliest: '2026-04-03',
                            since: '2026-04-01',
                          }
                        : remote,
                    ],
                  },
                ]
              : [],
          };
        } else if (path.startsWith('/import/sessions/7')) {
          if (path.endsWith('/review') && method === 'PUT') {
            saved = request.postDataJSON().transactions;
            status = 'REVIEWING';
          }
          if (path.endsWith('/confirm')) {
            skipDuplicates = request.postDataJSON().skipDuplicates;
            posted = true;
            status = 'COMPLETED';
          }
          body =
            path.endsWith('/review') && method === 'GET'
              ? saved
              : {
                  id: 7,
                  userId: 1,
                  fileFormat: 'BANK',
                  fileName: review.name,
                  accountId: 3,
                  status,
                  readyForReview: !posted,
                  terminal: posted,
                  totalTransactions: 2,
                  importedCount: posted ? 1 : 0,
                  skippedCount: posted ? 1 : 0,
                  duplicateCount: 1,
                  errorCount: 0,
                  metadata: '{}',
                };
        } else if (path === '/transactions/search') {
          filtered ||= url.searchParams.get('bankSynced') === 'true';
          body = posted
            ? [
                {
                  ...saved[0],
                  id: 99,
                  accountId: 3,
                  userId: 1,
                  accountName: current.name,
                  type: 'EXPENSE',
                  date: row.transactionDate,
                  amount: 12.5,
                  bankSynced: true,
                  hasSplits: true,
                  categoryName: row.category, // Legacy postings may retain the original category.
                  isReconciled: false,
                  notes: saved[0].memo,
                },
              ]
            : [];
        } else if (path === '/transactions/summary')
          body = {
            transactionCount: 1,
            currency: 'EUR',
            incomeAmount: 0,
            expenseAmount: 12.5,
            netAmount: -12.5,
            transferNetAmount: 0,
          };
        else return route.fallback();
        await route.fulfill({ json: body });
      });

      await page.goto('/bank-connections');
      await page
        .getByRole('combobox', { name: fr ? 'Nom de la banque' : 'Bank name' })
        .fill('BNP Paribas');
      await page.getByRole('option', { name: /^BNP Paribas France/ }).click();
      await expect(page.getByRole('dialog').locator('button img')).toHaveCount(3);
      await capture(page, info, 'choose');
      await page.getByRole('button', { name: /Lunch Flow$/ }).click();
      await page
        .getByLabel(fr ? 'Jeton de configuration SimpleFIN' : 'SimpleFIN setup token')
        .fill('test-token');
      await page.getByRole('button', { name: fr ? 'Connecter' : 'Connect', exact: true }).click();
      const mapping = page.getByRole('combobox', { name: /Everyday/ });
      await expect(mapping).toBeVisible();
      await mapping.click();
      await expect(page.getByRole('option')).toHaveCount(3);
      await expect(
        page.getByRole('option', { name: /Compte courant/ }).locator('img')
      ).toHaveJSProperty('complete', true);
      await capture(page, info, 'account-picker');
      await page.getByRole('option', { name: /Compte courant/ }).click();
      await capture(page, info, 'mapping');
      await page
        .getByRole('button', { name: fr ? /Associer et synchroniser 1/ : /Link and sync 1/ })
        .click();
      await expect(page.getByRole('dialog')).toHaveAccessibleName(
        fr ? 'Résultat de la synchronisation' : 'Sync result'
      );
      const resultRow = page.getByRole('dialog').getByRole('listitem');
      await expect(resultRow.getByRole('button')).toHaveAccessibleName(
        fr ? 'Vérifier 2 opérations' : 'Review 2 transactions'
      );
      await expect(resultRow.getByText('Everyday ••0172 · EUR', { exact: true })).toBeVisible();
      await capture(page, info, 'linked');
      await page.getByRole('button', { name: fr ? 'Terminer' : 'Done' }).click();
      await expect(page.getByText(fr ? 'Écart' : 'Difference', { exact: true })).toBeVisible();
      await capture(page, info, 'connected');
      const open = page.getByRole('button', {
        name: fr ? 'Vérifier les opérations' : 'Review transactions',
        exact: true,
      });
      await open.click();
      const item = reviewCard(page).getByRole('row').filter({ hasText: 'Coffee and bread' });
      await expect(item).toBeVisible();
      await capture(page, info, 'review');
      const matched = item.getByText(fr ? 'Règle appliquée' : 'Matched', { exact: true });
      expect(
        await matched.evaluate(label => {
          const lineHeight = parseFloat(getComputedStyle(label).lineHeight);
          return Math.round(label.getBoundingClientRect().height / lineHeight);
        })
      ).toBe(1);
      const edit = item.getByRole('button', {
        name: fr ? 'Modifier l’opération' : 'Edit transaction',
      });
      const details = item.getByRole('button', {
        name: fr ? 'Étiquettes et ventilation' : 'Tags and splits',
      });
      await expect(edit).toBeVisible();
      await expect(details).toBeVisible();
      await expect(item.getByRole('button', { name: /^Actions / })).toHaveCount(0);
      await edit.press('Enter');
      await expect(item.getByRole('textbox', { name: 'Date', exact: true })).toBeFocused();
      await item.getByLabel('Notes', { exact: true }).fill('Reviewed in OpenFinance');
      await item.getByTitle(fr ? 'Enregistrer' : 'Save', { exact: true }).click();
      await expect(edit).toBeFocused();
      await details.press('Enter');
      const editor = page.getByRole('dialog');
      const tags = editor.getByLabel(fr ? 'Étiquettes de la transaction' : 'Transaction tags');
      await tags.fill('Work trip');
      await tags.press('Enter');
      await editor
        .getByRole('button', { name: fr ? 'Diviser la transaction' : 'Split transaction' })
        .click();
      await editor.getByLabel(fr ? 'Montant de la ventilation 1' : 'Split 1 amount').fill('8.25');
      await editor.getByLabel(fr ? 'Montant de la ventilation 2' : 'Split 2 amount').fill('4.25');
      await editor.getByRole('button', { name: fr ? 'Enregistrer' : 'Save', exact: true }).click();
      await expect(details).toBeFocused();
      await page
        .getByRole('button', { name: fr ? 'Enregistrer pour plus tard' : 'Save for later' })
        .click();
      await open.click();
      await expect(item).toContainText('Reviewed in OpenFinance');
      await expect(item).toContainText('Work trip');
      await expect(item).not.toContainText(row.category);
      const expand = item.getByTitle(fr ? 'Afficher la ventilation' : 'Expand splits');
      await expect(expand).toBeVisible();
      for (const viewport of width === 390 ? [320, 390] : [width]) {
        await page.setViewportSize({ width: viewport, height: 900 });
        const actions = item.locator('.review-actions');
        expect(await actions.evaluate(cell => cell.scrollWidth <= cell.clientWidth + 1)).toBe(true);
        const buttons = await actions.getByRole('button').evaluateAll(nodes =>
          nodes.map(node => {
            const { top, width, height } = node.getBoundingClientRect();
            return { top, width, height };
          })
        );
        expect(buttons).toHaveLength(3);
        for (const button of buttons) {
          expect(button.top).toBeCloseTo(buttons[0].top, 0);
          expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(
            viewport < 768 ? 44 : 32
          );
        }
      }
      await expand.click();
      await expect(page.getByText(fr ? 'Lignes ventilées' : 'Split Lines')).toBeVisible();
      await capture(page, info, 'reopened');
      await page
        .getByRole('button', {
          name: fr ? 'Comptabiliser 1 opération' : 'Post 1 transaction',
          exact: true,
        })
        .click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: fr ? 'Comptabiliser' : 'Post', exact: true })
        .click();
      await page
        .getByRole('button', { name: fr ? 'Voir les transactions' : 'View Transactions' })
        .click();
      await expect(page.locator('#transaction-99')).toBeVisible();
      await expect(page.locator('#transaction-99')).not.toContainText(row.category);
      const badge = { name: fr ? 'Synchro bancaire' : 'Bank sync', exact: true };
      await expect(page.locator('#transaction-99').getByRole('button', badge)).toHaveCount(0);
      await capture(page, info, 'ledger');
      await page.locator('#transaction-99').getByText('Coffee and bread').click();
      const detail = page.getByRole('dialog', { name: 'Coffee and bread' });
      await expect(detail.getByRole('button', badge)).toHaveCount(0);
      await expect(detail).toContainText('Reviewed in OpenFinance');
      await expect(detail).not.toContainText(row.category);
      await capture(page, info, 'detail');
      await page.goto('/transactions?bankSynced=true');
      await expect(page.locator('#transaction-99')).toBeVisible();
      expect(filtered).toBe(true);
      expect(saved[0]).toMatchObject({
        category: 'Food:Bakeries',
        memo: 'Reviewed in OpenFinance',
        tags: ['Work trip'],
        splits: [{ amount: '8.25' }, { amount: '4.25' }],
        referenceNumber: 'bank-reference',
      });
      expect(skipDuplicates).toBe(true);
      expect(errors).toEqual([]);
    });
  }
}

test('unconfigured installations link to setup help without exposing server commands', async ({
  page,
}) => {
  await signedIn(page, 390);
  await page.route('**/api/v1/bank-connections', route =>
    route.fulfill({
      json: {
        configured: false,
        connections: [],
        reviews: [],
      },
    })
  );
  await page.goto('/bank-connections');
  await expect(page.getByText('Bank sync isn’t set up yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Bank sync setup guide' })).toHaveAttribute(
    'href',
    /accounts\.md#before-connecting$/
  );
  await expect(page.getByText(/openssl|BANK_SYNC_KEY|hexadecimal/)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Connect a bank' })).toHaveCount(0);
  await expect(page.locator('input[type=password]')).toHaveCount(0);
});

test('an unbound consent callback is cleared without sending its code', async ({ page }) => {
  await signedIn(page);
  let continued = false;
  await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, route => {
    continued ||= route.request().method() === 'POST';
    return route.fulfill({ json: { configured: true, connections: [], reviews: [] } });
  });
  await page.goto('/bank-connections?code=unused-code&state=unused-state');
  await expect(page.getByText(/authorization didn’t finish/)).toBeVisible();
  expect(page.url()).not.toContain('unused-');
  expect(continued).toBe(false);
});

for (const width of [1440, 390]) {
  test(`new accounts show their own bank and counts on the review buttons at ${width}px`, async ({
    page,
  }, info) => {
    const fr = width === 390;
    await signedIn(page, width, 'dark', fr ? 'fr' : 'en');
    let linked = false;
    const since = fr ? '2025-04-03' : '2025-03-04';
    await page.route('**/api/v1/users/me/settings', route =>
      route.fulfill({
        json: {
          userId: 1,
          theme: 'dark',
          language: fr ? 'fr' : 'en',
          dateFormat: fr ? 'DD/MM/YYYY' : 'MM/DD/YYYY',
          numberFormat: fr ? '1 234,56' : '1,234.56',
          useDeviceTimezone: false,
          timezone: 'America/New_York',
        },
      })
    );
    const selected: unknown[] = [];
    const sources = [
      {
        name: fr ? 'Compte à terme' : 'Term deposit',
        type: 'SAVINGS',
        targetType: 'LOCKED_SAVINGS',
        count: 28,
        bank: current.institution,
        balance: '3285.51',
      },
      {
        name: fr ? 'Compte courant' : 'Checking',
        type: 'CHECKING',
        targetType: 'CHECKING',
        count: 86,
        bank: {
          id: 22,
          name: 'Société Générale',
          country: 'FR',
          logo: '/logos/institutions/societe-generale.png',
        },
        balance: '1935.59',
      },
      {
        name: fr ? 'Réserve' : 'Reserve',
        type: 'SAVINGS',
        targetType: 'OTHER',
        count: 0,
        bank: current.institution,
        balance: '0',
      },
    ];
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, route =>
      route.fulfill({
        json: linked
          ? sources.map((row, i) => ({
              ...current,
              id: i + 10,
              name: row.name,
              type: row.targetType,
              institution: row.bank,
              balance: 0,
            }))
          : [],
      })
    );
    await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, route => {
      if (route.request().method() === 'POST') {
        selected.push(...route.request().postDataJSON().accounts);
        linked = true;
        return route.fulfill({ status: 204 });
      }
      const accounts = sources.map((row, i) => ({
        ...remote,
        key: 'source-' + i,
        name: row.name,
        type: row.type,
        balance: row.balance,
        accountId: linked ? i + 10 : null,
        since: linked ? since : null,
        earliest: linked && row.count ? '2025-04-15' : null,
        balanceAt: '2026-04-06T01:03:00Z',
        institution: linked ? null : { ...row.bank, ambiguous: false },
        ledgerBalance: linked ? '0' : null,
        difference: linked ? row.balance : null,
      }));
      return route.fulfill({
        json: {
          configured: true,
          connections: [
            {
              id: 7,
              name: 'SimpleFIN Bridge',
              provider: 'SIMPLEFIN',
              paused: false,
              daily: false,
              lastCount: linked ? 114 : 0,
              lastSync: linked ? '2026-04-06T01:04:00Z' : null,
              autoAdd: false,
              accounts,
            },
          ],
          reviews: linked
            ? sources.slice(0, 2).map((row, i) => ({
                id: i + 15,
                accountId: i + 10,
                name: 'SimpleFIN · 2026-04-05',
                count: row.count,
                importing: false,
              }))
            : [],
        },
      });
    });

    await page.goto('/bank-connections');
    const synced = page.getByRole('link', {
      name: fr ? 'Voir les opérations synchronisées' : 'View synced transactions',
    });
    await expect(synced).toHaveAttribute('href', '/transactions?bankSynced=true');
    await expect(synced).toBeInViewport();
    if (!fr) {
      await expect(page.getByRole('link', { name: 'Bank sync' })).toHaveAttribute(
        'aria-current',
        'page'
      );
    }
    await page
      .getByRole('button', { name: fr ? /3 comptes à associer/ : /3 accounts available/ })
      .click();
    const accountTypes = page.getByRole('combobox', {
      name: fr ? 'Type de compte' : 'Account type',
      exact: true,
    });
    for (const [i, source] of sources.entries()) {
      await page.getByRole('combobox', { name: new RegExp('OpenFinance.*' + source.name) }).click();
      await page
        .getByRole('option', { name: fr ? /Créer un.*compte/ : 'Create a new account' })
        .click();
      const accountType = accountTypes.nth(i);
      await expect(accountType).toHaveValue(source.type);
      await expect(accountType.getByRole('option')).toHaveText(
        fr
          ? ['Courant', 'Épargne', 'Capital bloqué', 'Autre']
          : ['Checking', 'Savings', 'Locked Capital', 'Other']
      );
      if (source.targetType !== source.type) await accountType.selectOption(source.targetType);
      const institution = page.getByRole('combobox', {
        name: (fr ? 'Établissement pour ' : 'Institution for ') + source.name,
      });
      await expect(institution).toContainText(source.bank.name);
      if (source === sources[0]) {
        await institution.click();
        await expect(page.getByRole('option', { name: /Société Générale/ })).toBeVisible();
        await capture(page, info, 'institutions');
        await page.keyboard.press('Escape');
      }
    }
    const importFrom = page.getByLabel(fr ? 'Importer à partir du' : 'Import from');
    await expect(importFrom).toHaveAttribute('placeholder', fr ? 'DD/MM/YYYY' : 'MM/DD/YYYY');
    await importFrom.fill('03/04/2025');
    await importFrom.blur();
    await capture(page, info, 'create-accounts');
    await page
      .getByRole('button', { name: fr ? /Associer et synchroniser 3/ : /Link and sync 3/ })
      .click();
    const result = page.getByRole('dialog', {
      name: fr ? 'Résultat de la synchronisation' : 'Sync result',
    });
    await expect(result.getByRole('status')).toContainText('114');
    expect(selected).toEqual(
      sources.map((source, i) => ({
        key: 'source-' + i,
        name: source.name,
        type: source.targetType,
        institutionId: source.bank.id,
        since,
      }))
    );
    const rows = result.getByRole('listitem');
    await expect(rows).toHaveCount(3);
    for (const [i, source] of sources.entries()) {
      await expect(rows.nth(i)).toContainText(source.name);
      await expect(rows.nth(i).locator('img')).toHaveAttribute('src', source.bank.logo);
      await expect(rows.nth(i).getByText('EUR', { exact: true })).toBeVisible();
      const review = rows.nth(i).getByRole('button');
      if (source.count) {
        await expect(review).toHaveAccessibleName(
          fr ? `Vérifier ${source.count} opérations` : `Review ${source.count} transactions`
        );
      } else {
        await expect(review).toHaveCount(0);
      }
    }
    await capture(page, info, 'sync-result');
    await result.getByRole('button', { name: fr ? 'Terminer' : 'Done' }).click();
    await expect(synced).toBeVisible();
    await expect(
      page.getByText(fr ? 'SimpleFIN · 05/04/2026' : 'SimpleFIN · 04/05/2026')
    ).toHaveCount(2);
    await expect(page.getByText(/03\/04\/2025/)).toHaveCount(3);
    await expect(page.getByText(fr ? /15\/04\/2025/ : /04\/15\/2025/)).toHaveCount(2);
    await expect(page.getByText(fr ? /05\/04\/2026 21:03/ : /04\/05\/2026 09:03 PM/)).toHaveCount(
      3
    );
    await expect(page.getByText(fr ? /05\/04\/2026 21:04/ : /04\/05\/2026 09:04 PM/)).toBeVisible();
    await capture(page, info, 'bank-sync');
    await synced.click();
    await expect(page).toHaveURL(/\/transactions\?bankSynced=true/);
  });
}

test('new savings accounts only include the selected source and daily sync requires opt-in', async ({
  page,
}) => {
  await signedIn(page);
  const selected: unknown[] = [];
  let linked = false;
  let daily = false;
  let paused = false;
  await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, route => {
    const request = route.request();
    if (request.method() === 'POST') {
      selected.push(request.postDataJSON());
      linked = true;
      return route.fulfill({ status: 204 });
    }
    if (request.method() === 'PATCH') {
      daily = request.postDataJSON().daily;
      paused = request.postDataJSON().paused;
      return route.fulfill({ status: 204 });
    }
    const bank = {
      id: 77,
      name: 'BankSync',
      provider: 'SIMPLEFIN',
      paused,
      daily,
      accounts: [
        remote,
        {
          ...remote,
          key: 'savings',
          name: 'Reserve',
          type: 'SAVINGS',
          accountId: linked ? 6 : null,
        },
      ],
    };
    return route.fulfill({ json: { configured: true, connections: [bank], reviews: [] } });
  });
  await page.goto('/bank-connections');
  const header = page.getByRole('region', { name: 'BankSync', exact: true }).locator('header');
  const automatic = header.getByRole('switch', { name: 'Check once a day' });
  await expect(automatic).toHaveCount(0);
  await page.getByRole('button', { name: /2 accounts available/ }).click();
  await page.getByRole('combobox', { name: /Reserve/ }).click();
  await page.getByRole('option', { name: 'Create a new account' }).click();
  await page.getByLabel('New account name').fill('    ');
  await page.getByRole('button', { name: /Link and sync 1/ }).click();
  await expect(page.getByText('Name is required')).toBeVisible();
  expect(selected).toHaveLength(0);
  await page.getByLabel('New account name').fill('Emergency savings');
  await page.getByRole('button', { name: /Link and sync 1/ }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(automatic).toBeEnabled();
  expect(selected).toEqual([
    {
      autoAdd: false,
      accounts: [
        {
          key: 'savings',
          name: 'Emergency savings',
          type: 'SAVINGS',
          since: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        },
      ],
    },
  ]);
  await expect(automatic).not.toBeChecked();
  await expect(header.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
  const posting = header.getByRole('switch', { name: 'Automatically add to ledger' });
  await expect(posting).not.toBeChecked();
  await expect(automatic).toHaveAccessibleDescription(/Use Sync now/);
  await automatic.click();
  await expect(automatic).toBeChecked();
  await expect(automatic).toHaveAccessibleDescription(/After a restart/);
  await header.getByRole('button', { name: /Review new transactions before/ }).focus();
  await expect(page.getByRole('tooltip')).toContainText('Review new transactions before');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(posting).not.toBeChecked();
  await header.getByRole('button', { name: 'Pause', exact: true }).click();
  const resume = header.getByRole('button', { name: 'Resume' });
  await expect(resume).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sync now' })).toHaveCount(0);
  await resume.click();
  await expect(header.getByRole('button', { name: 'Sync now' })).toBeVisible();
  await expect(automatic).toBeChecked();
});

test('Sophtron reconnect replaces credentials on the existing connection', async ({
  page,
}, info) => {
  await signedIn(page, 1440, 'dark');
  const bank = { id: 33, name: 'Demo Bank', provider: 'SOPHTRON', accounts: [remote] };
  const credentials = {
    provider: bank.provider,
    clientId: 'demo-user',
    secret: 'test-key',
    search: 'Demo',
  };
  let reconnect: unknown;
  await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, route => {
    const request = route.request();
    if (request.url().endsWith('/institutions')) {
      expect(request.postDataJSON()).toEqual(credentials);
      return route.fulfill({ json: [{ id: 'choice', name: bank.name }] });
    }
    if (request.url().endsWith('/33/reconnect')) {
      reconnect = request.postDataJSON();
      return route.fulfill({ json: { id: bank.id } });
    }
    return route.fulfill({ json: { configured: true, connections: [bank], reviews: [] } });
  });
  await page.goto('/bank-connections');
  const submit = page.getByRole('button', { name: 'Reconnect' });
  await submit.click();
  const replace = page.getByRole('checkbox', { name: 'Replace provider credentials' });
  await replace.click();
  await expect(replace).toBeChecked();
  await replace.press('Space');
  await expect(replace).not.toBeChecked();
  await replace.press('Space');
  await expect(replace).toBeChecked();
  await page.getByLabel('Sophtron user ID').fill(credentials.clientId);
  await page.getByLabel('Sophtron access key').fill(credentials.secret);
  await page.getByLabel('Bank name').fill(credentials.search);
  await page.getByRole('button', { name: 'Find banks' }).click();
  await page.getByRole('combobox', { name: 'Bank', exact: true }).click();
  await page.getByRole('option', { name: 'Demo Bank' }).click();
  await capture(page, info, 'replace-credentials');
  await page.getByLabel('Bank username').fill('login-only');
  await page.getByLabel('Bank password').fill('test-password');
  await submit.click();
  await expect(page.getByRole('combobox', { name: /Everyday/ })).toBeVisible();
  expect(reconnect).toMatchObject({
    ...credentials,
    institutionId: 'choice',
    username: 'login-only',
    password: 'test-password',
  });
});

test('Enable Banking uses the saved country with a localized picker on mobile', async ({
  page,
}, info) => {
  await signedIn(page, 390, 'dark', 'fr');
  await page.route('**/api/v1/users/me/settings', route =>
    route.fulfill({ json: { userId: 1, language: 'fr', theme: 'dark', country: 'DE' } })
  );
  await page.route('**/api/v1/bank-connections', route =>
    route.fulfill({ json: { configured: true, connections: [], reviews: [] } })
  );
  await page.goto('/bank-connections');
  await page.getByRole('button', { name: 'Connexion manuelle' }).click();
  await page.getByRole('button', { name: /Enable Banking/ }).click();
  const country = page.getByRole('combobox', { name: 'Pays de la banque' });
  await expect(country).toContainText('Allemagne');
  await country.click();
  const filter = page.getByRole('combobox', { name: /Rechercher un pays/ });
  await expect(page.getByRole('listbox')).toBeInViewport({ ratio: 1 });
  await capture(page, info, 'country-list');
  await expect(filter).toBeFocused();
  await page.keyboard.type('Sweden');
  await expect(page.getByRole('option', { name: 'Suède' })).toBeVisible();
  await filter.fill('SE');
  await expect(page.getByRole('option', { name: 'Suède' })).toBeVisible();
  await filter.fill('suede');
  await expect(page.getByRole('option', { name: 'Suède' })).toBeVisible();
  await capture(page, info, 'country-search');
  await filter.press('ArrowDown');
  await filter.press('Enter');
  await expect(country).toContainText('Suède');
  await capture(page, info, 'bank-country');

  const chooseKey = page.getByRole('button', { name: 'Choisir un fichier PEM' });
  const loadFile = async (contents: string) => {
    const opened = page.waitForEvent('filechooser');
    await chooseKey.click();
    const chooser = await opened;
    await chooser.setFiles({
      name: 'test.pem',
      mimeType: 'text/plain',
      buffer: Buffer.from(contents),
    });
  };
  await loadFile('invalid');
  await expect(page.getByText('Choisissez un fichier de clé privée PEM valide.')).toBeVisible();
  const sample = '-----BEGIN PRIVATE KEY-----\ntest\n-----END PRIVATE KEY-----';
  await loadFile(sample);
  await expect(page.getByRole('textbox', { name: 'Clé privée' })).toHaveValue(sample);
  await expect(page.getByText('Choisissez un fichier de clé privée PEM valide.')).toBeHidden();
});

for (const provider of ['ENABLE_BANKING', 'SOPHTRON'] as const) {
  test(provider + ' uses the selected bank and finishes verification', async ({ page }, info) => {
    const enable = provider === 'ENABLE_BANKING';
    const bankName = enable ? 'Société Générale' : 'Chase';
    const credentials = enable
      ? { clientId: 'demo-application', secret: 'test-private-key', country: 'FR' }
      : { clientId: 'demo-user', secret: 'test-access-key', search: 'Chase Bank' };
    const answers: unknown[] = [];
    const requests: unknown[] = [];
    let connected = false;
    await signedIn(page, enable ? 1200 : 390);
    if (enable) {
      await page.route('**/api/v1/users/me/settings', route =>
        route.fulfill({
          json: { userId: 1, language: 'en', country: 'BE', dateFormat: 'DD/MM/YYYY' },
        })
      );
    }
    await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST') {
        const body = request.postDataJSON();
        if (path.endsWith('/institutions')) {
          requests.push(body);
          return route.fulfill({
            json: [
              { id: 'other', name: enable ? 'BNP Paribas' : 'JPMorgan Chase' },
              { id: 'choice', name: bankName },
              {
                id: 'unknown',
                name: enable ? 'Mutuelle du Centre' : 'Chase Community Credit Union',
              },
            ],
          });
        }
        if (path.endsWith('/continue')) {
          answers.push(body);
          return route.fulfill({ status: 204 });
        }
        requests.push(body);
        connected = true;
        return route.fulfill({
          json: { id: 33, redirectUrl: enable ? 'https://auth.enablebanking.com/mock' : null },
        });
      }
      const complete = answers.length === (enable ? 1 : 2);
      const challenge =
        enable || complete
          ? null
          : answers.length === 0
            ? { kind: 'METHOD', prompts: ['SMS', 'App'] }
            : { kind: 'CODE', prompts: [] };
      const bank = {
        id: 33,
        name: bankName,
        provider,
        accounts: complete ? [remote] : [],
        authorizing: enable && !complete,
        daily: false,
        paused: false,
        polling: false,
        challenge,
      };
      return route.fulfill({
        json: { configured: true, connections: connected ? [bank] : [], reviews: [] },
      });
    });
    if (enable) {
      await page.route('https://auth.enablebanking.com/mock', route =>
        route.fulfill({
          status: 302,
          headers: {
            location: new URL('/bank-connections?code=one-time&state=random-state', origin).href,
          },
        })
      );
    }
    await page.goto('/bank-connections');
    const origin = new URL(page.url()).origin;
    await page.getByRole('combobox', { name: 'Bank name' }).fill(bankName);
    await page
      .getByRole('option', { name: enable ? /^Société Générale France/ : /^Chase United States/ })
      .click();
    await page
      .getByRole('button', {
        name: enable ? 'Connect with Enable Banking' : 'Connect with Sophtron',
      })
      .click();
    if (enable) {
      await expect(page.getByLabel('Return URL')).toHaveValue(origin + '/bank-connections');
    }
    await page
      .getByLabel(enable ? 'Application ID' : 'Sophtron user ID')
      .fill(credentials.clientId);
    await page.getByLabel(enable ? 'Private key' : 'Sophtron access key').fill(credentials.secret);
    await expect(page.getByRole('combobox', { name: 'Bank country' })).toHaveCount(0);
    await expect(page.getByLabel('Bank name')).toHaveCount(0);
    await capture(page, info, 'credentials');
    await page.getByRole('button', { name: 'Verify bank' }).click();
    const picker = page.getByRole('combobox', { name: 'Bank', exact: true });
    await picker.click();
    const search = page.getByRole('combobox', { name: 'Search banks' });
    await expect(search).toBeFocused();
    await expect(page.getByRole('option')).toHaveCount(3);
    await expect
      .poll(() =>
        page
          .getByRole('option')
          .locator('img')
          .evaluateAll(
            images => images.filter(image => (image as HTMLImageElement).naturalWidth > 0).length
          )
      )
      .toBe(2);
    await capture(page, info, 'banks');
    await search.press('Escape');
    await expect(picker).toBeFocused();
    await picker.press('ArrowDown');
    await search.fill('no matches');
    await search.press('Enter');
    expect(requests).toHaveLength(1);
    if (enable) {
      await search.fill('societe');
      await expect(page.getByRole('option')).toHaveCount(1);
      await search.press('ArrowDown');
      await search.press('Enter');
    } else {
      await search.clear();
      await page.getByRole('option', { name: bankName, exact: true }).click();
    }
    await expect(picker).toContainText(bankName);
    await capture(page, info, 'setup');
    if (!enable) {
      await page.getByLabel('Bank username').fill('login-only');
      await page.getByLabel('Bank password').fill('test-password');
    }
    await page
      .getByRole('button', { name: enable ? 'Continue to bank' : 'Connect', exact: true })
      .click();
    if (!enable) {
      await page.getByRole('combobox', { name: /send your code/ }).selectOption('App');
      await capture(page, info, 'verify-method');
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await page.getByLabel('Verification code').fill('012345');
      await capture(page, info, 'verify-code');
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
    }
    await expect(page.getByRole('combobox', { name: /Everyday/ })).toBeVisible();
    await capture(page, info, 'link');
    expect(page.url()).toBe(origin + '/bank-connections');
    expect(requests[0]).toEqual({ provider, ...credentials });
    expect(requests[1]).toMatchObject({
      provider,
      ...credentials,
      institutionId: 'choice',
      ...(enable
        ? { redirectUri: origin + '/bank-connections' }
        : { username: 'login-only', password: 'test-password' }),
    });
    expect(answers).toEqual(
      enable
        ? [{ state: 'random-state', code: 'one-time' }]
        : [{ answers: ['App'] }, { answers: ['012345'] }]
    );
    const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    expect(storage).not.toMatch(
      /test-password|test-private-key|test-access-key|login-only|random-state|012345/
    );
  });
}

for (const width of [1440, 390]) {
  test(`one account can be retried independently of the connection at ${width}px`, async ({
    page,
  }, info) => {
    const fr = width === 390;
    await signedIn(page, width, fr ? 'light' : 'dark', fr ? 'fr' : 'en');
    const requests: string[] = [];
    const selected = fr ? 'Épargne voyage' : 'Travel savings';
    const first = {
      ...remote,
      accountId: 3,
      since: '2026-03-05',
      earliest: '2026-03-07',
      ledgerBalance: '213.25',
      difference: '0',
    };
    const reserve = {
      ...first,
      key: 'reserve',
      name: selected,
      accountId: 6,
      type: 'SAVINGS',
      balance: '800',
      ledgerBalance: '800',
    };
    await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, route => {
      const request = route.request();
      if (request.method() === 'POST') {
        requests.push(new URL(request.url()).pathname);
        return route.fulfill({ status: 204 });
      }
      const posted = requests.length >= 2;
      const full = requests.length === 3;
      const sync =
        !requests.length || full
          ? null
          : {
              time: '2026-04-04T12:06:00Z',
              count: posted ? 2 : 0,
              problem: posted ? null : 'INCOMPLETE',
            };
      return route.fulfill({
        json: {
          configured: true,
          reviews: [],
          unconfirmedByAccount: posted ? { 6: 2 } : {},
          connections: [
            {
              id: 8,
              name: 'Lunch Flow',
              provider: 'SIMPLEFIN',
              daily: true,
              paused: false,
              autoAdd: true,
              lastSync: full ? '2026-04-04T12:07:00Z' : '2026-04-04T11:04:00Z',
              lastCount: full ? 0 : 6,
              accounts: [
                first,
                { ...reserve, sync, ...(posted && { balance: '850', ledgerBalance: '850' }) },
              ],
            },
          ],
        },
      });
    });
    await page.goto('/bank-connections');
    const panel = page.getByRole('region', { name: 'Lunch Flow', exact: true });
    const header = panel.locator('header');
    const account = panel.getByRole('button', {
      name: (fr ? 'Synchroniser ' : 'Sync ') + selected,
      exact: true,
    });
    const all = header.getByRole('button', { name: fr ? 'Synchroniser' : 'Sync now', exact: true });
    const last = fr ? '6 nouvelles opérations' : '6 new transactions';
    await expect(header).toContainText(last);
    await expect(account).toHaveAttribute(
      'title',
      fr ? 'Synchroniser ce compte' : 'Sync this account'
    );
    await account.press('Enter');
    await expect(panel.getByRole('alert')).toBeVisible();
    await account.click();
    await expect(panel.getByRole('alert')).toHaveCount(0);
    await expect(
      panel.getByRole('button', {
        name: fr ? 'Vérifier 2 opérations ajoutées' : 'Review 2 posted transactions',
      })
    ).toBeVisible();
    await expect(header).toContainText(last);
    await expect(panel).toContainText(fr ? '2 nouvelles opérations' : '2 new transactions');
    await capture(page, info, 'account-synced');
    await all.click();
    await expect(header).toContainText(fr ? '0 nouvelle opération' : '0 new transactions');
    expect(requests).toEqual([
      '/api/v1/bank-connections/8/accounts/reserve/sync',
      '/api/v1/bank-connections/8/accounts/reserve/sync',
      '/api/v1/bank-connections/8/sync',
    ]);
  });

  test(`auto-add is per connection, confirms later and survives errors at ${width}px`, async ({
    page,
  }, info) => {
    const fr = width === 390;
    await signedIn(page, width, fr ? 'light' : 'dark', fr ? 'fr' : 'en');
    const pending = new Set([41, 42, 43]);
    const submitted: number[][] = [];
    let scopedToAccount = false;
    let scopedLedger = false;
    let linked = false;
    let daily = false;
    let autoAdd = false;
    const entries = ['Coffee and bread', 'City guide', 'Train tickets'].map(
      (description, index) => ({
        id: 41 + index,
        accountId: 3,
        accountName: current.name,
        userId: 1,
        date: '2026-04-03',
        type: 'EXPENSE',
        description,
        currency: 'EUR',
        amount: [12.5, 20, 45.1][index],
        payee: ['Green Bakery', 'Riverside Books', 'Metro Rail'][index],
        updatedAt: '2026-04-04T11:04:00Z',
        notes: '',
        bankSynced: true,
        isReconciled: false,
        tags: [],
        splits: [],
      })
    );
    const first = {
      id: 8,
      name: 'Société Générale',
      provider: 'ENABLE_BANKING',
      daily: true,
      paused: false,
      autoAdd: false,
      lastCount: 0,
      lastSync: '2026-04-04T11:04:00Z',
      accounts: [
        {
          ...remote,
          key: 'main',
          accountId: 7,
          name: 'Compte principal ••0148',
          ledgerBalance: '213.25',
          difference: '0',
        },
      ],
    };
    await page.route('**/api/v1/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.slice('/api/v1'.length);
      if (path === '/bank-connections/10/accounts') {
        const input = request.postDataJSON();
        expect(input.accounts).toEqual([
          { key: 'remote', accountId: 3, since: expect.any(String) },
        ]);
        autoAdd = input.autoAdd;
        linked = true;
        return route.fulfill({ status: 204 });
      }
      if (path === '/bank-connections/10' && request.method() === 'PATCH') {
        ({ daily, autoAdd } = request.postDataJSON());
        return route.fulfill({ status: 204 });
      }
      if (path === '/bank-connections')
        return route.fulfill({
          json: {
            configured: true,
            reviews: [],
            unconfirmedByAccount: linked && pending.size ? { 3: pending.size } : {},
            connections: [
              first,
              {
                ...first,
                id: 9,
                provider: 'SOPHTRON',
                name: 'Chase',
                daily: false,
                accounts: [
                  {
                    ...remote,
                    key: 'chase',
                    currency: 'USD',
                    name: 'Chase checking ••0061',
                    accountId: 4,
                    balance: '1854.18',
                    ledgerBalance: '1854.18',
                    difference: '0',
                  },
                ],
              },
              {
                ...first,
                id: 10,
                provider: 'SIMPLEFIN',
                name: 'Lunch Flow',
                daily,
                autoAdd,
                lastCount: linked ? 3 : 0,
                accounts: [
                  linked
                    ? {
                        ...remote,
                        accountId: 3,
                        ledgerBalance: '213.25',
                        difference: '0',
                        since: '2026-04-01',
                        earliest: '2026-04-03',
                      }
                    : remote,
                ],
              },
            ],
          },
        });
      if (path === '/bank-connections/posted-review') {
        const { rows } = request.postDataJSON() as {
          rows: { id: number; accountId: number; confirm: boolean; changes?: { notes: string } }[];
        };
        expect(rows.every(row => row.accountId === 3 && pending.has(row.id))).toBe(true);
        submitted.push(rows.filter(row => row.confirm).map(row => row.id));
        if (submitted.length === 1)
          return route.fulfill({ status: 400, json: { error: 'INVALID_DATA' } });
        for (const row of rows) {
          const entry = entries.find(item => item.id === row.id);
          if (entry && row.changes) entry.notes = row.changes.notes;
          if (row.confirm) pending.delete(row.id);
        }
        return route.fulfill({ status: 204 });
      }
      if (path === '/transactions/search') {
        const onlyPending = url.searchParams.get('bankReviewPending') === 'true';
        scopedToAccount ||= onlyPending && url.searchParams.get('accountId') === '3';
        scopedLedger ||=
          url.searchParams.get('bankSynced') === 'true' &&
          url.searchParams.get('accountId') === '3';
        return route.fulfill({
          json: entries
            .filter(row => !onlyPending || pending.has(row.id))
            .map(row => ({ ...row, bankReviewPending: pending.has(row.id) })),
        });
      }
      if (path === '/transactions/summary')
        return route.fulfill({
          json: {
            transactionCount: pending.size,
            currency: 'EUR',
            incomeAmount: 0,
            expenseAmount: 77.6,
            netAmount: -77.6,
            transferNetAmount: 0,
          },
        });
      return route.fallback();
    });
    await page.goto('/bank-connections');
    const tab = (name: RegExp) => page.getByRole('tab', { name });
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const dialog = page.getByRole('dialog');
    await expect(tab(/Enable Banking/)).toHaveAttribute('aria-selected', 'true');
    await capture(page, info, 'enable-banking');
    await tab(/Enable Banking/).press('ArrowRight');
    await expect(tab(/Sophtron/)).toBeFocused();
    await expect(page.getByRole('tabpanel')).toContainText('Chase');
    await capture(page, info, 'sophtron');
    await tab(/Sophtron/).press('End');
    await expect(tab(/SimpleFIN/)).toBeFocused();
    await expect(page.getByRole('tabpanel')).not.toContainText('Chase');
    const add = button(fr ? 'Connecter une banque' : 'Connect a bank');
    await add.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(add).toBeFocused();
    await button(fr ? /1 compte à associer/ : /1 account available/).click();
    await page.getByRole('combobox', { name: /Everyday/ }).click();
    await page.getByRole('option', { name: /Compte courant/ }).click();
    const automatic = page.getByRole('switch', {
      name: fr ? 'Ajouter automatiquement au registre' : 'Automatically add to ledger',
    });
    await expect(automatic).not.toBeChecked();
    await automatic.click();
    await capture(page, info, 'auto-add');
    await button(fr ? /Associer et synchroniser 1/ : /Link and sync 1/).click();
    const review = button(fr ? 'Vérifier 3 opérations ajoutées' : 'Review 3 posted transactions');
    await expect(review).toBeVisible();
    await expect(dialog.getByText('Everyday ••0172 · EUR', { exact: true })).toBeVisible();
    expect(autoAdd).toBe(true);
    await capture(page, info, 'auto-result');
    await button(fr ? 'Terminer' : 'Done').click();
    await expect(automatic).toBeChecked();
    await page
      .getByRole('switch', { name: fr ? 'Vérifier une fois par jour' : 'Check once a day' })
      .click();
    await expect.poll(() => daily).toBe(true);
    await expect(automatic).toBeEnabled();
    await expect(automatic).toBeChecked();
    await capture(page, info, 'automatic');
    await review.click();
    await expect(page).toHaveURL(/bank-connections\?review=posted&accountId=3/);
    const card = reviewCard(page);
    const item = card.getByRole('row').filter({ hasText: 'Coffee and bread' });
    await expect(item).toBeVisible();
    expect(scopedToAccount).toBe(true);
    await capture(page, info, 'unconfirmed');
    const save = button(fr ? 'Enregistrer les modifications' : 'Save changes');
    const confirmPage = button(fr ? 'Confirmer 3 opérations' : 'Confirm 3 transactions');
    const cardBottom = await card.evaluate(element => element.getBoundingClientRect().bottom);
    for (const action of [save, confirmPage]) {
      await expect(action).toBeVisible();
      expect(await action.evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThan(
        cardBottom
      );
    }
    await expect(
      item.getByRole('button', { name: fr ? 'Étiquettes et ventilation' : 'Tags and splits' })
    ).toBeVisible();
    await item
      .getByRole('button', { name: fr ? 'Modifier l’opération' : 'Edit transaction' })
      .click();
    await item.getByLabel('Notes', { exact: true }).fill('Morning meeting');
    await capture(page, info, 'edit-posted');
    await item.getByTitle(fr ? 'Enregistrer' : 'Save', { exact: true }).click();
    await save.click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(item).toContainText('Morning meeting');
    await save.click();
    await expect(save).toBeDisabled();
    await expect(item).toContainText('Morning meeting');
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(entries[0].notes).toBe('Morning meeting');
    expect(pending.size).toBe(3);
    await item.getByRole('checkbox').click();
    await button(
      fr ? 'Confirmer l’opération sélectionnée' : 'Confirm 1 selected transaction'
    ).click();
    const confirm = dialog.getByRole('button', { name: fr ? 'Confirmer' : 'Confirm', exact: true });
    await expect(confirm).toBeVisible();
    await capture(page, info, 'confirm');
    await confirm.click();
    await expect(item).toHaveCount(0);
    await page.getByRole('checkbox', { name: fr ? 'Tout sélectionner' : 'Select all' }).click();
    const bulk = button(
      fr ? 'Confirmer les 2 opérations sélectionnées' : 'Confirm 2 selected transactions'
    );
    await expect(bulk).toBeVisible();
    await capture(page, info, 'bulk');
    await bulk.click();
    await confirm.click();
    await expect(
      page.getByText(
        fr
          ? 'Il ne reste aucune opération ajoutée à vérifier.'
          : 'No posted transactions left to review.'
      )
    ).toBeVisible();
    await capture(page, info, 'confirmed');
    expect(submitted).toEqual([[], [], [41], [42, 43]]);
    await button(fr ? 'Voir les opérations synchronisées' : 'View synced transactions').click();
    await expect(page).toHaveURL(/transactions\?bankSynced=true&accountId=3/);
    for (const { id } of entries) {
      const transaction = page.locator('#transaction-' + id);
      await expect(transaction).toBeVisible();
      await expect(
        transaction.getByRole('button', {
          name: fr ? 'Synchro bancaire' : 'Bank sync',
          exact: true,
        })
      ).toHaveCount(0);
    }
    expect(scopedLedger).toBe(true);
  });
}

for (const width of [1280, 390]) {
  test(`bank discovery compares listings and verifies the selected bank at ${width}px`, async ({
    page,
  }, info) => {
    const fr = width === 390;
    const language = fr ? 'fr' : 'en';
    const theme = fr ? 'light' : 'dark';
    const country = fr ? 'US' : 'FR';
    const bank = fr ? 'Chase' : 'BNP Paribas';
    const searchName = fr ? 'Chase Bank' : bank;
    const provider = fr ? 'Sophtron' : 'Enable Banking';
    const posts: unknown[] = [];
    const offsite: string[] = [];
    const directoryRequests: string[] = [];
    const lookups: unknown[] = [];
    await signedIn(page, width, theme, language);
    await page.route('**/api/v1/users/me/settings', route =>
      route.fulfill({ json: { userId: 1, country, language, theme, dateFormat: 'DD/MM/YYYY' } })
    );
    await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, route => {
      const req = route.request();
      if (req.method() === 'POST') {
        if (req.url().includes('/discovery/')) {
          lookups.push(req.postDataJSON());
          return route.fulfill({ json: { banks: [], limited: false } });
        }
        posts.push(req.postDataJSON());
        return route.fulfill({
          json: [
            { id: 'bank-2', name: searchName + ' Business' },
            { id: 'bank-1', name: searchName },
          ],
        });
      }
      return route.fulfill({ json: { configured: true, connections: [], reviews: [] } });
    });
    page.on('request', req => {
      if (new URL(req.url()).pathname === '/bank-directory.json') {
        directoryRequests.push(new URL(req.url()).search);
      }
      if (
        /^https?:/.test(req.url()) &&
        new URL(req.url()).origin !== new URL(page.url()).origin &&
        page.url() !== 'about:blank'
      )
        offsite.push(req.url());
    });
    await page.goto('/bank-connections');
    const input = page.getByRole('combobox', { name: fr ? 'Nom de la banque' : 'Bank name' });
    await expect(input).toBeFocused();
    const suggestions = page.getByRole('option');
    await expect(suggestions).toHaveCount(4);
    await expect(suggestions.filter({ hasText: fr ? 'États-Unis' : 'France' })).toHaveCount(4);
    await expect(suggestions.first()).toContainText(bank);
    await expect(suggestions.last()).toBeInViewport({ ratio: 1 });
    expect(lookups).toEqual([]);
    await expect(page.getByRole('button', { name: /SimpleFIN|Enable Banking/ })).toHaveCount(0);
    const manual = page.getByRole('button', {
      name: fr ? 'Connexion manuelle' : 'Manual connection',
    });
    await expect(manual).toBeInViewport({ ratio: 1 });
    await capture(page, info, 'discovery');
    await suggestions.first().click();
    await expect(page.getByRole('button', { name: new RegExp(provider + '$') })).toBeVisible();
    await page.getByRole('button', { name: fr ? 'Changer de banque' : 'Change bank' }).click();
    await expect(input).toHaveValue('');
    await expect(suggestions).toHaveCount(4);
    await manual.click();
    await expect(
      page.getByRole('button', { name: fr ? /^Se connecter avec / : /^Connect with / })
    ).toHaveCount(5);
    await expect(page.getByRole('button', { name: /BankSync$/ })).toContainText(
      fr ? 'Australie et Nouvelle-Zélande' : 'Australia and New Zealand'
    );
    await expect(page.getByRole('button', { name: /Lunch Flow$/ })).toContainText(
      fr
        ? 'Brésil, Nouvelle-Zélande et certains pays d’Asie'
        : 'Brazil, New Zealand and parts of Asia'
    );
    await capture(page, info, 'manual-providers');
    await page.getByRole('button', { name: /SimpleFIN Bridge$/ }).click();
    await expect(
      page.getByLabel(fr ? 'Jeton de configuration SimpleFIN' : 'SimpleFIN setup token')
    ).toHaveValue('');
    await capture(page, info, 'manual-bridge');
    const back = page.getByRole('button', { name: fr ? 'Retour' : 'Back' });
    await back.click();
    await back.click();
    await expect(input).toBeFocused();
    expect(lookups).toEqual([]);
    await input.fill(fr ? 'jp morgan' : 'bnp');
    const result = page.getByRole('option', {
      name: fr ? /^Chase États-Unis/ : /^BNP Paribas France/,
    });
    await expect(result).toHaveCount(1);
    await expect(result.locator('img')).toBeVisible();
    await expect(manual).toBeInViewport({ ratio: 1 });
    await input.press('ArrowDown');
    await capture(page, info, 'search');
    await input.press('Enter');
    const action = page.getByRole('button', {
      name: (fr ? 'Se connecter avec ' : 'Connect with ') + provider,
    });
    await expect(action).toBeVisible();
    await expect(page.getByRole('listitem').first()).toContainText(provider);
    await expect(page.getByRole('dialog').getByRole('link')).toHaveCount(0);
    await expect(
      page.getByText(fr ? 'Gratuit pour les particuliers' : 'Free for personal use', {
        exact: false,
      })
    ).toBeVisible();
    await expect(page.getByText(fr ? 'Abonnement payant' : 'Paid subscription')).toHaveCount(
      fr ? 3 : 2
    );
    await capture(page, info, 'compare');
    await page
      .getByRole('button', {
        name: fr ? 'Se connecter avec Lunch Flow' : 'Connect with Lunch Flow',
      })
      .click();
    await expect(page.getByRole('link', { name: /Lunch Flow/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /BankSync/ })).toHaveCount(0);
    await capture(page, info, 'bridge');
    await page.getByRole('button', { name: fr ? 'Retour' : 'Back' }).click();
    await action.click();
    expect(posts).toEqual([]);
    expect(lookups).toEqual([]);
    expect(offsite).toEqual([]);
    await capture(page, info, 'setup');
    if (fr) {
      await expect(page.getByLabel('Nom de la banque')).toHaveCount(0);
      await page.getByLabel(/identifiant.*Sophtron/i).fill('user-id');
      await page.getByLabel(/clé d’accès Sophtron/i).fill('sample-key');
    } else {
      await expect(page.getByRole('combobox', { name: 'Bank country' })).toHaveCount(0);
      await page.getByLabel('Application ID').fill('app-id');
      await page.getByLabel('Private key').fill('sample-key');
    }
    await page.getByRole('button', { name: fr ? 'Vérifier la banque' : 'Verify bank' }).click();
    await expect(
      page.getByRole('combobox', { name: fr ? 'Banque' : 'Bank', exact: true })
    ).toHaveText(searchName);
    expect(posts).toEqual([
      fr
        ? { provider: 'SOPHTRON', clientId: 'user-id', secret: 'sample-key', search: searchName }
        : { provider: 'ENABLE_BANKING', clientId: 'app-id', secret: 'sample-key', country: 'FR' },
    ]);
    await capture(page, info, 'verified');
    await back.click();
    await back.click();
    await page.getByRole('button', { name: fr ? 'Changer de banque' : 'Change bank' }).click();
    await expect(input).toHaveValue(fr ? 'jp morgan' : 'bnp');
    await input.fill('West & East #1');
    await expect(page.getByRole('option')).toHaveCount(0);
    await expect(page.getByText(fr ? /Aucune banque trouvée/ : /No matching bank/)).toBeVisible();
    await expect(manual).toBeVisible();
    await capture(page, info, 'not-listed');
    expect(lookups).toEqual(Array(5).fill({ query: 'West & East #1', country }));
    await input.press('Enter');
    await expect(page.getByRole('dialog').getByRole('link')).toHaveCount(0);
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(directoryRequests).toEqual(['']);
    expect(offsite).toEqual([]);
  });
}

test('bank discovery retries an unavailable resource and checks a specific branch before consent', async ({
  page,
}, info) => {
  await signedIn(page, 375, 'dark', 'en');
  await page.route('**/api/v1/users/me/settings', route =>
    route.fulfill({ json: { userId: 1, language: 'en', theme: 'dark', country: 'FR' } })
  );
  const requests: unknown[] = [];
  const selected = 'Crédit Agricole Alpes Provence';
  await page.route(/\/api\/v1\/bank-connections(?:\/|$)/, route => {
    const req = route.request();
    if (req.method() === 'POST') {
      if (req.url().includes('/discovery/'))
        return route.fulfill({ json: { banks: [], limited: false } });
      requests.push(req.postDataJSON());
      return route.fulfill({
        json: [
          { id: 'one', name: 'Crédit Agricole Nord' },
          { id: 'two', name: selected },
        ],
      });
    }
    return route.fulfill({ json: { configured: true, connections: [], reviews: [] } });
  });
  // In production the service worker forwards static-file requests outside the page.
  await page.context().route('**/bank-directory.json', route => route.fulfill({ status: 503 }));
  await page.goto('/bank-connections');
  const input = page.getByRole('combobox', { name: 'Bank name' });
  await input.fill('credit agricole alpes');
  await expect(page.getByText(/Couldn’t load the list of banks/)).toBeVisible();
  await capture(page, info, 'offline');
  await page.context().unroute('**/bank-directory.json');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('option', { name: /Crédit Agricole Alpes Provence/ })).toBeVisible();
  await capture(page, info, 'branches');
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(page.getByRole('dialog')).toContainText(selected);
  await expect(page.getByRole('button', { name: 'Connect with Enable Banking' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect with Sophtron' })).toHaveCount(0);
  await capture(page, info, 'branch-providers');
  await page.getByRole('button', { name: 'Connect with Enable Banking' }).click();
  expect(requests).toEqual([]);
  await page.getByLabel('Application ID').fill('test-application');
  await page.getByLabel('Private key').fill('test-key');
  await page.getByRole('button', { name: 'Verify bank' }).click();
  await expect(
    page.getByRole('combobox', { name: 'Bank', exact: true }).getByText(selected, { exact: true })
  ).toBeVisible();
  expect(requests).toEqual([
    { provider: 'ENABLE_BANKING', country: 'FR', clientId: 'test-application', secret: 'test-key' },
  ]);
  await capture(page, info, 'branch-verified');
});

for (const width of [1280, 390]) {
  test(`bank discovery fills in late providers and recovers from a live error at ${width}px`, async ({
    page,
  }, info) => {
    const fr = width === 390;
    const theme = fr ? 'light' : 'dark';
    const language = fr ? 'fr' : 'en';
    const country = 'FR';
    const name = 'Aster Harbor';
    const requests: string[] = [];
    let finish!: () => void;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    await signedIn(page, width, theme, language);
    await page.route('**/api/v1/users/me/settings', route =>
      route.fulfill({ json: { userId: 1, country, language, theme, dateFormat: 'DD/MM/YYYY' } })
    );
    await page.route('**/api/v1/bank-connections', route =>
      route.fulfill({ json: { configured: true, connections: [], reviews: [] } })
    );
    await page.route('**/api/v1/bank-connections/discovery/*', async route => {
      const request = route.request();
      expect(request.method()).toBe('POST');
      expect(request.postDataJSON()).toEqual({ query: name, country });
      const service = request.url().split('/').pop()!;
      requests.push(service);
      if (service === 'ENABLE_BANKING') await pending;
      if (service === 'BANKSYNC' && requests.filter(key => key === service).length === 1) {
        return route.fulfill({ status: 503, json: { error: 'PROVIDER' } });
      }
      const banks =
        service === 'SOPHTRON'
          ? [{ name, domain: 'bank.example' }]
          : service === 'SIMPLEFIN_BRIDGE'
            ? []
            : [{ name, country }];
      return route.fulfill({ json: { banks, limited: false } });
    });
    await page.goto('/bank-connections');
    const input = page.getByRole('combobox', { name: fr ? 'Nom de la banque' : 'Bank name' });
    await input.fill(name);
    const entry = page.getByRole('option', { name: 'Aster Harbor France', exact: true });
    await expect(entry).toBeVisible();
    await expect(page.getByRole('option', { name: 'Aster Harbor bank.example' })).toBeVisible();
    await expect(page.getByText(fr ? /Recherche en cours/ : /Looking for matches/)).toBeVisible();
    await capture(page, info, 'live-search');
    await entry.click();
    const choice = (service: string) =>
      page.getByRole('button', { name: (fr ? 'Se connecter avec ' : 'Connect with ') + service });
    await expect(choice('Lunch Flow')).toBeVisible();
    await expect(choice('Sophtron')).toHaveCount(0);
    await expect(choice('Enable Banking')).toHaveCount(0);
    finish();
    await expect(choice('Enable Banking')).toBeVisible();
    await expect(
      page.getByText(fr ? /Vérification impossible auprès de BankSync/ : /Couldn’t check BankSync/)
    ).toBeVisible();
    await capture(page, info, 'live-provider-error');
    expect(requests.slice().sort()).toEqual([
      'BANKSYNC',
      'ENABLE_BANKING',
      'LUNCH_FLOW',
      'SIMPLEFIN_BRIDGE',
      'SOPHTRON',
    ]);
    await page.getByRole('button', { name: fr ? 'Réessayer' : 'Try again' }).click();
    await expect(choice('BankSync')).toBeVisible();
    expect(requests.slice(5)).toEqual(['BANKSYNC']);
    await expect(page.getByRole('listitem').first()).toContainText('Enable Banking');
    await capture(page, info, 'live-providers');
    await choice('BankSync').click();
    await expect(page.getByRole('link', { name: /BankSync/ })).toBeVisible();
    await capture(page, info, 'live-setup');
  });

  test(`bank discovery checks only missing regional listings on request at ${width}px`, async ({
    page,
  }, info) => {
    const fr = width === 390;
    await signedIn(page, width, fr ? 'light' : 'dark', fr ? 'fr' : 'en');
    const name = 'Cedar Harbor';
    const country = fr ? 'FR' : 'US';
    const source = { checked: '2026-12-13', count: 1, complete: true };
    const checked: string[] = [];
    await page.route('**/api/v1/bank-connections', route =>
      route.fulfill({ json: { configured: true, connections: [], reviews: [] } })
    );
    await page.context().route('**/bank-directory.json', route =>
      route.fulfill({
        json: {
          version: 1,
          sources: {
            ENABLE_BANKING: source,
            SOPHTRON: source,
            BANKSYNC: source,
            LUNCH_FLOW: { ...source, complete: false },
            SIMPLEFIN_BRIDGE: { ...source, complete: false },
          },
          banks: [{ name, country, listed: [fr ? 'ENABLE_BANKING' : 'SOPHTRON'] }],
        },
      })
    );
    await page.route('**/api/v1/bank-connections/discovery/*', route => {
      const request = route.request();
      expect(request.postDataJSON()).toEqual({ query: name, country });
      const key = request.url().split('/').pop()!;
      checked.push(key);
      const record = key === 'SIMPLEFIN_BRIDGE' ? { name, region: 'US_CA' } : { name, country };
      return route.fulfill({
        json: { banks: [record, { name: name + ' Business', country }], limited: false },
      });
    });
    await page.goto('/bank-connections');
    const dialog = page.getByRole('dialog');
    await page.getByRole('combobox', { name: fr ? 'Nom de la banque' : 'Bank name' }).fill('cedar');
    await page.getByRole('option', { name: /Cedar Harbor/ }).click();
    const more = dialog.getByRole('button', {
      name: fr ? 'Vérifier les autres fournisseurs' : 'Check other providers',
      exact: true,
    });
    await expect(more).toBeVisible();
    await expect(dialog.getByRole('listitem')).toHaveCount(1);
    await capture(page, info, 'other-providers');
    expect(checked).toEqual([]);
    await more.click();
    await expect(dialog.getByRole('listitem')).toHaveCount(fr ? 2 : 3);
    await expect(dialog.getByText(fr ? /Vérifié à l’instant/ : /Checked just now/)).toHaveCount(
      fr ? 1 : 2
    );
    expect(checked.sort()).toEqual(fr ? ['LUNCH_FLOW'] : ['LUNCH_FLOW', 'SIMPLEFIN_BRIDGE']);
    await capture(page, info, 'other-providers-found');
    if (!fr) {
      await dialog.getByRole('button', { name: 'Connect with SimpleFIN Bridge' }).click();
      await expect(dialog).toContainText('Cedar Harbor · United States or Canada');
      await capture(page, info, 'regional-setup');
    }
  });
}
