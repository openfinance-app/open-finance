import type { ReactNode } from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import {
  mockAuthentication,
  renderWithProviders,
  createTestQueryClient,
  userEvent,
} from '@/test/test-utils';
import { AssetValuationHistory } from '@/components/assets/AssetValuationHistory';
import type { Asset, AssetValuationHistory as History } from '@/types/asset';

const { get, post, put, remove } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@/services/apiClient', () => ({ default: { get, post, put, delete: remove } }));
vi.mock('@/hooks/useReportingCalendar', () => ({ useToday: () => '2025-03-01' }));
vi.mock('@/hooks/useDateFormatter', () => ({
  useDateFormatter: () => ({ dateFormat: 'YYYY-MM-DD', date: (value: string) => value }),
}));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <>{children}</>,
  LineChart: () => <div>Value chart</div>,
  Line: () => null,
  XAxis: () => null,
  CartesianGrid: () => null,
  YAxis: () => null,
  Tooltip: () => null,
}));

const asset: Asset = {
  id: 8,
  userId: 1,
  name: 'Two bicycles',
  type: 'VEHICLE',
  isPhysical: true,
  quantity: 2,
  purchasePrice: 900,
  currentPrice: 750,
  currency: 'EUR',
  purchaseDate: '2024-01-01',
  lastUpdated: '',
  createdAt: '',
  updatedAt: '',
  totalCost: 1800,
  totalValue: 1500,
  unrealizedGain: -300,
  gainPercentage: -0.16,
  holdingDays: 425,
  valuationMode: 'MANUAL',
  automaticValue: 1590.41,
  depreciationBasis: 1800,
  depreciationRate: 12,
  residualPercent: 20,
  depreciatedValue: 1553.27,
  conditionAdjustedValue: 1553.27,
  automaticIncrease: 37.14,
};
const history: History = {
  currency: 'EUR',
  asOf: '2025-03-01',
  entries: [
    { id: 2, effectiveDate: '2025-03-01', valuationMode: 'MANUAL', value: 1500 },
    {
      id: 1,
      effectiveDate: '2024-08-01',
      valuationMode: 'AUTOMATIC',
      value: 1695,
      depreciationRate: 9.75,
      residualPercent: 30,
      depreciationBasis: 1800,
      condition: 'EXCELLENT',
    },
  ],
  points: [
    { date: '2024-01-01', valuationMode: 'MANUAL', value: 1800 },
    { date: '2025-03-01', valuationMode: 'MANUAL', value: 1500 },
  ],
};

describe('Physical asset valuation history', () => {
  beforeEach(() => {
    mockAuthentication();
    get.mockReset().mockResolvedValue({ data: history });
    post.mockReset().mockResolvedValue({ data: asset });
    put.mockReset().mockResolvedValue({ data: asset });
    remove.mockReset().mockResolvedValue({ data: asset });
  });
  afterEach(() => {
    localStorage.removeItem('open_finance_amounts_visible');
  });

  it('only shows the selected manual value and keeps the amount in net worth unambiguous', async () => {
    renderWithProviders(<AssetValuationHistory asset={asset} />);
    expect(await screen.findByText('Value in net worth')).toBeVisible();
    expect(screen.getByText('Value in net worth').parentElement).toHaveTextContent('1,500.00');
    expect(
      screen.queryByText(/1,590|Automatic estimate today|How is this estimated|% per year/)
    ).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('breaks down the automatic total on demand using the last confirmed price', async () => {
    const user = userEvent.setup();
    const entries = [
      {
        id: 2,
        effectiveDate: '2025-03-01',
        valuationMode: 'AUTOMATIC',
        value: 1590.41,
        depreciationBasis: 1800,
      },
      { id: 1, effectiveDate: '2024-08-01', valuationMode: 'MANUAL', value: 1700 },
    ];
    get.mockResolvedValue({
      data: {
        ...history,
        entries,
        points: [{ date: '2025-03-01', valuationMode: 'AUTOMATIC', value: 1590.41 }],
      },
    });
    renderWithProviders(
      <AssetValuationHistory
        asset={{ ...asset, valuationMode: 'AUTOMATIC', totalValue: 1590.41 }}
      />
    );
    const summary = await screen.findByText('How is this estimated?');
    expect(screen.getByText('Your valuation on 2024-08-01')).not.toBeVisible();
    await user.click(summary);
    expect(screen.getByText('Your valuation on 2024-08-01').parentElement).toHaveTextContent(
      '1,700.00'
    );
    expect(screen.getByText('Depreciation').parentElement).toHaveTextContent('146.73');
    expect(screen.getByText('Added value from improvements').parentElement).toHaveTextContent(
      '37.14'
    );
    expect(screen.getByText('Value in net worth').parentElement).toHaveTextContent('1,590.41');
    expect(post).not.toHaveBeenCalled();
  });

  it('focuses the total without a popup and still calculates an expression on Enter', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AssetValuationHistory asset={asset} />);
    await user.click(await screen.findByRole('button', { name: 'Add valuation' }));
    const amount = screen.getByLabelText('Total value (EUR)');
    expect(amount).toHaveFocus();
    expect(amount).not.toHaveAttribute('aria-description');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await user.keyboard('9+5{Enter}');
    expect(amount).toHaveValue('14');
    expect(post).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Add valuation' })).toHaveFocus();
  });

  it('sends an exact total and shows the next effective date for a backdated entry', async () => {
    const client = createTestQueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const user = userEvent.setup();
    renderWithProviders(<AssetValuationHistory asset={asset} />, { queryClient: client });
    await user.click(await screen.findByRole('button', { name: 'Add valuation' }));
    expect(screen.getByText('This will replace the valuation for this date.')).toBeVisible();
    expect(screen.getByText(/total for all 2 units/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Effective date'), { target: { value: '2024-05-01' } });
    expect(screen.getByText(/until the next valuation on 2024-08-01/)).toBeVisible();
    expect(screen.queryByText(/replace the valuation/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Total value (EUR)'), {
      target: { value: '1700.000000000000000001' },
    });
    await user.click(screen.getByRole('button', { name: 'Save valuation' }));
    expect(await screen.findByText('Valuation saved for 2024-05-01.')).toBeVisible();
    expect(post).toHaveBeenCalledWith(
      '/assets/8/valuations',
      { effectiveDate: '2024-05-01', valuationMode: 'MANUAL', value: '1700.000000000000000001' },
      { headers: { 'X-Encryption-Session': 'mock-encryption-key-67890' } }
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['dashboard'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['assets'] });
    expect(client.getQueryData(['assets', 'detail', 8])).toEqual(asset);
  });

  it('never sends a stale manual amount on an automatic switch', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AssetValuationHistory asset={asset} />);
    await user.click(await screen.findByRole('button', { name: 'Add valuation' }));
    fireEvent.change(screen.getByLabelText('Total value (EUR)'), { target: { value: '1000' } });
    await user.click(screen.getByRole('radio', { name: 'Automatic' }));
    expect(screen.queryByLabelText('Total value (EUR)')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save valuation' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/assets/8/valuations',
        {
          effectiveDate: '2025-03-01',
          valuationMode: 'AUTOMATIC',
        },
        expect.anything()
      )
    );
  });

  it('explains unavailable automatic depreciation and accepts zero for a manual value', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <AssetValuationHistory
        asset={{ ...asset, type: 'JEWELRY', automaticValue: null, depreciationBasis: null }}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Add valuation' }));
    await user.click(screen.getByRole('radio', { name: 'Automatic' }));
    expect(screen.getByText(/Edit the asset to set/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save valuation' })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'Manual' }));
    await user.click(screen.getByRole('button', { name: 'Save valuation' }));
    expect(await screen.findByText(/Enter zero or a positive total/)).toBeVisible();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Total value (EUR)'), { target: { value: '0' } });
    await user.click(screen.getByRole('button', { name: 'Save valuation' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/assets/8/valuations',
        { effectiveDate: '2025-03-01', valuationMode: 'MANUAL', value: '0' },
        expect.anything()
      )
    );
  });

  it('hides the plot and monetary values in privacy mode and keeps sold items read-only', async () => {
    localStorage.setItem('open_finance_amounts_visible', 'false');
    renderWithProviders(<AssetValuationHistory asset={{ ...asset, ownershipStatus: 'CLOSED' }} />);
    expect(await screen.findByText('Last estimate before sale')).toBeVisible();
    expect(screen.queryByText('Value chart')).not.toBeInTheDocument();
    for (const amount of screen.getAllByText(/1,500|1,695/)) {
      expect(amount).toHaveAttribute('aria-hidden', 'true');
      expect(amount).toHaveClass('blur-md');
    }
    expect(screen.queryByRole('button', { name: 'Add valuation' })).not.toBeInTheDocument();
    expect(screen.queryByText(/% per year/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Edit valuation|Delete valuation/ })
    ).not.toBeInTheDocument();
  });

  it('keeps unsaved input visible after a failed request and allows retry', async () => {
    post.mockRejectedValueOnce(new Error('Network error'));
    const user = userEvent.setup();
    renderWithProviders(<AssetValuationHistory asset={asset} />);
    await user.click(await screen.findByRole('button', { name: 'Add valuation' }));
    fireEvent.change(screen.getByLabelText('Total value (EUR)'), { target: { value: '900' } });
    await user.click(screen.getByRole('button', { name: 'Save valuation' }));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.getByLabelText('Total value (EUR)')).toHaveValue('900');
    await user.click(screen.getByRole('button', { name: 'Save valuation' }));
    expect(await screen.findByText('Valuation saved for 2025-03-01.')).toBeVisible();
  });

  it('edits the selected total in its row without losing precision or silently replacing another date', async () => {
    const user = userEvent.setup();
    const [current, previous] = history.entries;
    get.mockResolvedValue({
      data: {
        ...history,
        entries: [{ ...current, exactValues: { value: '1500.000000000000000001' } }, previous],
      },
    });
    renderWithProviders(<AssetValuationHistory asset={asset} />);
    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(within(row).getByRole('button', { name: /Edit valuation for/ })).toBeVisible();
      expect(within(row).getByRole('button', { name: /Delete valuation for/ })).toBeVisible();
    }
    await user.click(
      within(rows[0]).getByRole('button', { name: 'Edit valuation for 2025-03-01' })
    );
    const form = within(rows[0]).getByRole('form');
    expect(within(form).getByLabelText('Effective date')).toHaveValue('2025-03-01');
    expect(within(form).getByLabelText('Total value (EUR)')).toHaveValue(
      '1,500.000000000000000001'
    );
    fireEvent.change(screen.getByLabelText('Effective date'), { target: { value: '2024-08-01' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Another valuation uses this date/)).toBeVisible();
    expect(put).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Effective date'), { target: { value: '2024-11-02' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Valuation saved for 2024-11-02.')).toBeVisible();
    expect(put).toHaveBeenCalledWith(
      '/assets/8/valuations/2025-03-01?revision=2',
      { effectiveDate: '2024-11-02', valuationMode: 'MANUAL', value: '1500.000000000000000001' },
      { headers: { 'X-Encryption-Session': 'mock-encryption-key-67890' } }
    );
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps an existing schedule when moving its date without asking for depreciation settings', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AssetValuationHistory asset={asset} />);
    await user.click(await screen.findByRole('button', { name: 'Edit valuation for 2024-08-01' }));
    expect(screen.getByRole('radio', { name: 'Automatic' })).toBeChecked();
    expect(screen.getByText('Total on 2024-08-01')).toBeVisible();
    expect(screen.queryByLabelText(/Annual rate|Residual value|Condition/)).not.toBeInTheDocument();
    expect(screen.getByText(/schedule saved/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Effective date'), { target: { value: '2024-09-01' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/assets/8/valuations/2024-08-01?revision=1',
        {
          effectiveDate: '2024-09-01',
          valuationMode: 'AUTOMATIC',
        },
        expect.anything()
      )
    );
  });

  it('previews backdated increases only after the improvement date', async () => {
    const user = userEvent.setup();
    const points = [
      { date: '2024-01-01', valuationMode: 'MANUAL', value: 1800, automaticIncrease: 0 },
      { date: '2024-07-01', valuationMode: 'MANUAL', value: 1825, automaticIncrease: 25 },
      { date: '2025-02-01', valuationMode: 'MANUAL', value: 1850, automaticIncrease: 50 },
    ];
    get.mockResolvedValue({
      data: {
        ...history,
        points,
        entries: [
          history.entries[0],
          {
            ...history.entries[1],
            depreciationRate: null,
            residualPercent: null,
            condition: 'GOOD',
          },
        ],
      },
    });
    renderWithProviders(<AssetValuationHistory asset={{ ...asset, automaticIncrease: 50 }} />);
    await user.click(await screen.findByRole('button', { name: 'Edit valuation for 2024-08-01' }));
    fireEvent.change(screen.getByLabelText('Effective date'), { target: { value: '2025-01-01' } });
    expect(screen.getByText('Total on 2025-01-01').parentElement).toHaveTextContent('1,525.00');
    fireEvent.change(screen.getByLabelText('Effective date'), { target: { value: '2024-01-01' } });
    expect(screen.getByText('Total on 2024-01-01').parentElement).toHaveTextContent('1,800.00');
  });

  it('requires confirmation, lets the user cancel, reports delete errors and retries without deleting the asset', async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    renderWithProviders(<AssetValuationHistory asset={asset} />, { queryClient: client });
    const trash = await screen.findByRole('button', { name: 'Delete valuation for 2025-03-01' });
    await user.click(trash);
    expect(screen.getByText(/valuation from 2024-08-01/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(remove).not.toHaveBeenCalled();
    expect(trash).toHaveFocus();
    await user.click(trash);
    remove.mockRejectedValueOnce(new Error('Network failed'));
    await user.click(screen.getByRole('button', { name: 'Delete valuation' }));
    expect(await screen.findByRole('alert')).toBeVisible();
    get.mockResolvedValue({ data: { ...history, entries: history.entries.slice(1) } });
    await user.click(screen.getByRole('button', { name: 'Delete valuation' }));
    expect(await screen.findByText('Valuation deleted for 2025-03-01.')).toBeVisible();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(remove).toHaveBeenCalledWith('/assets/8/valuations/2025-03-01?revision=2', {
      headers: { 'X-Encryption-Session': 'mock-encryption-key-67890' },
    });
    for (const key of ['assets', 'dashboard', 'networth', 'history']) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
    }
  });

  it('unlocks the remaining rows if the valuation being edited disappears on refresh', async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    renderWithProviders(<AssetValuationHistory asset={asset} />, { queryClient: client });
    await user.click(await screen.findByRole('button', { name: 'Edit valuation for 2025-03-01' }));
    get.mockResolvedValue({ data: { ...history, entries: history.entries.slice(1) } });
    await client.invalidateQueries({ queryKey: ['assets', 'valuations', asset.id] });
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    const edit = screen.getByRole('button', { name: 'Edit valuation for 2024-08-01' });
    expect(edit).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent(/changed or was removed/);
    await user.click(edit);
    expect(screen.getByRole('radio', { name: 'Automatic' })).toBeChecked();
    expect(put).not.toHaveBeenCalled();
  });

  it('requires a new confirmation after a stale delete finds a newer valuation on the same day', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AssetValuationHistory asset={asset} />);
    const title = 'Delete valuation for 2025-03-01';
    await user.click(await screen.findByRole('button', { name: title }));
    const replacement = { ...history.entries[0], id: 3, value: 1600 };
    get.mockResolvedValue({ data: { ...history, entries: [replacement, history.entries[1]] } });
    remove.mockRejectedValueOnce({ isAxiosError: true, response: { status: 400 } });
    await user.click(screen.getByRole('button', { name: 'Delete valuation' }));
    expect(await screen.findByText(/changed or was removed/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Delete valuation' })).not.toBeInTheDocument();
    expect(remove).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: title }));
    await user.click(screen.getByRole('button', { name: 'Delete valuation' }));
    await waitFor(() =>
      expect(remove).toHaveBeenLastCalledWith(
        '/assets/8/valuations/2025-03-01?revision=3',
        expect.anything()
      )
    );
  });

  it('allows cancelling an inline edit with Escape and removing the sole legacy estimate', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({ data: { ...history, entries: [{ ...history.entries[0], id: null }] } });
    renderWithProviders(<AssetValuationHistory asset={asset} />);
    await user.click(await screen.findByRole('button', { name: 'Edit valuation for 2025-03-01' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit valuation for 2025-03-01' })).toHaveFocus();
    expect(put).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete valuation for 2025-03-01' }));
    expect(screen.getByText(/acquisition value applies/)).toBeVisible();
    get.mockResolvedValue({ data: { ...history, entries: [] } });
    await user.click(screen.getByRole('button', { name: 'Delete valuation' }));
    expect(await screen.findByText('No valuations recorded yet.')).toBeVisible();
    expect(remove).toHaveBeenCalledWith(
      '/assets/8/valuations/2025-03-01?revision=0',
      expect.anything()
    );
  });
});
