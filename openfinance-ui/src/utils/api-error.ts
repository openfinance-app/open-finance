import { isAxiosError } from 'axios';

export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!isAxiosError<{ message?: string; validationErrors?: Record<string, string> }>(error))
    return fallback;
  const data = error.response?.data;
  const fieldMessage = Object.values(data?.validationErrors ?? {})
    .filter(value => typeof value === 'string' && value.trim())
    .join(' ');
  if (fieldMessage) return fieldMessage;
  return typeof data?.message === 'string' && data.message.trim() ? data.message : fallback;
}
