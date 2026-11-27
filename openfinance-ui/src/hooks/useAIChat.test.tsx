import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/test/i18n-test';
import {
  useOllamaHealth,
  useSendMessage,
  useConversations,
  useConversation,
  useDeleteConversation,
  useAIChat,
} from './useAIChat';
import apiClient from '@/services/apiClient';
import { useSecurityConfig } from '@/hooks/useSecurityConfig';

vi.mock('@/services/apiClient');
vi.mock('@/hooks/useSecurityConfig', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useSecurityConfig')>(
    '@/hooks/useSecurityConfig'
  );
  return {
    ...actual,
    useSecurityConfig: vi.fn(),
  };
});
const mockedApiClient = apiClient as any;

const mockSessionStorage = {
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
  key: vi.fn(),
  length: 0,
};
Object.defineProperty(window, 'sessionStorage', { value: mockSessionStorage });

describe('useAIChat hooks', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    vi.clearAllMocks();
    mockSessionStorage.getItem.mockReturnValue('test-encryption-key');
    vi.mocked(useSecurityConfig).mockReturnValue({
      data: { encryptionEnabled: true },
      isError: false,
    } as ReturnType<typeof useSecurityConfig>);
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </I18nextProvider>
  );

  // ── useOllamaHealth ─────────────────────────────────────────────────
  describe('useOllamaHealth', () => {
    it('should check ollama health status', async () => {
      const mockHealth = { available: true, model: 'llama3', version: '0.1.0' };
      mockedApiClient.get.mockResolvedValue({ data: mockHealth });

      const { result } = renderHook(() => useOllamaHealth(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockHealth);
      expect(mockedApiClient.get).toHaveBeenCalledWith('/ai/health');
    });

    it('should handle ollama unavailable', async () => {
      // retry: 1 in source means it retries once, so we need the mock to fail consistently
      mockedApiClient.get.mockRejectedValue(new Error('Connection refused'));

      const { result } = renderHook(() => useOllamaHealth(), { wrapper });

      // retry:1 overrides test default retry:false, so needs longer timeout
      await waitFor(() => expect(result.current.isError).toBe(true), { timeout: 5000 });
    });
  });

  // ── useSendMessage ─────────────────────────────────────────────────
  describe('useSendMessage', () => {
    it('should send a chat message', async () => {
      const mockResponse = {
        response: 'Here is your financial analysis...',
        conversation_id: 'conv-123',
        model: 'llama3',
      };
      mockedApiClient.post.mockResolvedValue({ data: mockResponse });

      const { result } = renderHook(() => useSendMessage(), { wrapper });

      await act(async () => {
        result.current.mutate({
          question: 'Analyze my spending',
          conversation_id: null,
          include_full_context: true,
        });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockResponse);
      expect(mockedApiClient.post).toHaveBeenCalledWith(
        '/ai/chat',
        {
          question: 'Analyze my spending',
          conversation_id: null,
          include_full_context: true,
        },
        { timeout: 610000, headers: { 'X-Encryption-Session': 'test-encryption-key' } }
      );
    });

    it('publishes partial progress as it arrives and resolves only with the final answer', async () => {
      const steps = [{ kind: 'tool', tool: 'accounts', status: 'running' }];
      const activity = JSON.stringify({ type: 'activity', data: steps }) + '\n';
      const answer = {
        response: 'Balance',
        conversation_id: '7',
        activity: [{ ...steps[0], status: 'done' }],
      };
      let finish!: () => void;
      mockedApiClient.post.mockImplementationOnce(
        (
          _path: string,
          _body: unknown,
          config: {
            onDownloadProgress: (input: { event: { target: { responseText: string } } }) => void;
          }
        ) => {
          config.onDownloadProgress({ event: { target: { responseText: activity.slice(0, 8) } } });
          config.onDownloadProgress({ event: { target: { responseText: activity } } });
          return new Promise(resolve => {
            finish = () =>
              resolve({ data: activity + JSON.stringify({ type: 'answer', data: answer }) + '\n' });
          });
        }
      );
      const { result } = renderHook(() => useSendMessage(true), { wrapper });
      act(() => result.current.mutate({ question: 'Balance?' }));
      await waitFor(() => expect(result.current.activity).toEqual(steps));
      expect(result.current.isPending).toBe(true);
      act(() => finish());
      await waitFor(() => expect(result.current.data).toEqual(answer));
    });

    it.each(['{"type":"error","data":"chat_failed"}\n', '{"type":"activity","data":[]}\n'])(
      'rejects failed or interrupted activity streams',
      async data => {
        mockedApiClient.post.mockResolvedValueOnce({ data });
        const { result } = renderHook(() => useSendMessage(true), { wrapper });
        act(() => result.current.mutate({ question: 'Balance?' }));
        await waitFor(() => expect(result.current.isError).toBe(true));
      }
    );

    it('sends suggested questions, edited prompts, and follow-ups as ordinary messages', async () => {
      const question =
        'Can you analyze my spending patterns and tell me where most of my money is going?';
      mockedApiClient.post.mockResolvedValue({ data: { response: 'Recorded expenses' } });
      const { result } = renderHook(() => useSendMessage(), { wrapper });
      await act(async () => {
        await result.current.mutateAsync({ question });
        await result.current.mutateAsync({ question: question + ' Compare with last month.' });
        await result.current.mutateAsync({ question, conversation_id: '1' });
      });
      expect(mockedApiClient.post.mock.calls.map(([_, body]: [string, unknown]) => body)).toEqual([
        { question },
        { question: question + ' Compare with last month.' },
        { question, conversation_id: '1' },
      ]);
    });

    it('should throw error when encryption key is missing', async () => {
      mockSessionStorage.getItem.mockReturnValue(null);

      const { result } = renderHook(() => useSendMessage(), { wrapper });

      await act(async () => {
        result.current.mutate({
          question: 'Test',
          conversation_id: null,
          include_full_context: true,
        });
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.error?.message).toContain('Encryption key not found');
    });

    it('should send without encryption header when encryption is disabled', async () => {
      mockSessionStorage.getItem.mockReturnValue(null);
      vi.mocked(useSecurityConfig).mockReturnValue({
        data: { encryptionEnabled: false },
        isError: false,
      } as ReturnType<typeof useSecurityConfig>);
      const mockResponse = {
        response: 'Answer',
        conversation_id: 'conv-disabled',
        model: 'llama3',
      };
      mockedApiClient.post.mockResolvedValue({ data: mockResponse });

      const { result } = renderHook(() => useSendMessage(), { wrapper });

      await act(async () => {
        result.current.mutate({
          question: 'Test',
          conversation_id: null,
          include_full_context: true,
        });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockedApiClient.post).toHaveBeenCalledWith(
        '/ai/chat',
        {
          question: 'Test',
          conversation_id: null,
          include_full_context: true,
        },
        { timeout: 610000, headers: {} }
      );
    });

    it('should invalidate conversations query on success', async () => {
      const mockResponse = { response: 'Answer', conversation_id: 'conv-456', model: 'llama3' };
      mockedApiClient.post.mockResolvedValue({ data: mockResponse });
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useSendMessage(), { wrapper });

      await act(async () => {
        result.current.mutate({
          question: 'Test',
          conversation_id: 'conv-456',
          include_full_context: true,
        });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['ai', 'conversations'],
        exact: true,
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['ai', 'conversations', 'conv-456'],
        exact: true,
      });
    });
  });

  // ── useConversations ─────────────────────────────────────────────────
  describe('useConversations', () => {
    it('should fetch all conversations', async () => {
      const mockConversations = [
        { id: 'conv-1', title: 'Spending Analysis', createdAt: '2024-01-01', messageCount: 5 },
        { id: 'conv-2', title: 'Budget Help', createdAt: '2024-01-02', messageCount: 3 },
      ];
      mockedApiClient.get.mockResolvedValue({ data: mockConversations });

      const { result } = renderHook(() => useConversations(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockConversations);
      expect(mockedApiClient.get).toHaveBeenCalledWith('/ai/conversations');
    });
  });

  // ── useConversation ─────────────────────────────────────────────────
  describe('useConversation', () => {
    it('should fetch a specific conversation with messages', async () => {
      const mockConversation = {
        id: 'conv-1',
        title: 'Spending Analysis',
        messages: [
          { role: 'user', content: 'Analyze my spending' },
          { role: 'assistant', content: 'Here is your analysis...' },
        ],
      };
      mockedApiClient.get.mockResolvedValue({ data: mockConversation });

      const { result } = renderHook(() => useConversation('conv-1'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockConversation);
      expect(mockedApiClient.get).toHaveBeenCalledWith('/ai/conversations/conv-1', {
        signal: expect.any(AbortSignal),
      });
    });

    it('should be disabled when conversation id is null', () => {
      const { result } = renderHook(() => useConversation(null), { wrapper });
      expect(result.current.fetchStatus).toBe('idle');
    });
  });

  // ── useDeleteConversation ─────────────────────────────────────────────────
  describe('useDeleteConversation', () => {
    it('should delete a conversation', async () => {
      mockedApiClient.delete.mockResolvedValue({});

      const { result } = renderHook(() => useDeleteConversation(), { wrapper });

      await act(async () => {
        result.current.mutate('conv-1');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockedApiClient.delete).toHaveBeenCalledWith('/ai/conversations/conv-1');
    });

    it('refreshes history without requesting the deleted chat again', async () => {
      const chat = { id: 'conv-1', messages: [] };
      let deleted = false;
      mockedApiClient.get.mockImplementation(async (url: string) => {
        if (url === '/ai/conversations') return { data: deleted ? [] : [chat] };
        if (deleted) throw new Error('Conversation not found');
        return { data: chat };
      });
      mockedApiClient.delete.mockImplementation(async () => {
        deleted = true;
      });
      const { result } = renderHook(
        () => {
          const [id, select] = React.useState<string | null>(chat.id);
          const list = useConversations();
          const detail = useConversation(id);
          const remove = useDeleteConversation();
          return { list, detail, remove, select };
        },
        { wrapper }
      );
      await waitFor(() => expect(result.current.detail.data).toEqual(chat));
      expect(result.current.list.data).toEqual([chat]);
      mockedApiClient.get.mockClear();

      await act(async () => {
        await result.current.remove.mutateAsync(chat.id);
        result.current.select(null);
      });

      await waitFor(() => expect(result.current.list.data).toEqual([]));
      expect(mockedApiClient.get.mock.calls.map(([url]: [string]) => url)).toEqual([
        '/ai/conversations',
      ]);
      expect(queryClient.getQueryData(['ai', 'conversations', chat.id])).toBeUndefined();
    });
  });

  // ── useAIChat (combined hook) ─────────────────────────────────────────────────
  describe('useAIChat', () => {
    it('should expose all chat operations', () => {
      mockedApiClient.get.mockResolvedValue({ data: { available: true } });

      const { result } = renderHook(() => useAIChat(), { wrapper });

      expect(result.current.askQuestion).toBeDefined();
      expect(result.current.isSending).toBe(false);
      expect(result.current.sendError).toBeNull();
      expect(result.current.isLoadingConversation).toBe(false);
      expect(result.current.refetchConversation).toBeDefined();
      expect(result.current.refetchHealth).toBeDefined();
    });

    it('should send question via askQuestion', async () => {
      const mockResponse = {
        response: 'Analysis result',
        conversation_id: 'conv-new',
        model: 'llama3',
      };
      // First call for health check, subsequent for chat
      mockedApiClient.get.mockResolvedValue({ data: { available: true } });
      mockedApiClient.post.mockResolvedValue({ data: mockResponse });

      const { result } = renderHook(() => useAIChat(), { wrapper });

      let response;
      await act(async () => {
        response = await result.current.askQuestion('What is my net worth?');
      });

      expect(response).toEqual(mockResponse);
    });

    it('should load conversation when id is provided', async () => {
      const mockConversation = {
        id: 'conv-existing',
        title: 'Previous Chat',
        messages: [],
      };
      mockedApiClient.get.mockImplementation((url: string) => {
        if (url.includes('/ai/health')) return Promise.resolve({ data: { available: true } });
        if (url.includes('/ai/conversations/conv-existing'))
          return Promise.resolve({ data: mockConversation });
        return Promise.resolve({ data: {} });
      });

      const { result } = renderHook(() => useAIChat('conv-existing'), { wrapper });

      await waitFor(() => expect(result.current.conversation).toEqual(mockConversation));
    });
  });
});
