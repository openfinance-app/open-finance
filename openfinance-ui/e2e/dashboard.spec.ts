/**
 * E2E Tests: Dashboard
 *
 * Covers critical flows:
 * - core-050: Dashboard loads and displays net worth summary
 * - core-051: Dashboard summary stats bar (accounts, transactions, assets, liabilities)
 * - core-052: Period selector is present and interactive
 * - core-053: "Add Transaction" quick-action button on dashboard
 * - core-054: Dashboard cards visibility toggle menu
 * - core-055: Dashboard renders without error after login
 *
 * Task 13.2.5: Add end-to-end tests with Playwright
 * Requirements: REQ-4.1 (Dashboard & Net Worth), REQ-4.2 (Period Selector)
 */
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth';
import common from '../public/locales/en/common.json' with { type: 'json' };
import dashboard from '../public/locales/fr/dashboard.json' with { type: 'json' };

test('French net worth totals keep their bottom padding without scrolling', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-06-15T12:00:00'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(
    keys => {
      localStorage.setItem('auth_token', 'ui-test-token');
      localStorage.setItem(
        'auth_user',
        JSON.stringify({ id: 1, username: 'test', baseCurrency: 'EUR' })
      );
      localStorage.setItem('openfinance_language', 'fr');
      localStorage.setItem(
        'open_finance_dashboard_card_visibility',
        JSON.stringify(Object.fromEntries(keys.map(key => [key, key === 'netWorth'])))
      );
      sessionStorage.setItem('encryption_enabled', 'false');
    },
    [...Object.keys(dashboard.cards), 'financeNews']
  );

  const netWorth = {
    date: '2026-06-15',
    currency: 'EUR',
    totalAssets: 132000,
    totalLiabilities: 2100,
    netWorth: 129900,
  };
  const responses: Record<string, unknown> = {
    '/users/me/settings': { language: 'fr', dateFormat: 'DD/MM/YYYY', numberFormat: '1 234,56' },
    '/dashboard': {
      netWorth,
      snapshotDate: netWorth.date,
      baseCurrency: 'EUR',
      totalAccounts: 1,
      totalTransactions: 2,
    },
    '/dashboard/networth-history': [
      { ...netWorth, date: '2026-06-01', netWorth: 128650 },
      netWorth,
    ],
  };
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    return route.fulfill({ json: responses[path] ?? [] });
  });

  for (const { width, rows } of [
    { width: 1600, rows: 5 },
    { width: 1490, rows: 5 },
    { width: 320, rows: 7 },
    { width: 1490, rows: 4 },
  ]) {
    if (rows === 4) {
      await page.evaluate(() => {
        localStorage.setItem(
          'open_finance_dashboard_layouts',
          JSON.stringify({
            lg: [{ i: 'netWorth', x: 0, y: 0, w: 3, h: 4 }],
          })
        );
      });
    }
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/dashboard');
    const card = page.getByRole('region', { name: dashboard.metrics.netWorth, exact: true });
    await expect(card).toHaveCSS('height', `${rows * 40 + (rows - 1) * 16}px`);
    await expect(card.getByRole('button', { name: 'vs 15 derniers jours' })).toBeVisible();
    await expect(card.getByRole('definition')).toHaveText(['€132 000,00', '€2 100,00']);
    await page.evaluate(() => document.fonts.ready);
    const { bottomInset, overflow } = await card.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const totals = Array.from(element.querySelectorAll('dd'));
      return {
        bottomInset:
          bounds.bottom - Math.max(...totals.map(total => total.getBoundingClientRect().bottom)),
        overflow: [element, ...totals].some(
          node => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight
        ),
      };
    });
    expect(overflow, `Overflow at ${width}px`).toBe(false);
    expect(bottomInset, `Bottom padding at ${width}px`).toBeGreaterThanOrEqual(
      rows === 4 ? 12 : 24
    );
  }
});

test.describe('Dashboard', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
    // loginAs already lands on /dashboard — wait for content to settle
    await page.waitForLoadState('networkidle');
  });

  // ─── Page presence ─────────────────────────────────────────────────────────

  test('core-055: dashboard page renders without crashing', async ({ page }) => {
    // Should still be on /dashboard after login
    await expect(page).toHaveURL(/\/dashboard/);

    // Main content area must be visible
    await expect(page.getByRole('main')).toBeVisible();
  });

  test('core-050: dashboard heading is visible', async ({ page }) => {
    // DashboardPage renders <h1> with t('title') which resolves to "Dashboard"
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
  });

  // ─── Summary stats bar ─────────────────────────────────────────────────────

  test('core-051: summary stats bar shows total accounts counter', async ({ page }) => {
    // The stats bar contains: Total Accounts, Total Transactions, Total Assets, Total Liabilities
    // Wait for the summary to load (it may start as a loading skeleton)
    const statsBar = page
      .locator('.grid')
      .filter({ hasText: /accounts/i })
      .first();
    await expect(statsBar).toBeVisible({ timeout: 20_000 });
  });

  test('dashboard shows Add Transaction button', async ({ page }) => {
    // DashboardPage has a "+ Add Transaction" button at the top right
    const addBtn = page.getByRole('button', { name: /add transaction/i });
    await expect(addBtn).toBeVisible({ timeout: 15_000 });
  });

  // ─── Period selector ───────────────────────────────────────────────────────

  test('core-052: period selector is visible and has selectable periods', async ({ page }) => {
    const selector = page.getByRole('group', { name: 'Time period' });
    await expect(selector.getByRole('button')).toHaveCount(8);
    await expect(
      selector.getByRole('button', { name: common.periodSelector.presets.MTD })
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('core-052b: clicking a different period does not crash the page', async ({ page }) => {
    const yearButton = page.getByRole('button', { name: '365D', exact: true });
    await yearButton.click();
    await expect(yearButton).toHaveAttribute('aria-pressed', 'true');

    // Page should still be intact
    await expect(page.getByRole('main')).toBeVisible();
  });

  // ─── Cards visibility toggle ───────────────────────────────────────────────

  test('core-054: cards visibility dropdown opens and lists cards', async ({ page }) => {
    // The "Cards" button (SlidersHorizontal icon) opens a dropdown with checkboxes
    // The button may show only the icon on narrow screens; use aria or icon query
    const cardsBtn = page.getByRole('button', { name: /cards/i }).or(
      page.locator('button:has([data-lucide="sliders-horizontal"])').or(
        page
          .locator('button')
          .filter({ has: page.locator('svg') })
          .filter({ hasText: /cards/i })
      )
    );

    if (
      await cardsBtn
        .first()
        .isVisible({ timeout: 10_000 })
        .catch(() => false)
    ) {
      await cardsBtn.first().click();

      // Dropdown should open — look for the "Reset Layout" link and checkboxes
      const resetBtn = page
        .getByRole('button', { name: /reset layout/i })
        .or(page.getByText(/reset layout/i));
      await expect(resetBtn.first()).toBeVisible({ timeout: 5_000 });

      // There should be at least one checkbox for a card
      const checkboxes = page.locator('input[type="checkbox"]');
      await expect(checkboxes.first()).toBeVisible({ timeout: 3_000 });
    }
  });

  // ─── Transaction creation from dashboard ───────────────────────────────────

  test('core-053: Add Transaction opens the creation dialog on the dashboard', async ({ page }) => {
    const addBtn = page.getByRole('button', { name: /add transaction/i });
    await expect(addBtn).toBeVisible({ timeout: 15_000 });
    await addBtn.click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('heading', { name: /create transaction/i })).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  // ─── Error-free load ───────────────────────────────────────────────────────

  test('dashboard does not show a decryption error on valid login', async ({ page }) => {
    // If there is a decryption error, the page shows a red error panel
    const errorPanel = page
      .locator('.bg-red-500\\/10')
      .or(page.getByText(/can’t unlock your accounts/i));
    await expect(errorPanel).not.toBeVisible({ timeout: 15_000 });
  });
});
