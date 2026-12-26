import { AdvisorPanel } from '@/components/ai/AdvisorPanel';
import { Button } from '@/components/ui/Button';
import React, { useRef, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import { Trash2, Plus, AlertCircle, ArrowUpRight } from 'lucide-react';
import {
  useAIChat,
  useSendMessage,
  useConversations,
  useDeleteConversation,
} from '@/hooks/useAIChat';
import { useVisibility } from '@/context/VisibilityContext';
import { useAuthContext } from '@/context/AuthContext';
import ChatMessage from '@/components/ai/ChatMessage';
import { ChatActivityError } from '@/services/chat-activity';
import { ChatActivity } from '@/components/ai/ChatActivity';
import { closeToolReview, decisionPayload } from '@/components/ai/tool-review';
import ChatInput from '@/components/ai/ChatInput';
import type { Message, ChatDecision, SearchReview } from '@/types/ai';

interface AdvisorProps {
  dock?: HTMLElement | null;
}

/** Keep the conversation and draft alive when the panel closes or changes layout. */
export function FloatingAIChat({ dock }: AdvisorProps) {
  const { user } = useAuthContext();
  const selectionKey = `ai.conversation.${user?.id ?? 'session'}`;
  return <FloatingAIChatSession key={selectionKey} selectionKey={selectionKey} dock={dock} />;
}

function FloatingAIChatSession({ selectionKey, dock }: AdvisorProps & { selectionKey: string }) {
  const { t } = useTranslation('ai');
  const { isAmountsVisible } = useVisibility();
  const generation = useRef(0);
  const [historyError, setHistoryError] = React.useState(false);

  const [isOpen, setIsOpen] = React.useState(false);
  const [inputValue, setInputValue] = React.useState('');
  const [localMessages, setMessages] = React.useState<Message[] | null>(null);
  const [conversationId, setConversationId] = React.useState<string | null>(() =>
    sessionStorage.getItem(selectionKey)
  );

  const transcript = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);

  const {
    isOllamaAvailable,
    isCheckingHealth,
    isRefreshingHealth,
    refetchHealth,
    conversation,
    isLoadingConversation,
    conversationError,
  } = useAIChat(conversationId);
  const conversations = useConversations();
  const deleteConversation = useDeleteConversation();

  const sendMessage = useSendMessage(true);
  const savedMessages =
    conversation && String(conversation.id) === conversationId ? conversation.messages : [];
  const messages = localMessages ?? savedMessages;
  const historyFailed = !!(historyError || conversationError || conversations.error);
  const offline = !isCheckingHealth && !isOllamaAvailable;

  const changeConversation = useCallback(
    (id: string | null): void => {
      setConversationId(id);
      if (id) sessionStorage.setItem(selectionKey, id);
      else sessionStorage.removeItem(selectionKey);
    },
    [selectionKey]
  );

  // Scroll only the transcript. The user may be comparing a record on the page beside it.
  useEffect(() => {
    const region = transcript.current;
    if (isOpen && region) {
      region.scrollTop = isAmountsVisible && messages.length ? region.scrollHeight : 0;
    }
  }, [
    isOpen,
    dock,
    conversationId,
    messages.length,
    isAmountsVisible,
    sendMessage.isPending,
    historyFailed,
    offline,
  ]);

  const handleSendMessage = useCallback(
    async (decision?: ChatDecision) => {
      const question = decision ? messages.at(-2)?.content : inputValue.trim();
      if (!question || sendMessage.isPending || isLoadingConversation || conversationError) return;
      const requestGeneration = generation.current;

      const userMessage: Message = {
        role: 'user',
        content: question,
        timestamp: new Date().toISOString(),
      };

      if (!decision) {
        setMessages([...messages, userMessage]);
        setInputValue('');
      }

      try {
        const response = await sendMessage.mutateAsync({
          question: userMessage.content,
          conversation_id: conversationId,
          include_full_context: true,
          ...decisionPayload(decision),
        });

        if (generation.current !== requestGeneration) return;
        const aiMessage: Message = {
          role: 'assistant',
          content: response.response,
          timestamp: response.timestamp,
          valuations: response.valuations,
          activity: response.activity,
          search_review: response.search_review,
          edit_review: response.edit_review,
        };

        setMessages(prev => [...(decision ? messages.slice(0, -1) : (prev ?? [])), aiMessage]);
        changeConversation(String(response.conversation_id));
      } catch (error) {
        if (generation.current !== requestGeneration) return;

        if (decision) {
          if (error instanceof ChatActivityError) {
            setMessages(prev =>
              closeToolReview(prev ?? messages, decision.id, t('processingError'), error.activity)
            );
          } else if (axios.isAxiosError(error) && error.response?.status === 409) {
            setMessages(
              closeToolReview(
                messages,
                decision.id,
                t('query' in decision ? 'searchReview.closed' : 'editReview.closed')
              )
            );
          }
          return;
        }
        let errorContent: string;
        if (axios.isAxiosError(error) && (error.code === 'ERR_NETWORK' || !error.response)) {
          // Network failure or Ollama unreachable — no HTTP response received
          errorContent = t(
            'networkError',
            'The AI service is temporarily unreachable. Please check your connection and try again.'
          );
        } else if (axios.isAxiosError(error) && error.response && error.response.status >= 500) {
          // Backend/server-side error
          errorContent = t(
            'serverError',
            'The AI service encountered an internal error. Please try again in a moment.'
          );
        } else {
          // Generic processing error (e.g. 4xx or unknown)
          errorContent = t(
            'processingError',
            'Sorry, I encountered an error processing your request. Please try again.'
          );
        }

        const errorMessage: Message = {
          role: 'assistant',
          activity: error instanceof ChatActivityError ? error.activity : undefined,
          content: errorContent,
          timestamp: new Date().toISOString(),
        };

        setMessages(prev => [...(prev ?? []), errorMessage]);
      }
    },
    [
      inputValue,
      sendMessage,
      conversationId,
      isLoadingConversation,
      conversationError,
      changeConversation,
      messages,
      t,
    ]
  );

  const handleSelectPrompt = useCallback((question: string) => {
    setInputValue(question);
    composer.current?.focus({ preventScroll: true });
  }, []);

  // Keep the user's redactions in the session when the drawer remounts.
  const handleSearchEdit = (review: SearchReview) => {
    setMessages(
      messages.map(message =>
        message.search_review?.id === review.id ? { ...message, search_review: review } : message
      )
    );
  };

  const handleNewConversation = useCallback(() => {
    generation.current += 1;
    setMessages(null);
    changeConversation(null);
    setInputValue('');
    setHistoryError(false);
    sendMessage.reset();
  }, [sendMessage, changeConversation]);

  const selectConversation = (id: string): void => {
    generation.current += 1;
    setMessages(null);
    changeConversation(id || null);
    setInputValue('');
    setHistoryError(false);
    sendMessage.reset();
  };

  const handleDeleteConversation = async (): Promise<void> => {
    if (!conversationId) return;
    const requestGeneration = generation.current;
    try {
      await deleteConversation.mutateAsync(conversationId);
      if (generation.current === requestGeneration) handleNewConversation();
    } catch {
      if (generation.current === requestGeneration) setHistoryError(true);
    }
  };

  return (
    <AdvisorPanel dock={dock} initialFocus={composer} open={isOpen} onOpenChange={setIsOpen}>
      {/* In short landscape windows the history row shares the close button's space. */}
      <div className="flex shrink-0 items-center gap-1 border-b border-border bg-surface px-4 py-2 [@media(max-height:28rem)]:min-h-topbar [@media(max-height:28rem)]:pr-[calc(60px+env(safe-area-inset-right))]">
        <label className="sr-only" htmlFor="ai-conversation-history">
          {t('history.label')}
        </label>
        <select
          id="ai-conversation-history"
          value={conversationId ?? ''}
          onChange={event => selectConversation(event.target.value)}
          className="min-h-11 min-w-0 flex-1 truncate rounded-lg border border-border bg-background px-3 text-base shadow-slot focus-visible:outline-2 focus-visible:outline-primary md:min-h-10 md:text-sm"
        >
          <option value="">{t('newConversation')}</option>
          {conversations.data?.map(item => (
            <option key={item.id} value={String(item.id)}>
              {isAmountsVisible
                ? item.title || t('history.untitled')
                : t('history.hiddenTitle', { id: item.id })}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleNewConversation}
          title={t('newConversation')}
          aria-label={t('newConversation')}
          className="text-text-secondary"
        >
          <Plus size={18} aria-hidden />
        </Button>
        <Button
          variant="danger-ghost"
          size="icon"
          type="button"
          onClick={handleDeleteConversation}
          disabled={!conversationId || deleteConversation.isPending}
          title={t('history.delete')}
          aria-label={t('history.delete')}
        >
          <Trash2 size={16} aria-hidden />
        </Button>
      </div>

      <div
        ref={transcript}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4"
      >
        {isLoadingConversation && !messages.length && (
          <p role="status" className="text-sm">
            {t('history.loading')}
          </p>
        )}

        {!isAmountsVisible ? (
          <p className="my-auto text-center text-sm text-text-secondary">{t('contentHidden')}</p>
        ) : messages.length ? (
          <div role="log" aria-label={t('title')} className="space-y-4">
            {messages.map((message, index) => (
              <ChatMessage
                key={index}
                message={message}
                isStreaming={false}
                onDecision={
                  index === messages.length - 1 && conversationId ? handleSendMessage : undefined
                }
                onSearchEdit={index === messages.length - 1 ? handleSearchEdit : undefined}
                onReviewEdits={dock ? undefined : () => setIsOpen(false)}
                busy={sendMessage.isPending}
              />
            ))}
            {sendMessage.isPending && <ChatActivity steps={sendMessage.activity ?? []} pending />}
          </div>
        ) : (
          !offline &&
          !isLoadingConversation &&
          !conversationError && (
            <div className="my-auto space-y-5">
              <div className="space-y-2">
                <h3 className="plate-label text-balance">{t('welcome.title')}</h3>
                <p className="text-sm leading-relaxed text-text-secondary">
                  {t('welcome.description')}
                </p>
              </div>

              <div className="divide-y divide-border border-y border-border">
                {[
                  {
                    label: t('prompt.spending', 'Analyze my spending'),
                    question: t('prompts.analyzeSpending.question'),
                  },
                  {
                    label: t('prompt.budget', 'Budget advice'),
                    question: t('prompts.budgetRecommendations.question'),
                  },
                  {
                    label: t('prompt.summary', 'Financial summary'),
                    question: t('prompts.financialSummary.question'),
                  },
                  {
                    label: t('prompt.savings', 'Savings tips'),
                    question: t('prompts.moneySavingTips.question'),
                  },
                ].map(({ label, question }) => (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    key={question}
                    onClick={() => handleSelectPrompt(question)}
                    disabled={sendMessage.isPending || !isOllamaAvailable}
                    className="w-full justify-between gap-2 rounded-none px-1 py-3 text-left hover:text-primary-strong"
                  >
                    {label}
                    <ArrowUpRight size={16} className="text-text-secondary" aria-hidden />
                  </Button>
                ))}
              </div>
            </div>
          )
        )}
        {historyFailed && (
          <p role="alert" className="text-sm text-error">
            {t('history.error')}
          </p>
        )}
        {offline && (
          <div className={messages.length ? 'space-y-2' : 'my-auto space-y-4 text-center'}>
            <p role="status" className="text-sm text-text-secondary">
              {t('history.offline')}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              isLoading={isRefreshingHealth}
              onClick={() => void refetchHealth()}
            >
              {t('unavailable.retry')}
            </Button>
          </div>
        )}
        {isAmountsVisible && sendMessage.error && (
          <div role="alert" className="flex items-center gap-1.5 text-xs text-error">
            <AlertCircle size={14} className="shrink-0" aria-hidden />
            <span>{t('sendError')}</span>
          </div>
        )}
      </div>

      {isAmountsVisible && (
        <div className="shrink-0 border-t border-border bg-surface px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
          <ChatInput
            inputRef={composer}
            autoFocus={false}
            value={inputValue}
            onChange={setInputValue}
            onSubmit={handleSendMessage}
            isLoading={sendMessage.isPending || isLoadingConversation}
            disabled={!isOllamaAvailable || !!conversationError}
          />
        </div>
      )}
    </AdvisorPanel>
  );
}

export default FloatingAIChat;
