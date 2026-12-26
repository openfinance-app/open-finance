/**
 * Chat Message Component
 * Task 11.3.2: Create ChatMessage component
 *
 * Displays individual chat messages with:
 * - Different styling for user vs AI messages
 * - Markdown rendering for AI responses
 * - Timestamps
 * - Copy to clipboard functionality
 *
 * @since Sprint 11 - AI Assistant Integration
 */
import { Button } from '@/components/ui/Button';
import React from 'react';
import { useVisibility } from '@/context/VisibilityContext';
import { useTranslation } from 'react-i18next';
import { COPY_FEEDBACK_RESET_MS } from '@/constants/timing';
import { ChatMarkdown } from '@/components/ai/ChatMarkdown';
import { ChatActivity } from '@/components/ai/ChatActivity';
import { Bot, User, Copy, Check } from 'lucide-react';
import type { Message, SearchDecision, SearchReview } from '@/types/ai';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { displayedChatMarkdown } from '@/components/ai/chat-amounts';

interface ChatMessageProps {
  message: Message;
  isStreaming?: boolean;
  onSearchDecision?: (decision: SearchDecision) => void;
  onSearchEdit?: (review: SearchReview) => void;
  busy?: boolean;
}

/**
 * ChatMessage displays a single message in the conversation
 */
export const ChatMessage = React.memo(function ChatMessage({
  message,
  isStreaming = false,
  onSearchDecision,
  onSearchEdit,
  busy = false,
}: ChatMessageProps) {
  const [copied, setCopied] = React.useState(false);
  const isUser = message.role === 'user';
  const { isAmountsVisible } = useVisibility();
  const { t } = useTranslation('ai');
  const { time } = useDateFormatter();
  const replyRef = React.useRef<HTMLDivElement>(null);

  const handleCopy = async () => {
    if (!isAmountsVisible) return;
    await navigator.clipboard.writeText(displayedChatMarkdown(message.content, replyRef.current));
    setCopied(true);
    setTimeout(() => setCopied(false), COPY_FEEDBACK_RESET_MS);
  };

  if (busy && message.search_review && onSearchDecision) return null;

  const formattedTime = time(message.timestamp);

  return (
    <div className={`flex gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
      {/* Avatar */}
      <div
        className={`flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center @max-[22rem]/advisor:hidden ${
          isUser ? 'bg-primary' : 'bg-surface-elevated'
        }`}
      >
        {isUser ? (
          <User className="w-5 h-5 text-primary-foreground" />
        ) : (
          <Bot className="w-5 h-5 text-primary" />
        )}
      </div>

      {/* Message Content */}
      <div className={`min-w-0 flex-1 max-w-3xl ${isUser ? 'flex justify-end' : ''}`}>
        <div
          className={`min-w-0 max-w-full rounded-2xl px-4 py-3 [overflow-wrap:anywhere] ${
            isUser ? 'bg-primary/10 text-text-primary' : 'bg-surface-elevated text-text-primary'
          }`}
        >
          {!isUser && isAmountsVisible && !!message.activity?.length && (
            <ChatActivity steps={message.activity} />
          )}
          {/* Message text */}
          {!isAmountsVisible ? (
            <p>{t('contentHidden')}</p>
          ) : isUser ? (
            <p className="whitespace-pre-wrap">{message.content}</p>
          ) : (
            <div
              ref={replyRef}
              className="prose prose-sm dark:prose-invert max-w-none [&_pre]:overflow-x-auto"
            >
              <ChatMarkdown
                content={
                  message.search_review && !onSearchDecision
                    ? t('searchReview.closed')
                    : message.content
                }
                valuations={message.valuations}
              />

              {message.search_review && onSearchDecision && (
                <SearchReviewForm
                  key={message.search_review.id}
                  review={message.search_review}
                  onDecision={onSearchDecision}
                  onEdit={onSearchEdit}
                />
              )}

              {/* Streaming indicator */}
              {isStreaming && (
                <span className="inline-flex items-center gap-1 ml-1 animate-pulse">
                  <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full"></span>
                  <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full animation-delay-150"></span>
                  <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full animation-delay-300"></span>
                </span>
              )}
            </div>
          )}

          {/* Timestamp and actions */}
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-text-secondary">
            <span>{formattedTime}</span>

            {isAmountsVisible && !isUser && !isStreaming && !message.search_review && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCopy}
                className="gap-1 px-2 text-xs text-text-secondary"
                title={t('copyTitle')}
              >
                {copied ? (
                  <>
                    <Check className="w-3 h-3" />
                    <span>{t('copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>{t('copy')}</span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

function SearchReviewForm({
  review,
  onDecision,
  onEdit,
}: {
  review: SearchReview;
  onDecision: (decision: SearchDecision) => void;
  onEdit?: (review: SearchReview) => void;
}) {
  const { t } = useTranslation('ai');
  const [localTerms, setLocalTerms] = React.useState(review.query);
  const terms = onEdit ? review.query : localTerms;
  const query = terms.trim();
  return (
    <form
      className="mt-3 space-y-2"
      onSubmit={event => {
        event.preventDefault();
        if (query) onDecision({ id: review.id, query, scope: 'once' });
      }}
    >
      <label className="block text-sm">
        {t('searchReview.terms')}
        <textarea
          className="mt-1 block w-full rounded border border-border bg-background p-2"
          value={terms}
          onChange={event => {
            if (onEdit) onEdit({ ...review, query: event.target.value });
            else setLocalTerms(event.target.value);
          }}
          maxLength={2000}
          rows={2}
          required
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={!query}>
          {t('searchReview.acceptOnce')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={!query}
          onClick={() => onDecision({ id: review.id, query, scope: 'session' })}
        >
          {t('searchReview.acceptQuestion')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onClick={() => onDecision({ id: review.id, query: null })}
        >
          {t('searchReview.skip')}
        </Button>
      </div>
    </form>
  );
}

export default ChatMessage;
