import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { LastUpdatedIndicator, BatchUpdateIndicator } from '../LastUpdatedIndicator';

vi.mock('@/utils/time', () => ({
  formatRelativeTime: vi.fn(() => '5 minutes ago'),
  isStalePrice: vi.fn(() => false),
  getTimestampColor: vi.fn(() => 'text-success'),
}));

import { isStalePrice } from '@/utils/time';

describe('LastUpdatedIndicator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    vi.mocked(isStalePrice).mockReturnValue(false);
  });

  it('renders relative time text', () => {
    renderWithProviders(<LastUpdatedIndicator lastUpdated="2024-01-01T00:00:00Z" />);
    expect(screen.getByText(/5 minutes ago/)).toBeInTheDocument();
  });

  it('shows clock icon when not stale', () => {
    renderWithProviders(<LastUpdatedIndicator lastUpdated="2024-01-01T00:00:00Z" />);
    expect(document.querySelector('.text-muted-foreground')).toBeInTheDocument();
  });

  it('shows warning icon when stale', () => {
    vi.mocked(isStalePrice).mockReturnValue(true);
    renderWithProviders(<LastUpdatedIndicator lastUpdated="2020-01-01T00:00:00Z" />);
    expect(document.querySelector('.text-warning')).toBeInTheDocument();
  });

  it('hides warning when showWarning is false', () => {
    vi.mocked(isStalePrice).mockReturnValue(true);
    renderWithProviders(
      <LastUpdatedIndicator lastUpdated="2020-01-01T00:00:00Z" showWarning={false} />
    );
    expect(screen.getByText(/5 minutes ago/)).toHaveClass('text-muted-foreground');
    expect(document.querySelector('.text-warning')).not.toBeInTheDocument();
  });

  it('applies sm size class', () => {
    renderWithProviders(<LastUpdatedIndicator lastUpdated="2024-01-01T00:00:00Z" size="sm" />);
    expect(document.querySelector('.text-xs')).toBeInTheDocument();
  });

  it('applies lg size class', () => {
    renderWithProviders(<LastUpdatedIndicator lastUpdated="2024-01-01T00:00:00Z" size="lg" />);
    expect(document.querySelector('.text-base')).toBeInTheDocument();
  });
});

describe('BatchUpdateIndicator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    vi.mocked(isStalePrice).mockReturnValue(false);
  });

  it('hides the price status when there are no eligible quotes', () => {
    const { container } = renderWithProviders(
      <BatchUpdateIndicator updates={{ count: 0, staleCount: 0 }} />
    );
    expect(container.textContent).toBe('');
  });

  it('renders the latest quote in the portfolio', () => {
    renderWithProviders(
      <BatchUpdateIndicator updates={{ count: 2, staleCount: 0, latest: '2024-01-02T00:00:00Z' }} />
    );
    expect(screen.getByText(/5 minutes ago/)).toBeInTheDocument();
  });

  it('shows stale quotes even when none have a last update', () => {
    renderWithProviders(<BatchUpdateIndicator updates={{ count: 2, staleCount: 2 }} />);
    expect(screen.getByText(/2/)).toBeInTheDocument();
    expect(screen.queryByText(/5 minutes ago/)).not.toBeInTheDocument();
  });
});
