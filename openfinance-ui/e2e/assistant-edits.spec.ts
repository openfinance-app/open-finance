import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { refreshStoredUser, registerWithRetry, signIn } from './helpers/auth';

async function purchaseFixture(page: Page, language: 'en' | 'fr') {
  const french = language === 'fr';
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const username = 'edits_' + randomUUID().replaceAll('-', '');
  const credentials = {
    username,
    password: 'ReviewLogin123!',
    masterPassword: 'ReviewMaster123!',
  };
  const registration = await registerWithRetry(page.request, {
    ...credentials,
    email: username + '@example.invalid',
    skipSeeding: true,
  });
  expect(registration.status()).toBe(201);
  await signIn(page, credentials);
  const headers = await page.evaluate(() => ({
    Authorization:
      'Bearer ' + (localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token')),
    'X-Encryption-Session': sessionStorage.getItem('encryption_session') || '',
    'X-Device-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  async function api(path: string, data?: unknown) {
    const response = await page.request.fetch('/api/v1' + path, {
      method: data ? 'POST' : 'GET',
      headers,
      data,
    });
    expect(response.ok(), path + ' returned HTTP ' + response.status()).toBe(true);
    return response.status() === 204 ? null : response.json();
  }
  await api('/users/me/onboarding', {
    country: 'FR',
    baseCurrency: 'EUR',
    language,
    dateFormat: french ? 'DD/MM/YYYY' : 'YYYY-MM-DD',
    numberFormat: french ? '1 234,56' : '1,234.56',
    amountDisplayMode: 'base',
  });
  await refreshStoredUser(page);
  await page.evaluate(locale => localStorage.setItem('openfinance_language', locale), language);
  const date = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
  const account = await api('/accounts', {
    name: 'Cash desk',
    type: 'CHECKING',
    currency: 'EUR',
    initialBalance: 1000,
    openingDate: date,
  });
  const purchase = await api('/transactions', {
    accountId: account.id,
    amount: 10,
    currency: 'EUR',
    type: 'EXPENSE',
    description: 'Harbour kiosk',
    notes: 'Initial reference',
    date,
  });
  async function suggest(notes: string, amount: string, skip = false) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/transactions');
    await button(french ? "Ouvrir l'assistant IA" : 'Open AI Assistant').click();
    const chat = page.getByRole('dialog', {
      name: french ? 'Conseiller financier IA' : 'AI Financial Advisor',
    });
    await chat
      .getByRole('button', { name: french ? 'Nouvelle conversation' : 'New Conversation' })
      .click();
    const args = { transactionId: purchase.id, notes, amount };
    await chat.getByRole('textbox').fill('Suggest these changes: ' + JSON.stringify(args));
    await chat
      .getByRole('button', { name: french ? 'Envoyer le message' : 'Send message' })
      .click();
    const form = chat.getByRole('form', {
      name: french ? 'Examiner la modification proposée' : 'Review transaction suggestion',
    });
    await expect(form.getByText('Harbour kiosk')).toBeVisible();
    await expect(form.getByText(notes, { exact: true })).toBeVisible();
    if (notes === 'Ticket B-574') {
      await page.reload();
      await button(french ? "Ouvrir l'assistant IA" : 'Open AI Assistant').click();
      await expect(form.getByText(notes, { exact: true })).toBeVisible();
    }
    await expect(chat.getByRole('link')).toHaveCount(0);
    expect(await api('/transactions/ai-edits')).toHaveLength(0);
    expect(await form.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    const permission = skip
      ? french
        ? 'Ignorer'
        : 'Skip'
      : french
        ? 'Accepter une fois'
        : 'Accept once';
    await form.getByRole('button', { name: permission }).click();
    await expect(chat.getByText('Finished.', { exact: true }).last()).toBeVisible();
    await expect(form).toHaveCount(0);
    expect(await api('/transactions/ai-edits')).toHaveLength(skip ? 0 : 1);
    await expect(
      chat.getByRole('link', {
        name: french
          ? 'Examiner les modifications proposées dans Opérations'
          : 'Review suggested edits in Transactions',
      })
    ).toHaveCount(skip ? 0 : 1);
  }
  async function verifyPosting(notes: string, balance: number, pending: boolean) {
    const transaction = await api('/transactions/' + purchase.id);
    expect(transaction.notes).toBe(notes);
    expect(transaction.aiReviewPending).toBe(pending);
    expect(Number((await api('/accounts/' + account.id)).ownBalance)).toBe(balance);
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  return { french, errors, headers, purchase, api, button, suggest, verifyPosting };
}

test('external MCP rejects built-in tools even when called by name', async ({ page }) => {
  const { api, purchase, verifyPosting } = await purchaseFixture(page, 'en');
  const rpc = (method: string, params: object) =>
    api('/mcp', { jsonrpc: '2.0', id: 1, method, params });
  const catalog = await rpc('tools/list', {});
  expect(catalog.result.tools).toHaveLength(10);
  for (const tool of catalog.result.tools) {
    expect(tool.annotations.readOnlyHint).toBe(true);
    expect(['edit_transaction', 'read_attachments', 'web_search']).not.toContain(tool.name);
  }
  for (const [name, args] of [
    ['edit_transaction', { transactionId: purchase.id, notes: 'Blocked' }],
    ['read_attachments', { entityType: 'TRANSACTION', entityId: purchase.id }],
    ['web_search', { query: 'local rates' }],
  ]) {
    const response = await rpc('tools/call', { name, arguments: args });
    expect(response.error.code).toBe(-32602);
  }
  await verifyPosting('Initial reference', 990, false);
  expect(await api('/transactions/ai-edits')).toHaveLength(0);
});

for (const language of ['en', 'fr'] as const) {
  test(`built-in edits require chat permission and separate review in Transactions (${language})`, async ({
    page,
  }) => {
    test.skip(
      process.env.OPEN_FINANCE_FIXTURE_AI !== 'true',
      'Uses the local browser model fixture'
    );
    test.setTimeout(150_000);
    const { french, errors, button, purchase, suggest, verifyPosting } = await purchaseFixture(
      page,
      language
    );
    const marker = french ? 'Proposition de l’IA' : 'AI edit pending';
    const empty = french
      ? 'Aucune modification à examiner dans cette vue'
      : 'No pending edits in this view';
    await suggest('Skipped suggestion', '19.42', true);
    await verifyPosting('Initial reference', 990, false);
    await suggest('Ticket B-574', '17.22');
    await verifyPosting('Initial reference', 990, true);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/dashboard');
    const hint = button(marker);
    await expect(hint.locator('svg')).toBeVisible();
    await expect(hint).toHaveText('');
    const card = page.locator('.react-grid-item').filter({ has: hint });
    const date = french ? purchase.date.split('-').reverse().join('/') : purchase.date;
    const dateText = card.getByText(date, { exact: true });
    await expect(dateText).toBeVisible();
    expect(
      await dateText.evaluate(label => {
        const lineHeight = parseFloat(getComputedStyle(label).lineHeight);
        return Math.round(label.getBoundingClientRect().height / lineHeight);
      })
    ).toBe(1);
    await hint.hover();
    await expect(page.getByRole('tooltip', { name: marker })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip', { name: marker })).toBeHidden();

    await page.goto('/transactions');
    await expect(hint.locator('svg')).toBeVisible();
    await button(french ? 'Examiner les modifications' : 'Review edits').click();
    await expect(page.getByText('Ticket B-574', { exact: true })).toBeVisible();
    await expect(page.getByText('Initial reference', { exact: true })).toBeVisible();
    await expect(page.getByText(french ? '17,22 EUR' : '17.22 EUR', { exact: true })).toBeVisible();
    await button(french ? 'Approuver la modification' : 'Approve edit').click();
    await expect(page.getByText(empty)).toBeVisible();
    await verifyPosting('Ticket B-574', 982.78, false);

    await suggest('Unapproved note', '42');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/transactions?aiReviewPending=true');
    await expect(page.getByText('Unapproved note', { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    await button(french ? 'Écarter la proposition' : 'Discard suggestion').click();
    await expect(page.getByText(empty)).toBeVisible();
    await verifyPosting('Ticket B-574', 982.78, false);
    expect(errors).toEqual([]);
  });

  test(`approve some AI edits and discard the remaining suggestions in Transactions (${language})`, async ({
    page,
  }, info) => {
    test.skip(
      process.env.OPEN_FINANCE_FIXTURE_AI !== 'true',
      'Uses the local browser model fixture'
    );
    test.setTimeout(120_000);
    const { api, purchase, button, french, verifyPosting, errors } = await purchaseFixture(
      page,
      language
    );
    const addPurchase = (description: string) =>
      api('/transactions', {
        accountId: purchase.accountId,
        amount: 10,
        currency: 'EUR',
        type: 'EXPENSE',
        date: purchase.date,
        description,
      });
    const bus = await addPurchase('City bus');
    const cafe = await addPurchase('Station cafe');
    const ferry = await addPurchase('River ferry');
    const drafts = [
      { transactionId: purchase.id, notes: 'Kiosk ticket', amount: '14.25' },
      { transactionId: bus.id, notes: 'Bus ticket', amount: '28' },
      { transactionId: cafe.id, notes: 'Cafe ticket', amount: '7.50' },
      { transactionId: ferry.id, notes: 'Ferry ticket', amount: '13' },
    ];
    for (const draft of drafts) {
      const question = 'Suggest these changes: ' + JSON.stringify(draft);
      const preview = await api('/ai/chat', { question });
      await api('/ai/chat', {
        question,
        conversation_id: preview.conversation_id,
        edit_decision: { id: preview.edit_review.id, scope: 'once' },
      });
    }

    await page.setViewportSize(french ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await page.goto('/transactions');
    await button(french ? 'Examiner les modifications' : 'Review edits').click();
    const check = (name: string) => page.getByRole('checkbox', { name, exact: true }).check();
    await check(french ? 'Sélectionner Harbour kiosk' : 'Select Harbour kiosk');
    await check(french ? 'Sélectionner Station cafe' : 'Select Station cafe');
    const approve = button(french ? 'Approuver 2 modifications de l’IA' : 'Approve 2 AI edits');
    await approve.scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    await page.screenshot({ path: info.outputPath('bulk-ai-edits.png'), animations: 'disabled' });
    await approve.click();
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', {
      name: french ? 'Confirmer' : 'Confirm',
      exact: true,
    });
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await expect(dialog.getByText('Kiosk ticket')).toBeVisible();
    await expect(dialog.getByText('Cafe ticket')).toBeVisible();
    await expect(dialog.getByText('Bus ticket')).toHaveCount(0);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('bulk-ai-confirm.png'), animations: 'disabled' });
    await dialog.getByRole('button', { name: french ? 'Annuler' : 'Cancel', exact: true }).click();
    await verifyPosting('Initial reference', 960, true);
    expect(await api('/transactions/ai-edits')).toHaveLength(4);
    await approve.click();
    await confirm.click();
    await expect(
      page.getByText(french ? '2 modifications de l’IA approuvées.' : '2 AI edits approved.')
    ).toBeVisible();
    await verifyPosting('Kiosk ticket', 958.25, false);
    expect((await api('/transactions/' + cafe.id)).notes).toBe('Cafe ticket');
    expect(await api('/transactions/ai-edits')).toHaveLength(2);

    if (!french) {
      await page.reload();
      await button('Review edits').click();
    }
    await expect(page.getByText('Ferry ticket', { exact: true })).toBeVisible();
    await check(french ? 'Sélectionner les éléments visibles' : 'Select visible');
    await button(french ? 'Écarter 2 propositions' : 'Discard 2 suggestions').click();
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await expect(dialog.getByText('Bus ticket')).toBeVisible();
    await expect(dialog.getByText('Ferry ticket')).toBeVisible();
    await confirm.click();
    await expect(
      page.getByText(
        french ? 'Aucune modification à examiner dans cette vue' : 'No pending edits in this view'
      )
    ).toBeVisible();
    expect(await api('/transactions/ai-edits')).toHaveLength(0);
    for (const original of [bus, ferry]) {
      const saved = await api('/transactions/' + original.id);
      expect(Number(saved.amount)).toBe(10);
      expect(saved.notes).toBe(original.notes);
    }
    await verifyPosting('Kiosk ticket', 958.25, false);
    expect(errors).toEqual([]);
  });
}

test('only one tab can claim the same chat preview', async ({ page }) => {
  test.skip(process.env.OPEN_FINANCE_FIXTURE_AI !== 'true', 'Uses the local browser model fixture');
  const { headers, api, purchase, verifyPosting } = await purchaseFixture(page, 'en');
  const args = { transactionId: purchase.id, notes: 'One suggestion' };
  const question = 'Suggest these changes: ' + JSON.stringify(args);
  const preview = await api('/ai/chat', { question });
  expect(preview.edit_review.transaction.changes).toEqual([
    { field: 'notes', before: 'Initial reference', after: args.notes },
  ]);
  expect(await api('/transactions/ai-edits')).toHaveLength(0);
  const confirm = () =>
    page.request.post('/api/v1/ai/chat', {
      headers,
      data: {
        conversation_id: preview.conversation_id,
        question,
        edit_decision: { id: preview.edit_review.id, scope: 'once' },
      },
    });
  const responses = await Promise.all([confirm(), confirm()]);
  expect(responses.map(response => response.status()).sort()).toEqual([200, 409]);
  const pending = await api('/transactions/ai-edits');
  expect(pending).toHaveLength(1);
  expect(pending[0].changes).toEqual(preview.edit_review.transaction.changes);
  await verifyPosting('Initial reference', 990, true);
});

test('a later manual change wins over an edit open in transaction details', async ({ page }) => {
  test.skip(process.env.OPEN_FINANCE_FIXTURE_AI !== 'true', 'Uses the local browser model fixture');
  const { headers, purchase, suggest, verifyPosting, errors } = await purchaseFixture(page, 'en');
  await suggest('Suggested reference', '20');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Harbour kiosk', exact: true }).click();
  const review = page.getByRole('region', { name: 'Suggested transaction edit' });
  const approve = review.getByRole('button', { name: 'Approve edit' });
  await expect(approve).toBeEnabled();
  const manual = await page.request.patch(`/api/v1/transactions/${purchase.id}/metadata`, {
    headers,
    data: { notes: 'Manually checked' },
  });
  expect(manual.status()).toBe(200);
  await approve.click();
  await expect(review.getByText(/changed after this suggestion/)).toBeVisible();
  await expect(approve).toBeDisabled();
  await verifyPosting('Manually checked', 990, true);
  await review.getByRole('button', { name: 'Discard suggestion' }).click();
  await expect(review).toBeHidden();
  await expect(page.getByText('Manually checked', { exact: true })).toBeVisible();
  await verifyPosting('Manually checked', 990, false);
  expect(errors).toEqual([]);
});

test('live assistant reads an attached receipt and links to the pending amount and note', async ({
  page,
}) => {
  test.skip(
    process.env.OPEN_FINANCE_LIVE_AI !== 'true',
    'Requires an explicitly enabled live provider'
  );
  test.setTimeout(360_000);
  const { headers, purchase, verifyPosting, button, errors } = await purchaseFixture(page, 'en');
  const code = 'TICKET-' + randomUUID().slice(0, 8).toUpperCase();
  const response = await page.request.post('/api/v1/attachments', {
    headers,
    multipart: {
      entityType: 'TRANSACTION',
      entityId: String(purchase.id),
      file: {
        name: 'kiosk-receipt.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(`Harbour kiosk\nAmount paid: EUR 18.47\nReceipt reference: ${code}\n`),
      },
    },
  });
  expect(response.status()).toBe(201);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/transactions');
  await button('Open AI Assistant').click();
  const chat = page.getByRole('dialog', { name: 'AI Financial Advisor' });
  await chat
    .getByRole('textbox')
    .fill(
      'Read the receipt attached to my Harbour kiosk transaction. Please edit the transaction amount to match the receipt total and replace the notes with the exact receipt reference alone. Submit these two changes together for my review.'
    );
  await chat.getByRole('button', { name: 'Send message' }).click();
  const link = chat.getByRole('link', { name: 'Review suggested edits in Transactions' });
  const permission = chat.getByRole('form', { name: 'Review transaction suggestion' });
  await expect(permission).toBeVisible({ timeout: 180_000 });
  await expect(permission.getByText(code, { exact: true })).toBeVisible();
  await expect(permission.getByText('18.47 EUR', { exact: true })).toBeVisible();
  await expect(link).toHaveCount(0);
  await verifyPosting('Initial reference', 990, false);
  await permission.getByRole('button', { name: 'Accept once' }).click();
  await expect(link).toBeVisible({ timeout: 180_000 });
  await verifyPosting('Initial reference', 990, true);
  await link.click();
  await expect(chat).toBeHidden();
  const review = page.getByRole('region', { name: 'Suggested transaction edit' });
  await expect(review.getByText(code, { exact: true })).toBeVisible();
  await expect(review.getByText('18.47 EUR', { exact: true })).toBeVisible();
  await button('Approve edit').click();
  await expect(page.getByText('No pending edits in this view')).toBeVisible();
  await verifyPosting(code, 981.53, false);
  expect(errors).toEqual([]);
});
