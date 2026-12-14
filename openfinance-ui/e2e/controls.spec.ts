import { expect, test, type Page } from '@playwright/test';
import authEn from '../public/locales/en/auth.json' with { type: 'json' };
import authFr from '../public/locales/fr/auth.json' with { type: 'json' };

test.use({ hasTouch: true, viewport: { width: 320, height: 720 } });

async function checkHeader(page: Page) {
  const header = page.getByRole('banner');
  const logo = header.getByRole('img');
  const picker = header.getByRole('combobox');
  await expect(logo).toBeVisible();
  await expect(picker).toBeVisible();
  const mark = await logo.boundingBox();
  const language = await picker.boundingBox();
  expect(mark!.x + mark!.width).toBeLessThan(language!.x);
}

for (const [language, theme, copy] of [
  ['en', 'dark', authEn.login],
  ['fr', 'light', authFr.login],
] as const) {
  test(`sign-in help, links and selection work by touch and keyboard (${language})`, async ({
    page,
  }) => {
    await page.addInitScript(
      locale => localStorage.setItem('openfinance_language', locale),
      language
    );
    await page.goto('/login');
    const masterPassword = page.getByLabel(copy.masterPassword.label, { exact: true });
    await expect(masterPassword).toHaveAccessibleDescription(copy.masterPassword.helper);
    await checkHeader(page);
    await page.evaluate(mode => {
      document.documentElement.classList.remove('dark', 'light');
      document.documentElement.classList.add(mode);
    }, theme);

    const help = page.getByRole('button', { name: copy.masterPassword.helper });
    const tooltip = page.getByRole('tooltip', { name: copy.masterPassword.helper });
    await expect(tooltip).toBeHidden();
    await help.tap();
    await expect(tooltip).toBeVisible();
    await expect(tooltip.locator('..')).toBeInViewport({ ratio: 1 });
    await help.tap();
    await expect(tooltip).toBeHidden();
    await masterPassword.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(help).toBeFocused();
    await expect(tooltip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
    await expect(help).toBeFocused();

    const remember = page.getByRole('checkbox', { name: copy.rememberMe.label });
    await expect(remember).not.toBeChecked();
    await expect(remember).toHaveAccessibleDescription(copy.rememberMe.warning);
    await expect(page.getByText(copy.rememberMe.warning)).toBeVisible();
    const rememberLabel = page.getByText(copy.rememberMe.label, { exact: true });
    await expect(rememberLabel).toHaveCSS('min-height', '44px');
    const empty = await remember.evaluate(box => getComputedStyle(box).backgroundColor);
    await rememberLabel.tap();
    await expect(remember).toBeChecked();
    await expect(remember).not.toHaveCSS('background-color', empty);
    await remember.press('Space');
    await expect(remember).not.toBeChecked();
    await expect(remember).toHaveCSS('outline-style', 'solid');

    const create = page.getByRole('link', { name: copy.createAccount });
    await expect(create).toHaveCSS('text-decoration-line', 'underline');
    await expect(page.getByRole('button', { name: copy.submit, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320
    );
    await create.tap();
    await expect(page).toHaveURL(/\/register$/);
    await checkHeader(page);
  });
}
