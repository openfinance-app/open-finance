/**
 * Chat Input Component
 * Task 11.3.3: Create ChatInput component
 *
 * Multi-line text input for chatting with AI assistant:
 * - Auto-resizing textarea
 * - Send button
 * - Keyboard shortcuts (Enter to send, Shift+Enter for new line)
 * - Character limit indicator
 * - Loading state
 *
 * @since Sprint 11 - AI Assistant Integration
 */
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Button } from '@/components/ui/Button';
import React, { useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Send, Loader2 } from 'lucide-react';

interface ChatInputProps {
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  autoFocus?: boolean;
  /** Current input value */
  value: string;

  /** Input change handler */
  onChange: (value: string) => void;

  /** Submit handler */
  onSubmit: () => void;

  /** Whether a message is currently being sent */
  isLoading?: boolean;

  /** Whether input is disabled */
  disabled?: boolean;

  /** Placeholder text */
  placeholder?: string;

  /** Maximum character length */
  maxLength?: number;
}

/**
 * ChatInput component for sending messages to AI assistant
 */
export const ChatInput: React.FC<ChatInputProps> = ({
  inputRef,
  autoFocus = true,
  value,
  onChange,
  onSubmit,
  isLoading = false,
  disabled = false,
  placeholder,
  maxLength = 2000,
}) => {
  const { t } = useTranslation('ai');
  const helpId = React.useId();
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef ?? internalRef;
  const [isFocused, setIsFocused] = React.useState(false);

  // Auto-resize textarea
  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      // Reset height to recalculate
      textarea.style.height = 'auto';

      // Set to scroll height (capped at 200px max)
      const newHeight = Math.min(textarea.scrollHeight, 200);
      textarea.style.height = `${newHeight}px`;
    }
  }, [textareaRef, value]);

  // Focus textarea on mount
  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus({ preventScroll: true });
  }, [autoFocus, textareaRef]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter to send, Shift+Enter for new line
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (value.trim() && !isLoading && !disabled && value.length <= maxLength) {
        onSubmit();
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (value.trim() && !isLoading && !disabled && value.length <= maxLength) {
      onSubmit();
    }
  };

  const isNearLimit = value.length > maxLength * 0.9;
  const isOverLimit = value.length > maxLength;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      {/* Input container */}
      <div
        className={`relative flex items-end gap-2 rounded-2xl border-2 transition-all ${
          isFocused ? 'border-primary bg-background' : 'border-border bg-surface'
        } ${disabled || isLoading ? 'opacity-60' : ''}`}
      >
        {/* Textarea */}
        <textarea
          ref={textareaRef}
          aria-label={placeholder ?? t('inputPlaceholder')}
          aria-describedby={helpId}
          value={value}
          onChange={e => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          disabled={disabled}
          readOnly={isLoading}
          aria-busy={isLoading}
          placeholder={placeholder ?? t('inputPlaceholder')}
          maxLength={maxLength}
          rows={1}
          className="min-w-0 flex-1 resize-none bg-transparent pl-3 pr-1 py-3 text-text-primary placeholder:text-text-muted focus:outline-none min-h-[max(48px,calc(1lh+24px))] max-h-[min(200px,25dvh)]"
          style={{ scrollbarWidth: 'thin' }}
        />

        <HelpTooltip text={t('input.help')} descriptionId={helpId} className="mb-0.5 size-11" />
        {/* Send button */}
        <Button
          size="icon"
          type="submit"
          disabled={!value.trim() || isLoading || disabled || isOverLimit}
          className="mr-1 mb-0.5 md:mb-1"
          title={t(isOverLimit ? 'input.tooLong' : 'input.send')}
          aria-label={t('input.send')}
        >
          {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
        </Button>
      </div>

      {isNearLimit && (
        <span
          className={`self-end text-xs font-medium tabular-nums ${isOverLimit ? 'text-error' : 'text-warning'}`}
        >
          {value.length}/{maxLength}
        </span>
      )}
    </form>
  );
};

export default ChatInput;
