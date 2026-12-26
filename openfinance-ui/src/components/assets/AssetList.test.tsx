import { openRecordActions, chooseRecordAction } from '@/test/record-actions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AssetList } from '@/components/assets/AssetList';
import type { Asset } from '@/types/asset';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import i18n from '@/test/i18n-test';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useViewStateStore } from '@/stores/viewState';

const bitcoin: Asset = {
  id: 1,
  userId: 1,
  name: 'Bitcoin',
  type: 'CRYPTO',
  symbol: 'BTC-USD',
  quantity: 1,
  purchasePrice: 70000,
  currentPrice: 73284.26,
  currency: 'EUR',
  purchaseDate: '2026-10-18',
  lastUpdated: '2026-10-20T12:00:00',
  createdAt: '2026-10-18T12:00:00',
  updatedAt: '2026-10-20T12:00:00',
  totalValue: 73284.26,
  totalCost: 70000,
  unrealizedGain: 3284.26,
  gainPercentage: 0.046918,
  holdingDays: 2,
};

describe('Asset column labels', () => {
  beforeEach(() => {
    mockAuthentication();
    useViewStateStore.getState().clear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('keeps the actions column named for screen readers without a visible heading', () => {
    renderWithProviders(<AssetList assets={[bitcoin]} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeEmptyDOMElement();
  });

  it('shows decorative logos in table rows and mobile cards while preserving detail actions', async () => {
    const logoSource = 'data:image/png;base64,cHJvdmlkZXI=';
    server.use(http.get('/api/v1/assets/1/logo', () => HttpResponse.json({ logo: logoSource })));
    const view = vi.fn();
    renderWithProviders(
      <AssetList assets={[bitcoin]} onEdit={vi.fn()} onDelete={vi.fn()} onView={view} />
    );
    const logos = await screen.findAllByAltText('');
    expect(logos).toHaveLength(2);
    for (const logo of logos) {
      expect(logo).toHaveAttribute('src', logoSource);
      view.mockClear();
      fireEvent.click(logo);
      expect(view).toHaveBeenCalledExactlyOnceWith(bitcoin);
    }
    for (const name of screen.getAllByRole('button', { name: 'Bitcoin', exact: true })) {
      view.mockClear();
      fireEvent.click(name);
      expect(view).toHaveBeenCalledExactlyOnceWith(bitcoin);
    }
  });

  it('links the account from both table rows and mobile cards without opening asset details', () => {
    const view = vi.fn();
    renderWithProviders(
      <AssetList
        assets={[{ ...bitcoin, accountId: 7, accountName: 'BTC account' }]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onView={view}
      />
    );
    const links = screen.getAllByRole('link', { name: 'BTC account' });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute('href', '/accounts?highlight=7');
      fireEvent.click(link, { ctrlKey: true });
    }
    expect(view).not.toHaveBeenCalled();
  });

  it('routes properties to their management view without offering generic deletion', async () => {
    const view = vi.fn();
    renderWithProviders(
      <AssetList
        assets={[{ ...bitcoin, type: 'REAL_ESTATE', name: 'Home' }]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onView={view}
      />
    );
    expect(
      (await openRecordActions()).queryByRole('menuitem', { name: /delete asset/i })
    ).not.toBeInTheDocument();
    await chooseRecordAction(/manage property/i);
    expect(view).toHaveBeenCalled();
  });

  it('keeps a zero-balance holding in the regular table with access to its details', () => {
    const view = vi.fn();
    const closed: Asset = {
      ...bitcoin,
      ownershipStatus: 'CLOSED',
      isActive: false,
      quantity: 0,
      totalValue: 0,
      unrealizedGain: -70000,
      gainPercentage: -1,
    };
    const { container } = renderWithProviders(
      <AssetList assets={[closed]} onEdit={vi.fn()} onDelete={vi.fn()} onView={view} />
    );
    expect(container.querySelector('details')).not.toBeInTheDocument();
    const row = screen.getByRole('row', { name: /Bitcoin/ });
    expect(screen.queryByText('No holdings')).not.toBeInTheDocument();
    expect(screen.queryByText('Inactive')).not.toBeInTheDocument();
    expect(within(row).getByRole('cell', { name: '0' })).toBeInTheDocument();
    expect(within(row).getByText('N/A')).toBeInTheDocument();
    fireEvent.click(row);
    expect(view).toHaveBeenCalledWith(closed);
  });

  it('keeps a rejected delete open and allows retry without losing the selected asset', async () => {
    const remove = vi
      .fn()
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: { data: { message: 'Reverse linked movements before deleting this holding.' } },
      })
      .mockResolvedValue(undefined);
    renderWithProviders(<AssetList assets={[bitcoin]} onEdit={vi.fn()} onDelete={remove} />);
    await chooseRecordAction(/delete asset/i, 0);
    await waitFor(() =>
      expect(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' })
      ).toBeEnabled()
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Reverse linked movements');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' })
      ).toBeEnabled()
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(remove).toHaveBeenNthCalledWith(2, bitcoin.id);
  });

  it('uses Prix d’achat for the French purchase column while retaining the total cost', async () => {
    await i18n.changeLanguage('fr');
    renderWithProviders(
      <AssetList
        assets={[{ ...bitcoin, quantity: 2, totalCost: 140000 }]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.getByRole('columnheader', { name: "Prix d'achat" })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Prix de revient' })).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Bitcoin/ })).toHaveTextContent(/140[,\s]?000/);
  });
  it.each(['name', 'type', 'currentValue', 'costBasis', 'gainLoss'])(
    'sorts financial holdings by %s in both directions without changing the source array',
    column => {
      const first: Asset = {
        ...bitcoin,
        id: 11,
        name: 'Alpha',
        type: 'CRYPTO',
        totalValue: 10,
        totalCost: 5,
        gainPercentage: 1,
      };
      const second: Asset = {
        ...bitcoin,
        id: 12,
        name: 'Zulu',
        type: 'STOCK',
        totalValue: 100,
        totalCost: 50,
        gainPercentage: 2,
      };
      const assets = [second, first];
      renderWithProviders(<AssetList assets={assets} onEdit={vi.fn()} onDelete={vi.fn()} />);
      const header = screen.getByRole('columnheader', {
        name: i18n.t(`table.${column}`, { ns: 'assets' }),
      });
      const sort = within(header).getByRole('button');
      fireEvent.click(sort);
      expect(header).toHaveAttribute('aria-sort', 'ascending');
      expect(screen.getAllByRole('row')[1]).toHaveTextContent('Alpha');
      fireEvent.click(sort);
      expect(header).toHaveAttribute('aria-sort', 'descending');
      expect(screen.getAllByRole('row')[1]).toHaveTextContent('Zulu');
      expect(assets).toEqual([second, first]);
    }
  );

  it('opens details and edits without triggering each other', async () => {
    const view = vi.fn();
    const edit = vi.fn();
    renderWithProviders(
      <AssetList assets={[bitcoin]} onEdit={edit} onDelete={vi.fn()} onView={view} />
    );
    await chooseRecordAction(/edit asset/i, 0);
    expect(edit).toHaveBeenCalledWith(bitcoin);
    expect(view).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('row', { name: /Bitcoin/ }));
    expect(view).toHaveBeenCalledWith(bitcoin);
  });

  it('shows the empty-state message when there are no holdings', () => {
    renderWithProviders(<AssetList assets={[]} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText(i18n.t('empty.noAssets', { ns: 'assets' }))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it.each([
    ['currentValue', 'totalValue'],
    ['costBasis', 'totalCost'],
    ['gainLoss', 'gainPercentage'],
  ] as const)(
    'sorts %s using exact values when numeric values are indistinguishable',
    (column, field) => {
      const lower = {
        ...bitcoin,
        id: 21,
        name: 'Lower',
        [field]: 9007199254740992,
        exactValues: { [field]: '9007199254740992.01' },
      };
      const higher = {
        ...lower,
        id: 22,
        name: 'Higher',
        exactValues: { [field]: '9007199254740992.02' },
      };
      renderWithProviders(
        <AssetList assets={[higher, lower]} onEdit={vi.fn()} onDelete={vi.fn()} />
      );
      const header = screen.getByRole('columnheader', {
        name: i18n.t(`table.${column}`, { ns: 'assets' }),
      });
      fireEvent.click(within(header).getByRole('button'));
      expect(screen.getAllByRole('row')[1]).toHaveTextContent('Lower');
      fireEvent.click(within(header).getByRole('button'));
      expect(screen.getAllByRole('row')[1]).toHaveTextContent('Higher');
    }
  );

  it('retains exact units and converted purchase costs in both layouts', () => {
    renderWithProviders(
      <AssetList
        assets={[
          {
            ...bitcoin,
            totalCost: 9007199254740992,
            quantity: 9007199254740992,
            currency: 'USD',
            baseCurrency: 'EUR',
            isConverted: true,
            exchangeRate: 1,
            exactValues: {
              totalCost: '9007199254740992.01',
              quantity: '9007199254740992.01',
              exchangeRate: '1.000000000000000001',
            },
          },
        ]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    const row = screen.getByRole('row', { name: /Bitcoin/ });
    // 9007199254740992.01 * 1.000000000000000001 rounds to .02 at display precision.
    expect(row).toHaveTextContent('9,007,199,254,740,992.02');
    expect(within(row).getByRole('cell', { name: '9,007,199,254,740,992.01' })).toBeInTheDocument();
    expect(screen.getAllByText(/9,007,199,254,740,992\.02/)).toHaveLength(2);
  });

  it('keeps equal sort values stable and places unknown returns before known returns', () => {
    const assets = [
      { ...bitcoin, id: 2, name: 'Known first', gainPercentage: 0 },
      { ...bitcoin, id: 3, name: 'Unknown first', gainPercentage: undefined },
      { ...bitcoin, id: 4, name: 'Unknown second', gainPercentage: undefined },
      { ...bitcoin, id: 5, name: 'Known second', gainPercentage: 0 },
    ];
    renderWithProviders(<AssetList assets={assets} onEdit={vi.fn()} onDelete={vi.fn()} />);
    fireEvent.click(
      screen.getByRole('button', { name: i18n.t('table.gainLoss', { ns: 'assets' }) })
    );
    const names = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map(row => row.querySelector('td')?.textContent);
    expect(names()).toEqual(['Unknown first', 'Unknown second', 'Known first', 'Known second']);
    fireEvent.click(
      screen.getByRole('button', { name: i18n.t('table.gainLoss', { ns: 'assets' }) })
    );
    expect(names()).toEqual(['Known first', 'Known second', 'Unknown first', 'Unknown second']);
  });

  it.each([undefined, false, true])(
    'renders an unlinked account name and active=%s without a broken link',
    isActive => {
      renderWithProviders(
        <AssetList
          assets={[
            {
              ...bitcoin,
              isActive,
              accountName: 'Imported brokerage',
              symbol: undefined,
              acquisitionType: 'PLANNED',
            },
          ]}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      );
      expect(screen.getAllByText('Imported brokerage')).toHaveLength(2);
      expect(screen.queryByRole('link', { name: 'Imported brokerage' })).not.toBeInTheDocument();
      expect(screen.queryAllByText('Inactive')).toHaveLength(isActive === false ? 2 : 0);
      expect(
        screen.getAllByText(i18n.t('form.acquisitionTypes.PLANNED', { ns: 'assets' })).length
      ).toBeGreaterThanOrEqual(2);
    }
  );

  it.each([new Error('Cannot remove this holding'), { unexpected: true }])(
    'shows the deletion error without navigating, and cancelling clears it',
    async error => {
      const view = vi.fn();
      const remove = vi.fn().mockRejectedValue(error);
      renderWithProviders(
        <AssetList assets={[bitcoin]} onEdit={vi.fn()} onDelete={remove} onView={view} />
      );
      await chooseRecordAction(/delete asset/i, 1);
      await waitFor(() =>
        expect(
          within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' })
        ).toBeEnabled()
      );
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        i18n.t('deleteError', { ns: 'assets' })
      );
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await chooseRecordAction(/delete asset/i, 0);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(view).not.toHaveBeenCalled();
    }
  );

  it('prevents duplicate deletion while the first request is pending', async () => {
    let finish!: () => void;
    const remove = vi.fn(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    renderWithProviders(<AssetList assets={[bitcoin]} onEdit={vi.fn()} onDelete={remove} />);
    await chooseRecordAction(/delete asset/i, 0);
    const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm).toBeDisabled());
    fireEvent.click(confirm);
    expect(remove).toHaveBeenCalledExactlyOnceWith(bitcoin.id);
    finish();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it.each([1, 999])('scrolls only when highlighted holding %s exists', async highlightedId => {
    renderWithProviders(
      <AssetList
        assets={[bitcoin]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        highlightedId={highlightedId}
      />
    );
    await new Promise(resolve => setTimeout(resolve, 350));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(highlightedId === 1 ? 1 : 0);
  });
});
