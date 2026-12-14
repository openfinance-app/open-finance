import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import {
  renderWithProviders,
  mockAuthentication,
  clearAuthentication,
  userEvent,
} from '@/test/test-utils';
import { fetchImportConfig } from '@/services/importConfigService';
import ImportPage from '@/pages/ImportPage';

vi.mock('@/components/import/ImportWizard', () => ({
  ImportWizard: () => <div data-testid="import-wizard">Import Wizard</div>,
}));
vi.mock('@/services/importConfigService', () => ({ fetchImportConfig: vi.fn() }));

describe('ImportPage', () => {
  beforeEach(() => {
    clearAuthentication();
    mockAuthentication();
    vi.mocked(fetchImportConfig).mockResolvedValue({ skroogeJsonEnabled: true });
  });

  it('renders the page heading', () => {
    renderWithProviders(<ImportPage />);
    expect(document.querySelector('h1')).toBeInTheDocument();
  });

  it('renders the import wizard', () => {
    renderWithProviders(<ImportPage />);
    expect(screen.getByTestId('import-wizard')).toBeInTheDocument();
  });

  it.each([true, false])('lists the supported formats in help with Skrooge %s', async enabled => {
    vi.mocked(fetchImportConfig).mockResolvedValue({ skroogeJsonEnabled: enabled });
    renderWithProviders(<ImportPage />);
    const help = screen.getByRole('button', { name: 'About Supported File Formats' });
    expect(help).toHaveAccessibleDescription(/QIF.*OFX.*CSV/s);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await userEvent.hover(help);
    const formats = await screen.findByRole('tooltip');
    expect(formats).toHaveTextContent(/QIF.*OFX.*CSV/);
    if (enabled) expect(formats).toHaveTextContent('JSON');
    else expect(formats).not.toHaveTextContent('JSON');
  });
});
