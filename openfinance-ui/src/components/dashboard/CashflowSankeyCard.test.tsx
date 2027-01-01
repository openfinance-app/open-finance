import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CashflowSankeyCard from './CashflowSankeyCard';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { useCashflowSankey } from '../../hooks/useDashboard';
import type { ICashflowSankey } from '@/types/dashboard';

const mockNavigate = vi.fn();
vi.mock('react-router', async importOriginal => {
  const actual = await importOriginal<typeof import('react-router')>();
  return { ...actual, useNavigate: () => mockNavigate };
});
vi.mock('../../hooks/useDashboard', () => ({ useCashflowSankey: vi.fn() }));
vi.mock('../ui/ConvertedAmount', () => ({
  ConvertedAmount: ({ amount }: { amount: number }) => <span>{amount}</span>,
}));

const mockUseCashflowSankey = vi.mocked(useCashflowSankey);

const sankeyData = {
  totalIncome: 1000,
  totalExpenses: 600,
  surplus: 400,
  incomeSources: [{ name: 'Salary', amount: 1000, categoryId: 5 }],
  expenseCategories: [
    { name: 'Groceries', amount: 400, categoryId: 7 },
    { name: 'Uncategorized', amount: 200, categoryId: null },
  ],
  period: 30,
};

describe('CashflowSankeyCard navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    mockUseCashflowSankey.mockReturnValue({
      data: sankeyData,
      isLoading: false,
      error: null,
    } as ReturnType<typeof useCashflowSankey>);
  });

  it('navigates to income transactions from the income pill', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <CashflowSankeyCard period={30} navDateRange={{ from: '2026-08-01', to: '2026-08-31' }} />
    );
    await user.click(screen.getByRole('button', { name: 'View income transactions' }));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/transactions?type=INCOME&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
    );
  });

  it('navigates to expense transactions from the expenses pill', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <CashflowSankeyCard period={30} navDateRange={{ from: '2026-08-01', to: '2026-08-31' }} />
    );
    await user.click(screen.getByRole('button', { name: 'View expense transactions' }));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/transactions?type=EXPENSE&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
    );
  });

  it('navigates by categoryId when a flow is clicked', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <CashflowSankeyCard period={30} navDateRange={{ from: '2026-08-01', to: '2026-08-31' }} />
    );
    await user.click(screen.getByRole('button', { name: 'View Salary transactions' }));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/transactions?categoryId=5&type=INCOME&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
    );
  });

  it('navigates with noCategory for the Uncategorized flow', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <CashflowSankeyCard period={30} navDateRange={{ from: '2026-08-01', to: '2026-08-31' }} />
    );
    await user.click(screen.getByRole('button', { name: 'View Uncategorized transactions' }));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/transactions?noCategory=1&type=EXPENSE&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
    );
  });
});

describe('CashflowSankeyCard comparison and zoom', () => {
  const range = { from: '2026-08-01', to: '2026-08-31' };
  const current: ICashflowSankey = {
    totalIncome: 1200,
    totalExpenses: 475,
    surplus: 725,
    period: 31,
    incomeSources: [{ name: 'Salary', categoryId: 5, amount: 1200 }],
    expenseCategories: [
      { name: 'Groceries', categoryId: 7, amount: 300 },
      { name: 'Uncategorized', categoryId: null, amount: 100 },
      { name: 'Transit', categoryId: 9, amount: 75 },
    ],
  };
  const previous: ICashflowSankey = {
    totalIncome: 1000,
    totalExpenses: 450,
    surplus: 550,
    period: 31,
    incomeSources: [{ name: 'Salary', categoryId: 5, amount: 1000 }],
    expenseCategories: [
      { name: 'Groceries', categoryId: 7, amount: 200 },
      { name: 'Uncategorized', categoryId: null, amount: 200 },
      { name: 'Travel', categoryId: 8, amount: 50 },
    ],
  };

  function mockPeriods(
    now = current,
    before = previous,
    error: Error | null = null,
    isLoading = false
  ) {
    mockUseCashflowSankey.mockImplementation(
      (_period, dateRange) =>
        ({
          data: dateRange?.to === range.to ? now : isLoading ? undefined : before,
          error: dateRange?.to === range.to ? null : error,
          isLoading: dateRange?.to === range.to ? false : isLoading,
        }) as ReturnType<typeof useCashflowSankey>
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    localStorage.setItem('open_finance_amounts_visible', 'true');
    mockPeriods();
  });

  it('shows signed amount and percentage changes, colored by income/expense direction', () => {
    renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
    expect(
      within(screen.getByRole('button', { name: 'View Groceries transactions' })).getByText(
        '(+$100.00/+50%)'
      )
    ).toHaveAttribute('fill', 'var(--color-error)');
    expect(screen.getByText('(+$200.00/+20%)')).toHaveAttribute('fill', 'var(--color-success)');
    expect(screen.getByText('(-$100.00/-50%)')).toHaveAttribute('fill', 'var(--color-success)');
    expect(
      screen.queryByRole('button', { name: 'View Travel transactions' })
    ).not.toBeInTheDocument();
    expect(screen.getByText('(+$75.00)')).toHaveAttribute('fill', 'var(--color-error)');
    expect(mockUseCashflowSankey).toHaveBeenCalledWith(
      30,
      { from: '2026-07-01', to: '2026-07-31' },
      true
    );
  });

  it('shows an income decrease in red', () => {
    mockPeriods({ ...current, incomeSources: [{ name: 'Salary', categoryId: 5, amount: 800 }] });
    renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
    expect(screen.getByText('(-$200.00/-20%)')).toHaveAttribute('fill', 'var(--color-error)');
  });

  it.each([false, true])(
    'keeps the same flows, canvas and zoom when toggling variations (no income: %s)',
    async noIncome => {
      const user = userEvent.setup();
      mockPeriods(noIncome ? { ...current, totalIncome: 0, incomeSources: [] } : current);
      renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
      const viewport = screen.getByRole('group', { name: 'Cash flow diagram' });
      const toggle = screen.getByRole('button', { name: 'Show/hide variations' });
      await user.click(toggle);
      fireEvent.wheel(viewport, { deltaY: 110, clientX: 100, clientY: 60 });

      const geometry = () => ({
        viewBox: viewport.querySelector('svg')?.getAttribute('viewBox'),
        transform: viewport.firstElementChild?.getAttribute('style'),
        shapes: Array.from(viewport.querySelectorAll('path, rect, line')).map(shape =>
          ['d', 'x', 'y', 'width', 'height', 'x1', 'x2', 'y1', 'y2'].map(attribute =>
            shape.getAttribute(attribute)
          )
        ),
        categories: within(viewport)
          .getAllByRole('button')
          .map(node => node.getAttribute('aria-label')),
      });
      const hiddenGeometry = geometry();
      await user.click(toggle);
      expect(geometry()).toEqual(hiddenGeometry);
      expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('86%');
      expect(
        screen.queryByRole('button', { name: 'View Travel transactions' })
      ).not.toBeInTheDocument();
      if (noIncome) {
        expect(
          screen.queryByRole('button', { name: 'View Salary transactions' })
        ).not.toBeInTheDocument();
      }
      expect(screen.getByText('(+$100.00/+50%)')).toBeInTheDocument();
    }
  );

  it('provides readable category variations on small screens', () => {
    const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    try {
      renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
      const list = screen.getByRole('list', { name: 'Category details' });
      const groceries = within(list).getByRole('button', { name: 'View Groceries transactions' });
      expect(groceries).toHaveTextContent('Groceries (+$100.00/+50%)');
      expect(within(groceries).getByText('$300.00')).toBeInTheDocument();
      const transit = within(list).getByRole('button', { name: 'View Transit transactions' });
      expect(within(transit).getByText('(+$75.00)')).toBeInTheDocument();
    } finally {
      width.mockRestore();
    }
  });

  it('hides and restores variations with the toggle and disables the comparison query', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
    const toggle = screen.getByRole('button', { name: 'Show/hide variations' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveAttribute('title', 'Show/hide variations');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('(+$100.00/+50%)')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'View Travel transactions' })
    ).not.toBeInTheDocument();
    expect(mockUseCashflowSankey).toHaveBeenCalledWith(
      30,
      { from: '2026-07-01', to: '2026-07-31' },
      false
    );
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('(+$100.00/+50%)')).toBeInTheDocument();
  });

  it('does not expose variation amounts or percentages when amounts are hidden', () => {
    localStorage.setItem('open_finance_amounts_visible', 'false');
    renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
    expect(screen.queryByText(/\(.*\/.*%\)/)).not.toBeInTheDocument();
    expect(screen.queryByText('(+$75.00)')).not.toBeInTheDocument();
  });

  it.each([
    [true, null, 'Loading comparison…'],
    [false, new Error('offline'), 'Comparison unavailable'],
  ])(
    'keeps the current diagram when the comparison is loading or fails',
    (loading, error, message) => {
      mockPeriods(current, previous, error, loading);
      renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
      expect(screen.getByRole('status')).toHaveTextContent(message);
      expect(
        screen.getByRole('button', { name: 'View Groceries transactions' })
      ).toBeInTheDocument();
      expect(screen.queryByText('(+$100.00/+50%)')).not.toBeInTheDocument();
    }
  );

  it('disables comparison for all time', () => {
    renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} isAllTime />);
    expect(screen.getByRole('button', { name: 'Show/hide variations' })).toBeDisabled();
    expect(screen.getByText('Select a period to compare')).toBeInTheDocument();
    expect(screen.queryByText('(+$100.00/+50%)')).not.toBeInTheDocument();
  });

  it('compares the same categories in Other even when their ranks change', () => {
    const top = Array.from({ length: 8 }, (_, index) => ({
      categoryId: index + 20,
      name: `Top ${index}`,
      amount: 1000,
    }));
    mockPeriods(
      {
        ...current,
        expenseCategories: [
          ...top,
          { categoryId: 40, name: 'A', amount: 80 },
          { categoryId: 41, name: 'B', amount: 20 },
        ],
      },
      {
        ...previous,
        expenseCategories: [
          ...top,
          { categoryId: 40, name: 'A', amount: 2000 },
          { categoryId: 41, name: 'B', amount: 0 },
          { categoryId: 42, name: 'Previous only', amount: 5000 },
        ],
      }
    );
    renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
    expect(screen.getByText('(-$1,900.00/-95%)')).toHaveAttribute('fill', 'var(--color-success)');
  });

  it('updates the compact caption, date tooltip and comparison when the period changes', async () => {
    const { rerender } = renderWithProviders(
      <CashflowSankeyCard dateRange={range} periodLabel="31d" />
    );
    const customCaption = screen.getByRole('button', { name: '31d', exact: true });
    fireEvent.focus(customCaption);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Selected period: 08/01/2026 → 08/31/2026'
    );
    fireEvent.blur(customCaption);

    rerender(
      <CashflowSankeyCard
        period={7}
        periodLabel="last 7d"
        dateRange={{ from: '2026-10-11', to: '2026-10-17' }}
      />
    );
    fireEvent.focus(screen.getByRole('button', { name: 'last 7d', exact: true }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Selected period: 10/11/2026 → 10/17/2026'
    );
    expect(screen.getByRole('status')).toHaveTextContent('Compared with 10/04/2026 → 10/10/2026');
    expect(mockUseCashflowSankey).toHaveBeenCalledWith(
      7,
      { from: '2026-10-04', to: '2026-10-10' },
      true
    );
  });

  it('zooms with the wheel without Ctrl, blocks page scrolling, clamps, and resets', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CashflowSankeyCard dateRange={range} />);
    const viewport = screen.getByRole('group', { name: 'Cash flow diagram' });
    const event = new WheelEvent('wheel', {
      deltaY: -500,
      clientX: 100,
      clientY: 60,
      cancelable: true,
    });
    fireEvent(viewport, event);
    expect(event.defaultPrevented).toBe(true);
    const reset = screen.getByRole('button', { name: 'Reset zoom' });
    expect(reset).toHaveTextContent('200%');
    expect(viewport.firstElementChild).toHaveStyle({
      transform: 'translate(-100px, -60px) scale(2)',
    });
    fireEvent.wheel(viewport, { deltaY: -10000 });
    expect(reset).toHaveTextContent('300%');
    fireEvent.wheel(viewport, { deltaY: 10000 });
    expect(reset).toHaveTextContent('50%');
    await user.click(reset);
    expect(reset).toHaveTextContent('100%');
    expect(reset).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Zoom in' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zoom out' })).not.toBeInTheDocument();
  });

  it('supports keyboard zoom and reset without intercepting category navigation', () => {
    renderWithProviders(<CashflowSankeyCard dateRange={range} navDateRange={range} />);
    const viewport = screen.getByRole('group', { name: 'Cash flow diagram' });
    fireEvent.keyDown(viewport, { key: '+' });
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('125%');
    fireEvent.keyDown(viewport, { key: 'Home' });
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('button', { name: 'View Groceries transactions' }), {
      key: 'Enter',
    });
    expect(mockNavigate).toHaveBeenCalledWith(
      '/transactions?categoryId=7&type=EXPENSE&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
    );
  });

  it.each(['Enter', ' ', 'Escape'])(
    'only activates an income flow with an activation key (%s)',
    key => {
      renderWithProviders(<CashflowSankeyCard dateRange={range} navDateRange={range} />);
      fireEvent.keyDown(screen.getByRole('button', { name: 'View Salary transactions' }), { key });
      if (key === 'Escape') {
        expect(mockNavigate).not.toHaveBeenCalled();
      } else {
        expect(mockNavigate).toHaveBeenCalledWith(
          '/transactions?categoryId=5&type=INCOME&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
        );
      }
    }
  );

  it.each(['Enter', ' ', 'Escape'])(
    'only activates an expense flow with an activation key (%s)',
    key => {
      renderWithProviders(<CashflowSankeyCard dateRange={range} />);
      fireEvent.keyDown(screen.getByRole('button', { name: 'View Groceries transactions' }), {
        key,
      });
      if (key === 'Escape') {
        expect(mockNavigate).not.toHaveBeenCalled();
      } else {
        expect(mockNavigate).toHaveBeenCalledWith(
          '/transactions?categoryId=7&type=EXPENSE&excludeTransfers=true'
        );
      }
    }
  );

  it.each(['Uncategorized', 'uncategorized', 'UNSPECIFIED', 'unspecified'])(
    'translates imported category label %s and preserves uncategorized navigation',
    name => {
      mockPeriods({
        ...current,
        incomeSources: [{ name, amount: 1200, categoryId: null }],
        expenseCategories: [],
      });
      renderWithProviders(<CashflowSankeyCard dateRange={range} />);
      const label = name.toLowerCase() === 'uncategorized' ? 'Uncategorized' : 'UNSPECIFIED';
      fireEvent.click(
        screen.getByRole('button', { name: `View ${label} transactions`, exact: true })
      );
      expect(mockNavigate).toHaveBeenCalledWith(
        '/transactions?noCategory=1&type=INCOME&excludeTransfers=true'
      );
    }
  );

  it.each([
    {
      totalIncome: 0,
      totalExpenses: 600,
      surplus: -600,
      incomeSources: [],
      expenseCategories: sankeyData.expenseCategories,
      label: 'Deficit',
      amount: '$600.00',
    },
    {
      totalIncome: 1000,
      totalExpenses: 0,
      surplus: 1000,
      incomeSources: sankeyData.incomeSources,
      expenseCategories: [],
      label: 'Surplus',
      amount: '$1,000.00',
    },
  ])('renders a finite $label diagram with an empty opposite column', data => {
    mockPeriods({ ...current, ...data });
    renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
    const viewport = screen.getByRole('group', { name: 'Cash flow diagram' });
    expect(
      within(viewport).getByText(`${data.surplus > 0 ? '▲' : '▼'} ${data.label} ${data.amount}`)
    ).toBeInTheDocument();
    expect(viewport.innerHTML).not.toMatch(/NaN|Infinity/);
    expect(screen.getByRole('button', { name: 'View income transactions' })).toHaveTextContent(
      String(data.totalIncome)
    );
    expect(screen.getByRole('button', { name: 'View expense transactions' })).toHaveTextContent(
      String(data.totalExpenses)
    );
  });

  it('does not label a balanced period as a deficit or draw zero-value ribbons', () => {
    mockPeriods({
      ...current,
      totalIncome: 0,
      totalExpenses: 0,
      surplus: 0,
      incomeSources: [{ name: 'Salary', categoryId: 5, amount: 0 }],
      expenseCategories: [{ name: 'Groceries', categoryId: 7, amount: 0 }],
    });
    renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
    const viewport = screen.getByRole('group', { name: 'Cash flow diagram' });
    expect(within(viewport).queryByText(/▲|▼/)).not.toBeInTheDocument();
    expect(viewport.querySelectorAll('path[visibility="hidden"]')).toHaveLength(2);
    expect(viewport.innerHTML).not.toMatch(/NaN|Infinity/);
    expect(screen.getByRole('button', { name: 'View Salary transactions' })).toHaveTextContent(
      '$0.00'
    );
  });

  it.each([false, true])(
    'opens exactly the categories in Other on either side (comparison %s)',
    comparison => {
      const nodes = Array.from({ length: 11 }, (_, index) => ({
        name: `Source ${index}`,
        categoryId: index + 10,
        amount: index < 8 ? 1000 : 0.1,
        exactValues: { amount: index < 8 ? '1000' : '0.10' },
      }));
      mockPeriods(
        { ...current, incomeSources: nodes, expenseCategories: nodes },
        {
          ...previous,
          incomeSources: nodes,
          expenseCategories: nodes,
        }
      );
      renderWithProviders(
        <CashflowSankeyCard currency="USD" dateRange={range} navDateRange={range} />
      );
      if (!comparison)
        fireEvent.click(screen.getByRole('button', { name: 'Show/hide variations' }));
      const viewport = screen.getByRole('group', { name: 'Cash flow diagram' });
      const ribbons = viewport.querySelectorAll('path');
      expect(ribbons).toHaveLength(18);
      for (const [type, index] of [
        ['income', 8],
        ['expense', 17],
      ] as const) {
        const group = within(viewport).getByRole('button', {
          name: `View other ${type} transactions`,
        });
        expect(group).toHaveTextContent('$0.30');
        mockNavigate.mockClear();
        fireEvent.click(group);
        fireEvent.keyDown(group, { key: 'Enter' });
        fireEvent.keyDown(group, { key: ' ' });
        fireEvent.click(ribbons[index]);
        expect(mockNavigate).toHaveBeenCalledTimes(4);
        for (const [link] of mockNavigate.mock.calls) {
          expect(link).toBe(
            `/transactions?categoryIds=18%2C19%2C20&type=${type.toUpperCase()}&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31`
          );
        }
      }
      fireEvent.click(ribbons[0]);
      expect(mockNavigate).toHaveBeenLastCalledWith(
        '/transactions?categoryId=10&type=INCOME&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
      );
      fireEvent.click(ribbons[9]);
      expect(mockNavigate).toHaveBeenLastCalledWith(
        '/transactions?categoryId=10&type=EXPENSE&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
      );
    }
  );

  it('keeps uncategorized in a mixed Other group on mobile and distinguishes a real Other category', () => {
    const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    try {
      mockPeriods({
        ...current,
        expenseCategories: [
          ...Array.from({ length: 9 }, (_, i) => ({
            name: i === 0 ? 'Other' : `Category ${i}`,
            categoryId: i + 1,
            amount: 10 - i,
          })),
          { name: 'Uncategorized', categoryId: null, amount: 1 },
        ],
      });
      renderWithProviders(<CashflowSankeyCard dateRange={range} navDateRange={range} />);
      const list = within(screen.getByRole('list', { name: 'Category details' }));
      fireEvent.click(list.getByRole('button', { name: 'View other expense transactions' }));
      expect(mockNavigate).toHaveBeenLastCalledWith(
        '/transactions?categoryId=9&noCategory=1&type=EXPENSE&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
      );
      fireEvent.click(list.getByRole('button', { name: 'View Other transactions' }));
      expect(mockNavigate).toHaveBeenLastCalledWith(
        '/transactions?categoryId=1&type=EXPENSE&excludeTransfers=true&dateFrom=2026-08-01&dateTo=2026-08-31'
      );
    } finally {
      width.mockRestore();
    }
  });

  it('keeps full category names accessible when diagram labels are shortened', () => {
    const name = 'A very long descriptive category name';
    mockPeriods({
      ...current,
      incomeSources: [{ name, categoryId: 5, amount: 1200 }],
      expenseCategories: [{ name, categoryId: 7, amount: 475 }],
    });
    renderWithProviders(<CashflowSankeyCard dateRange={range} />);
    for (const flow of screen.getAllByRole('button', { name: `View ${name} transactions` })) {
      expect(flow.querySelector('title')).toHaveTextContent(name);
      expect(flow).toHaveTextContent('A very long descrip…');
    }
  });

  it('keeps amounts private in mobile details and still permits category navigation', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    localStorage.setItem('open_finance_amounts_visible', 'false');
    renderWithProviders(<CashflowSankeyCard currency="USD" dateRange={range} />);
    const list = screen.getByRole('list', { name: 'Category details' });
    expect(list).not.toHaveTextContent('$');
    expect(within(list).getAllByText('••••')).toHaveLength(4);
    fireEvent.click(within(list).getByRole('button', { name: 'View Salary transactions' }));
    expect(mockNavigate).toHaveBeenLastCalledWith(
      '/transactions?categoryId=5&type=INCOME&excludeTransfers=true'
    );
    fireEvent.click(within(list).getByRole('button', { name: 'View Uncategorized transactions' }));
    expect(mockNavigate).toHaveBeenLastCalledWith(
      '/transactions?noCategory=1&type=EXPENSE&excludeTransfers=true'
    );
    vi.restoreAllMocks();
  });

  it.each([new Error('offline'), null])(
    'shows the empty state without offering invalid transaction links (%s)',
    error => {
      mockUseCashflowSankey.mockReturnValue({
        data: undefined,
        error,
        isLoading: false,
      } as ReturnType<typeof useCashflowSankey>);
      renderWithProviders(<CashflowSankeyCard />);
      expect(screen.getByText('No cashflow data available')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /transactions/ })).not.toBeInTheDocument();
    }
  );
});
