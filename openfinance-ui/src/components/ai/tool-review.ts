import type { ActivityStep, ChatDecision, ChatRequest, Message } from '@/types/ai';

export function decisionPayload(
  decision?: ChatDecision
): Pick<ChatRequest, 'search_decision' | 'edit_decision'> {
  if (!decision) return {};
  return 'query' in decision ? { search_decision: decision } : { edit_decision: decision };
}

export function closeToolReview(
  messages: Message[],
  reviewId: string,
  closedText: string,
  activity?: ActivityStep[]
): Message[] {
  return messages.map(message =>
    message.search_review?.id === reviewId || message.edit_review?.id === reviewId
      ? {
          ...message,
          search_review: undefined,
          edit_review: undefined,
          content: closedText,
          activity: (activity ?? message.activity)?.filter(step => step.status !== 'pending'),
        }
      : message
  );
}
