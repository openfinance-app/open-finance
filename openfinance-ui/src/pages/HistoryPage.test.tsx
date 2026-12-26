import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  renderWithProviders,
  mockAuthentication,
  clearAuthentication,
  userEvent,
} from '@/test/test-utils';
import HistoryPage from '@/pages/HistoryPage';
import i18n from '@/test/i18n-test';
import type { OperationHistoryResponse } from '@/types/history';

// ---------------------------------------------------------------------------
// Mock history data
// ---------------------------------------------------------------------------
const mockHistoryItems: OperationHistoryResponse[] = [
  {
    id: 1,
    canUndo: true,
    canRedo: false,
    entityType: 'TRANSACTION',
    entityId: 101,
    entityLabel: 'Weekly groceries',
    operationType: 'CREATE',
    createdAt: '2026-01-10T10:00:00Z',
  },
  {
    id: 2,
    canUndo: false,
    canRedo: false,
    entityType: 'ACCOUNT',
    entityId: 1,
    entityLabel: 'Checking Account',
    operationType: 'UPDATE',
    createdAt: '2026-01-09T09:00:00Z',
  },
];

const mockHistoryPage = {
  content: mockHistoryItems,
  totalElements: 2,
  totalPages: 1,
  number: 0,
  size: 20,
};

// ---------------------------------------------------------------------------
// Mock historyService
// ---------------------------------------------------------------------------
vi.mock('@/services/historyService', () => ({
  historyService: {
    getDetails: vi.fn().mockResolvedValue({ content: [], totalElements: 0, totalPages: 0 }),
    getHistory: vi.fn().mockResolvedValue({
      content: [
        {
          id: 1,
          canUndo: true,
          canRedo: false,
          entityType: 'TRANSACTION',
          entityId: 101,
          entityLabel: 'Weekly groceries',
          operationType: 'CREATE',
          createdAt: '2026-01-10T10:00:00Z',
        },
        {
          id: 2,
          canUndo: false,
          canRedo: false,
          entityType: 'ACCOUNT',
          entityId: 1,
          entityLabel: 'Checking Account',
          operationType: 'UPDATE',
          createdAt: '2026-01-09T09:00:00Z',
        },
      ],
      totalElements: 2,
      totalPages: 1,
      number: 0,
      size: 20,
    }),
    undo: vi.fn().mockResolvedValue({}),
    redo: vi.fn().mockResolvedValue({}),
  },
}));

// Mock AuthContext to always provide sessionStartTime
vi.mock('@/context/AuthContext', async importOriginal => {
  const actual = await importOriginal<typeof import('@/context/AuthContext')>();
  return {
    ...actual,
    useAuthContext: () => ({
      baseCurrency: 'USD',
      sessionStartTime: '2026-01-01T00:00:00Z',
      user: { id: 1, username: 'testuser', email: 'test@example.com' },
      isAuthenticated: true,
      logout: vi.fn(),
    }),
  };
});

const preference = vi.hoisted(() => ({ dateFormat: 'MM/DD/YYYY' }));
vi.mock('@/hooks/useUserSettings', async importOriginal => ({
  ...(await importOriginal<typeof import('@/hooks/useUserSettings')>()),
  useUserSettings: () => ({ data: preference }),
}));

describe('HistoryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAuthentication();
    mockAuthentication();
    preference.dateFormat = 'MM/DD/YYYY';
    Element.prototype.scrollIntoView = vi.fn();
  });

  it.each([
    ['DD/MM/YYYY', '2024-05-04'],
    ['MM/DD/YYYY', '2024-04-05'],
  ])('uses the saved %s day order for ambiguous dates', async (dateFormat, iso) => {
    preference.dateFormat = dateFormat;
    const { historyService } = await import('@/services/historyService');
    renderWithProviders(<HistoryPage />);
    const from = screen.getByLabelText(i18n.t('history:fromDate'));
    expect(from).toHaveAttribute('placeholder', dateFormat);
    fireEvent.change(from, { target: { value: '04/05/2024' } });
    await waitFor(() =>
      expect(historyService.getHistory).toHaveBeenLastCalledWith(
        0,
        20,
        undefined,
        new Date(`${iso}T00:00:00`).toISOString(),
        undefined,
        undefined
      )
    );
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common:formLayout.reset') }));
    expect(from).toHaveValue('');
  });

  it.each(['2024-03-31', '2024-10-27'])(
    'sends an inclusive local-day range for %s and clears both boundaries',
    async day => {
      const { historyService } = await import('@/services/historyService');
      vi.mocked(historyService.getHistory).mockResolvedValue(
        mockHistoryPage as Awaited<ReturnType<typeof historyService.getHistory>>
      );
      renderWithProviders(<HistoryPage />);
      await screen.findByText('Weekly groceries');
      fireEvent.change(screen.getByLabelText(i18n.t('history:fromDate')), {
        target: { value: day },
      });
      fireEvent.change(screen.getByLabelText(i18n.t('history:toDate')), { target: { value: day } });
      const start = new Date(`${day}T00:00:00`);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      await waitFor(() =>
        expect(historyService.getHistory).toHaveBeenLastCalledWith(
          0,
          20,
          undefined,
          start.toISOString(),
          undefined,
          end.toISOString()
        )
      );
      fireEvent.change(screen.getByLabelText(i18n.t('history:fromDate')), {
        target: { value: '' },
      });
      fireEvent.change(screen.getByLabelText(i18n.t('history:toDate')), { target: { value: '' } });
      await waitFor(() =>
        expect(historyService.getHistory).toHaveBeenLastCalledWith(
          0,
          20,
          undefined,
          undefined,
          undefined,
          undefined
        )
      );
    }
  );
  it('clears entity and operation filters without leaving a stale selection', async () => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.getHistory).mockResolvedValue(
      mockHistoryPage as Awaited<ReturnType<typeof historyService.getHistory>>
    );
    renderWithProviders(<HistoryPage />);
    await screen.findByText('Weekly groceries');
    fireEvent.change(screen.getByRole('combobox', { name: i18n.t('history:entityType') }), {
      target: { value: 'REAL_ESTATE' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: i18n.t('history:operation') }), {
      target: { value: 'DELETE' },
    });
    await waitFor(() =>
      expect(historyService.getHistory).toHaveBeenLastCalledWith(
        0,
        20,
        'REAL_ESTATE',
        undefined,
        'DELETE',
        undefined
      )
    );
    fireEvent.change(screen.getByRole('combobox', { name: i18n.t('history:entityType') }), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: i18n.t('history:operation') }), {
      target: { value: '' },
    });
    await waitFor(() =>
      expect(historyService.getHistory).toHaveBeenLastCalledWith(
        0,
        20,
        undefined,
        undefined,
        undefined,
        undefined
      )
    );
  });
  it('reports a failed history query without showing an empty-success state', async () => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.getHistory).mockRejectedValueOnce(new Error('offline'));
    renderWithProviders(<HistoryPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('history:loadError'));
    expect(screen.queryByText('Weekly groceries')).not.toBeInTheDocument();
  });

  describe('Data display', () => {
    it('should render the page heading', async () => {
      renderWithProviders(<HistoryPage />);
      expect(document.querySelector('h1')).toBeInTheDocument();
    });

    it('should display history entries after loading', async () => {
      renderWithProviders(<HistoryPage />);
      expect(await screen.findByText('Weekly groceries')).toBeInTheDocument();
    });

    it('should show the second history entry', async () => {
      renderWithProviders(<HistoryPage />);
      expect(await screen.findByText('Checking Account')).toBeInTheDocument();
    });
  });

  describe('Undo/Redo buttons', () => {
    it('should show undo buttons for entries', async () => {
      renderWithProviders(<HistoryPage />);
      await screen.findByText('Weekly groceries');

      const undoButtons = screen.getAllByRole('button', { name: i18n.t('history:undo') });
      expect(undoButtons.length).toBeGreaterThan(0);
    });

    it('hides redo when no entry supports it', async () => {
      renderWithProviders(<HistoryPage />);
      await screen.findByText('Weekly groceries');

      expect(
        screen.queryByRole('button', { name: i18n.t('history:redo') })
      ).not.toBeInTheDocument();
    });
  });

  it('loads persisted history without restricting it to the login session', async () => {
    const { historyService } = await import('@/services/historyService');
    renderWithProviders(<HistoryPage />);
    await screen.findByText('Weekly groceries');
    expect(historyService.getHistory).toHaveBeenCalledWith(
      0,
      expect.any(Number),
      undefined,
      undefined,
      undefined,
      undefined
    );
  });

  it('shows an undo rejection and keeps the affected entry', async () => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.undo).mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { message: 'Undo the later payment first.' } },
    });
    const user = userEvent.setup();
    renderWithProviders(<HistoryPage />);
    await screen.findByText('Weekly groceries');
    await user.click(screen.getAllByRole('button', { name: i18n.t('history:undo') })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('Undo the later payment first.');
    expect(screen.getByText('Weekly groceries')).toBeInTheDocument();
  });

  it('executes redo for a reversible undone entry', async () => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.getHistory).mockResolvedValueOnce({
      ...mockHistoryPage,
      content: [
        { ...mockHistoryItems[0], canUndo: false, canRedo: true, undoneAt: '2026-01-10T11:00:00Z' },
      ],
    });
    const user = userEvent.setup();
    renderWithProviders(<HistoryPage />);
    await screen.findByText('Weekly groceries');
    await user.click(screen.getByRole('button', { name: i18n.t('history:redo') }));
    await waitFor(() => expect(historyService.redo).toHaveBeenCalledWith(1));
  });

  it('displays before and after values when changes are expanded', async () => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.getHistory).mockResolvedValueOnce({
      ...mockHistoryPage,
      content: [
        {
          ...mockHistoryItems[0],
          changedFieldsJson: JSON.stringify({ amount: { before: '50.01', after: '65.02' } }),
        },
      ],
    });
    const user = userEvent.setup();
    renderWithProviders(<HistoryPage />);
    await screen.findByText('Weekly groceries');
    await user.click(screen.getByRole('button', { name: /show changes/i }));
    expect(screen.getByText('50.01')).toBeInTheDocument();
    expect(screen.getByText('65.02')).toBeInTheDocument();
  });

  it('loads child-record details even when the main entity has no display diff', async () => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.getDetails).mockResolvedValueOnce({
      content: [
        {
          recordType: 'interest_rate_variations',
          recordId: '4',
          operationType: 'UPDATE',
          context: { account_id: 'Savings', valid_from: '2026-01-01' },
          fields: [{ field: 'tax_rate', before: '30', after: '31.4' }],
        },
      ],
      totalElements: 1,
      totalPages: 1,
    } as Awaited<ReturnType<typeof historyService.getDetails>>);
    const user = userEvent.setup();
    renderWithProviders(<HistoryPage />);
    await screen.findByText('Checking Account');
    await user.click(screen.getAllByRole('button', { name: /show changes/i })[1]);
    expect(await screen.findByText('Tax rate (%)')).toBeInTheDocument();
    expect(screen.getByText('31.4')).toBeInTheDocument();
    expect(screen.getByText('Savings')).toBeInTheDocument();
    expect(historyService.getDetails).toHaveBeenCalledWith(2, 0);
  });

  it('shows creations whose older diff omitted the null before value', async () => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.getHistory).mockResolvedValueOnce({
      ...mockHistoryPage,
      content: [{ ...mockHistoryItems[0], changedFieldsJson: '{"notes":{"after":"MONTHLY"}}' }],
    });
    renderWithProviders(<HistoryPage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: /show changes/i }));
    // Free text must remain exact even when it matches a translated enum value.
    expect(screen.getByText('MONTHLY')).toBeInTheDocument();
    expect(screen.getByText('Before:')).toBeInTheDocument();
  });

  describe('Filters', () => {
    it('should have an entity type filter dropdown', async () => {
      renderWithProviders(<HistoryPage />);
      await screen.findByText('Weekly groceries');

      const selects = screen.getAllByRole('combobox');
      expect(selects.length).toBeGreaterThan(0);
    });

    it('should filter by entity type', async () => {
      const user = userEvent.setup();
      renderWithProviders(<HistoryPage />);
      await screen.findByText('Weekly groceries');

      const select = screen.getAllByRole('combobox')[0];
      await user.selectOptions(select, 'TRANSACTION');
      expect(select).toBeInTheDocument();
    });
  });

  describe('Undo/Redo actions', () => {
    it('should call undo when clicking undo button', async () => {
      const { historyService } = await import('@/services/historyService');
      const user = userEvent.setup();
      renderWithProviders(<HistoryPage />);
      await screen.findByText('Weekly groceries');

      const undoButtons = screen.getAllByRole('button', { name: i18n.t('history:undo') });
      await user.click(undoButtons[0]);
      expect(historyService.undo).toHaveBeenCalledWith(1);
    });

    it('explains unavailable redo for an undone operation', async () => {
      const { historyService } = await import('@/services/historyService');
      // Being undone alone does not make redo available.
      vi.mocked(historyService.getHistory).mockResolvedValueOnce({
        content: [
          {
            id: 3,
            canUndo: false,
            canRedo: false,
            entityType: 'TRANSACTION',
            entityId: 101,
            entityLabel: 'Undone item',
            operationType: 'CREATE',
            createdAt: '2026-01-10T10:00:00Z',
            undoneAt: '2026-01-10T11:00:00Z',
          },
        ],
        totalElements: 1,
        totalPages: 1,
        number: 0,
        size: 20,
      });
      const user = userEvent.setup();
      renderWithProviders(<HistoryPage />);
      await screen.findByText('Undone item');

      const redo = screen.getByRole('button', { name: i18n.t('history:redo') });
      expect(redo).toBeDisabled();
      const reason = i18n.t('history:unavailable');
      expect(redo).toHaveAccessibleDescription(reason);
      await user.hover(screen.getByRole('button', { name: reason }));
      expect(await screen.findByRole('tooltip')).toHaveTextContent(reason);
      expect(historyService.redo).not.toHaveBeenCalled();
    });
  });
  it('masks monetary changes in privacy mode', async () => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.getHistory).mockResolvedValueOnce({
      ...mockHistoryPage,
      content: [
        {
          ...mockHistoryItems[0],
          changedFieldsJson: JSON.stringify({ amount: { before: '50.01', after: '65.02' } }),
        },
      ],
    });
    localStorage.setItem('open_finance_amounts_visible', 'false');
    const user = userEvent.setup();
    renderWithProviders(<HistoryPage />);
    await user.click(await screen.findByRole('button', { name: /show changes/i }));
    expect(screen.queryByText('50.01')).not.toBeInTheDocument();
    expect(screen.queryByText('65.02')).not.toBeInTheDocument();
    expect(screen.getAllByText('••••')).toHaveLength(2);
    localStorage.removeItem('open_finance_amounts_visible');
  });
  it('keeps the page size selector for a single page of results', async () => {
    renderWithProviders(<HistoryPage />);
    await screen.findByText('Weekly groceries');
    expect(screen.getByRole('option', { name: '50' })).toBeInTheDocument();
  });

  it('offers clearing filters from the empty state', async () => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.getHistory).mockResolvedValue({
      content: [],
      totalElements: 0,
      totalPages: 0,
      number: 0,
      size: 20,
    });
    const user = userEvent.setup();
    renderWithProviders(<HistoryPage />);
    await screen.findByText(/no operations match/i);

    const entitySelect = screen.getAllByRole('combobox')[0];
    await user.selectOptions(entitySelect, 'TRANSACTION');
    await screen.findByRole('button', { name: /clear filters/i });

    await user.click(screen.getByRole('button', { name: /clear filters/i }));
    expect(entitySelect).toHaveValue('');
  });
  it.each([
    new Error('offline'),
    { isAxiosError: true },
    { isAxiosError: true, response: { status: 500 } },
    { isAxiosError: true, response: { data: {} } },
  ])('keeps undo usable after an error without a server message: %j', async error => {
    const { historyService } = await import('@/services/historyService');
    vi.mocked(historyService.getHistory).mockReset().mockResolvedValue(mockHistoryPage);
    vi.mocked(historyService.undo)
      .mockReset()
      .mockResolvedValue(mockHistoryItems[0])
      .mockRejectedValueOnce(error);
    renderWithProviders(<HistoryPage />);
    await screen.findByText('Weekly groceries');
    fireEvent.click(screen.getAllByRole('button', { name: i18n.t('history:undo') })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('history:actionError'));
    expect(screen.getByText('Weekly groceries')).toBeVisible();
    expect(screen.getAllByRole('button', { name: i18n.t('history:undo') })[0]).toBeEnabled();
  });
});
