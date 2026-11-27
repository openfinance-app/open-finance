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
import React from 'react';
import { useVisibility } from '@/context/VisibilityContext';
import { useTranslation } from 'react-i18next';
import { COPY_FEEDBACK_RESET_MS } from '@/constants/timing';
import { ChatMarkdown } from '@/components/ai/ChatMarkdown';
import { ChatActivity } from '@/components/ai/ChatActivity';
import { Bot, User, Copy, Check } from 'lucide-react';
import type { Message } from '@/types/ai';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { displayedChatMarkdown } from '@/components/ai/chat-amounts';

interface ChatMessageProps {
  message: Message;
  isStreaming?: boolean;
}

/**
 * ChatMessage displays a single message in the conversation
 */
export const ChatMessage = React.memo(function ChatMessage({
  message,
  isStreaming = false,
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

  const formattedTime = time(message.timestamp);

  return (
    <div className={`flex gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
      {/* Avatar */}
      <div
        className={`flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${
          isUser ? 'bg-blue-600' : 'bg-emerald-600'
        }`}
      >
        {isUser ? <User className="w-5 h-5 text-white" /> : <Bot className="w-5 h-5 text-white" />}
      </div>

      {/* Message Content */}
      <div className={`min-w-0 flex-1 max-w-3xl ${isUser ? 'flex justify-end' : ''}`}>
        <div
          className={`min-w-0 max-w-full rounded-2xl px-4 py-3 [overflow-wrap:anywhere] ${
            isUser ? 'bg-blue-600 text-white' : 'bg-surface-elevated text-text-primary'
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
              <ChatMarkdown content={message.content} valuations={message.valuations} />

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
          <div
            className={`flex items-center gap-2 mt-2 text-xs ${
              isUser ? 'text-blue-100' : 'text-text-secondary'
            }`}
          >
            <span>{formattedTime}</span>

            {isAmountsVisible && !isUser && !isStreaming && (
              <>
                <span className="text-text-muted">•</span>
                <button
                  onClick={handleCopy}
                  className="hover:text-text-primary transition-colors flex items-center gap-1"
                  title="Copy to clipboard"
                >
                  {copied ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

export default ChatMessage;
