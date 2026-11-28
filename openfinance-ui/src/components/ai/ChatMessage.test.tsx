import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders as render, mockAuthentication } from '@/test/test-utils';
import { ChatMessage } from './ChatMessage';
import type { Message } from '@/types/ai';

describe('ChatMessage', () => {
  const userMessage: Message = {
    role: 'user',
    content: 'What are my expenses?',
    timestamp: '2024-01-15T10:30:00Z',
  };

  const assistantMessage: Message = {
    role: 'assistant',
    content: 'Here is your expense breakdown.',
    timestamp: '2024-01-15T10:30:05Z',
  };

  beforeEach(() => {
    mockAuthentication();
    localStorage.removeItem('open_finance_amounts_visible');
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it('submits only edited search terms on approval and allows skipping the lookup', () => {
    const onDecision = vi.fn();
    const message = {
      ...assistantMessage,
      search_review: { id: 'review-1', query: 'Saved lender rates' },
    };
    render(<ChatMessage message={message} onSearchDecision={onDecision} />);
    const terms = screen.getByRole('textbox', { name: 'Search terms' });
    expect(terms).toHaveValue('Saved lender rates');
    expect(onDecision).not.toHaveBeenCalled();
    fireEvent.change(terms, { target: { value: '  General rates  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept once' }));
    expect(onDecision).toHaveBeenLastCalledWith({
      id: 'review-1',
      query: 'General rates',
      scope: 'once',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Accept for this question' }));
    expect(onDecision).toHaveBeenLastCalledWith({
      id: 'review-1',
      query: 'General rates',
      scope: 'session',
    });
    fireEvent.change(terms, { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Accept once' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Accept for this question' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onDecision).toHaveBeenLastCalledWith({ id: 'review-1', query: null });
  });

  it('replaces the approval controls with activity while researching, then shows the final answer', () => {
    const pending: Message = {
      ...assistantMessage,
      content: 'Review the starting terms.',
      search_review: { id: 'review', query: 'Current rates' },
    };
    const { rerender } = render(<ChatMessage message={pending} onSearchDecision={vi.fn()} busy />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByText(pending.content)).not.toBeInTheDocument();
    const answer: Message = {
      ...assistantMessage,
      content: 'See the [published rate](https://example.test/rates).',
      activity: [
        { kind: 'tool', tool: 'web_search', subject: 'Current rates', status: 'done' },
        { kind: 'tool', tool: 'web_search', subject: 'Central bank series', status: 'done' },
      ],
    };
    rerender(<ChatMessage message={answer} />);
    expect(screen.getByRole('link', { name: 'published rate' })).toBeVisible();
    expect(screen.queryByText('Central bank series')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Answer activity' }));
    expect(screen.getByText('Current rates')).toBeVisible();
    expect(screen.getByText('Central bank series')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Accept once' })).not.toBeInTheDocument();
  });

  it('renders user message content', () => {
    render(<ChatMessage message={userMessage} />);
    expect(screen.getByText('What are my expenses?')).toBeInTheDocument();
  });

  it('renders assistant message content', () => {
    render(<ChatMessage message={assistantMessage} />);
    expect(screen.getByText('Here is your expense breakdown.')).toBeInTheDocument();
  });

  it('shows copy button for assistant messages', () => {
    render(<ChatMessage message={assistantMessage} />);
    expect(screen.getByTitle('Copy to clipboard')).toBeInTheDocument();
  });

  it('does not show copy button for user messages', () => {
    render(<ChatMessage message={userMessage} />);
    expect(screen.queryByTitle('Copy to clipboard')).not.toBeInTheDocument();
  });

  it('displays formatted timestamp', () => {
    render(<ChatMessage message={userMessage} />);
    const timeText = screen.getByText(/\d{1,2}:\d{2}/);
    expect(timeText).toBeInTheDocument();
  });

  it('copies content to clipboard when copy button clicked', async () => {
    render(<ChatMessage message={assistantMessage} />);
    const copyBtn = screen.getByTitle('Copy to clipboard');
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Here is your expense breakdown.');
    });
    // Should show "Copied" text
    await waitFor(() => {
      expect(screen.getByText('Copied')).toBeInTheDocument();
    });
  });

  it('shows streaming indicator when isStreaming is true', () => {
    render(<ChatMessage message={assistantMessage} isStreaming={true} />);
    // Should NOT show copy button during streaming
    expect(screen.queryByTitle('Copy to clipboard')).not.toBeInTheDocument();
  });

  it('renders markdown in assistant messages', () => {
    const mdMessage: Message = {
      role: 'assistant',
      content: '**Bold text** and [a link](https://example.com)',
      timestamp: '2024-01-15T10:30:05Z',
    };
    render(<ChatMessage message={mdMessage} />);
    expect(screen.getByText('Bold text')).toBeInTheDocument();
    expect(screen.getByText('a link')).toBeInTheDocument();
  });

  it('renders code blocks in assistant messages', () => {
    const codeMessage: Message = {
      role: 'assistant',
      content: 'Here is code:\n```\nconsole.log("hello")\n```',
      timestamp: '2024-01-15T10:30:05Z',
    };
    render(<ChatMessage message={codeMessage} />);
    expect(screen.getByText(/console\.log/)).toBeInTheDocument();
  });

  it('renders inline code in assistant messages', () => {
    const msg: Message = {
      role: 'assistant',
      content: 'Use `npm install` to install',
      timestamp: '2024-01-15T10:30:05Z',
    };
    render(<ChatMessage message={msg} />);
    const codeEl = screen.getByText('npm install');
    expect(codeEl.tagName).toBe('CODE');
  });

  it('keeps external images in assistant replies from loading automatically', () => {
    render(
      <ChatMessage
        message={{
          role: 'assistant',
          content: '![Rate chart](https://example.com/chart)',
          timestamp: assistantMessage.timestamp,
        }}
      />
    );
    expect(screen.queryByRole('img', { name: 'Rate chart' })).not.toBeInTheDocument();
    expect(screen.getByText('Rate chart')).toBeInTheDocument();
  });

  it('renders links with target blank', () => {
    const msg: Message = {
      role: 'assistant',
      content: 'Visit [OpenFinance](https://example.com) for details',
      timestamp: '2024-01-15T10:30:05Z',
    };
    render(<ChatMessage message={msg} />);
    const link = screen.getByText('OpenFinance');
    expect(link.closest('a')).toHaveAttribute('target', '_blank');
    expect(link.closest('a')).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('renders unordered lists', () => {
    const msg: Message = {
      role: 'assistant',
      content: '- Item one\n- Item two\n- Item three',
      timestamp: '2024-01-15T10:30:05Z',
    };
    render(<ChatMessage message={msg} />);
    expect(screen.getByText('Item one')).toBeInTheDocument();
    expect(screen.getByText('Item two')).toBeInTheDocument();
    const ul = screen.getByText('Item one').closest('ul');
    expect(ul).toBeInTheDocument();
  });

  it('renders ordered lists', () => {
    const msg: Message = {
      role: 'assistant',
      content: '1. First\n2. Second\n3. Third',
      timestamp: '2024-01-15T10:30:05Z',
    };
    render(<ChatMessage message={msg} />);
    expect(screen.getByText('First')).toBeInTheDocument();
    const ol = screen.getByText('First').closest('ol');
    expect(ol).toBeInTheDocument();
  });

  it('renders headings in markdown', () => {
    const msg: Message = {
      role: 'assistant',
      content: '# Heading 1\n## Heading 2\n### Heading 3',
      timestamp: '2024-01-15T10:30:05Z',
    };
    render(<ChatMessage message={msg} />);
    expect(screen.getByText('Heading 1').tagName).toBe('H1');
    expect(screen.getByText('Heading 2').tagName).toBe('H2');
    expect(screen.getByText('Heading 3').tagName).toBe('H3');
  });

  it('renders paragraphs in markdown', () => {
    const msg: Message = {
      role: 'assistant',
      content: 'Paragraph one\n\nParagraph two',
      timestamp: '2024-01-15T10:30:05Z',
    };
    render(<ChatMessage message={msg} />);
    expect(screen.getByText('Paragraph one').tagName).toBe('P');
    expect(screen.getByText('Paragraph two').tagName).toBe('P');
  });

  it('shows streaming dots when isStreaming', () => {
    render(<ChatMessage message={assistantMessage} isStreaming />);
    const dots = document.querySelectorAll('.animate-pulse .rounded-full');
    expect(dots.length).toBe(3);
  });
  it.each(['user', 'assistant'] as const)(
    'hides %s content and clipboard access in privacy mode',
    role => {
      localStorage.setItem('open_finance_amounts_visible', 'false');
      render(
        <ChatMessage message={{ ...assistantMessage, role, content: 'Balance: 6660.00 EUR' }} />
      );
      expect(screen.queryByText(/6660/)).not.toBeInTheDocument();
      expect(screen.queryByTitle('Copy to clipboard')).not.toBeInTheDocument();
      localStorage.removeItem('open_finance_amounts_visible');
    }
  );
});
