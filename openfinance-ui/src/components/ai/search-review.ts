import type { ActivityStep, Message } from '@/types/ai';

export function closeSearchReview(
  messages: Message[],
  reviewId: string,
  closedText: string,
  activity?: ActivityStep[]
): Message[] {
  return messages.map(message =>
    message.search_review?.id === reviewId
      ? {
          ...message,
          search_review: undefined,
          content: closedText,
          activity: activity ?? message.activity,
        }
      : message
  );
}
