import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { directory } from '@/test/mocks/bank-directory';
import { server } from '@/test/mocks/server';
import { createTestQueryClient, mockAuthentication, renderWithProviders } from '@/test/test-utils';
import { PendingBankReviews } from '@/components/bank/BankLinks';
import AccountsPage from '@/pages/AccountsPage';
import { consentKey } from '@/constants/bank';
import type { BankAccount, BankConnection } from '@/types/bank';
import { bankSyncStatus } from '@/utils/bank-status';
import BankConnectionsPage from './BankConnectionsPage';

const url = '/api/v1/bank-connections';
const remote: BankAccount = {
  key: 'remote',
  name: 'Current',
  type: 'CHECKING',
  currency: 'EUR',
  balance: '10.05',
  balanceAt: '2026-03-26T13:22:05Z',
  accountId: null,
  since: null,
  earliest: null,
  ledgerBalance: null,
  difference: null,
  unavailable: false,
};
const bank: BankConnection = {
  provider: 'SOPHTRON',
  id: 8,
  name: 'Test Union',
  accounts: [],
  daily: false,
  paused: false,
  autoAdd: false,
  authorizing: false,
  polling: false,
  problem: null,
  challenge: null,
  lastSync: null,
  validUntil: null,
  lastCount: 0,
};

function showBank(...connections: BankConnection[]) {
  server.use(
    http.get(url, () => HttpResponse.json({ configured: true, connections, reviews: [] }))
  );
}

function deferredResponse() {
  let release!: () => void;
  const pending = new Promise<void>(resolve => {
    release = resolve;
  });
  return { pending, release };
}

beforeEach(() => {
  mockAuthentication();
  Element.prototype.scrollIntoView = vi.fn();
  window.history.replaceState({}, '', '/bank-connections');
  server.use(
    http.get('/bank-directory.json', () => HttpResponse.json(directory)),
    http.get('/api/v1/accounts', () => HttpResponse.json([])),
    http.get('/api/v1/institutions', () => HttpResponse.json([]))
  );
});
afterEach(() => {
  localStorage.removeItem('open_finance_decimal_places');
  localStorage.removeItem('open_finance_number_format');
  localStorage.removeItem('open_finance_amounts_visible');
  sessionStorage.removeItem(consentKey);
  window.history.replaceState({}, '', '/');
});

describe('Bank connections', () => {
  it('converts sync and consent times without moving calendar dates or the batch label', async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(['user', 'settings', 1], {
      userId: 1,
      dateFormat: 'DD/MM/YYYY',
      useDeviceTimezone: false,
      timezone: 'America/New_York',
    });
    const connection = {
      ...bank,
      lastSync: '2026-04-03T00:15:00Z',
      validUntil: '2026-06-03T00:30:00Z',
      accounts: [
        {
          ...remote,
          accountId: 7,
          since: '2026-03-01',
          earliest: '2026-03-05',
          balanceAt: '2026-04-03',
          sync: { time: '2026-04-03T01:15:00Z', count: 1, problem: null },
        },
      ],
    };
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          connections: [connection],
          reviews: [
            { id: 17, accountId: 7, name: 'Sophtron · 2026-04-03', count: 1, importing: false },
          ],
        })
      )
    );
    renderWithProviders(<BankConnectionsPage />, { queryClient });
    expect(await screen.findByText(/Last full sync 02\/04\/2026 08:15 PM/)).toBeVisible();
    expect(screen.getByText('Access expires 02/06/2026 08:30 PM')).toBeVisible();
    expect(screen.getByText(/Last synced 02\/04\/2026 09:15 PM/)).toBeVisible();
    expect(screen.getByText('Requested from 01/03/2026')).toBeVisible();
    expect(screen.getByText('First entry 05/03/2026')).toBeVisible();
    expect(screen.getByText('Bank balance reported 03/04/2026')).toBeVisible();
    expect(screen.getByText('Sophtron · 03/04/2026')).toBeVisible();
  });

  it('marks mapped accounts even when paused, and drops the badge when only reviews remain', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();
    let linked = true;
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          connections: [
            { ...bank, paused: true, accounts: [{ ...remote, accountId: linked ? 1 : null }] },
          ],
          reviews: [{ id: 5, accountId: 2, count: 4, importing: false }],
          unconfirmedByAccount: { 1: 1 },
        })
      ),
      http.get('/api/v1/accounts/1/balance-history', () => HttpResponse.json([]))
    );
    window.history.replaceState({}, '', '/accounts');
    renderWithProviders(<AccountsPage />, { queryClient });
    const badge = await screen.findByRole('link', {
      name: 'Bank sync · Paused · Manage connection for Checking Account',
    });
    expect(badge).toHaveTextContent(/^$/);
    expect(badge).toHaveAttribute('href', '/bank-connections?highlight=1');
    await user.hover(badge);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Bank sync · Paused Manage connection'
    );
    await user.unhover(badge);
    expect(screen.getByRole('button', { name: /Bank connections/ })).toHaveTextContent('5');
    await user.click(screen.getByRole('button', { name: 'Checking Account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Checking Account' });
    expect(within(dialog).getByRole('button', { name: 'Bank sync · Paused' })).toHaveTextContent(
      /^$/
    );
    expect(within(dialog).getByRole('link', { name: 'Manage connection' })).toHaveAttribute(
      'href',
      '/bank-connections?highlight=1'
    );
    linked = false;
    await queryClient.invalidateQueries({ queryKey: ['bank-connections'] });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Bank sync ·/ })).not.toBeInTheDocument()
    );
    expect(badge).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('link', { name: 'Manage connection' })).toBeNull();
  });

  it('updates the linked account badge after loss of access, a failed refresh and recovery', async () => {
    const queryClient = createTestQueryClient();
    const accounts = [{ ...remote, accountId: 1 }];
    showBank({ ...bank, accounts });
    window.history.replaceState({}, '', '/accounts');
    renderWithProviders(<AccountsPage />, { queryClient });
    const badge = await screen.findByRole('link', { name: /Bank sync · Connected/ });
    expect(badge).toHaveClass('text-success');
    showBank({ ...bank, problem: 'EXPIRED', accounts });
    await queryClient.invalidateQueries({ queryKey: ['bank-connections'] });
    await waitFor(() => expect(badge).toHaveAccessibleName(/Bank sync · Reconnection required/));
    expect(badge).toHaveClass('text-error');
    server.use(http.get(url, () => new HttpResponse(null, { status: 503 })));
    await queryClient.invalidateQueries({ queryKey: ['bank-connections'] });
    await waitFor(() => expect(badge).toHaveAccessibleName(/Bank sync · Status unavailable/));
    showBank({ ...bank, accounts });
    await queryClient.invalidateQueries({ queryKey: ['bank-connections'] });
    await waitFor(() => expect(badge).toHaveAccessibleName(/Bank sync · Connected/));
    expect(badge).toHaveAttribute('href', '/bank-connections?highlight=1');
  });

  it('distinguishes connection failures from a single affected account', () => {
    const healthy = { ...remote, accountId: 1 };
    const missing = { ...remote, key: 'other', accountId: 2, unavailable: true };
    const connection = { ...bank, accounts: [healthy, missing], problem: 'MISSING_ACCOUNT' };
    expect(bankSyncStatus(connection, missing)).toBe('unavailable');
    expect(bankSyncStatus(connection, healthy)).toBe('ready');
    expect(
      bankSyncStatus(bank, {
        ...healthy,
        sync: { time: '2026-03-26T14:00:00Z', count: 0, problem: 'RATE_LIMIT' },
      })
    ).toBe('attention');
    const working = { ...bank, polling: true, syncingAccountKey: 'other' };
    expect(bankSyncStatus(working, healthy)).toBe('ready');
    expect(bankSyncStatus(working, { ...healthy, key: 'other' })).toBe('polling');
    expect(bankSyncStatus({ ...bank, challenge: { kind: 'CODE', prompts: [] } }, healthy)).toBe(
      'verification'
    );
    expect(bankSyncStatus({ ...bank, authorizing: true }, healthy)).toBe('authorizing');
    expect(bankSyncStatus({ ...bank, problem: 'AUTHORIZATION' }, healthy)).toBe('reconnect');
    expect(bankSyncStatus({ ...bank, problem: 'PROVIDER' }, healthy)).toBe('attention');
  });

  it('focuses a locked link without offering unavailable bank actions', async () => {
    window.history.replaceState({}, '', '/bank-connections?highlight=1');
    showBank({
      ...bank,
      problem: 'LOCKED',
      accounts: [{ ...remote, accountId: 1, unavailable: true }],
    });
    renderWithProviders(<BankConnectionsPage />);
    const row = await screen.findByRole('group', { name: remote.name });
    expect(row).toHaveFocus();
    expect(screen.getByText('Connection locked')).toBeVisible();
    expect(within(row).queryByRole('button')).toBeNull();
    expect(screen.queryByText(/no longer available/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  });

  it('targets the right account among multiple connections and lets the user change providers', async () => {
    window.history.replaceState({}, '', '/bank-connections?highlight=9');
    showBank(
      { ...bank, id: 6, accounts: [{ ...remote, accountId: 3 }] },
      { ...bank, provider: 'SIMPLEFIN', id: 7, accounts: [{ ...remote, accountId: 7 }] },
      { ...bank, provider: 'SIMPLEFIN', id: 9, accounts: [{ ...remote, accountId: 9 }] }
    );
    server.use(http.get('/api/v1/accounts', () => HttpResponse.json([{ id: 9, name: 'Reserve' }])));
    renderWithProviders(<BankConnectionsPage />);
    const row = await screen.findByRole('group', { name: 'Reserve' });
    expect(row).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'SimpleFIN', selected: true })).toBeVisible();
    expect(within(row).getByRole('link', { name: 'Reserve' })).toHaveAttribute(
      'href',
      '/accounts?highlight=9'
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Sophtron' }));
    expect(screen.getByRole('tab', { name: 'Sophtron', selected: true })).toBeVisible();
    expect(window.location.search).toBe('');
  });

  it('does not start setup for a link to a disconnected account', async () => {
    window.history.replaceState({}, '', '/bank-connections?highlight=9');
    showBank();
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByText('No banks connected')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['base', 'native', 'both'] as const)(
    'shows all balance columns in %s mode using the account rate',
    async mode => {
      const queryClient = createTestQueryClient();
      queryClient.setQueryData(['user', 'settings', 1], {
        userId: 1,
        numberFormat: '1 234,56',
        amountDisplayMode: mode,
        decimalPlacesOverrideEnabled: true,
        preferredDecimalPlaces: 3,
      });
      const quote = vi.fn();
      server.use(
        http.get('/api/v1/accounts', () =>
          HttpResponse.json([
            {
              id: 1,
              name: 'Reserve',
              currency: 'USD',
              baseCurrency: 'EUR',
              exchangeRate: 1,
              isConverted: true,
              exactValues: { exchangeRate: '0.8' },
            },
          ])
        ),
        http.get('/api/v1/currencies/exchange-rates/latest', () => {
          quote();
          return HttpResponse.json({ rate: 2 });
        })
      );
      showBank({
        ...bank,
        accounts: [
          {
            ...remote,
            currency: 'USD',
            accountId: 1,
            balance: '1550',
            ledgerBalance: '1500',
            difference: '50',
          },
        ],
      });
      renderWithProviders(<BankConnectionsPage />, { queryClient });
      const row = await screen.findByRole('group', { name: 'Reserve' });
      const amounts = within(row).getAllByRole('definition');
      expect(amounts).toHaveLength(3);
      for (const [index, cell] of amounts.entries()) {
        const base = ['€1 240,000', '€1 200,000', '€40,000'][index];
        const native = ['$1 550,000', '$1 500,000', '$50,000'][index];
        if (mode === 'native') expect(cell).not.toHaveTextContent(base);
        else expect(cell).toHaveTextContent(base);
        if (mode === 'base') expect(cell).not.toHaveTextContent(native);
        else expect(cell).toHaveTextContent(native);
      }
      expect(quote).not.toHaveBeenCalled();
    }
  );

  it('uses the cached currency quote for unmapped bank balances while retaining the account currency', async () => {
    showBank({
      ...bank,
      accounts: [
        { ...remote, currency: 'USD', balance: '1250' },
        { ...remote, key: 'other', currency: 'USD', balance: '1500' },
      ],
    });
    const quotes = vi.fn();
    server.use(
      http.get('/api/v1/currencies/exchange-rates/latest', ({ request }) => {
        const params = new URL(request.url).searchParams;
        quotes(params.get('from'), params.get('to'));
        return HttpResponse.json({ rate: 0.8 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await userEvent.click(
      await screen.findByRole('button', { name: '2 accounts available to link' })
    );
    const dialog = await screen.findByRole('dialog', { name: 'Link accounts' });
    expect(await within(dialog).findByText('€1,000.00')).toBeVisible();
    expect(within(dialog).getByText('€1,200.00')).toBeVisible();
    expect(within(dialog).getAllByText('USD')).toHaveLength(2);
    expect(quotes).toHaveBeenCalledExactlyOnceWith('USD', 'EUR');
  });

  it('respects a missing account rate and keeps unconvertible balances in their original currency', async () => {
    showBank({
      ...bank,
      accounts: [{ ...remote, accountId: 7, ledgerBalance: '1.98', difference: '8.07' }],
    });
    server.use(
      http.get('/api/v1/accounts', () =>
        HttpResponse.json([
          {
            id: 7,
            name: 'Euro account',
            currency: 'EUR',
            baseCurrency: 'USD',
            isConverted: false,
            balanceInBaseCurrency: 1.98,
          },
        ])
      ),
      http.get('/api/v1/currencies/exchange-rates/latest', () => HttpResponse.json({ rate: 2 }))
    );
    renderWithProviders(<BankConnectionsPage />);
    const row = await screen.findByRole('group', { name: 'Euro account' });
    expect(row).toHaveTextContent('€10.05');
    expect(row).toHaveTextContent('€1.98');
    expect(row).toHaveTextContent('€8.07');
    expect(row).not.toHaveTextContent('$');
  });

  it('keeps currency comparisons private when amounts are hidden', async () => {
    localStorage.setItem('open_finance_amounts_visible', 'false');
    showBank({ ...bank, accounts: [{ ...remote, accountId: 7 }] });
    server.use(
      http.get('/api/v1/accounts', () =>
        HttpResponse.json([
          {
            id: 7,
            name: 'Hidden reserve',
            currency: 'EUR',
            baseCurrency: 'USD',
            isConverted: true,
            exchangeRate: 2,
          },
        ])
      )
    );
    renderWithProviders(<BankConnectionsPage />);
    const row = await screen.findByRole('group', { name: 'Hidden reserve' });
    const balance = within(row).getByText('$20.10');
    expect(balance).toHaveAttribute('aria-hidden', 'true');
    expect(balance.closest('[aria-describedby]')).toBeNull();
    expect(balance.closest('[tabindex="0"]')).toBeNull();
  });

  it('only spins the requested account and prevents overlapping syncs until its result arrives', async () => {
    const user = userEvent.setup();
    const pending = deferredResponse();
    const selected = { ...remote, key: 'reserve', accountId: 2, name: 'Reserve' };
    const connection = {
      ...bank,
      lastSync: remote.balanceAt,
      lastCount: 6,
      accounts: [{ ...remote, accountId: 1 }, selected],
    };
    let updated = false;
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          reviews: [],
          connections: [
            {
              ...connection,
              accounts: updated
                ? [
                    connection.accounts[0],
                    {
                      ...selected,
                      sync: { time: '2026-03-26T14:00:00Z', count: 0, problem: null },
                    },
                  ]
                : connection.accounts,
            },
          ],
        })
      ),
      http.post(url + '/8/accounts/reserve/sync', async () => {
        await pending.pending;
        updated = true;
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    const action = await screen.findByRole('button', { name: 'Sync Reserve' });
    const all = screen.getByRole('button', { name: 'Sync now' });
    await user.click(action);
    try {
      expect(action).toHaveAttribute('aria-busy', 'true');
      expect(action).toBeDisabled();
      expect(all).toBeDisabled();
      expect(all).toHaveAttribute('aria-busy', 'false');
      expect(screen.getByRole('button', { name: 'Sync Current' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Unlink Reserve' })).toBeDisabled();
    } finally {
      pending.release();
    }
    expect(await screen.findByText(/Last synced .*0 new transactions/)).toBeVisible();
    expect(screen.getByText(/Last full sync .*6 new transactions/)).toBeVisible();
    expect(all).toBeEnabled();
    expect(action).toBeEnabled();
  });

  it('disables manual checks while waiting for the bank and opens the next prompt automatically', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();
    const advance = vi.fn();
    showBank({ ...bank, polling: true });
    server.use(
      http.post(url + '/8/continue', () => {
        advance();
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />, { queryClient });

    const open = await screen.findByRole('button', { name: 'Check verification' });
    await user.click(open);
    const waiting = within(await screen.findByRole('dialog', { name: /Waiting for the bank/ }));
    const check = waiting.getByRole('button', { name: 'Check verification' });
    expect(check).toBeDisabled();
    expect(check).toHaveAttribute('aria-busy', 'true');
    await user.click(check);
    await user.click(waiting.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(open);
    showBank({ ...bank, challenge: { kind: 'CODE', prompts: [] } });
    await queryClient.invalidateQueries({ queryKey: ['bank-connections'] });
    expect(await screen.findByLabelText(/^Verification code/)).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(advance).not.toHaveBeenCalled();
  });

  it('keeps waiting for one account despite an error from a previous full sync', async () => {
    showBank({
      ...bank,
      polling: true,
      syncingAccountKey: remote.key,
      accounts: [{ ...remote, accountId: 7 }],
      problem: 'MISSING_ACCOUNT',
    });
    renderWithProviders(<BankConnectionsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Check verification' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Waiting for the bank/ }));
    expect(dialog.getByRole('button', { name: 'Check verification' })).toBeDisabled();
    expect(dialog.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('allows a retry when the bank reports an error during verification', async () => {
    const user = userEvent.setup();
    showBank({ ...bank, polling: true, problem: 'PROVIDER' });
    server.use(
      http.post(url + '/8/continue', () => {
        showBank({ ...bank, polling: true });
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Check verification' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Needs attention' }));
    expect(dialog.getByRole('alert')).toHaveTextContent(/bank service is unavailable/);
    await user.click(dialog.getByRole('button', { name: 'Try again' }));
    expect(await dialog.findByRole('button', { name: 'Check verification' })).toBeDisabled();
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the Sophtron result and review scoped to the selected account after verification', async () => {
    const user = userEvent.setup();
    let verified = false;
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          reviews: [],
          unconfirmedByAccount: { 1: 9, 2: 2 },
          connections: [
            {
              ...bank,
              lastCount: 17,
              challenge: verified ? null : { kind: 'CODE', prompts: [] },
              syncingAccountKey: verified ? null : 'reserve',
              accounts: [
                { ...remote, accountId: 1 },
                {
                  ...remote,
                  key: 'reserve',
                  name: 'Reserve',
                  accountId: 2,
                  sync: verified ? { time: '2026-03-26T14:00:00Z', count: 2, problem: null } : null,
                },
              ],
            },
          ],
        })
      ),
      http.post(url + '/8/continue', () => {
        verified = true;
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Verify your identity' }));
    await user.type(await screen.findByLabelText(/^Verification code/), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    const result = within(await screen.findByRole('dialog', { name: 'Sync result' }));
    expect(result.getByRole('status')).toHaveTextContent('2 new transactions');
    expect(result.getByRole('button', { name: 'Review 2 posted transactions' })).toBeVisible();
    expect(result.queryByText('Current')).not.toBeInTheDocument();
    expect(
      result.queryByRole('button', { name: 'Review 9 posted transactions' })
    ).not.toBeInTheDocument();
  });

  it.each([
    { paused: true },
    { authorizing: true },
    { problem: 'EXPIRED' },
    { polling: true },
    { problem: 'AUTHORIZATION' },
  ])(
    'does not offer account sync while the connection needs attention or is paused (%o)',
    async state => {
      showBank({ ...bank, ...state, accounts: [{ ...remote, accountId: 7 }] });
      renderWithProviders(<BankConnectionsPage />);
      expect(await screen.findByRole('heading', { name: 'Current' })).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Sync Current' })).not.toBeInTheDocument();
    }
  );

  it('keeps the active provider when setup is canceled and leaves the last bank disconnected', async () => {
    const user = userEvent.setup();
    let connected = true;
    server.use(
      http.get(url, () =>
        HttpResponse.json({ configured: true, connections: connected ? [bank] : [], reviews: [] })
      ),
      http.delete(url + '/8', () => {
        connected = false;
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Connect a bank' }));
    await user.type(await screen.findByRole('combobox', { name: 'Bank name' }), 'Chase');
    await user.click(await screen.findByRole('option', { name: /Chase United States/ }));
    await user.click(screen.getByRole('button', { name: 'Connect with SimpleFIN Bridge' }));
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('tab', { name: 'Sophtron', selected: true })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Disconnect' });
    await user.click(within(confirmation).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('No banks connected')).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps unconfirmed transactions accessible even after disconnecting their bank', async () => {
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          connections: [],
          reviews: [],
          unconfirmedByAccount: { 9: 2 },
        })
      ),
      http.get('/api/v1/accounts', () => HttpResponse.json([{ id: 9, name: 'Household' }]))
    );
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByRole('heading', { name: 'Household' })).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Review 2 posted transactions' }));
    expect(window.location.pathname).toBe('/bank-connections');
    expect(window.location.search).toBe('?review=posted&accountId=9');
  });

  it('distinguishes a waiting review from transactions already posting or posted', async () => {
    const draft = { accountId: 7, count: 4, id: 12, name: 'Lunch Flow', importing: false };
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          connections: [],
          reviews: [draft, { ...draft, id: 13, accountId: 9, importing: true }],
          unconfirmedByAccount: { 7: 3 },
        })
      )
    );
    renderWithProviders(<PendingBankReviews />);
    expect(await screen.findByText('4 bank transactions to review')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Review 3 posted transactions' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Review transactions' }));
    expect(window.location.search).toBe('?review=12');
  });

  it('opens the posted review for all pending accounts from the ledger banner', async () => {
    window.history.replaceState({}, '', '/transactions');
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          connections: [],
          reviews: [],
          unconfirmedByAccount: { 7: 2, 9: 1 },
        })
      )
    );
    renderWithProviders(<PendingBankReviews />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Review 3 posted transactions' })
    );
    expect(window.location.pathname).toBe('/bank-connections');
    expect(window.location.search).toBe('?review=posted');
  });
  it('creates a correction draft only when requested on an eligible older link', async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    showBank({
      ...bank,
      accounts: [{ ...remote, accountId: 7, difference: '95.48', canReviewOpening: true }],
    });
    server.use(
      http.post(url + '/8/accounts/remote/opening-review', () => {
        request();
        return HttpResponse.json(22, { status: 201 });
      }),
      http.get('/api/v1/import/sessions/22', () =>
        HttpResponse.json({
          id: 22,
          accountId: 7,
          fileFormat: 'BANK',
          status: 'COMPLETED',
          terminal: true,
        })
      )
    );
    renderWithProviders(<BankConnectionsPage />);
    const button = await screen.findByRole('button', { name: 'Review opening balance' });
    expect(request).not.toHaveBeenCalled();
    await user.click(button);
    await waitFor(() => expect(window.location.search).toBe('?review=22'));
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('labels balance-only reviews on the transactions page', async () => {
    const reviews = [{ id: 17, accountId: 7, name: 'Bank', count: 0, importing: false }];
    server.use(
      http.get(url, () => HttpResponse.json({ configured: true, connections: [], reviews }))
    );
    renderWithProviders(<PendingBankReviews />);
    expect(await screen.findByText('1 opening balance to review')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Review opening balance' })).toBeVisible();
  });

  it('hides bank actions in the shared demo without requesting connection data', async () => {
    const overview = vi.fn();
    server.use(
      http.get('/api/v1/config/security', () =>
        HttpResponse.json({ encryptionEnabled: true, liveDemoEnabled: true })
      ),
      http.get(url, () => {
        overview();
        return HttpResponse.json({});
      })
    );
    renderWithProviders(
      <>
        <AccountsPage />
        <BankConnectionsPage />
      </>
    );
    expect(await screen.findByText(/unavailable in the shared demo/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Bank connections/ })).not.toBeInTheDocument();
    expect(overview).not.toHaveBeenCalled();
  });

  it('keeps credentials out of the query cache, storage and error messages on failure', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();
    const token = 'sensitive-test-token';
    showBank();
    const received = vi.fn();
    server.use(
      http.post(url, async ({ request }) => {
        received(await request.json());
        return HttpResponse.json({ error: 'RATE_LIMIT', message: token }, { status: 429 });
      })
    );
    renderWithProviders(<BankConnectionsPage />, { queryClient });
    await user.type(await screen.findByRole('combobox', { name: 'Bank name' }), 'Chase');
    await user.click(await screen.findByRole('option', { name: /Chase United States/ }));
    await user.click(screen.getByRole('button', { name: 'Connect with SimpleFIN Bridge' }));
    await user.type(screen.getByLabelText(/^SimpleFIN setup token/), token);
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Too many attempts/);
    expect(received).toHaveBeenCalledWith({ provider: 'SIMPLEFIN', secret: token });
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    const cache = queryClient
      .getMutationCache()
      .getAll()
      .map(mutation => mutation.state);
    expect(cache).toHaveLength(1);
    expect(cache[0].variables).toEqual({});
    expect(cache[0].error).toMatchObject({ message: 'RATE_LIMIT' });
    expect(
      JSON.stringify([cache, queryClient.getQueriesData({}), localStorage, sessionStorage])
    ).not.toContain(token);
  });

  it('supports keyboard bank selection from a new provider tab and keeps logos local', async () => {
    const user = userEvent.setup();
    showBank({ ...bank, provider: 'ENABLE_BANKING' });
    const localBank = {
      name: 'Société Générale',
      logo: '/logos/institutions/societe-generale.png',
    };
    const search = vi.fn();
    server.use(
      http.get('/api/v1/institutions', () =>
        HttpResponse.json([
          localBank,
          { name: 'New Credit Union', logo: 'https://example.invalid/icon.png' },
        ])
      ),
      http.post(url + '/institutions', () => {
        search();
        return HttpResponse.json([
          { id: 'societe', name: localBank.name },
          { id: 'credit', name: 'New Credit Union' },
        ]);
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByRole('tab', { name: 'Enable Banking' }));
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Sophtron', selected: true })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Use Sophtron' }));
    await user.type(screen.getByLabelText(/^Sophtron user ID/), 'demo');
    await user.type(screen.getByLabelText(/^Sophtron access key/), 'test-key');
    await user.type(screen.getByLabelText(/^Bank name/), 'Soc');
    await user.click(screen.getByRole('button', { name: 'Find banks' }));
    await user.click(await screen.findByRole('combobox', { name: 'Bank' }));
    const other = await screen.findByRole('option', { name: 'New Credit Union' });
    expect(other.querySelector('img')).toBeNull();
    expect(other).toHaveTextContent('NC');
    const input = screen.getByRole('combobox', { name: 'Search banks' });
    await user.type(input, 'no match');
    expect(screen.getByText('No matches. Try another name.')).toBeVisible();
    await user.clear(input);
    await user.type(input, 'societe');
    expect(
      screen.getByRole('option', { name: localBank.name }).querySelector('img')
    ).toHaveAttribute('src', localBank.logo);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(await screen.findByLabelText(/^Bank username/)).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Bank' })).toHaveTextContent(localBank.name);
    expect(search).toHaveBeenCalledOnce();
  });

  it('clears the previous login and bank search when switching Sophtron credentials', async () => {
    const user = userEvent.setup();
    showBank(bank);
    server.use(
      http.post(url + '/institutions', () => HttpResponse.json([{ id: 'union', name: bank.name }]))
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Reconnect' }));
    const replace = screen.getByRole('checkbox', { name: 'Replace provider credentials' });
    await user.type(screen.getByLabelText(/^Bank password/), 'old-login');
    await user.click(replace);
    expect(replace).toBeChecked();
    await user.type(screen.getByLabelText(/^Sophtron user ID/), 'demo');
    await user.type(screen.getByLabelText(/^Sophtron access key/), 'new-key');
    await user.type(screen.getByLabelText(/^Bank name/), 'Union');
    await user.click(screen.getByRole('button', { name: 'Find banks' }));
    await user.click(await screen.findByRole('combobox', { name: 'Bank' }));
    await user.click(await screen.findByRole('option', { name: 'Test Union' }));
    expect(await screen.findByLabelText(/^Bank password/)).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    const resetChoice = await screen.findByRole('checkbox', {
      name: 'Replace provider credentials',
    });
    await user.click(resetChoice);
    expect(resetChoice).not.toBeChecked();
    expect(screen.queryByLabelText(/^Sophtron access key/)).not.toBeInTheDocument();
    await user.keyboard(' ');
    expect(resetChoice).toBeChecked();
    expect(screen.getByLabelText(/^Sophtron access key/)).toHaveValue('');
    expect(screen.queryByRole('combobox', { name: 'Bank' })).not.toBeInTheDocument();
  });

  it('sends verification answers in order and clears them even after a challenge is rejected', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();
    const received = vi.fn();
    showBank({
      ...bank,
      challenge: { kind: 'QUESTIONS', prompts: ['First school?', 'First pet?'] },
    });
    server.use(
      http.post(url + '/8/continue', async ({ request }) => {
        received(await request.json());
        return HttpResponse.json({ error: 'CHALLENGE' }, { status: 400 });
      })
    );
    renderWithProviders(<BankConnectionsPage />, { queryClient });
    await user.click(await screen.findByRole('button', { name: 'Verify your identity' }));
    const first = await screen.findByLabelText(/^First school/);
    const second = screen.getByLabelText(/^First pet/);
    await user.type(first, 'ExampleSchool');
    await user.type(second, 'ExamplePet');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/verification steps/);
    expect(received).toHaveBeenCalledWith({ answers: ['ExampleSchool', 'ExamplePet'] });
    expect(first).toHaveValue('');
    expect(second).toHaveValue('');
    expect(queryClient.getMutationCache().getAll()[0].state.variables).toEqual({});
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument();
  });

  it('exchanges the consent response once and removes the code from browser history', async () => {
    const received = vi.fn();
    window.history.replaceState({}, '', '/bank-connections?code=example&state=nonce');
    sessionStorage.setItem(consentKey, '8');
    showBank({ ...bank, provider: 'ENABLE_BANKING', accounts: [remote] });
    server.use(
      http.post(url + '/8/continue', async ({ request }) => {
        received(await request.json());
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByRole('dialog', { name: 'Link accounts' })).toHaveTextContent(
      'Test Union'
    );
    await waitFor(() => expect(received).toHaveBeenCalledWith({ code: 'example', state: 'nonce' }));
    expect(received).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe('');
    expect(sessionStorage.getItem(consentKey)).toBeNull();
  });

  it.each([
    ['server_error', 'server_error', 'CONSENT_UNAVAILABLE', /couldn’t complete the authorization/],
    [
      'temporarily_unavailable',
      'temporarily_unavailable',
      'CONSENT_UNAVAILABLE',
      /couldn’t complete the authorization/,
    ],
    ['access_denied', 'access_denied', 'CONSENT_DENIED', /access wasn’t granted/],
    ['private-value', 'other', 'CONSENT_FAILED', /couldn’t complete the connection/],
  ] as const)(
    'ends a matching %s callback without linking or exposing provider details',
    async (value, error, problem, notice) => {
      const received = vi.fn();
      window.history.replaceState(
        {},
        '',
        '/bank-connections?error=' +
          value +
          '&error_description=private-description&code=ignored-code&state=nonce'
      );
      sessionStorage.setItem(consentKey, '8');
      const pending: BankConnection = { ...bank, provider: 'ENABLE_BANKING', authorizing: true };
      server.use(
        http.get(url, () =>
          HttpResponse.json({
            configured: true,
            connections: [
              received.mock.calls.length ? { ...pending, authorizing: false, problem } : pending,
            ],
            reviews: [],
          })
        ),
        http.post(url + '/8/continue', async ({ request }) => {
          received(await request.json());
          return new HttpResponse(null, { status: 204 });
        })
      );
      const queryClient = createTestQueryClient();
      renderWithProviders(<BankConnectionsPage />, { queryClient });
      expect(await screen.findByRole('alert')).toHaveTextContent(notice);
      expect(received).toHaveBeenCalledExactlyOnceWith({ state: 'nonce', error });
      expect(screen.getByText('Reconnection required')).toBeInTheDocument();
      expect(screen.queryByText('Waiting for bank authorization')).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(/private-description|private-value|ignored-code/);
      expect(
        JSON.stringify(
          queryClient
            .getMutationCache()
            .getAll()
            .map(m => m.state)
        )
      ).not.toMatch(/private-description|private-value|ignored-code|nonce/);
      expect(window.location.search).toBe('');
      expect(sessionStorage.getItem(consentKey)).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
      expect(await screen.findByRole('dialog', { name: 'Reconnect' })).toBeInTheDocument();
    }
  );

  it('leaves a pending consent untouched if an error callback has no state', async () => {
    window.history.replaceState(
      {},
      '',
      '/bank-connections?error=server_error&error_description=private-description'
    );
    sessionStorage.setItem(consentKey, '8');
    const received = vi.fn();
    showBank({ ...bank, provider: 'ENABLE_BANKING', authorizing: true });
    server.use(
      http.post(url + '/8/continue', () => {
        received();
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/authorization didn’t finish/);
    expect(await screen.findByText('Waiting for bank authorization')).toBeInTheDocument();
    expect(received).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?interrupted=true');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a failed code exchange once on the connection that needs to be retried', async () => {
    window.history.replaceState({}, '', '/bank-connections?code=spent&state=nonce');
    sessionStorage.setItem(consentKey, '8');
    const received = vi.fn();
    showBank({ ...bank, provider: 'ENABLE_BANKING', problem: 'CONSENT_FAILED' });
    server.use(
      http.post(url + '/8/continue', async ({ request }) => {
        received(await request.json());
        return HttpResponse.json({ error: 'CONSENT_FAILED' }, { status: 400 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await waitFor(() =>
      expect(received).toHaveBeenCalledExactlyOnceWith({ state: 'nonce', code: 'spent' })
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t complete the connection/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.location.search).toBe('');
  });

  it('sets the 30-day default and the latest selectable date on the reporting calendar', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-03-31T23:15:00Z'));
      const queryClient = createTestQueryClient();
      queryClient.setQueryData(['user', 'settings', 1], {
        userId: 1,
        dateFormat: 'DD/MM/YYYY',
        useDeviceTimezone: false,
        timezone: 'Europe/Paris',
      });
      showBank({ ...bank, accounts: [remote] });
      renderWithProviders(<BankConnectionsPage />, { queryClient });
      await userEvent.click(await screen.findByText(/1 account available to link/));
      const start = screen.getByRole('textbox', { name: 'Import from' });
      expect(start).toHaveValue('02/03/2026');
      await userEvent.clear(start);
      await userEvent.type(start, '02/04/2026');
      await userEvent.tab();
      expect(start).toHaveAccessibleDescription(/01\/04\/2026/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refreshes only the untouched start date when the reporting day changes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-03-31T23:15:00Z'));
      const queryClient = createTestQueryClient();
      const setZone = (timezone: string) =>
        queryClient.setQueryData(['user', 'settings', 1], {
          userId: 1,
          dateFormat: 'YYYY-MM-DD',
          useDeviceTimezone: false,
          timezone,
        });
      setZone('UTC');
      showBank({ ...bank, accounts: [remote] });
      renderWithProviders(<BankConnectionsPage />, { queryClient });
      await userEvent.click(await screen.findByText(/1 account available to link/));
      const start = screen.getByRole('textbox', { name: 'Import from' });
      expect(start).toHaveValue('2026-03-01');
      setZone('Asia/Tokyo');
      await waitFor(() => expect(start).toHaveValue('2026-03-02'));
      await userEvent.clear(start);
      await userEvent.type(start, '2026-02-11');
      setZone('UTC');
      await waitFor(() =>
        expect(document.querySelector('input[type=date]')).toHaveAttribute('max', '2026-03-31')
      );
      expect(start).toHaveValue('2026-02-11');
    } finally {
      vi.useRealTimers();
    }
  });

  it('requires an explicit currency after consent and resets the destination when it changes', async () => {
    const user = userEvent.setup();
    const select = vi.fn();
    window.history.replaceState({}, '', '/bank-connections?code=example&state=nonce');
    sessionStorage.setItem(consentKey, '8');
    showBank({
      ...bank,
      provider: 'ENABLE_BANKING',
      accounts: [{ ...remote, currency: 'XXX', balance: null, balanceAt: null }],
    });
    const fiat = { code: 'EUR', name: 'Euro', type: 'FIAT', isActive: true };
    const account = { id: 21, name: 'Spending', type: 'CHECKING', currency: 'EUR', isActive: true };
    server.use(
      http.post(url + '/8/continue', () => new HttpResponse(null, { status: 204 })),
      http.get('/api/v1/currencies', () =>
        HttpResponse.json([
          fiat,
          { ...fiat, code: 'CAD', name: 'Canadian dollar' },
          { ...fiat, code: 'XXX' },
          { ...fiat, code: 'ZZZ' },
          { ...fiat, code: 'USD', isActive: false },
          { ...fiat, code: 'BTC', type: 'CRYPTO' },
        ])
      ),
      http.get('/api/v1/accounts', () =>
        HttpResponse.json([account, { ...account, id: 25, name: 'Travel', currency: 'CAD' }])
      ),
      http.post(url + '/8/accounts', async ({ request }) => {
        select(await request.json());
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    const dialog = within(await screen.findByRole('dialog'));
    const currency = await dialog.findByRole('combobox', { name: 'Confirm currency for Current' });
    expect(currency).toHaveTextContent('Choose currency');
    expect(currency).toHaveAccessibleDescription(/bank statement/);
    expect(dialog.queryByText('XXX')).not.toBeInTheDocument();
    expect(dialog.getByRole('combobox', { name: /OpenFinance account/ })).toBeDisabled();
    expect(dialog.getByRole('button', { name: /Link and sync/ })).toBeDisabled();
    await user.click(currency);
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    await user.click(screen.getByRole('option', { name: /EUR/ }));
    await user.click(dialog.getByRole('combobox', { name: /Current in EUR/ }));
    expect(screen.queryByRole('option', { name: /Travel/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /Spending/ }));
    await user.click(currency);
    await user.click(screen.getByRole('option', { name: /CAD/ }));
    expect(dialog.getByRole('button', { name: /Link and sync/ })).toBeDisabled();
    const destination = dialog.getByRole('combobox', { name: /Current in CAD/ });
    expect(destination).toHaveTextContent('Leave unlinked');
    await user.click(destination);
    expect(screen.queryByRole('option', { name: /Spending/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /Travel/ }));
    await user.click(dialog.getByRole('button', { name: 'Link and sync 1 account' }));
    await waitFor(() =>
      expect(select).toHaveBeenCalledWith({
        accounts: [
          { key: 'remote', accountId: 25, confirmedCurrency: 'CAD', since: expect.any(String) },
        ],
        autoAdd: false,
      })
    );
  });

  it('keeps a multi-currency account unlinked while allowing a supported sibling', async () => {
    const user = userEvent.setup();
    const select = vi.fn();
    showBank({
      ...bank,
      provider: 'ENABLE_BANKING',
      accounts: [
        {
          ...remote,
          currency: 'XXX',
          balance: null,
          balanceAt: null,
          sync: { time: '2026-04-04T11:03:00Z', count: 0, problem: 'MULTIPLE_CURRENCIES' },
        },
        { ...remote, name: 'Reserve', key: 'second', type: 'SAVINGS' },
      ],
    });
    server.use(
      http.post(url + '/8/accounts', async ({ request }) => {
        select(await request.json());
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByText(/1 account available to link/));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('combobox', { name: /Current/ })).not.toBeInTheDocument();
    expect(dialog.getByRole('alert')).toHaveTextContent(/more than one currency for this account/i);
    await user.click(dialog.getByRole('combobox', { name: /Reserve/ }));
    await user.click(await screen.findByRole('option', { name: 'Create a new account' }));
    await user.click(dialog.getByRole('button', { name: 'Link and sync 1 account' }));
    await waitFor(() =>
      expect(select).toHaveBeenCalledWith({
        accounts: [{ key: 'second', name: 'Reserve', type: 'SAVINGS', since: expect.any(String) }],
        autoAdd: false,
      })
    );
  });

  it('shows conflicts only for the affected account and allows a retry', async () => {
    const blocked = {
      ...remote,
      accountId: 1,
      currency: 'GBP',
      balance: null,
      sync: { time: '2026-04-04T11:03:00Z', count: 0, problem: 'CURRENCY_CONFLICT' },
    };
    const healthy = {
      ...remote,
      key: 'other',
      accountId: 2,
      name: 'Reserve',
      currencyConfirmedManually: true,
    };
    const connection = { ...bank, accounts: [blocked, healthy] };
    showBank(connection);
    expect(bankSyncStatus(connection)).toBe('attention');
    expect(bankSyncStatus(connection, blocked)).toBe('attention');
    expect(bankSyncStatus(connection, healthy)).toBe('ready');
    renderWithProviders(<BankConnectionsPage />);
    const current = within(await screen.findByRole('group', { name: 'Current' }));
    expect(current.getByRole('alert')).toHaveTextContent(/reported a different currency/);
    expect(current.getByRole('button', { name: /Sync Current/ })).toBeEnabled();
    const reserve = within(screen.getByRole('group', { name: 'Reserve' }));
    expect(reserve.queryByRole('alert')).not.toBeInTheDocument();
    expect(reserve.getByText(/confirmed manually/i)).toBeVisible();
  });

  it('prevents assigning two sources to one ledger and excludes ineligible accounts', async () => {
    const user = userEvent.setup();
    const selected = vi.fn();
    const ledger = { id: 1, name: 'Wallet', currency: 'EUR', type: 'CHECKING', isActive: true };
    showBank({
      ...bank,
      accounts: [
        {
          ...remote,
          key: 'mapped',
          accountId: 5,
          name: 'Linked',
          ledgerBalance: '12.00',
          difference: '-1.95',
        },
        remote,
        { ...remote, key: 'second', name: 'Reserve', type: 'SAVINGS' },
      ],
    });
    server.use(
      http.get('/api/v1/accounts', () =>
        HttpResponse.json([
          ledger,
          { ...ledger, id: 2, name: 'Closed', isActive: false },
          { ...ledger, id: 3, name: 'Dollars', currency: 'USD' },
          { ...ledger, id: 4, name: 'Credit card', type: 'CREDIT_CARD' },
          { ...ledger, id: 5, name: 'Already linked' },
          { ...ledger, id: 6, name: 'Portfolio', type: 'INVESTMENT' },
          { ...ledger, id: 7, name: 'Cash', type: 'CASH' },
          { ...ledger, id: 8, name: 'Loan', type: 'LOAN' },
        ])
      ),
      http.post(url + '/8/accounts', async ({ request }) => {
        selected(await request.json());
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByText(/2 accounts available to link/));
    const source = screen.getByRole('combobox', { name: /Current/ });
    const reserve = screen.getByRole('combobox', { name: /Reserve/ });
    await user.click(source);
    expect(await screen.findByRole('option', { name: /Wallet/ })).toBeVisible();
    expect(screen.getAllByRole('option')).toHaveLength(3);
    await user.click(screen.getByRole('option', { name: /Wallet/ }));
    await user.click(reserve);
    expect(screen.queryByRole('option', { name: /Wallet/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'Create a new account' }));
    const automatic = screen.getByRole('switch', { name: 'Automatically add to ledger' });
    expect(automatic).not.toBeChecked();
    await user.click(automatic);
    await user.click(screen.getByRole('button', { name: 'Link and sync 2 accounts' }));
    await waitFor(() =>
      expect(selected).toHaveBeenCalledWith({
        autoAdd: true,
        accounts: [
          { key: 'remote', accountId: 1, since: expect.any(String) },
          { key: 'second', name: 'Reserve', type: 'SAVINGS', since: expect.any(String) },
        ],
      })
    );
  });

  it.each([
    ['LOCKED_SAVINGS', 'Locked Capital'],
    ['OTHER', 'Other'],
  ])(
    'can link an existing %s account and override the suggested type for a new one',
    async (type, label) => {
      const user = userEvent.setup();
      const selected = vi.fn();
      showBank({
        ...bank,
        accounts: [remote, { ...remote, key: 'second', name: 'Reserve', type: 'SAVINGS' }],
      });
      server.use(
        http.get('/api/v1/accounts', () =>
          HttpResponse.json([{ id: 7, name: 'Existing', type, currency: 'EUR', isActive: true }])
        ),
        http.post(url + '/8/accounts', async ({ request }) => {
          selected(await request.json());
          return new HttpResponse(null, { status: 204 });
        })
      );
      renderWithProviders(<BankConnectionsPage />);
      await user.click(await screen.findByText(/2 accounts available to link/));
      await user.click(screen.getByRole('combobox', { name: /Current/ }));
      const existing = await screen.findByRole('option', { name: /Existing/ });
      expect(existing).toHaveTextContent(label);
      await user.click(existing);
      await user.click(screen.getByRole('combobox', { name: /Reserve/ }));
      await user.click(await screen.findByRole('option', { name: 'Create a new account' }));
      const picker = screen.getByRole('combobox', { name: 'Account type' });
      expect(picker).toHaveValue('SAVINGS');
      expect(
        within(picker)
          .getAllByRole('option')
          .map(option => option.textContent)
      ).toEqual(['Checking', 'Savings', 'Locked Capital', 'Other']);
      await user.selectOptions(picker, type);
      await user.click(screen.getByRole('button', { name: 'Link and sync 2 accounts' }));
      await waitFor(() =>
        expect(selected).toHaveBeenCalledWith({
          autoAdd: false,
          accounts: [
            { key: 'remote', accountId: 7, since: expect.any(String) },
            { key: 'second', name: 'Reserve', type, since: expect.any(String) },
          ],
        })
      );
    }
  );

  it('opens the active import from the sync result while categorization is running', async () => {
    const user = userEvent.setup();
    const path = '/api/v1/import/sessions/23';
    const batch = {
      id: 23,
      accountId: 7,
      count: 3,
      name: 'Sophtron · 2026-04-03',
      importing: true,
    };
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(['user', 'settings', 1], { userId: 1, dateFormat: 'MM/DD/YYYY' });
    let linked = false;
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          connections: [
            { ...bank, autoAdd: true, accounts: [{ ...remote, accountId: linked ? 7 : null }] },
          ],
          reviews: linked ? [batch] : [],
        })
      ),
      http.post(url + '/8/accounts', () => {
        linked = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get(path, () =>
        HttpResponse.json({
          id: batch.id,
          accountId: batch.accountId,
          fileName: batch.name,
          fileFormat: 'BANK',
          status: 'IMPORTING',
          totalTransactions: batch.count,
        })
      ),
      http.get(path + '/progress', () =>
        HttpResponse.json({ phase: 'AI_CATEGORIZING', processed: 1, total: batch.count })
      )
    );
    renderWithProviders(<BankConnectionsPage />, { queryClient });
    await user.click(await screen.findByText(/1 account available to link/));
    await user.click(screen.getByRole('combobox', { name: /Current/ }));
    await user.click(await screen.findByRole('option', { name: 'Create a new account' }));
    await user.click(screen.getByRole('button', { name: 'Link and sync 1 account' }));
    const result = await screen.findByRole('dialog', { name: 'Sync result' });
    await user.click(within(result).getByRole('button', { name: 'View progress' }));
    expect(await screen.findByText(/AI categorization in progress \(1\/3\)/)).toBeVisible();
    expect(screen.getByText(/AI categorization in progress/).parentElement).toHaveTextContent(
      'Sophtron · 04/03/2026'
    );
    expect(window.location.search).toBe('?review=23');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('only applies the institution picker to new accounts and respects corrections and opt-outs', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    const existing = { id: 25, name: 'Local Bank', country: 'FR', ambiguous: false };
    const missing = { ...existing, id: null, name: 'New Credit Union' };
    const ambiguous = { ...missing, name: 'Shared Bank', ambiguous: true };
    showBank({
      ...bank,
      provider: 'SIMPLEFIN',
      name: 'BankSync',
      accounts: [
        { ...remote, institution: missing },
        { ...remote, key: 'reserve', name: 'Reserve', institution: ambiguous },
        { ...remote, key: 'cash', name: 'Cash', institution: existing },
      ],
    });
    server.use(
      http.get('/api/v1/institutions', () =>
        HttpResponse.json([
          { ...existing, bic: 'LOCLFRPP' },
          { ...existing, id: 26, country: 'DE', bic: 'LOCLDEFF' },
        ])
      ),
      http.post(url + '/8/accounts', async ({ request }) => {
        submit(await request.json());
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByText(/3 accounts available to link/));
    expect(screen.queryByRole('combobox', { name: /Institution for/ })).not.toBeInTheDocument();
    for (const name of ['Current', 'Reserve', 'Cash']) {
      await user.click(
        screen.getByRole('combobox', { name: new RegExp('OpenFinance account for ' + name) })
      );
      await user.click(await screen.findByRole('option', { name: 'Create a new account' }));
    }
    const picker = (name: string) =>
      screen.getByRole('combobox', { name: 'Institution for ' + name });
    expect(picker('Current')).toHaveTextContent('New Credit Union');
    expect(screen.getByText('This institution will be added to your list.')).toBeVisible();
    expect(picker('Reserve')).toHaveTextContent('No institution');
    expect(screen.getByText(/Several institutions match Shared Bank/)).toBeVisible();
    await user.click(picker('Reserve'));
    await user.type(screen.getByRole('combobox', { name: 'Search institutions' }), 'loc');
    await user.click(screen.getByRole('option', { name: /Local Bank.*LOCLFRPP/ }));
    expect(picker('Reserve')).toHaveTextContent('Local Bank');
    expect(picker('Reserve')).toHaveAccessibleDescription('FR · LOCLFRPP');
    expect(picker('Cash')).toHaveTextContent('Local Bank');
    await user.click(picker('Cash'));
    await user.click(screen.getByRole('option', { name: 'No institution' }));
    await user.click(screen.getByRole('button', { name: 'Link and sync 3 accounts' }));
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith({
        autoAdd: false,
        accounts: [
          { key: 'remote', name: 'Current', type: 'CHECKING', since: expect.any(String) },
          {
            key: 'reserve',
            name: 'Reserve',
            type: 'CHECKING',
            institutionId: 25,
            since: expect.any(String),
          },
          {
            key: 'cash',
            name: 'Cash',
            type: 'CHECKING',
            skipInstitution: true,
            since: expect.any(String),
          },
        ],
      })
    );
  });

  it('shows the latest sync total and each saved review count in its button', async () => {
    const user = userEvent.setup();
    let linked = false;
    const review = { id: 23, accountId: 7, count: 8, name: 'Earlier draft', importing: false };
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          connections: [
            {
              ...bank,
              lastCount: linked ? 1 : 0,
              accounts: [
                { ...remote, accountId: 7 },
                {
                  ...remote,
                  key: 'other',
                  name: 'Reserve',
                  accountId: linked ? 8 : null,
                },
              ],
            },
          ],
          reviews: linked
            ? [review, { ...review, id: 24, accountId: 8, name: 'Reserve', count: 1 }]
            : [review],
        })
      ),
      http.post(url + '/8/accounts', () => {
        linked = true;
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByText(/1 account available to link/));
    await user.click(screen.getByRole('combobox', { name: /Reserve/ }));
    await user.click(await screen.findByRole('option', { name: 'Create a new account' }));
    await user.click(screen.getByRole('button', { name: 'Link and sync 1 account' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Sync result' }));
    const [existing, added] = dialog.getAllByRole('listitem');
    expect(dialog.getByRole('status')).toHaveTextContent('1 new transaction');
    expect(dialog.getAllByText(/new transaction/)).toHaveLength(1);
    expect(dialog.getAllByText('EUR')).toHaveLength(2);
    expect(within(existing).getByRole('button', { name: 'Review 8 transactions' })).toBeVisible();
    expect(within(added).getByRole('button', { name: 'Review 1 transaction' })).toBeVisible();
  });

  it.each([1, 2])(
    'routes a pending banner for %i review batches to the right destination',
    async count => {
      const user = userEvent.setup();
      const reviews = Array.from({ length: count }, (_, i) => ({
        id: 17 + i,
        accountId: 7,
        name: 'Bank',
        count: 2,
        importing: false,
      }));
      server.use(
        http.get(url, () => HttpResponse.json({ configured: true, connections: [], reviews }))
      );
      renderWithProviders(<PendingBankReviews />);
      expect(await screen.findByText(count * 2 + ' bank transactions to review')).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Review transactions' }));
      expect(window.location.search).toBe(count === 1 ? '?review=17' : '');
    }
  );
});

describe('Saved bank reviews', () => {
  const path = '/api/v1/import/sessions/17';
  const review = {
    id: 17,
    accountId: 7,
    fileFormat: 'BANK',
    fileName: 'SimpleFIN',
    status: 'REVIEWING',
    readyForReview: true,
    terminal: false,
    totalTransactions: 1,
    metadata: '{}',
  };
  const entry = {
    lineNumber: 1,
    referenceNumber: 'immutable',
    transactionDate: '2026-03-26',
    amount: '-5.00',
    currency: 'EUR',
    payee: 'Test bakery',
    memo: 'Already edited',
    validationErrors: [],
    splits: [],
    tags: [],
  };

  const bankOpening = {
    date: '2026-03-01',
    reported: '90.48',
    reportedAt: '2026-03-27T00:00:00Z',
    net: '-5.00',
    estimate: '95.48',
    priorCount: 0,
  };

  beforeEach(() => {
    window.history.replaceState({}, '', '/bank-connections?review=17');
    showBank();
    server.use(
      http.get(path, () => HttpResponse.json(review)),
      http.get(path + '/review', () => HttpResponse.json([entry])),
      http.get(path + '/progress', () => HttpResponse.json({}))
    );
  });

  it('shows the number to post separately from transactions that will be skipped', async () => {
    server.use(
      http.get(path, () => HttpResponse.json({ ...review, totalTransactions: 3 })),
      http.get(path + '/review', () =>
        HttpResponse.json([
          entry,
          { ...entry, lineNumber: 2, referenceNumber: 'second' },
          { ...entry, lineNumber: 3, referenceNumber: 'duplicate', potentialDuplicate: true },
        ])
      )
    );
    renderWithProviders(<BankConnectionsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Post 2 transactions' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('2 transactions will be posted');
    expect(dialog).toHaveTextContent('1 transaction will be skipped and won’t be offered again.');
    expect(within(dialog).getByRole('button', { name: 'Post' })).toBeVisible();
  });

  it('finishes the review without offering to post when only duplicates remain', async () => {
    server.use(
      http.get(path + '/review', () => HttpResponse.json([{ ...entry, potentialDuplicate: true }]))
    );
    renderWithProviders(<BankConnectionsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Finish review' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('No transactions will be posted');
    expect(within(dialog).getByRole('button', { name: 'Finish review' })).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: 'Post' })).not.toBeInTheDocument();
  });

  it('uses the reporting calendar for the review heading, opening and transaction dates', async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(['user', 'settings', 1], {
      userId: 1,
      dateFormat: 'DD/MM/YYYY',
      useDeviceTimezone: false,
      timezone: 'America/New_York',
    });
    server.use(
      http.get(path, () =>
        HttpResponse.json({
          ...review,
          fileName: 'SimpleFIN · 2026-03-27',
          metadata: JSON.stringify({ fileCurrency: 'EUR', bankOpening }),
        })
      )
    );
    renderWithProviders(<BankConnectionsPage />, { queryClient });
    expect(await screen.findByText('Opening balance on 01/03/2026')).toBeVisible();
    expect(screen.getByText('26/03/2026 08:00 PM')).toBeVisible();
    expect(screen.getByRole('cell', { name: '26/03/2026' })).toBeVisible();
    expect(screen.getByText('SimpleFIN · 27/03/2026')).toBeVisible();
  });

  it('saves precise opening balance edits with the draft and keeps the original estimate', async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    const draft = {
      ...review,
      metadata: JSON.stringify({ fileCurrency: 'EUR', bankOpening, bankOpeningBalance: '99.12' }),
    };
    server.use(
      http.get(path, () => HttpResponse.json(draft)),
      http.put(path + '/review', async ({ request }) => {
        save(await request.json());
        return HttpResponse.json(draft);
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    const amount = await screen.findByLabelText('Opening balance (EUR)');
    expect(amount).toHaveValue('99.12');
    await user.click(screen.getByRole('button', { name: 'Use estimate' }));
    expect(amount).toHaveValue('95.48');
    await user.clear(amount);
    await user.type(amount, '-10.123456789012345678');
    await user.click(screen.getByRole('button', { name: 'Save for later' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          bankOpeningBalance: '-10.123456789012345678',
          transactions: [expect.objectContaining({ amount: '-5.00' })],
        })
      )
    );
  });

  it('offers the account review directly when a user watches automatic posting finish', async () => {
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          configured: true,
          connections: [],
          reviews: [],
          unconfirmedByAccount: { 7: 3, 8: 2 },
        })
      ),
      http.get(path, () =>
        HttpResponse.json({
          ...review,
          status: 'COMPLETED',
          terminal: true,
          readyForReview: false,
          totalTransactions: 3,
          importedCount: 3,
          skippedCount: 0,
        })
      )
    );
    renderWithProviders(<BankConnectionsPage />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Review 3 posted transactions' })
    );
    expect(window.location.search).toBe('?review=posted&accountId=7');
  });

  it('waits for the saved bank rows before reopening a draft in the same tab', async () => {
    const user = userEvent.setup();
    const draft = { ...entry, category: 'Bakeries' };
    const reviews = [{ id: 17, accountId: 7, name: 'SimpleFIN', count: 1, importing: false }];
    let saved: typeof draft | undefined;
    const reload = deferredResponse();
    server.use(
      http.get(url, () => HttpResponse.json({ configured: true, connections: [], reviews })),
      http.get('/api/v1/categories', () =>
        HttpResponse.json([
          { id: 1, name: 'Food' },
          { id: 2, name: 'Bakeries', parentId: 1 },
        ])
      ),
      http.put(path + '/review', async ({ request }) => {
        const body = (await request.json()) as { transactions: (typeof draft)[] };
        saved = body.transactions[0];
        return HttpResponse.json(review);
      }),
      http.get(path + '/review', async () => {
        if (!saved) return HttpResponse.json([draft]);
        await reload.pending;
        return HttpResponse.json([{ ...saved, potentialDuplicate: true }]);
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await screen.findByText(entry.memo);
    await user.click(screen.getByRole('button', { name: 'Edit transaction' }));
    const notes = screen.getByRole('textbox', { name: 'Notes' });
    await user.clear(notes);
    await user.type(notes, 'Updated note');
    await user.click(screen.getByTitle('Save'));
    await user.click(screen.getByRole('button', { name: 'Save for later' }));
    await user.click(await screen.findByRole('button', { name: 'Review transactions' }));
    try {
      expect(saved).toMatchObject({ category: 'Food:Bakeries', memo: 'Updated note' });
      expect(await screen.findByText('Preparing your transactions for review')).toBeVisible();
      expect(screen.queryByText(entry.memo)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /^Post \d+ transactions?/ })
      ).not.toBeInTheDocument();
    } finally {
      reload.release();
    }
    expect(await screen.findByText('Updated note')).toBeVisible();
    expect(screen.getByText('Duplicate')).toBeVisible();
  });

  it('rejects invalid opening drafts and shows the chosen amount on approval', async () => {
    const user = userEvent.setup();
    const draft = { ...review, metadata: JSON.stringify({ fileCurrency: 'EUR', bankOpening }) };
    server.use(http.get(path, () => HttpResponse.json(draft)));
    renderWithProviders(<BankConnectionsPage />);
    const amount = await screen.findByLabelText('Opening balance (EUR)');
    const approve = screen.getByRole('button', { name: 'Post 1 transaction' });
    await user.type(amount, 'abc');
    await user.click(approve);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.clear(amount);
    await user.type(amount, '13.24');
    await user.click(approve);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Opening balance on/);
    expect(dialog).toHaveTextContent('13.24');
  });

  it('approves a correction without adding any transactions', async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    const fetchReview = vi.fn(() => HttpResponse.json([]));
    const approval = deferredResponse();
    const draft = {
      ...review,
      totalTransactions: 0,
      metadata: JSON.stringify({
        fileCurrency: 'EUR',
        bankOpening: { ...bankOpening, priorCount: 1 },
      }),
    };
    let completed = false;
    const session = () =>
      completed ? { ...draft, status: 'COMPLETED', readyForReview: false, terminal: true } : draft;
    const confirm = vi.fn(async () => {
      await approval.pending;
      completed = true;
      return HttpResponse.json(session());
    });
    server.use(
      http.get(path, () => HttpResponse.json(session())),
      http.get(path + '/review', fetchReview),
      http.put(path + '/review', async ({ request }) => {
        save(await request.json());
        return HttpResponse.json(session());
      }),
      http.post(path + '/confirm', confirm)
    );
    renderWithProviders(<BankConnectionsPage />);
    const set = await screen.findByRole('button', { name: 'Set opening balance' });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByText('Net imported activity')).toBeVisible();
    await user.click(set);
    const prompt = await screen.findByRole('dialog');
    expect(prompt).toHaveTextContent(/won’t add income or expenses/);
    await user.click(within(prompt).getByRole('button', { name: 'Set opening balance' }));
    try {
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
      expect(prompt).toBeVisible();
    } finally {
      approval.release();
    }
    expect(await screen.findByRole('status')).toHaveTextContent(/No transactions were added/);
    expect(fetchReview).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ transactions: [], bankOpeningBalance: '95.48' })
    );
  });

  it('refuses to open a file upload as a bank review', async () => {
    const read = vi.fn();
    server.use(
      http.get(path, () => HttpResponse.json({ ...review, fileFormat: 'CSV' })),
      http.get(path + '/review', () => {
        read();
        return HttpResponse.json([]);
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('This bank review is unavailable.');
    expect(read).not.toHaveBeenCalled();
  });

  it('offers the saved edits after rollback and requires confirmation before dismissal', async () => {
    const user = userEvent.setup();
    const dismiss = vi.fn();
    server.use(
      http.get(path, () => HttpResponse.json({ ...review, errorMessage: 'BANK_RETRY' })),
      http.post(path + '/cancel', () => {
        dismiss();
        return HttpResponse.json({
          ...review,
          status: 'CANCELLED',
          readyForReview: false,
          terminal: true,
        });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByText('Already edited')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn’t finish the review/);
    await user.click(screen.getByRole('button', { name: 'Dismiss all' }));
    const prompt = await screen.findByRole('dialog');
    expect(prompt).toHaveTextContent(/will be added or offered again/);
    expect(dismiss).not.toHaveBeenCalled();
    await user.click(within(prompt).getByRole('button', { name: 'Dismiss all' }));
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('never approves stale rows when a save fails, and keeps the review available for retry', async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    const confirm = vi.fn();
    server.use(
      http.put(path + '/review', async ({ request }) => {
        save(await request.json());
        return HttpResponse.json({}, { status: 409 });
      }),
      http.post(path + '/confirm', () => {
        confirm();
        return HttpResponse.json({});
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Post 1 transaction' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Post' })
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/save your review/);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        transactions: [
          expect.objectContaining({ referenceNumber: 'immutable', memo: 'Already edited' }),
        ],
      })
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save for later' })).toBeEnabled();
  });
});
