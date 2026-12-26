import { expect, test } from '@playwright/test';
import { loginWithRetry, registerWithRetry } from './helpers/auth';

for (const { language, width } of [
  { language: 'en', width: 1280 },
  { language: 'fr', width: 390 },
]) {
  test.describe(`mixed payment (${language})`, () => {
    const fr = language === 'fr';
    test.use({ viewport: { width, height: 900 } });
    test('split a debit and edit the same payment from the receiving account', async ({
      page,
    }, info) => {
      test.setTimeout(120_000);
      const username = `mixed_${language}_${Date.now()}`;
      const credentials = {
        username,
        password: 'Payments123!',
        masterPassword: 'PaymentsMaster123!',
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
        ...(auth.encryptionKey && { 'X-Encryption-Session': auth.encryptionKey }),
      };
      const api = async (path: string, data?: Record<string, unknown>) => {
        const response = await page.request.fetch('/api/v1' + path, {
          method: data ? 'POST' : 'GET',
          headers,
          data,
        });
        expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
        return response.status() === 204 ? null : response.json();
      };
      await api('/users/me/onboarding', {
        country: 'FR',
        baseCurrency: 'EUR',
        language,
        dateFormat: 'YYYY-MM-DD',
        numberFormat: fr ? '1 234,56' : '1,234.56',
        amountDisplayMode: 'base',
      });
      const account = (name: string) =>
        api('/accounts', {
          name,
          type: 'CHECKING',
          currency: 'EUR',
          initialBalance: '500',
          openingDate: '2020-01-01',
        });
      const bank = await account('Checking');
      const deposit = await account('Deposit');
      const bike = await api('/categories', { name: 'Vélo', color: '#45a191' });
      const tx = await api('/transactions', {
        accountId: bank.id,
        type: 'EXPENSE',
        amount: '220',
        currency: 'EUR',
        date: '2023-02-01',
        description: 'Agency payment',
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
          sessionStorage.setItem('encryption_enabled', String(auth.encryptionEnabled !== false));
          if (auth.encryptionKey) {
            sessionStorage.setItem('encryption_session', auth.encryptionKey);
          }
        },
        { auth, language }
      );
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      const row = (id: number) => page.locator(`#transaction-${id}`);
      const edit = async (id: number, name: RegExp) => {
        await row(id)
          .getByRole('button', { name: /^Actions / })
          .click();
        await page.getByRole('menuitem', { name }).click();
      };
      // The category picker also has role="dialog" during its closing animation.
      const form = page.locator('[role="dialog"][aria-modal="true"]');
      const save = async () => {
        await form.locator('button[type="submit"]').click();
        await expect(form).toHaveCount(0);
      };
      const amount = (i: number) =>
        form.getByLabel(fr ? `Montant de la ventilation ${i}` : `Split ${i} amount`, {
          exact: true,
        });
      const other = form.getByLabel(fr ? 'Compte du virement 2' : 'Split 2 transfer account');
      await page.goto('/transactions');
      await edit(tx.id, fr ? /^Modifier la transaction/ : /^Edit transaction/);
      await form
        .getByRole('button', {
          name: fr ? 'Diviser la transaction' : 'Split transaction',
          exact: true,
        })
        .click();
      const category = form.getByLabel(fr ? 'Catégorie de la ventilation 1' : 'Split 1 category');
      const kind = form.getByLabel(fr ? 'Type de la ventilation 1' : 'Split 1 type');
      const note = form.getByLabel(fr ? 'Description de la ventilation 1' : 'Split 1 description');
      await expect(category).toBeVisible();
      const [typeBounds, categoryBounds, amountBounds, noteBounds] = await Promise.all(
        [kind, category, amount(1), note].map(field =>
          field.evaluate(element => {
            const { left, right, top } = element.getBoundingClientRect();
            return { left, right, top };
          })
        )
      );
      expect(amountBounds).toMatchObject({ left: typeBounds.left, right: typeBounds.right });
      expect(noteBounds).toMatchObject({ left: categoryBounds.left, right: categoryBounds.right });
      if (width === 390) {
        expect(categoryBounds.top).toBeGreaterThan(typeBounds.top);
        expect(noteBounds.top).toBeGreaterThan(amountBounds.top);
      } else {
        expect(categoryBounds.top).toBe(typeBounds.top);
        expect(noteBounds.top).toBe(amountBounds.top);
      }

      await category.click();
      await page
        .getByRole('combobox', { name: fr ? /Rechercher des catégories/ : /Search categories/ })
        .fill('velo');
      await page.getByRole('option', { name: /Vélo/ }).click();
      await expect(category).toContainText('Vélo');
      await amount(1).fill('20');
      await form
        .getByLabel(fr ? 'Type de la ventilation 2' : 'Split 2 type')
        .selectOption('TRANSFER_EXPENSE');
      await other.click();
      const options = page.getByRole('listbox');
      await expect(options.getByRole('option', { name: bank.name })).toHaveCount(0);
      await options.getByRole('option', { name: deposit.name }).click();
      await amount(2).fill('200');
      await amount(2).blur();
      await expect(form.getByText(fr ? 'Équilibré' : 'Balanced', { exact: true })).toBeVisible();
      expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath('mixed-payment.png') });
      await save();
      const saved = await api('/transactions/' + tx.id);
      expect(saved.splits[0].categoryId).toBe(bike.id);
      const mirror = saved.splits[1].transferTransactionId;
      expect(mirror).toBeGreaterThan(0);
      expect(Number((await api('/accounts/' + deposit.id)).ownBalance)).toBe(700);
      await page.goto('/transactions?accountId=' + bank.id);
      await row(tx.id)
        .locator('button[aria-expanded]')
        .filter({ hasText: fr ? /Divis|Ventil/ : /Split/ })
        .click();
      const transferLabel = fr ? 'Virement vers Deposit' : 'Transfer to Deposit';
      const transfer = row(tx.id).getByRole('button', { name: transferLabel, exact: true });
      const viewPayment = fr ? 'Voir le paiement ventilé' : 'View split payment';
      const link = row(mirror).getByRole('button', { name: viewPayment, exact: true });
      const checkTransfer = async () => {
        await expect(form.getByRole('button', { name: viewPayment })).toBeVisible();
        await expect(
          form.getByRole('button', { name: fr ? "Vue d'ensemble" : 'Overview' })
        ).toHaveAttribute('aria-pressed', 'true');
        await expect(form).toContainText('Deposit');
        await expect(form).toContainText('200');
        await expect(form).not.toContainText('220');
      };
      await expect(row(mirror)).toHaveCount(0);
      await row(tx.id).screenshot({ path: info.outputPath('payment-transfer-link.png') });
      await transfer.press('Enter');
      await checkTransfer();
      await form.getByRole('button', { name: fr ? 'Pièces jointes' : 'Attachments' }).click();
      await form.getByRole('button', { name: viewPayment }).click();
      await form.getByRole('button', { name: transferLabel, exact: true }).click();
      await checkTransfer();
      await page.keyboard.press('Escape');
      await expect(form).toHaveCount(0);
      await expect(transfer).toBeFocused();
      await expect(row(mirror)).toHaveCount(0);
      await page.goto('/transactions');
      await expect(row(tx.id).getByRole('button', { name: viewPayment })).toHaveCount(0);
      await row(mirror)
        .getByRole('button', {
          name: fr ? 'Filtrer les transactions par Deposit' : 'Filter transactions by Deposit',
        })
        .click();
      await expect(row(tx.id)).toHaveCount(0);
      await expect(link).toBeVisible();
      await row(mirror).screenshot({ path: info.outputPath('linked-transfer.png') });
      const checkPayment = async () => {
        await expect(form).toHaveAccessibleName('Agency payment');
        await expect(
          form.getByRole('button', { name: fr ? 'Ventilations' : 'Splits' })
        ).toHaveAttribute('aria-pressed', 'true');
        await expect(form.getByRole('button', { name: transferLabel, exact: true })).toBeVisible();
        const tabRows = await form
          .locator('button[aria-pressed]')
          .evaluateAll(tabs => tabs.map(tab => tab.getBoundingClientRect().top));
        expect(new Set(tabRows).size).toBe(1);
        expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await page.keyboard.press('Escape');
        await expect(form).toHaveCount(0);
        await expect(link).toBeVisible();
        await expect(row(tx.id)).toHaveCount(0);
      };
      await link.press('Enter');
      await checkPayment();
      await expect(link).toBeFocused();
      await row(mirror).locator('p').first().click();
      await expect(form.getByRole('button', { name: viewPayment })).toBeVisible();
      await form.screenshot({ path: info.outputPath('transfer-detail.png') });
      await form.getByRole('button', { name: viewPayment }).click();
      await expect(form).toContainText(fr ? 'Virement vers Deposit' : 'Transfer to Deposit');
      await form.screenshot({ path: info.outputPath('payment-breakdown.png') });
      await checkPayment();
      await row(mirror)
        .getByRole('button', { name: /^Actions / })
        .click();
      await page
        .getByRole('menuitem', { name: fr ? /^Supprimer la transaction/ : /^Delete transaction/ })
        .click();
      await expect(form).toContainText('2023-02-01');
      await expect(form).not.toContainText(fr ? 'n°' : '#');
      await form.getByRole('button', { name: fr ? 'Annuler' : 'Cancel' }).click();
      await edit(mirror, fr ? /^Modifier le paiement complet/ : /^Edit full payment/);
      await expect(other).toContainText(deposit.name);
      await amount(1).fill('25');
      await amount(2).fill('195');
      await save();
      expect((await api('/transactions/' + tx.id)).splits[1].transferTransactionId).toBe(mirror);
      expect(Number((await api('/accounts/' + bank.id)).ownBalance)).toBe(280);
      expect(Number((await api('/accounts/' + deposit.id)).ownBalance)).toBe(695);
      const totals = await api('/transactions/summary');
      expect(Number(totals.expenseAmount)).toBe(25);
      expect(Number(totals.transferNetAmount)).toBe(0);
      expect(errors).toEqual([]);
    });
  });
}
