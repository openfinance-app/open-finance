import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ChatMessage } from '@/components/ai/ChatMessage';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import type { AmountDisplayMode } from '@/context/CurrencyDisplayContext';
import { formatCurrency } from '@/utils/currency';

const state = vi.hoisted(() => ({
  mode: 'native' as AmountDisplayMode,
  datedRate: vi.fn(),
  rate: '0.0015' as string | undefined,
}));
vi.mock('@/context/AuthContext', async original => ({
  ...(await original<typeof import('@/context/AuthContext')>()),
  useAuthContext: () => ({ baseCurrency: 'EUR' }),
}));
vi.mock('@/context/CurrencyDisplayContext', async original => ({
  ...(await original<typeof import('@/context/CurrencyDisplayContext')>()),
  useCurrencyDisplay: () => ({ displayMode: state.mode, secondaryCurrency: null }),
}));
vi.mock('@/context/NumberFormatContext', async original => ({
  ...(await original<typeof import('@/context/NumberFormatContext')>()),
  useNumberFormat: () => ({ numberFormat: '1.234,56' }),
}));
vi.mock('@/context/DecimalPlacesContext', async original => ({
  ...(await original<typeof import('@/context/DecimalPlacesContext')>()),
  useDecimalPlaces: () => ({ effectiveDecimals: 3 }),
}));
vi.mock('@/hooks/useCurrency', () => ({
  useLatestExchangeRate: () => ({ data: undefined }),
  useExchangeRate: (...args: unknown[]) => {
    state.datedRate(...args);
    return { data: state.rate ? { rate: state.rate } : undefined };
  },
}));

const content = '**Payment:** €100,000 XOF (2026-11-05). Fee: 1234.56 EUR.';
const message = { role: 'assistant' as const, content, timestamp: '2026-11-06T09:00:00Z' };
const formatted = (value: string, currency: string) =>
  formatCurrency(value, currency, { numberFormat: '1.234,56', decimals: 3 });

describe('chat amount display', () => {
  beforeEach(() => {
    mockAuthentication();
    state.rate = '0.0015';
    state.datedRate.mockClear();
    localStorage.removeItem('open_finance_amounts_visible');
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  });

  it('preserves the rendered amount when typing in the composer', () => {
    state.mode = 'both';
    function Conversation() {
      const [draft, setDraft] = useState('');
      return (
        <>
          <ChatMessage message={{ ...message }} />
          <input aria-label="Draft" value={draft} onChange={e => setDraft(e.target.value)} />
        </>
      );
    }
    renderWithProviders(<Conversation />);
    const amount = screen.getByText(formatted('150', 'EUR'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Draft' }), { target: { value: 'hi' } });
    expect(screen.getByText(formatted('150', 'EUR'))).toBe(amount);
  });

  it('discloses saved lookup details and formats amounts in reasoning summaries', () => {
    state.mode = 'base';
    renderWithProviders(
      <ChatMessage
        message={{
          ...message,
          activity: [
            { kind: 'tool', tool: 'accounts', subject: 'Household', status: 'done' },
            { kind: 'summary', summary: 'The fee is 125.00 EUR.' },
          ],
        }}
      />
    );
    const disclosure = screen.getByRole('button', { name: 'Answer activity' });
    expect(screen.queryByText('Household')).not.toBeInTheDocument();
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Household')).toBeVisible();
    expect(screen.getByText(formatted('125', 'EUR'))).toBeVisible();
  });

  it.each(['native', 'base', 'both'] as const)('uses %s mode in saved replies', async mode => {
    state.mode = mode;
    renderWithProviders(<ChatMessage message={message} />);
    expect(screen.getByText(formatted('1234.56', 'EUR'))).toBeVisible();
    const native = formatted('100000', 'XOF');
    const converted = formatted('150', 'EUR');
    if (mode !== 'base') expect(screen.getByText(native)).toBeVisible();
    else expect(screen.queryByText(native)).toBeNull();
    if (mode !== 'native') expect(screen.getByText(converted)).toBeVisible();
    else expect(screen.queryByText(converted)).toBeNull();
    expect(state.datedRate).toHaveBeenCalledWith('XOF', 'EUR', '2026-11-05', true);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    const shown =
      mode === 'both' ? converted + ' · ' + native : mode === 'base' ? converted : native;
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        '**Payment:** ' + shown + ' (2026-11-05). Fee: ' + formatted('1234.56', 'EUR') + '.'
      )
    );
  });

  it.each(['native', 'base', 'both'] as const)(
    'uses the exact account-card valuation in %s mode',
    mode => {
      state.mode = mode;
      renderWithProviders(
        <ChatMessage
          message={{
            ...message,
            content: 'Savings — **10000000 XOF**',
            valuations: [
              { amount: '10000000', currency: 'XOF', baseAmount: '15255.37', baseCurrency: 'EUR' },
            ],
          }}
        />
      );
      const native = screen.queryByText(formatted('10000000', 'XOF'));
      const converted = screen.queryByText(formatted('15255.37', 'EUR'));
      expect(Boolean(native)).toBe(mode !== 'base');
      expect(Boolean(converted)).toBe(mode !== 'native');
      expect(state.datedRate).toHaveBeenCalledWith('XOF', 'EUR', undefined, false);
    }
  );

  it('recognizes saved English and French amounts inside Markdown without changing dates or percentages', () => {
    state.mode = 'native';
    renderWithProviders(
      <ChatMessage
        message={{
          ...message,
          content: 'Net worth **€119,906.83** (2026-11-24). Fees −1 234,56 EUR. Share 2.5%.',
        }}
      />
    );
    expect(screen.getByText(formatted('119906.83', 'EUR'))).toBeVisible();
    expect(screen.getByText(formatted('-1234.56', 'EUR'))).toBeVisible();
    expect(screen.getByText(/2026-11-24/)).toBeVisible();
    expect(screen.getByText(/2.5%/)).toBeVisible();
  });

  it('keeps the native currency when there is no rate and preserves markdown literals', () => {
    state.mode = 'base';
    state.rate = undefined;
    renderWithProviders(
      <ChatMessage
        message={{
          ...message,
          content:
            '**100000 XOF** (2026-11-05) · `100000 XOF` · [file](https://example.test/100USD) · 20%',
        }}
      />
    );
    expect(screen.getByText(formatted('100000', 'XOF'))).toBeVisible();
    expect(screen.getByText('100000 XOF').tagName).toBe('CODE');
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.test/100USD');
    expect(screen.getByText(/20%/)).toBeVisible();
  });

  it('keeps long decimal amounts exact and leaves abbreviated amounts intact', () => {
    state.mode = 'native';
    renderWithProviders(
      <ChatMessage
        message={{
          ...message,
          content: 'Estimate $1.2M. Recorded balance 9007199254740993.125 EUR.',
        }}
      />
    );
    expect(screen.getByText(formatted('9007199254740993.125', 'EUR'))).toBeVisible();
    expect(screen.getByText(/Estimate \$1\.2M/)).toBeVisible();
  });
});
