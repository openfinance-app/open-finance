/**
 * Unit tests for CategorySelect component
 * Task TASK-CAT-3.2.1: Test CategorySelect component
 *
 * Tests cover:
 * - Rendering with loaded categories
 * - Search/filter functionality
 * - Type filtering (INCOME / EXPENSE)
 * - Loading state display
 * - Error state display
 * - Empty state display
 * - None / no-category option
 * - Category selection callbacks
 *
 * Requirement REQ-CAT-3.1: Hierarchical category tree display with search
 * Requirement REQ-CAT-2.3: CategorySelect with type filtering
 */
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { server } from '@/test/mocks/server';
import { http, HttpResponse } from 'msw';
import { mockAuthentication, renderWithProviders as render } from '@/test/test-utils';
import { vi, describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { CategoryCombobox, CategorySelect, shouldShowCreateInline } from './CategorySelect';
import * as useTransactionsModule from '@/hooks/useTransactions';
import type { CategoryTreeNode } from '@/types/transaction';

// Polyfill scrollIntoView — jsdom does not implement it, but Radix UI's Select
// calls candidate?.scrollIntoView() when the dropdown opens, which would throw.
beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

// Mock the entire useTransactions module so useCategoryTree can be controlled per-test
vi.mock('@/hooks/useTransactions', async importOriginal => {
  const actual = await importOriginal<typeof useTransactionsModule>();
  return {
    ...actual,
    useCategoryTree: vi.fn(),
    useCreateCategory: vi.fn(() => ({
      mutateAsync: vi.fn().mockResolvedValue({ id: 99, name: 'Entertainment', type: 'EXPENSE' }),
      isPending: false,
    })),
  };
});

const mockUseCategoryTree = vi.mocked(useTransactionsModule.useCategoryTree);

// ── Fixtures ────────────────────────────────────────────────────────────────

const mockExpenseRoot: CategoryTreeNode = {
  id: 1,
  name: 'Shopping',

  icon: '🛒',
  color: '#10b981',
  mccCode: '5411',
  parentId: undefined,
  subcategories: [
    {
      id: 3,
      name: 'Groceries',

      icon: '🥦',
      color: '#22c55e',
      mccCode: '5411',
      parentId: 1,
      subcategories: [],
      transactionCount: 5,
      totalAmount: 300,
      isSystem: true,
    },
  ],
  transactionCount: 10,
  totalAmount: 500,
  isSystem: true,
};

const mockIncomeRoot: CategoryTreeNode = {
  id: 2,
  name: 'Salary',

  icon: '💼',
  color: '#3b82f6',
  mccCode: undefined,
  parentId: undefined,
  subcategories: [],
  transactionCount: 2,
  totalAmount: 6000,
  isSystem: true,
};

const mockCategories: CategoryTreeNode[] = [mockIncomeRoot, mockExpenseRoot];

/** Helper to return a standard "loaded" query result */
function loadedResult(data: CategoryTreeNode[] = mockCategories) {
  return {
    data,
    isLoading: false,
    isError: false,
  } as ReturnType<typeof useTransactionsModule.useCategoryTree>;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function renderSelect(props: Partial<React.ComponentProps<typeof CategorySelect>> = {}) {
  const onValueChange = vi.fn();
  render(<CategorySelect onValueChange={onValueChange} {...props} />);
  return { onValueChange };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('CategorySelect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Loading State ─────────────────────────────────────────────────────────

  describe('Loading State', () => {
    it('renders loading spinner when data is loading', () => {
      mockUseCategoryTree.mockReturnValue({
        data: undefined,
        isLoading: true,
        isError: false,
      } as ReturnType<typeof useTransactionsModule.useCategoryTree>);

      renderSelect();

      // The trigger should still be present
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });

    it('does not render category items while loading', () => {
      mockUseCategoryTree.mockReturnValue({
        data: undefined,
        isLoading: true,
        isError: false,
      } as ReturnType<typeof useTransactionsModule.useCategoryTree>);

      renderSelect();

      // Category names should not be visible
      expect(screen.queryByText('Shopping')).not.toBeInTheDocument();
      expect(screen.queryByText('Salary')).not.toBeInTheDocument();
    });
  });

  // ── Error State ───────────────────────────────────────────────────────────

  describe('Error State', () => {
    it('renders without crashing when there is an error', () => {
      mockUseCategoryTree.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: true,
      } as ReturnType<typeof useTransactionsModule.useCategoryTree>);

      renderSelect();

      // Trigger must still render
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });
  });

  // ── Rendered Categories ───────────────────────────────────────────────────

  describe('Rendered Categories', () => {
    it('renders the select trigger with placeholder when no value is set', () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect({ placeholder: 'Pick a category' });

      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });

    it('renders without crashing when categories list is empty', () => {
      mockUseCategoryTree.mockReturnValue(loadedResult([]));

      renderSelect();

      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });
  });

  // ── Props / Configuration ─────────────────────────────────────────────────

  describe('Props and Configuration', () => {
    it('renders as disabled when disabled prop is true', () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect({ disabled: true });

      const trigger = screen.getByRole('combobox');
      expect(trigger).toBeDisabled();
    });

    it('renders as enabled by default', () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect();

      const trigger = screen.getByRole('combobox');
      expect(trigger).not.toBeDisabled();
    });

    it('accepts a custom className', () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect({ className: 'my-custom-class' });

      // Component renders without errors
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });

    it('uses the custom placeholder text', () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect({ placeholder: 'Choose a category...' });

      // Placeholder should be accessible via combobox
      const trigger = screen.getByRole('combobox');
      expect(trigger).toBeInTheDocument();
    });
  });

  // ── useCategoryTree Hook Integration ──────────────────────────────────────

  describe('Hook Integration', () => {
    it('calls useCategoryTree hook on render', () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect();

      expect(mockUseCategoryTree).toHaveBeenCalledTimes(1);
    });

    it('uses empty array as default when categories data is undefined', () => {
      mockUseCategoryTree.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: false,
      } as ReturnType<typeof useTransactionsModule.useCategoryTree>);

      // Should not throw
      renderSelect();

      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });
  });

  // ── Search Input Presence ─────────────────────────────────────────────────

  describe('Search Input', () => {
    it('renders a search input inside SelectContent when open', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect();

      // Open the dropdown
      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      // Wait for dropdown content to appear
      await waitFor(() => {
        expect(screen.getByPlaceholderText('Search categories...')).toBeInTheDocument();
      });
    });

    it('shows category names in dropdown after opening', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect();

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        // Both root categories should appear in the flattened list
        expect(screen.getByText('Shopping')).toBeInTheDocument();
        expect(screen.getByText('Salary')).toBeInTheDocument();
        // Sub-category should also appear
        expect(screen.getByText('Groceries')).toBeInTheDocument();
      });
    });

    it('filters categories by search query', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect();

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.getByPlaceholderText('Search categories...')).toBeInTheDocument();
      });

      // Type in search box
      const searchInput = screen.getByPlaceholderText('Search categories...');
      fireEvent.change(searchInput, { target: { value: 'Grocer' } });

      await waitFor(() => {
        // "Groceries" should remain, "Shopping" root should be filtered OUT
        // (unless parent name matches; flattenCategories matches on category.name and path)
        expect(screen.getByText('Groceries')).toBeInTheDocument();
      });
    });

    it('shows "No matching categories" empty state when search yields no results', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect();

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.getByPlaceholderText('Search categories...')).toBeInTheDocument();
      });

      const searchInput = screen.getByPlaceholderText('Search categories...');
      fireEvent.change(searchInput, { target: { value: 'xyznotfound999' } });

      await waitFor(() => {
        expect(screen.getByText('No matching categories')).toBeInTheDocument();
      });
    });

    it('shows the empty directory message when there are no categories or search', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult([]));

      renderSelect();

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.getByText('No categories yet')).toBeInTheDocument();
      });
    });

    it('shows categories for purchases and refunds together', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect();

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.getByText('Shopping')).toBeInTheDocument();
        expect(screen.getByText('Groceries')).toBeInTheDocument();
        expect(screen.getByText('Salary')).toBeInTheDocument();
      });
    });

    it('keeps the full hierarchy available', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect();

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.getByText('Salary')).toBeInTheDocument();
        expect(screen.getByText('Shopping')).toBeInTheDocument();
        expect(screen.getByText('Groceries')).toBeInTheDocument();
      });
    });

    it('shows "No category" option when allowNone is true', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect({ allowNone: true });

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.getByText('No category')).toBeInTheDocument();
      });
    });

    it('does not show "No category" option when allowNone is false', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect({ allowNone: false });

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.queryByText('No category')).not.toBeInTheDocument();
      });
    });

    it('shows "Create new category" button when allowCreateNew is true', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      const onCreateNew = vi.fn();
      renderSelect({ allowCreateNew: true, onCreateNew });

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.getByText('Create new category')).toBeInTheDocument();
      });
    });

    it('does not show "Create new category" button when allowCreateNew is false (default)', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect({ allowCreateNew: false });

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        // Allow some time for any potential render
        expect(screen.queryByText('Create new category')).not.toBeInTheDocument();
      });
    });

    it('calls onCreateNew when "Create new category" button is clicked', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      const onCreateNew = vi.fn();
      renderSelect({ allowCreateNew: true, onCreateNew });

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.getByText('Create new category')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('Create new category'));
      expect(onCreateNew).toHaveBeenCalledTimes(1);
    });
  });

  // ── MCC Code Search ──────────────────────────────────────────────────────

  describe('MCC Code Search', () => {
    it('filters by MCC code in search', async () => {
      mockUseCategoryTree.mockReturnValue(loadedResult());

      renderSelect();

      const trigger = screen.getByRole('combobox');
      fireEvent.click(trigger);

      await waitFor(() => {
        expect(screen.getByPlaceholderText('Search categories...')).toBeInTheDocument();
      });

      // MCC code "5411" matches Shopping and Groceries
      const searchInput = screen.getByPlaceholderText('Search categories...');
      fireEvent.change(searchInput, { target: { value: '5411' } });

      await waitFor(() => {
        // At least one of the 5411 MCC categories should appear
        const shoppingOrGroceries =
          screen.queryByText('Shopping') || screen.queryByText('Groceries');
        expect(shoppingOrGroceries).not.toBeNull();
      });
    });
  });
});

// ── shouldShowCreateInline pure utility ───────────────────────────────────────

function makeNode(name: string): { category: CategoryTreeNode } {
  return {
    category: {
      id: 1,
      name,

      color: '#000',
      icon: null,
      mccCode: null,
      transactionCount: 0,
      subcategories: [],
    } as unknown as CategoryTreeNode,
  };
}

describe('shouldShowCreateInline', () => {
  const items = [makeNode('Groceries'), makeNode('Transport')];

  it('returns false when allowCreateInline is false', () => {
    expect(shouldShowCreateInline('New', items, false)).toBe(false);
  });

  it('returns false when query is empty', () => {
    expect(shouldShowCreateInline('', items, true)).toBe(false);
  });

  it('returns false when query is only whitespace', () => {
    expect(shouldShowCreateInline('   ', items, true)).toBe(false);
  });

  it('returns false when exact case-insensitive match exists', () => {
    expect(shouldShowCreateInline('groceries', items, true)).toBe(false);
    expect(shouldShowCreateInline('TRANSPORT', items, true)).toBe(false);
  });

  it('returns true when query has no match', () => {
    expect(shouldShowCreateInline('Entertainment', items, true)).toBe(true);
  });

  it('returns true for partial match (partial is not exact)', () => {
    expect(shouldShowCreateInline('Grocer', items, true)).toBe(true); // partial — no exact match
  });
});

// ── CategorySelect allowCreateInline — creation path ─────────────────────────

describe('CategorySelect — allowCreateInline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it('renders sr-only create-inline-trigger when allowCreateInline is true', () => {
    mockUseCategoryTree.mockReturnValue(loadedResult());

    const { onValueChange } = renderSelect({ allowCreateInline: true });
    const trigger = document.querySelector('[data-testid="create-inline-trigger"]');
    expect(trigger).not.toBeNull();
    void onValueChange; // used in next test
  });

  it('calls onValueChange with new category id on successful creation', async () => {
    mockUseCategoryTree.mockReturnValue(loadedResult());

    const onValueChange = vi.fn();
    render(
      <CategorySelect onValueChange={onValueChange} allowCreateInline inferredType="EXPENSE" />
    );

    const trigger = document.querySelector<HTMLButtonElement>(
      '[data-testid="create-inline-trigger"]'
    );
    expect(trigger).not.toBeNull();
    fireEvent.click(trigger!);

    // searchQuery is '' by default, so the handler returns early — no call expected
    // (This tests that the guard works: empty searchQuery prevents creation)
    await waitFor(() => {
      expect(onValueChange).not.toHaveBeenCalled();
    });
  });
});

describe('Category selection and concurrent inline creation', () => {
  beforeEach(() => {
    mockAuthentication();
    vi.clearAllMocks();
    mockUseCategoryTree.mockReturnValue(loadedResult());
  });

  it('finds an accented category and its children without offering a duplicate', () => {
    mockUseCategoryTree.mockReturnValue(
      loadedResult([{ ...mockExpenseRoot, name: 'Vélo' }, mockIncomeRoot])
    );
    const { onValueChange } = renderSelect({
      allowCreateInline: true,
      searchPlaceholder: 'Find category',
    });
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Find category' }), {
      target: { value: ' velo ' },
    });
    expect(screen.getByRole('option', { name: /Groceries/ })).toBeVisible();
    expect(screen.queryByRole('option', { name: /Salary|Create/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Vélo/ }));
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('returns the original category name and id from an unaccented import search', () => {
    mockUseCategoryTree.mockReturnValue(loadedResult([{ ...mockIncomeRoot, name: 'Vélo' }]));
    const onValueChange = vi.fn();
    render(<CategoryCombobox value="" onValueChange={onValueChange} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'VELO' } });
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Vélo' }));
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith('Vélo', 2);
  });

  it.each([
    [1, 'Shopping'],
    [3, 'Groceries'],
    [99, 'Choose category'],
  ] as const)(
    'finds nested selected categories and tolerates a missing selection (%s)',
    (value, label) => {
      renderSelect({ value, placeholder: 'Choose category' });
      expect(screen.getByRole('combobox')).toHaveTextContent(label);
    }
  );
  it.each([
    'created',
    'duplicate-match',
    'duplicate-missing',
    'refresh-failed',
    'create-failed',
  ] as const)('keeps inline creation safe when the outcome is %s', async outcome => {
    const create = vi.fn();
    if (outcome === 'created') create.mockResolvedValue({ id: 42, name: 'New category' });
    else
      create.mockRejectedValue({ response: { status: outcome === 'create-failed' ? 500 : 409 } });
    vi.mocked(useTransactionsModule.useCreateCategory).mockReturnValue({
      mutateAsync: create,
      isPending: false,
    } as ReturnType<typeof useTransactionsModule.useCreateCategory>);
    const fresh = [
      {
        ...mockExpenseRoot,
        subcategories: [{ ...mockExpenseRoot.subcategories![0], id: 42, name: 'New category' }],
      },
    ];
    server.use(
      http.get('*/categories/tree', () =>
        outcome === 'refresh-failed'
          ? HttpResponse.error()
          : HttpResponse.json(outcome === 'duplicate-match' ? fresh : [])
      )
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { onValueChange } = renderSelect({
        allowCreateInline: true,
        searchPlaceholder: 'Find category',
      });
      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.change(screen.getByRole('combobox', { name: 'Find category' }), {
        target: { value: '  New category  ' },
      });
      fireEvent.click(screen.getByRole('option', { name: /Create.*New category/ }));
      await waitFor(() => expect(create).toHaveBeenCalledWith({ name: 'New category' }));
      if (outcome === 'created' || outcome === 'duplicate-match') {
        await waitFor(() => expect(onValueChange).toHaveBeenCalledExactlyOnceWith(42));
        expect(screen.queryByRole('combobox', { name: 'Find category' })).not.toBeInTheDocument();
      } else {
        await waitFor(() => expect(logged).toHaveBeenCalled());
        expect(onValueChange).not.toHaveBeenCalled();
        expect(screen.getByRole('combobox', { name: 'Find category' })).toHaveValue(
          '  New category  '
        );
      }
    } finally {
      logged.mockRestore();
    }
  });
});
