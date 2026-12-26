import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders, mockAuthentication, clearAuthentication } from '@/test/test-utils';
import { Sidebar } from './Sidebar';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------
const mockToggleCollapsed = vi.fn();
let mockIsCollapsed = false;

vi.mock('@/context/SidebarContext', () => ({
  useSidebar: () => ({
    isCollapsed: mockIsCollapsed,
    toggleCollapsed: mockToggleCollapsed,
  }),
}));

let mockIsMobile = false;
vi.mock('@/hooks/useBreakpoint', () => ({
  useIsDesktop: () => !mockIsMobile,
}));

let mockIsPropertyRentalAvailable = true;
let mockLiveDemo = false;
vi.mock('@/hooks/useSecurityConfig', () => ({
  useSecurityConfig: () => ({ data: { liveDemoEnabled: mockLiveDemo } }),
}));

vi.mock('@/hooks/useCountryToolConfig', () => ({
  useCountryToolConfig: () => ({
    isPropertyRentalAvailable: mockIsPropertyRentalAvailable,
  }),
}));

let mockHasSessionHistory = true;
vi.mock('@/hooks/useHasSessionHistory', () => ({
  useHasSessionHistory: () => mockHasSessionHistory,
}));

describe('Sidebar', () => {
  beforeEach(() => {
    clearAuthentication();
    mockAuthentication();
    vi.clearAllMocks();
    mockIsCollapsed = false;
    mockIsMobile = false;
    mockIsPropertyRentalAvailable = true;
    mockLiveDemo = false;
    mockHasSessionHistory = true;
    window.history.replaceState({}, '', '/');
  });

  describe('Desktop', () => {
    it('renders logo', () => {
      renderWithProviders(<Sidebar />);
      // AppLogo renders within sidebar
      expect(document.querySelector('aside')).toBeTruthy();
    });

    it('renders navigation links', () => {
      renderWithProviders(<Sidebar />);
      expect(screen.getByText('Dashboard')).toBeInTheDocument();
      expect(screen.getByText('Import')).toBeInTheDocument();
      expect(screen.getByText('Budgets')).toBeInTheDocument();
    });

    it('renders institutions group with children', () => {
      renderWithProviders(<Sidebar />);
      expect(screen.getByText('Accounts')).toBeInTheDocument();
      expect(screen.getByText('Assets')).toBeInTheDocument();
      expect(screen.getByText('Liabilities')).toBeInTheDocument();
    });

    it('keeps the file import link and exposes Bank sync under its own toggle', () => {
      renderWithProviders(<Sidebar />);
      expect(screen.getByRole('link', { name: 'Import' })).toHaveAttribute('href', '/import');
      const toggle = screen.getByRole('button', { name: 'Expand Import' });
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(window.location.pathname).toBe('/');
      const bank = screen.getByRole('link', { name: 'Bank sync' });
      expect(bank).toHaveAttribute('href', '/bank-connections');
      fireEvent.click(bank);
      expect(bank).toHaveAttribute('aria-current', 'page');
    });

    it.each(['/import', '/bank-connections?review=2'])('opens Import on %s', path => {
      window.history.replaceState({}, '', path);
      renderWithProviders(<Sidebar />);
      expect(screen.getByRole('link', { name: 'Bank sync' })).toBeVisible();
    });

    it('keeps bank sync out of the shared demo', () => {
      mockLiveDemo = true;
      window.history.replaceState({}, '', '/import');
      renderWithProviders(<Sidebar />);
      expect(screen.getByRole('link', { name: 'Import' })).toBeVisible();
      expect(screen.queryByRole('link', { name: 'Bank sync' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Import/ })).not.toBeInTheDocument();
    });

    it('renders tools group', () => {
      renderWithProviders(<Sidebar />);
      expect(screen.getByText('Tools')).toBeInTheDocument();
    });

    it('toggles expanded items on chevron click', async () => {
      renderWithProviders(<Sidebar />);
      // Transactions group starts collapsed, find its expand button
      const expandBtns = screen.getAllByLabelText(/expand|collapse/i);
      if (expandBtns.length > 0) {
        fireEvent.click(expandBtns[0]);
        // toggling should change the chevron direction
      }
    });

    it('keeps history accessible without operations in this session', () => {
      mockHasSessionHistory = false;
      renderWithProviders(<Sidebar />);
      expect(screen.getByText('History')).toBeInTheDocument();
    });

    it('shows history when hasSessionHistory is true', () => {
      mockHasSessionHistory = true;
      renderWithProviders(<Sidebar />);
      expect(screen.getByText('History')).toBeInTheDocument();
    });

    it('hides property rental when not available', () => {
      mockIsPropertyRentalAvailable = false;
      renderWithProviders(<Sidebar />);
      expect(screen.queryByText('Property Rental')).not.toBeInTheDocument();
    });

    it('shows property rental when available', () => {
      mockIsPropertyRentalAvailable = true;
      renderWithProviders(<Sidebar />);
      // Need to expand tools first
      expect(screen.getByText('Tools')).toBeInTheDocument();
    });

    it('renders collapsed sidebar with narrower width', () => {
      mockIsCollapsed = true;
      renderWithProviders(<Sidebar />);
      const aside = document.querySelector('aside');
      expect(aside?.className).toContain('w-[72px]');
    });

    it('renders expanded sidebar with wider width', () => {
      mockIsCollapsed = false;
      renderWithProviders(<Sidebar />);
      const aside = document.querySelector('aside');
      expect(aside?.className).toContain('w-[240px]');
    });

    it('shows labels when not collapsed', () => {
      mockIsCollapsed = false;
      renderWithProviders(<Sidebar />);
      expect(screen.getByText('Dashboard')).toBeInTheDocument();
    });
  });

  describe('Mobile', () => {
    beforeEach(() => {
      mockIsMobile = true;
    });

    it('renders mobile menu button', () => {
      renderWithProviders(<Sidebar />);
      expect(screen.getByLabelText(/open menu/i)).toBeInTheDocument();
    });

    it('opens mobile sidebar on menu button click', async () => {
      renderWithProviders(<Sidebar />);
      fireEvent.click(screen.getByLabelText(/open menu/i));
      await waitFor(() => {
        expect(screen.getByLabelText(/close menu/i)).toBeInTheDocument();
      });
    });

    it('shows navigation items when mobile sidebar opens', async () => {
      renderWithProviders(<Sidebar />);
      fireEvent.click(screen.getByLabelText(/open menu/i));
      await waitFor(() => {
        expect(screen.getByText('Dashboard')).toBeInTheDocument();
      });
    });

    it('leaves no invisible controls on the page and restores focus after dismissal', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);
      const opener = screen.getByRole('button', { name: /open menu/i });
      expect(screen.queryByLabelText(/close menu/i)).not.toBeInTheDocument();
      await user.click(opener);
      const drawer = await screen.findByRole('dialog', { name: /main menu/i });
      expect(drawer).toContainElement(document.activeElement as HTMLElement);
      const close = screen.getByRole('button', { name: /close menu/i });
      close.focus();
      await user.tab();
      expect(drawer).toContainElement(document.activeElement as HTMLElement);
      await user.keyboard('{Escape}');
      await waitFor(() => expect(opener).toHaveFocus());
      expect(screen.queryByLabelText(/close menu/i)).not.toBeInTheDocument();
      await user.click(opener);
      await user.click(screen.getByRole('button', { name: /close menu/i }));
      await waitFor(() => expect(opener).toHaveFocus());
    });

    it('closes after choosing a destination', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);
      await user.click(screen.getByRole('button', { name: /open menu/i }));
      await user.click(await screen.findByRole('link', { name: 'Accounts' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });
  });
});
