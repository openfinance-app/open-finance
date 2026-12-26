import type { ActivityStep, ChatResponse } from '@/types/ai';

export function hasProposedEdit(activity?: ActivityStep[]): boolean {
  return !!activity?.some(step => step.tool === 'edit_transaction' && step.status === 'done');
}

export class ChatActivityError extends Error {
  readonly activity: ActivityStep[];

  constructor(activity: ActivityStep[]) {
    super('Chat response did not complete');
    this.activity = activity;
  }
}

// XMLHttpRequest supplies the cumulative response text. Consume only complete, new NDJSON lines.
export function chatActivityReader(onActivity: (steps: ActivityStep[]) => void) {
  let offset = 0;
  let answer: ChatResponse | undefined;
  let failed = false;
  let latest: ActivityStep[] = [];
  function read(text: string) {
    let end = text.indexOf('\n', offset);
    while (end >= 0 && !failed) {
      const line = text.slice(offset, end);
      offset = end + 1;
      try {
        const event = JSON.parse(line) as
          | { type: 'activity'; data: ActivityStep[] }
          | { type: 'answer'; data: ChatResponse }
          | { type: 'error' };
        if (event.type === 'activity' && Array.isArray(event.data)) {
          latest = event.data;
          onActivity(latest);
        } else if (event.type === 'answer' && typeof event.data?.response === 'string')
          answer = event.data;
        else failed = true;
      } catch {
        failed = true;
      }
      end = text.indexOf('\n', offset);
    }
  }
  return {
    read,
    finish(text: string): ChatResponse {
      read(text);
      if (failed || !answer)
        throw new ChatActivityError(
          latest.map(step =>
            step.status === 'running' ? { ...step, status: 'interrupted' } : step
          )
        );
      return answer;
    },
  };
}
