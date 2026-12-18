import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { directory } from '@/test/mocks/bank-directory';
import { server } from '@/test/mocks/server';
import { createTestQueryClient, mockAuthentication, renderWithProviders } from '@/test/test-utils';
import BankConnectionsPage from '@/pages/BankConnectionsPage';
import { serviceKeys } from '@/utils/bank-discovery';

const endpoint = '/api/v1/bank-connections';
const directoryUrl = '/bank-directory.json';
function open(country?: string) {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(['user', 'settings', 1], {
    userId: 1,
    country,
    dateFormat: 'DD/MM/YYYY',
  });
  renderWithProviders(<BankConnectionsPage />, { queryClient });
  return userEvent.setup();
}

beforeEach(() => {
  mockAuthentication();
  Element.prototype.scrollIntoView = vi.fn();
  window.history.replaceState({}, '', '/bank-connections');
  server.use(
    http.get('/api/v1/accounts', () => HttpResponse.json([])),
    http.get('/api/v1/institutions', () => HttpResponse.json([])),
    http.get(directoryUrl, () => HttpResponse.json(directory)),
    http.post(endpoint + '/discovery/:service', () =>
      HttpResponse.json({ banks: [], limited: false })
    ),
    http.get(endpoint, () => HttpResponse.json({ configured: true, connections: [], reviews: [] }))
  );
});

const search = () => screen.findByRole('combobox', { name: 'Bank name' });

async function choose(term: string, bank: RegExp, service: string) {
  const user = open('US');
  await user.type(await search(), term);
  await user.click(await screen.findByRole('option', { name: bank }));
  await user.click(screen.getByRole('button', { name: 'Connect with ' + service }));
  return user;
}

async function findEnableBankingBanks() {
  const user = open('FR');
  await user.click(await screen.findByRole('button', { name: 'Manual connection' }));
  await user.click(screen.getByRole('button', { name: 'Connect with Enable Banking' }));
  await user.type(screen.getByLabelText(/^Application ID/), 'app');
  await user.type(screen.getByLabelText(/^Private key/), 'test');
  await user.click(screen.getByRole('button', { name: 'Find banks' }));
  return user;
}

describe('Bank discovery dialog', () => {
  it('starts with one focused global search and discloses only listed providers after selection', async () => {
    const request = vi.fn();
    const lookup = vi.fn();
    server.use(
      http.get(directoryUrl, ({ request: req }) => {
        request({
          url: new URL(req.url).search,
          credentials: req.credentials,
          key: req.headers.get('X-Encryption-Key'),
          token: req.headers.get('Authorization'),
        });
        return HttpResponse.json(directory);
      }),
      http.post(endpoint + '/institutions', () => {
        lookup();
        return HttpResponse.json([]);
      })
    );
    const user = open('FR');
    const input = await search();
    expect(input).toHaveFocus();
    expect(
      screen.getByRole('button', { name: 'Enter only your bank’s name or BIC.' })
    ).toBeVisible();
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    expect(screen.getAllByRole('option', { name: /France/ })).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: /Bank country|SimpleFIN|Enable Banking/ })
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Manual connection' })).toBeVisible();
    await user.type(input, 'societe');
    expect(await screen.findByRole('option', { name: 'Société Générale France' })).toBeVisible();
    expect(document.querySelector('iframe')).toBeNull();
    await user.clear(input);
    await user.type(input, 'chase');
    await user.keyboard('{Enter}');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    await user.click(screen.getByRole('option', { name: /Chase United States/ }));
    const providers = screen.getAllByRole('button', { name: /^Connect with/ });
    expect(providers.map(p => p.getAttribute('aria-label'))).toEqual([
      'Connect with Sophtron',
      'Connect with Lunch Flow',
      'Connect with BankSync',
      'Connect with SimpleFIN Bridge',
    ]);
    expect(providers[0]).toHaveAccessibleDescription('Free for personal use');
    expect(providers[1]).toHaveAccessibleDescription('Paid subscription');
    expect(screen.getByText('Availability checked on 27/01/2026')).toBeVisible();
    expect(screen.queryByRole('link')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Change bank' }));
    expect(await search()).toHaveValue('chase');
    expect(await search()).toHaveFocus();
    await user.click(screen.getByRole('option', { name: /Chase United Kingdom/ }));
    expect(screen.getAllByRole('button', { name: /^Connect with/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Connect with BankSync' })).toBeVisible();
    expect(lookup).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ url: '', credentials: 'omit', key: null, token: null });
  });

  it('shows four local suggestions, restores them on clear and supports keyboard selection without a lookup', async () => {
    const lookup = vi.fn();
    server.use(
      http.get(directoryUrl, () =>
        HttpResponse.json({
          ...directory,
          banks: [
            ...directory.banks,
            ...['ABC', 'Riverside', 'Lake Bank', 'Central', 'First Bank'].map(name => ({
              country: 'US',
              name,
              listed: ['SOPHTRON'],
            })),
          ],
        })
      ),
      http.post(endpoint + '/discovery/:service', () => {
        lookup();
        return HttpResponse.json({ banks: [], limited: false });
      })
    );
    const user = open('us');
    const input = await search();
    expect(await screen.findAllByRole('option')).toHaveLength(4);
    expect(screen.getAllByRole('option', { name: /United States/ })).toHaveLength(4);
    expect(input).toHaveValue('');
    await user.type(input, 'a');
    expect(screen.getAllByRole('option').length).toBeGreaterThan(4);
    await user.clear(input);
    await user.type(input, 'societe');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await user.clear(input);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByRole('button', { name: 'Connect with Sophtron' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Connect with SimpleFIN Bridge' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Change bank' }));
    expect(await search()).toHaveFocus();
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('does not silently select a single suggestion when pressing Enter in a blank search', async () => {
    const user = open('GB');
    await screen.findByRole('option', { name: 'Chase United Kingdom' });
    await user.keyboard('{Enter}');
    expect(await search()).toHaveFocus();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getAllByRole('button', { name: /^Connect with/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Connect with BankSync' })).toBeVisible();
  });

  it('shows separate coverage dates if only one provider was refreshed', async () => {
    server.use(
      http.get(directoryUrl, () =>
        HttpResponse.json({
          ...directory,
          sources: {
            ...directory.sources,
            BANKSYNC: { ...directory.sources.BANKSYNC, checked: '2026-03-19' },
          },
        })
      )
    );
    const user = open('US');
    await user.type(await search(), 'Chase');
    await user.click(await screen.findByRole('option', { name: /Chase United States/ }));
    const details = screen.getByRole('button', { name: /Sophtron was checked on 27\/01\/2026/ });
    expect(details).toHaveAccessibleName(/BankSync was checked on 19\/03\/2026/);
  });

  it('supports keyboard selection and resolves a provider-specific bank name in the selected country', async () => {
    let requestBody: unknown;
    server.use(
      http.post(endpoint + '/institutions', async ({ request }) => {
        requestBody = await request.json();
        return HttpResponse.json([{ id: 'fresh', name: 'Boursorama Banque' }]);
      })
    );
    const user = open('US');
    await user.type(await search(), 'Boursorama');
    await screen.findByRole('option', { name: /BoursoBank France · Boursorama/ });
    await user.keyboard('{ArrowDown}{Enter}');
    await user.click(screen.getByRole('button', { name: 'Connect with Enable Banking' }));
    expect(screen.queryByRole('button', { name: 'Bank country' })).toBeNull();
    await user.type(screen.getByLabelText(/^Application ID/), 'app');
    await user.type(screen.getByLabelText(/^Private key/), 'test');
    await user.click(screen.getByRole('button', { name: 'Verify bank' }));
    expect(await screen.findByRole('combobox', { name: 'Bank' })).toHaveTextContent(
      'Boursorama Banque'
    );
    expect(requestBody).toEqual({
      provider: 'ENABLE_BANKING',
      country: 'FR',
      clientId: 'app',
      secret: 'test',
    });
    expect(screen.getByRole('button', { name: 'Continue to bank' })).toBeEnabled();
  });

  it.each(['AUTHORIZATION', 'INVALID_SETUP'])(
    'explains how to check the Enable Banking application when manual lookup fails with %s',
    async error => {
      server.use(
        http.post(endpoint + '/institutions', () => HttpResponse.json({ error }, { status: 400 }))
      );
      const user = await findEnableBankingBanks();

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/application ID.*PEM file.*Account Information/);
      expect(alert).not.toHaveTextContent(/token|reconnect/i);
      await user.clear(screen.getByLabelText(/^Application ID/));
      expect(screen.queryByRole('alert')).toBeNull();
    }
  );

  it('keeps the selected bank and explains an unverified Enable Banking link', async () => {
    server.use(
      http.post(endpoint + '/institutions', () =>
        HttpResponse.json([{ id: 'BBVA', name: 'BBVA' }])
      ),
      http.post(endpoint, () => HttpResponse.json({ error: 'INVALID_REDIRECT' }, { status: 400 }))
    );
    const user = await findEnableBankingBanks();
    await user.click(await screen.findByRole('combobox', { name: 'Bank' }));
    await user.click(await screen.findByRole('option', { name: 'BBVA' }));
    await user.click(screen.getByRole('button', { name: 'Continue to bank' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /authorization link from Enable Banking/
    );
    expect(screen.getByRole('combobox', { name: 'Bank' })).toHaveTextContent('BBVA');
    expect(screen.getByRole('button', { name: 'Continue to bank' })).toBeEnabled();
  });

  it.each(['Lunch Flow', 'BankSync', 'SimpleFIN Bridge'])(
    'asks for a setup token only after choosing %s and sends no search or directory data',
    async service => {
      const posted = vi.fn();
      server.use(
        http.post(endpoint, async ({ request }) => {
          posted(await request.json());
          return HttpResponse.json({ error: 'INVALID_SETUP' }, { status: 400 });
        })
      );
      const user = await choose('chase', /Chase United States/, service);
      const dialog = await screen.findByRole('dialog', { name: service });
      expect(within(dialog).getByRole('link')).toHaveAccessibleName(service + ' setup');
      await user.type(within(dialog).getByLabelText(/^SimpleFIN setup token/), 'demo-token');
      await user.click(within(dialog).getByRole('button', { name: 'Connect' }));
      await waitFor(() =>
        expect(posted).toHaveBeenCalledWith({ provider: 'SIMPLEFIN', secret: 'demo-token' })
      );
      await screen.findByRole('alert');
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(screen.getByRole('button', { name: 'Connect with Sophtron' }));
      expect(screen.queryByLabelText(/^Bank name/)).toBeNull();
      expect(screen.getByLabelText(/^Sophtron access key/)).toHaveValue('');
    }
  );

  it('uses the Sophtron search name, never auto-selects an ambiguous portal and clears bank credentials on back', async () => {
    const user = await choose('Navy', /Navy Federal Credit Union/, 'Sophtron');
    const lookup = vi.fn();
    server.use(
      http.post(endpoint + '/institutions', async ({ request }) => {
        lookup(await request.json());
        return HttpResponse.json([
          { id: 'card', name: 'Navy Federal Credit Union CC' },
          { id: 'login', name: 'Navy Federal' },
        ]);
      })
    );
    await user.type(screen.getByLabelText(/^Sophtron user ID/), 'demo');
    await user.type(screen.getByLabelText(/^Sophtron access key/), 'demo-key');
    await user.click(screen.getByRole('button', { name: 'Verify bank' }));
    const picker = await screen.findByRole('combobox', { name: 'Bank' });
    expect(lookup).toHaveBeenCalledWith({
      provider: 'SOPHTRON',
      clientId: 'demo',
      secret: 'demo-key',
      search: 'Navy Federal',
    });
    expect(picker).toHaveTextContent('Choose your bank');
    expect(screen.queryByLabelText(/^Bank username/)).toBeNull();
    await user.click(picker);
    await user.click(await screen.findByRole('option', { name: 'Navy Federal' }));
    await user.type(screen.getByLabelText(/^Bank username/), 'login-only');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Verify bank' }));
    expect(await screen.findByRole('combobox', { name: 'Bank' })).toHaveTextContent(
      'Choose your bank'
    );
    expect(screen.queryByLabelText(/^Bank username/)).toBeNull();
  });

  it('can select a single unknown-country portal with Enter and reports a stale listing', async () => {
    const user = open();
    await user.type(await search(), 'community');
    await screen.findByRole('option', { name: 'Community Union community.example' });
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('button', { name: 'Connect with Sophtron' }));
    server.use(http.post(endpoint + '/institutions', () => HttpResponse.json([])));
    await user.type(screen.getByLabelText(/^Sophtron user ID/), 'demo');
    await user.type(screen.getByLabelText(/^Sophtron access key/), 'demo-key');
    await user.click(screen.getByRole('button', { name: 'Verify bank' }));
    expect(await screen.findByText(/couldn’t find the selected bank/)).toBeVisible();
    expect(screen.queryByLabelText(/^Bank username/)).toBeNull();
  });

  it('opens every provider before typing and keeps manual setup independent of search results', async () => {
    const sent = vi.fn();
    server.use(
      http.post(endpoint + '/discovery/:service', () => {
        sent();
        return HttpResponse.json({ banks: [], limited: false });
      })
    );
    const user = open('FR');
    expect(await search()).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Manual connection' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getAllByRole('button', { name: /^Connect with/ })).toHaveLength(
      serviceKeys.length
    );
    for (const [provider, region] of [
      ['Enable Banking', /EU, Iceland, Liechtenstein and Norway.*Free for personal use/],
      ['Sophtron', /US and Canada.*Free for personal use/],
      ['Lunch Flow', /Brazil, New Zealand and parts of Asia.*Paid subscription/],
      ['BankSync', /Australia and New Zealand.*Paid subscription/],
      ['SimpleFIN Bridge', /US and Canada.*Paid subscription/],
    ] as const) {
      expect(
        screen.getByRole('button', { name: 'Connect with ' + provider })
      ).toHaveAccessibleDescription(region);
    }
    expect(screen.queryByText(/Availability checked/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await search()).toHaveFocus();
    await user.type(await search(), 'bours');
    await screen.findByRole('option', { name: /BoursoBank France/ });
    await user.click(screen.getByRole('button', { name: 'Manual connection' }));
    await user.click(screen.getByRole('button', { name: 'Connect with Sophtron' }));
    expect(screen.getByLabelText(/^Bank name/)).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await search()).toHaveValue('bours');
    expect(await screen.findByRole('option', { name: /BoursoBank France/ })).toBeVisible();
    expect(sent).not.toHaveBeenCalled();
  });

  it('allows manual recovery after no match without presenting guesses as supported banks', async () => {
    const user = open();
    await user.type(await search(), 'My unavailable bank');
    expect(await screen.findByText(/No matching bank/)).toBeVisible();
    expect(screen.queryByRole('option')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Manual connection' }));
    expect(screen.getByText(/Choose a provider that supports your bank/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await search()).toHaveValue('My unavailable bank');
  });

  it('lets the user switch to manual setup while the live search is still pending', async () => {
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => {
      finish = resolve;
    });
    const started = vi.fn();
    server.use(
      http.post(endpoint + '/discovery/:service', async () => {
        started();
        await waiting;
        return HttpResponse.json({
          banks: [{ name: 'Late result', country: 'GB' }],
          limited: false,
        });
      })
    );
    const user = open('GB');
    await user.type(await search(), 'Late result');
    await waitFor(() => expect(started).toHaveBeenCalled(), { timeout: 3000 });
    await user.click(screen.getByRole('button', { name: 'Manual connection' }));
    finish();
    expect(screen.queryByText(/Looking for matches/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Connect with SimpleFIN Bridge' }));
    expect(screen.getByLabelText(/^SimpleFIN setup token/)).toHaveValue('');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Late result');
  });

  it('keeps local hits and pasted setup tokens off the network', async () => {
    const sent = vi.fn();
    server.use(
      http.post(endpoint + '/discovery/:service', () => {
        sent();
        return HttpResponse.json({ banks: [], limited: false });
      })
    );
    const user = open('US');
    const input = await search();
    await user.type(input, 'Chase');
    await screen.findByRole('option', { name: /Chase United States/ });
    await new Promise(resolve => setTimeout(resolve, 600));
    await user.clear(input);
    await user.paste('aHR0cHM6Ly9leGFtcGxl');
    await new Promise(resolve => setTimeout(resolve, 600));
    expect(sent).not.toHaveBeenCalled();
  });

  it('queries all five providers on a miss and adds slower matches after bank selection', async () => {
    const sent = vi.fn();
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => {
      finish = resolve;
    });
    const result = { name: 'Aster Harbor', country: 'FR' };
    server.use(
      http.post(endpoint + '/discovery/:service', async ({ request, params }) => {
        sent(params.service, await request.json());
        if (params.service === 'ENABLE_BANKING') await waiting;
        return HttpResponse.json({
          banks: ['ENABLE_BANKING', 'LUNCH_FLOW'].includes(String(params.service)) ? [result] : [],
          limited: false,
        });
      })
    );
    const user = open('FR');
    await user.type(await search(), 'Aster Harbor');
    expect(await screen.findByText(/Looking for matches/)).toBeVisible();
    await user.click(
      await screen.findByRole('option', { name: 'Aster Harbor France' }, { timeout: 3000 })
    );
    expect(
      screen.getByRole('button', { name: 'Connect with Lunch Flow' })
    ).toHaveAccessibleDescription('Paid subscription');
    expect(screen.queryByRole('button', { name: 'Connect with Enable Banking' })).toBeNull();
    finish();
    const free = await screen.findByRole('button', { name: 'Connect with Enable Banking' });
    expect(free).toHaveAccessibleDescription('Free for personal use');
    expect(screen.getAllByRole('button', { name: /^Connect with/ })).toHaveLength(2);
    expect(screen.getByText('Availability checked just now')).toBeVisible();
    await user.click(free);
    expect(screen.getByLabelText(/^Application ID/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getAllByRole('button', { name: /^Connect with/ })).toHaveLength(2);
    for (const service of serviceKeys) {
      expect(sent).toHaveBeenCalledWith(service, { query: 'Aster Harbor', country: 'FR' });
    }
    expect(sent).toHaveBeenCalledTimes(5);
  });

  it('checks just the relevant incomplete listings for a selected local bank on request', async () => {
    const sent = vi.fn();
    server.use(
      http.get(directoryUrl, () =>
        HttpResponse.json({
          ...directory,
          sources: {
            ...directory.sources,
            SOPHTRON: { ...directory.sources.SOPHTRON, complete: true },
            BANKSYNC: { ...directory.sources.BANKSYNC, complete: true },
          },
        })
      ),
      http.post(endpoint + '/discovery/:service', async ({ params, request }) => {
        sent(params.service, await request.json());
        return HttpResponse.json({
          banks: [
            { name: 'BoursoBank', country: 'DE' },
            { name: 'Boursorama Banque', country: 'FR' },
            { name: 'BoursoBank Business', country: 'FR' },
          ],
          limited: false,
        });
      })
    );
    const user = open('US');
    await user.type(await search(), 'bours');
    await user.click(await screen.findByRole('option', { name: /BoursoBank France/ }));
    expect(sent).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Check other providers' }));
    const additional = await screen.findByRole('button', { name: 'Connect with Lunch Flow' });
    expect(additional).toHaveAccessibleDescription(/Paid subscription.*Checked just now/);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenCalledWith('LUNCH_FLOW', { query: 'BoursoBank', country: 'FR' });
    await user.click(additional);
    expect(screen.getByRole('dialog')).toHaveTextContent('Boursorama Banque · France');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Connect with Lunch Flow' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Change bank' }));
    expect(await search()).toHaveValue('bours');
    await user.click(await screen.findByRole('option', { name: /BoursoBank France/ }));
    expect(screen.queryByRole('button', { name: 'Connect with Lunch Flow' })).toBeNull();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('leaves other branches out of the selected bank’s provider list', async () => {
    server.use(
      http.post(endpoint + '/discovery/:service', () =>
        HttpResponse.json({
          banks: [
            { name: 'BoursoBank', country: 'DE' },
            { name: 'BoursoBank Business', country: 'FR' },
          ],
          limited: false,
        })
      )
    );
    const user = open('FR');
    await user.type(await search(), 'bours');
    await user.click(await screen.findByRole('option', { name: /BoursoBank France/ }));
    await user.click(screen.getByRole('button', { name: 'Check other providers' }));
    await screen.findByText(/No other providers/);
    expect(screen.getAllByRole('button', { name: /^Connect with/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Connect with Enable Banking' })).toBeVisible();
  });

  it('keeps successful results and retries only a failed provider', async () => {
    const sent = vi.fn();
    let available = false;
    server.use(
      http.post(endpoint + '/discovery/:service', ({ params }) => {
        sent(params.service);
        if (!available && params.service === 'BANKSYNC')
          return HttpResponse.json({}, { status: 503 });
        return HttpResponse.json({
          banks: ['SIMPLEFIN_BRIDGE', 'BANKSYNC'].includes(String(params.service))
            ? [{ name: 'Aster Harbor', region: 'US_CA' }]
            : [],
          limited: params.service === 'ENABLE_BANKING',
        });
      })
    );
    const user = open('US');
    await user.type(await search(), 'Aster Harbor');
    await screen.findByText(/Couldn’t check BankSync/, {}, { timeout: 3000 });
    expect(screen.getByText(/Some banks may be missing/)).toBeVisible();
    expect(
      screen.getByRole('option', { name: 'Aster Harbor United States or Canada' })
    ).toBeVisible();
    available = true;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(6));
    expect(sent).toHaveBeenLastCalledWith('BANKSYNC');
    await user.click(screen.getByRole('option', { name: /Aster Harbor/ }));
    expect(await screen.findByRole('button', { name: 'Connect with BankSync' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Connect with SimpleFIN Bridge' })).toBeVisible();
    expect(screen.queryByText(/Couldn’t check/)).toBeNull();
  });

  it('discards late results if a different term matches locally', async () => {
    const started = vi.fn();
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => {
      finish = resolve;
    });
    server.use(
      http.post(endpoint + '/discovery/:service', async () => {
        started();
        await waiting;
        return HttpResponse.json({
          banks: [{ name: 'Old Harbor', country: 'GB' }],
          limited: false,
        });
      })
    );
    const user = open('FR');
    const input = await search();
    await user.type(input, 'Old Harbor');
    await waitFor(() => expect(started).toHaveBeenCalledTimes(5), { timeout: 3000 });
    await user.clear(input);
    await user.type(input, 'societe');
    finish();
    expect(await screen.findByRole('option', { name: 'Société Générale France' })).toBeVisible();
    expect(screen.queryByText(/Old Harbor|Looking for matches/)).toBeNull();
  });

  it('can find a bank live if the bundled file fails to load', async () => {
    server.use(
      http.get(directoryUrl, () => new HttpResponse(null, { status: 404 })),
      http.post(endpoint + '/discovery/SOPHTRON', () =>
        HttpResponse.json({
          banks: [{ name: 'North Harbor', domain: 'north.example' }],
          limited: false,
        })
      )
    );
    const user = open();
    await user.type(await search(), 'North Harbor');
    await user.click(
      await screen.findByRole('option', { name: 'North Harbor north.example' }, { timeout: 3000 })
    );
    expect(screen.getByRole('button', { name: 'Connect with Sophtron' })).toBeVisible();
  });

  it('can reload a corrupt resource before a live search is sent', async () => {
    server.use(http.get(directoryUrl, () => HttpResponse.json({ version: 0 })));
    const user = open('FR');
    await screen.findByText(/Couldn’t load the list of banks/);
    await user.type(await search(), 'bourse');
    expect(screen.getByRole('button', { name: 'Manual connection' })).toBeVisible();
    server.use(http.get(directoryUrl, () => HttpResponse.json(directory)));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await user.clear(await search());
    await user.type(await search(), 'bours');
    expect(await screen.findByRole('option', { name: /BoursoBank/ })).toBeVisible();
  });

  it('limits rendered results while keeping later banks reachable', async () => {
    server.use(
      http.get(directoryUrl, () =>
        HttpResponse.json({
          ...directory,
          banks: Array.from({ length: 36 }, (_, i) => ({
            name: 'Regional Bank ' + i,
            country: 'IE',
            listed: ['LUNCH_FLOW'],
          })),
        })
      )
    );
    const user = open();
    await user.type(await search(), 'regional');
    expect(await screen.findAllByRole('option')).toHaveLength(30);
    await user.click(screen.getByRole('button', { name: /Show more banks/ }));
    expect(screen.getAllByRole('option')).toHaveLength(36);
  });
});
