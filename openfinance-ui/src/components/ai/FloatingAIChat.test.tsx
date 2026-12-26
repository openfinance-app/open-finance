import { screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { FloatingAIChat } from './FloatingAIChat';
import * as useAIChatHook from '@/hooks/useAIChat';
import type { ChatResponse } from '@/types/ai';

// ----- Mocks -----

const mockMutateAsync = vi.fn();

/**
 * Default mock for useAIChat: AI is available, health check complete.
 */
function mockUseAIChatAvailable() {
  vi.spyOn(useAIChatHook, 'useAIChat').mockReturnValue({
    isOllamaAvailable: true,
    isCheckingHealth: false,
    askQuestion: vi.fn(),
    isSending: false,
    sendError: null,
    conversation: undefined,
    isLoadingConversation: false,
    conversationError: null,
    healthError: null,
    refetchConversation: vi.fn(),
    refetchHealth: vi.fn(),
  } as any);
}

/**
 * Default mock for useSendMessage.
 */
function mockUseSendMessage(overrides: Record<string, unknown> = {}) {
  const mock = {
    mutateAsync: mockMutateAsync,
    isPending: false,
    reset: vi.fn(),
    error: null,
    ...overrides,
  };
  vi.spyOn(useAIChatHook, 'useSendMessage').mockReturnValue(mock as any);
  return mock;
}

// ----- Tests -----

describe('FloatingAIChat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mockAuthentication();
    vi.spyOn(useAIChatHook, 'useConversations').mockReturnValue({
      data: [],
      error: null,
    } as ReturnType<typeof useAIChatHook.useConversations>);
    vi.spyOn(useAIChatHook, 'useDeleteConversation').mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(undefined),
      isPending: false,
    } as unknown as ReturnType<typeof useAIChatHook.useDeleteConversation>);
    mockUseAIChatAvailable();
    mockUseSendMessage();

    // jsdom does not implement scrollIntoView
    Element.prototype.scrollIntoView = vi.fn();
  });

  // ====== Rendering ======

  it.each([
    ['Accept once', 'once'],
    ['Accept for this question', 'session'],
    ['Skip', 'skip'],
    ['Accept once', 'expired'],
  ])(
    'handles %s for a transaction edit (%s) independently of web search',
    async (button, scope) => {
      const question = 'Add my ticket number to the ferry.';
      const answer = { conversation_id: '52', timestamp: '2026-03-19T10:00:00Z' };
      mockMutateAsync.mockResolvedValueOnce({
        ...answer,
        response: 'Allow this suggestion?',
        activity: [{ kind: 'tool', tool: 'edit_transaction', status: 'pending' }],
        edit_review: {
          id: 'preview-2',
          transaction: {
            transactionId: 85,
            description: 'Ferry ticket',
            date: '2026-03-01',
            amount: '10',
            currency: 'EUR',
            changes: [{ field: 'notes', before: '', after: 'FERRY-42' }],
          },
        },
      } satisfies ChatResponse);
      if (scope === 'expired') {
        mockMutateAsync.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } });
      } else {
        mockMutateAsync.mockResolvedValueOnce({
          ...answer,
          response: 'Finished.',
          activity: [
            {
              kind: 'tool',
              tool: 'edit_transaction',
              status: scope === 'skip' ? 'skipped' : 'done',
            },
          ],
        });
      }
      renderWithProviders(<FloatingAIChat />);
      fireEvent.click(screen.getByRole('button', { name: 'Open AI Assistant' }));
      fireEvent.change(screen.getByRole('textbox'), { target: { value: question } });
      fireEvent.click(screen.getByRole('button', { name: /send message/i }));
      expect(await screen.findByText('FERRY-42')).toBeVisible();
      expect(mockMutateAsync).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: button }));
      expect(
        await screen.findByText(scope === 'expired' ? /This edit request has closed/ : 'Finished.')
      ).toBeVisible();
      expect(mockMutateAsync).toHaveBeenLastCalledWith({
        question,
        conversation_id: '52',
        include_full_context: true,
        edit_decision: { id: 'preview-2', scope: scope === 'expired' ? 'once' : scope },
      });
      expect(screen.queryByRole('form', { name: 'Review transaction suggestion' })).toBeNull();
      expect(screen.getAllByText(question)).toHaveLength(1);
      const link = screen.queryByRole('link', { name: 'Review suggested edits in Transactions' });
      if (scope === 'expired' || scope === 'skip') expect(link).toBeNull();
      else expect(link).toBeVisible();
    }
  );

  it('resumes the original question with the edited query and replaces the pending review', async () => {
    const question = 'What rate does my bank offer?';
    const answer = { conversation_id: '42', timestamp: '2026-01-01T12:00:00Z' };
    mockMutateAsync
      .mockResolvedValueOnce({
        ...answer,
        response: 'Review the search terms.',
        search_review: { id: 'review', query: 'My lender rates' },
      })
      .mockResolvedValueOnce({ ...answer, response: 'Here are the advertised rates.' });
    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: question } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));
    const terms = await screen.findByRole('textbox', { name: 'Search terms' });
    expect(mockMutateAsync).toHaveBeenCalledTimes(1);
    fireEvent.change(terms, { target: { value: 'General mortgage rates' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept for this question' }));
    expect(await screen.findByText('Here are the advertised rates.')).toBeInTheDocument();
    expect(mockMutateAsync).toHaveBeenLastCalledWith({
      question,
      conversation_id: '42',
      include_full_context: true,
      search_decision: { id: 'review', query: 'General mortgage rates', scope: 'session' },
    });
    expect(screen.queryByText('Review the search terms.')).not.toBeInTheDocument();
    expect(screen.getAllByText(question)).toHaveLength(1);
  });

  it('keeps edited search terms private across resizing and reopening until approved', async () => {
    const response = { conversation_id: '53', timestamp: '2026-03-19T10:00:00Z' };
    mockMutateAsync
      .mockResolvedValueOnce({
        ...response,
        response: 'Review the search terms.',
        search_review: { id: 'check-terms', query: 'Personal lender rates' },
      })
      .mockResolvedValueOnce({ ...response, response: 'Search complete.' });
    const dock = document.createElement('div');
    document.body.appendChild(dock);
    try {
      const { rerender } = renderWithProviders(<FloatingAIChat dock={dock} />);
      fireEvent.click(screen.getByRole('button', { name: 'Open AI Assistant' }));
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Compare rates' } });
      fireEvent.click(screen.getByRole('button', { name: /send message/i }));
      const terms = await screen.findByRole('textbox', { name: 'Search terms' });
      fireEvent.change(terms, { target: { value: 'Public rates only' } });

      rerender(<FloatingAIChat />);
      expect(screen.getByRole('textbox', { name: 'Search terms' })).toHaveValue(
        'Public rates only'
      );
      fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
      fireEvent.click(screen.getByRole('button', { name: 'Open AI Assistant' }));
      expect(screen.getByRole('textbox', { name: 'Search terms' })).toHaveValue(
        'Public rates only'
      );
      expect(mockMutateAsync).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Accept once' }));
      expect(await screen.findByText('Search complete.')).toBeVisible();
      expect(mockMutateAsync).toHaveBeenLastCalledWith(
        expect.objectContaining({
          search_decision: { id: 'check-terms', query: 'Public rates only', scope: 'once' },
        })
      );
    } finally {
      dock.remove();
    }
  });

  it('closes an approval already consumed in another tab', async () => {
    mockMutateAsync
      .mockResolvedValueOnce({
        conversation_id: '42',
        timestamp: '2026-01-01T12:00:00Z',
        response: 'Review the starting terms.',
        search_review: { id: 'review', query: 'Additional rates' },
      })
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } });
    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Compare public rates' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument()
    );
    expect(screen.getByText(/This search review has closed/)).toBeVisible();
  });

  it('renders the advisor launcher when AI is available', () => {
    renderWithProviders(<FloatingAIChat />);

    const launcher = screen.getByRole('button', { name: /open ai assistant/i });
    expect(launcher).toBeInTheDocument();
    expect(launcher).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps history accessible while AI is unavailable', () => {
    const refetchHealth = vi.fn();
    vi.spyOn(useAIChatHook, 'useAIChat').mockReturnValue({
      isOllamaAvailable: false,
      isCheckingHealth: false,
      askQuestion: vi.fn(),
      isSending: false,
      sendError: null,
      conversation: undefined,
      isLoadingConversation: false,
      conversationError: null,
      healthError: null,
      refetchConversation: vi.fn(),
      refetchHealth,
    } as any);

    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));
    expect(screen.getByRole('combobox', { name: /conversation history/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('AI is unavailable');
    expect(screen.getByRole('textbox')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /retry connection/i }));
    expect(refetchHealth).toHaveBeenCalledOnce();
  });

  it('renders the launcher while health check is still loading', () => {
    vi.spyOn(useAIChatHook, 'useAIChat').mockReturnValue({
      isOllamaAvailable: false,
      isCheckingHealth: true,
      askQuestion: vi.fn(),
      isSending: false,
      sendError: null,
      conversation: undefined,
      isLoadingConversation: false,
      conversationError: null,
      healthError: null,
      refetchConversation: vi.fn(),
      refetchHealth: vi.fn(),
    } as any);

    renderWithProviders(<FloatingAIChat />);
    const launcher = screen.getByRole('button', { name: /open ai assistant/i });
    expect(launcher).toBeInTheDocument();
  });

  // ====== Open / Close ======

  it('opens a named right drawer with a single close action on small screens', () => {
    renderWithProviders(<FloatingAIChat />);
    const launcher = screen.getByRole('button', { name: 'Open AI Assistant' });
    fireEvent.click(launcher);

    const panel = screen.getByRole('dialog', { name: 'AI Financial Advisor' });
    expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(panel).toHaveClass('dialog-drawer', 'right-0');
    expect(launcher).toHaveAttribute('aria-expanded', 'true');
    expect(launcher).toHaveAttribute('aria-controls', panel.id);
    expect(within(panel).queryByRole('button', { name: /minimize/i })).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(launcher).toHaveAttribute('aria-expanded', 'false');
  });

  it('preserves the draft when the drawer closes and reopens', () => {
    renderWithProviders(<FloatingAIChat />);
    const launcher = screen.getByRole('button', { name: 'Open AI Assistant' });
    fireEvent.click(launcher);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Compare this month' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
    fireEvent.click(launcher);
    expect(screen.getByRole('textbox')).toHaveValue('Compare this month');
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it('docks beside the page and keeps the same draft across layout changes', async () => {
    const dock = document.createElement('div');
    document.body.appendChild(dock);
    try {
      const { rerender } = renderWithProviders(<FloatingAIChat dock={dock} />);
      const launcher = screen.getByRole('button', { name: 'Open AI Assistant' });
      fireEvent.click(launcher);
      const panel = within(dock).getByRole('complementary', { name: 'AI Financial Advisor' });
      expect(launcher).toHaveAttribute('aria-controls', panel.id);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      const draft = within(panel).getByRole('textbox');
      expect(draft).toHaveFocus();
      fireEvent.change(draft, { target: { value: 'Compare these accounts' } });
      fireEvent.click(document.body);
      expect(panel).toBeVisible();

      rerender(<FloatingAIChat dock={null} />);
      const drawer = screen.getByRole('dialog', { name: 'AI Financial Advisor' });
      expect(within(drawer).getByRole('textbox')).toHaveValue('Compare these accounts');
      rerender(<FloatingAIChat dock={dock} />);
      const restored = within(dock).getByRole('textbox');
      expect(restored).toHaveValue('Compare these accounts');
      fireEvent.keyDown(restored, { key: 'Escape' });
      expect(within(dock).queryByRole('complementary')).not.toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Open AI Assistant' })).toHaveFocus()
      );
    } finally {
      dock.remove();
    }
  });

  it('closes chat panel on Escape key', () => {
    renderWithProviders(<FloatingAIChat />);

    // Open panel
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Press Escape
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // ====== Empty state / Welcome ======

  it('shows welcome message and suggested prompts when no messages', async () => {
    renderWithProviders(<FloatingAIChat />);

    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));

    // Welcome title and description come from ai.json translations
    expect(screen.getByText(/welcome to your ai financial advisor/i)).toBeInTheDocument();
    expect(screen.getByText(/I can help you analyze your spending/i)).toBeVisible();

    // Should show 4 suggested prompt buttons
    expect(screen.getByText(/analyze my spending/i)).toBeInTheDocument();
    expect(screen.getByText(/budget advice/i)).toBeInTheDocument();
    expect(screen.getByText(/financial summary/i)).toBeInTheDocument();
    expect(screen.getByText(/savings tips/i)).toBeInTheDocument();
  });

  it('fills and focuses the composer when a suggested prompt is clicked', () => {
    renderWithProviders(<FloatingAIChat />);

    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));

    const spendingBtn = screen.getByText(/analyze my spending/i);
    fireEvent.click(spendingBtn);

    const composer = screen.getByRole('textbox');
    expect(composer).toHaveFocus();
    expect((composer as HTMLTextAreaElement).value).toMatch(/spending/i);
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  // ====== Sending messages ======

  it('sends a message and displays user and AI messages', async () => {
    mockMutateAsync.mockResolvedValueOnce({
      response: 'Your spending looks healthy!',
      conversation_id: 'conv-123',
      timestamp: '2026-03-19T10:00:00Z',
    });

    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));

    // ChatInput renders a textarea with the placeholder from ai.json
    const input = screen.getByRole('textbox', { name: /ask a question/i });
    fireEvent.change(input, { target: { value: 'How is my spending?' } });

    // Submit via form
    const form = input.closest('form');
    if (form) {
      fireEvent.submit(form);
    } else {
      // Fallback: press Enter
      fireEvent.keyDown(input, { key: 'Enter' });
    }

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        question: 'How is my spending?',
        conversation_id: null,
        include_full_context: true,
      });
    });
  });

  it('does not send when input is empty', () => {
    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));

    const input = screen.getByRole('textbox', { name: /ask a question/i });
    // Leave empty and try to submit
    const form = input.closest('form');
    if (form) {
      fireEvent.submit(form);
    }

    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  // ====== New conversation ======

  it('can start a new conversation before or after sending messages', async () => {
    mockMutateAsync.mockResolvedValueOnce({
      response: 'Here is your summary.',
      conversation_id: 'conv-456',
      timestamp: '2026-03-19T10:00:00Z',
    });

    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));

    expect(screen.getByRole('button', { name: /new conversation/i })).toBeInTheDocument();

    // Send a message to create history
    const input = screen.getByRole('textbox', { name: /ask a question/i });
    fireEvent.change(input, { target: { value: 'Summary please' } });
    const form = input.closest('form');
    if (form) {
      fireEvent.submit(form);
    }

    // After message is sent and response arrives, trash button appears
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /new conversation/i })).toBeInTheDocument();
    });
  });

  it('ignores an old reply after the user starts a new conversation', async () => {
    let resolveReply: (response: ChatResponse) => void = () => {};
    mockMutateAsync.mockImplementationOnce(
      () =>
        new Promise<ChatResponse>(resolve => {
          resolveReply = resolve;
        })
    );
    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /ask a question/i }), {
      target: { value: 'Old question' },
    });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /new conversation/i }));
    await act(async () =>
      resolveReply({
        response: 'Late old answer',
        conversation_id: '42',
        timestamp: new Date().toISOString(),
      })
    );
    expect(screen.queryByText('Late old answer')).not.toBeInTheDocument();
    expect(screen.queryByText('Old question')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /conversation history/i })).toHaveValue('');
  });

  it('loads a selected saved conversation and deletes it through the API hook', async () => {
    const deleteSaved = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useAIChatHook.useDeleteConversation).mockReturnValue({
      mutateAsync: deleteSaved,
      isPending: false,
    } as unknown as ReturnType<typeof useAIChatHook.useDeleteConversation>);
    vi.mocked(useAIChatHook.useConversations).mockReturnValue({
      data: [{ id: '42', title: 'Saved budget', message_count: 2, created_at: '', updated_at: '' }],
      error: null,
    } as ReturnType<typeof useAIChatHook.useConversations>);
    const base = vi.mocked(useAIChatHook.useAIChat).getMockImplementation()!(null);
    const saved: NonNullable<ReturnType<typeof useAIChatHook.useAIChat>['conversation']> = {
      id: '42',
      user_id: 1,
      title: 'Saved budget',
      messages: [
        { role: 'assistant', content: 'Saved reply', timestamp: new Date().toISOString() },
      ],
      created_at: '',
      updated_at: '',
    };
    vi.mocked(useAIChatHook.useAIChat).mockImplementation(id => ({
      ...base,
      conversation: id === '42' ? saved : undefined,
    }));
    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));
    fireEvent.change(screen.getByRole('combobox', { name: /conversation history/i }), {
      target: { value: '42' },
    });
    expect(await screen.findByText('Saved reply')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /delete conversation/i }));
    await waitFor(() => expect(deleteSaved).toHaveBeenCalledWith('42'));
    await waitFor(() => expect(screen.queryByText('Saved reply')).not.toBeInTheDocument());
  });

  // ====== Error display ======

  it('shows error message when send fails', () => {
    mockUseSendMessage({ error: new Error('Network error') });

    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));

    expect(screen.getByText(/failed to send message/i)).toBeInTheDocument();
  });

  // ====== Disabled states ======

  it('disables suggested prompts while a message is pending', () => {
    mockUseSendMessage({ isPending: true });

    renderWithProviders(<FloatingAIChat />);
    fireEvent.click(screen.getByRole('button', { name: /open ai assistant/i }));

    const promptBtns = screen
      .getAllByRole('button')
      .filter(
        btn =>
          btn.textContent &&
          /analyze my spending|budget advice|financial summary|savings tips/i.test(btn.textContent)
      );

    promptBtns.forEach(btn => {
      expect(btn).toBeDisabled();
    });
  });
});
