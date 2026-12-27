/**
 * Tests for RuleActionBuilder component
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState, type ReactElement } from 'react';
import {
  renderWithProviders,
  screen,
  fireEvent,
  waitFor,
  mockAuthentication,
} from '@/test/test-utils';
import { RuleActionBuilder, type ActionDraft } from './RuleActionBuilder';

// ---------------------------------------------------------------------------
// Mocks — Radix UI Select and custom components don't render in jsdom
// (see LESSONS_LEARNED.md entry #2 and #6)
// ---------------------------------------------------------------------------

vi.mock('@/components/ui/CategorySelect', () => ({
  CategorySelect: ({
    value,
    onValueChange,
    placeholder,
  }: {
    value?: number;
    onValueChange: (id: number | undefined) => void;
    placeholder?: string;
  }) => (
    <select
      aria-label="Category name"
      value={value ?? ''}
      onChange={e => onValueChange(e.target.value ? Number(e.target.value) : undefined)}
    >
      <option value="">{placeholder ?? 'Select category'}</option>
      <option value="1">Groceries</option>
      <option value="2">Transport</option>
      <option value="4">Maison / Ménage</option>
      <option value="6">Loisirs / Ménage</option>
      <option value="7">Informatique</option>
      <option value="8">Loisirs / Informatique</option>
    </select>
  ),
}));

vi.mock('@/components/ui/PayeeSelector', () => ({
  PayeeSelector: ({
    value,
    onValueChange,
    placeholder,
  }: {
    value?: string;
    onValueChange: (val: string | undefined) => void;
    placeholder?: string;
  }) => (
    <select
      aria-label="Payee name"
      value={value ?? ''}
      onChange={e => onValueChange(e.target.value || undefined)}
    >
      <option value="">{placeholder ?? 'Select payee'}</option>
      <option value="Store">Store</option>
      <option value="Amazon">Amazon</option>
    </select>
  ),
}));

vi.mock('@/components/transactions/TagInput', () => ({
  TagInput: ({
    value,
    onChange,
    placeholder,
  }: {
    value: string[];
    onChange: (tags: string[]) => void;
    placeholder?: string;
  }) => (
    <input
      aria-label="Tag name"
      value={value.join(',')}
      placeholder={placeholder}
      onChange={e => onChange(e.target.value ? e.target.value.split(',') : [])}
    />
  ),
}));

// Mock hooks consumed inside ActionParams
vi.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({
    data: [
      { id: 1, name: 'Groceries' },
      { id: 2, name: 'Transport' },
      { id: 3, name: 'Maison' },
      { id: 4, name: 'Ménage', parentId: 3 },
      { id: 5, name: 'Loisirs' },
      { id: 6, name: 'Ménage', parentId: 5 },
      { id: 7, name: 'Informatique', parentId: null },
      { id: 8, name: 'Informatique', parentId: 5 },
    ],
  }),
}));

vi.mock('@/hooks/useTransactionTags', () => ({
  useTagSuggestions: () => ['food', 'travel'],
}));

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('RuleActionBuilder', () => {
  const mockOnChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
  });

  it.each(['Maison:Ménage', 'Maison > Ménage'])(
    'selects the imported nested category for path %s',
    actionValue => {
      renderWithProviders(
        <RuleActionBuilder
          actions={[{ actionType: 'SET_CATEGORY', actionValue, sortOrder: 0 }]}
          onChange={mockOnChange}
        />
      );
      expect(screen.getByRole('combobox', { name: 'Category name' })).toHaveValue('4');
      expect(mockOnChange).not.toHaveBeenCalled();
      fireEvent.change(screen.getByRole('combobox', { name: 'Category name' }), {
        target: { value: '6' },
      });
      expect(mockOnChange).toHaveBeenCalledWith([
        { actionType: 'SET_CATEGORY', actionValue: 'Loisirs:Ménage', sortOrder: 0 },
      ]);
    }
  );

  it('does not guess which category an ambiguous bare name refers to', () => {
    renderWithProviders(
      <RuleActionBuilder
        actions={[{ actionType: 'SET_CATEGORY', actionValue: 'Ménage', sortOrder: 0 }]}
        onChange={mockOnChange}
      />
    );
    expect(screen.getByRole('combobox', { name: 'Category name' })).toHaveValue('');
  });

  it.each(['SET_CATEGORY', 'ADD_SPLIT'] as const)(
    'keeps root and nested categories with the same name selectable for %s',
    actionType => {
      const initialAction: ActionDraft = {
        actionType,
        actionValue: '',
        ...(actionType === 'ADD_SPLIT' ? { actionValue2: '25.00' } : {}),
        sortOrder: 0,
      };
      function EditableActions(): ReactElement {
        const [actions, setActions] = useState<ActionDraft[]>([initialAction]);
        return (
          <RuleActionBuilder
            actions={actions}
            onChange={updated => {
              mockOnChange(updated);
              setActions(updated);
            }}
          />
        );
      }
      renderWithProviders(<EditableActions />);
      const categorySelect = screen.getByRole('combobox', { name: 'Category name' });

      fireEvent.change(categorySelect, { target: { value: '7' } });
      expect(categorySelect).toHaveValue('7');
      expect(mockOnChange).toHaveBeenLastCalledWith([
        { ...initialAction, actionValue: 'Informatique' },
      ]);

      fireEvent.change(categorySelect, { target: { value: '8' } });
      expect(categorySelect).toHaveValue('8');
      expect(mockOnChange).toHaveBeenLastCalledWith([
        { ...initialAction, actionValue: 'Loisirs:Informatique' },
      ]);
    }
  );

  it('should render empty state when no actions', () => {
    renderWithProviders(<RuleActionBuilder actions={[]} onChange={mockOnChange} />);

    expect(screen.getByText('No actions added yet. Add at least one action.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add action/i })).toBeInTheDocument();
  });

  it('should render actions when provided', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'SET_CATEGORY',
        actionValue: 'Groceries',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    expect(screen.getByDisplayValue('Set Category')).toBeInTheDocument();
    // CategorySelect mock renders a <select> — value is the ID resolved from name
    expect(screen.getByRole('combobox', { name: 'Category name' })).toBeInTheDocument();
  });

  it('should add a new action when add button is clicked', () => {
    renderWithProviders(<RuleActionBuilder actions={[]} onChange={mockOnChange} />);

    const addButton = screen.getByRole('button', { name: /add action/i });
    fireEvent.click(addButton);

    expect(mockOnChange).toHaveBeenCalledWith([
      {
        actionType: 'SET_CATEGORY',
        actionValue: '',
        actionValue2: undefined,
        actionValue3: undefined,
        sortOrder: 0,
      },
    ]);
  });

  it('should remove an action when remove button is clicked', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'SET_CATEGORY',
        actionValue: 'Groceries',
        sortOrder: 0,
      },
      {
        actionType: 'SET_PAYEE',
        actionValue: 'Store',
        sortOrder: 1,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    const removeButtons = screen.getAllByRole('button', { name: /remove action/i });
    fireEvent.click(removeButtons[0]);

    expect(mockOnChange).toHaveBeenCalledWith([
      {
        actionType: 'SET_PAYEE',
        actionValue: 'Store',
        sortOrder: 0,
      },
    ]);
  });

  it('should update action type and reset values when type changes', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'SET_CATEGORY',
        actionValue: 'Groceries',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    const typeSelect = screen.getByRole('combobox', { name: 'Action type' });
    fireEvent.change(typeSelect, { target: { value: 'SET_PAYEE' } });

    expect(mockOnChange).toHaveBeenCalledWith([
      {
        actionType: 'SET_PAYEE',
        actionValue: '',
        actionValue2: undefined,
        actionValue3: undefined,
        sortOrder: 0,
      },
    ]);
  });

  it('should render category selector for SET_CATEGORY action', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'SET_CATEGORY',
        actionValue: 'Groceries',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    expect(screen.getByRole('combobox', { name: 'Category name' })).toBeInTheDocument();
  });

  it('should render payee selector for SET_PAYEE action', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'SET_PAYEE',
        actionValue: 'Store',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    expect(screen.getByRole('combobox', { name: 'Payee name' })).toBeInTheDocument();
  });

  it('should render tag input for ADD_TAG action', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'ADD_TAG',
        actionValue: 'food',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    expect(screen.getByRole('textbox', { name: 'Tag name' })).toBeInTheDocument();
  });

  it('labels the SET_DESCRIPTION action as Notes to match the field it updates', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'SET_DESCRIPTION',
        actionValue: 'Weekly groceries',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Weekly groceries');
  });

  it('should render numeric text input for SET_AMOUNT action', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'SET_AMOUNT',
        actionValue: '100.50',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    const amountInput = screen.getByRole('textbox', { name: 'Amount' });
    expect(amountInput).toHaveAttribute('type', 'text');
    expect(amountInput).toHaveAttribute('inputmode', 'text');
  });

  it('should render multiple inputs for ADD_SPLIT action', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'ADD_SPLIT',
        actionValue: 'Groceries',
        actionValue2: '50.00',
        actionValue3: 'Food split',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    expect(screen.getByRole('combobox', { name: 'Category name' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Split amount' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Split description' })).toBeInTheDocument();
  });

  it('should render help for SKIP_TRANSACTION action', async () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'SKIP_TRANSACTION',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    fireEvent.pointerMove(screen.getByRole('button', { name: /transaction will be skipped/i }));

    await waitFor(() => {
      expect(screen.getByText('Transaction will be skipped during import.')).toBeInTheDocument();
    });
  });

  it('should call onChange when category is selected', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'SET_CATEGORY',
        actionValue: 'Groceries',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    // The mock select uses numeric IDs; selecting id=2 → Transport
    const categorySelect = screen.getByRole('combobox', { name: 'Category name' });
    fireEvent.change(categorySelect, { target: { value: '2' } });

    expect(mockOnChange).toHaveBeenCalledWith([
      {
        actionType: 'SET_CATEGORY',
        actionValue: 'Transport',
        sortOrder: 0,
      },
    ]);
  });

  it('should update multiple values for ADD_SPLIT action', () => {
    const actions: ActionDraft[] = [
      {
        actionType: 'ADD_SPLIT',
        actionValue: 'Old Category',
        actionValue2: '10.00',
        actionValue3: 'Old description',
        sortOrder: 0,
      },
    ];

    renderWithProviders(<RuleActionBuilder actions={actions} onChange={mockOnChange} />);

    const categorySelect = screen.getByRole('combobox', { name: 'Category name' });
    const amountInput = screen.getByRole('textbox', { name: 'Split amount' });
    const descriptionInput = screen.getByRole('textbox', { name: 'Split description' });

    fireEvent.change(categorySelect, { target: { value: '2' } });
    fireEvent.change(amountInput, { target: { value: '20.00' } });
    fireEvent.change(descriptionInput, { target: { value: 'New description' } });

    expect(mockOnChange).toHaveBeenCalledTimes(3);
    expect(mockOnChange).toHaveBeenNthCalledWith(1, [
      {
        actionType: 'ADD_SPLIT',
        actionValue: 'Transport',
        actionValue2: '10.00',
        actionValue3: 'Old description',
        sortOrder: 0,
      },
    ]);
    expect(mockOnChange).toHaveBeenNthCalledWith(2, [
      {
        actionType: 'ADD_SPLIT',
        actionValue: 'Old Category',
        actionValue2: '20.00',
        actionValue3: 'Old description',
        sortOrder: 0,
      },
    ]);
    expect(mockOnChange).toHaveBeenNthCalledWith(3, [
      {
        actionType: 'ADD_SPLIT',
        actionValue: 'Old Category',
        actionValue2: '10.00',
        actionValue3: 'New description',
        sortOrder: 0,
      },
    ]);
  });
});
