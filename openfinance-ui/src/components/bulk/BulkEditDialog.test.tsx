import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { BulkEditDialog } from '@/components/bulk/BulkEditDialog';
import { mockAuthentication, renderWithProviders, userEvent } from '@/test/test-utils';
import apiClient from '@/services/apiClient';
import type { BulkResource } from '@/types/bulk';

vi.mock('@/services/apiClient');

describe('bulk reference fields', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('searches payees, category paths and tags, keeping the selection local until Apply', async () => {
    vi.mocked(apiClient.get).mockImplementation(async url => {
      if (url === '/payees/active') return { data: [{ id: 4, name: 'Café Vélo' }] };
      if (url === '/categories/tree')
        return {
          data: [
            { id: 3, name: 'Travel', subcategories: [{ id: 9, name: 'Métro' }] },
            { id: 8, name: 'Work', subcategories: [{ id: 10, name: 'Métro' }] },
          ],
        };
      if (url === '/transactions/tags')
        return {
          data: [
            ...Array.from({ length: 21 }, (_, i) => ({ tag: `Popular ${i}`, count: 10 })),
            { tag: 'Déplacement pro', count: 2 },
          ],
        };
      return { data: [] };
    });
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(
      <BulkEditDialog
        resource="transactions"
        items={[
          { id: 1, label: 'One' },
          { id: 2, label: 'Two' },
        ]}
        busy={false}
        progress={0}
        onClose={vi.fn()}
        onSubmit={submit}
      />
    );
    await user.selectOptions(screen.getByLabelText('Action for Category'), 'set');
    await user.click(screen.getByRole('combobox', { name: 'Category', exact: true }));
    const search = screen.getByRole('combobox', { name: /Search categories/i });
    await user.type(search, 'metro');
    expect(screen.getByRole('option', { name: /Métro Work/ })).toBeVisible();
    await user.clear(search);
    await user.type(search, 'travel / metro');
    expect(screen.queryByRole('option', { name: /Métro Work/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: /Métro Travel/ }));
    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('Travel / Métro');
    await user.selectOptions(screen.getByLabelText('Action for Payee'), 'set');
    await user.click(await screen.findByRole('combobox', { name: 'Payee', exact: true }));
    await user.type(screen.getByRole('combobox', { name: /Search payee/i }), 'velo');
    await user.click(await screen.findByRole('option', { name: /Café Vélo/ }));
    await user.selectOptions(screen.getByLabelText('Action for Tags'), 'set');
    await user.type(screen.getByRole('combobox', { name: 'Tags', exact: true }), 'Work, depla');
    await user.click(await screen.findByRole('option', { name: 'Déplacement pro' }));
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Apply to 2 records' }));
    await waitFor(() =>
      expect(submit).toHaveBeenCalledExactlyOnceWith({
        categoryId: 9,
        payee: 'Café Vélo',
        tags: 'Work, Déplacement pro',
      })
    );
  });

  it.each<{ resource: BulkResource; label: string; field: string; endpoint: string }>([
    { resource: 'assets', label: 'Linked account', field: 'accountId', endpoint: '/accounts' },
    {
      resource: 'accounts',
      label: 'Institution',
      field: 'institutionId',
      endpoint: '/institutions',
    },
    {
      resource: 'transactions',
      label: 'Category',
      field: 'categoryId',
      endpoint: '/categories/tree',
    },
  ])('explains a failed $label lookup and retries without losing other changes', async scenario => {
    const user = userEvent.setup();
    let unavailable = true;
    vi.mocked(apiClient.get).mockImplementation(async url => {
      if (url === scenario.endpoint) {
        if (unavailable) throw new Error('Lookup unavailable');
        return { data: [{ id: 42, name: 'Recovered choice', currency: 'EUR' }] };
      }
      return { data: {} };
    });
    const submit = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(
      <BulkEditDialog
        resource={scenario.resource}
        items={[{ id: 1, label: 'One' }]}
        busy={false}
        progress={0}
        onClose={vi.fn()}
        onSubmit={submit}
      />
    );
    const textField = scenario.resource === 'accounts' ? 'Description' : 'Notes';
    await user.selectOptions(screen.getByLabelText(`Action for ${textField}`), 'set');
    await user.type(screen.getByRole('textbox', { name: textField }), 'Keep my draft');
    await user.selectOptions(screen.getByLabelText(`Action for ${scenario.label}`), 'set');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load choices');
    const select = screen.getByRole('combobox', { name: scenario.label, exact: true });
    expect(select).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();

    unavailable = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(select).toBeEnabled());

    await user.click(select);
    await user.click(await screen.findByRole('option', { name: /Recovered choice/ }));

    await user.click(screen.getByRole('button', { name: 'Apply to 1 record' }));
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith({
        [scenario.field]: 42,
        [textField.toLowerCase()]: 'Keep my draft',
      })
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
