import { ChatMarkdown } from '@/components/ai/ChatMarkdown';
import { useState } from 'react';
import { Check, ChevronDown, CircleAlert, Clock, LoaderCircle, Minus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useVisibility } from '@/context/VisibilityContext';
import type { ActivityStep } from '@/types/ai';

const statusIcons = {
  unavailable: CircleAlert,
  interrupted: CircleAlert,
  running: LoaderCircle,
  pending: Clock,
  skipped: Minus,
  done: Check,
  reused: Check,
};

export function ChatActivity({
  steps,
  pending = false,
}: {
  steps: ActivityStep[];
  pending?: boolean;
}) {
  const { t } = useTranslation('ai');
  const { date } = useDateFormatter();
  const { isAmountsVisible } = useVisibility();
  const [expanded, setExpanded] = useState(false);
  if (!isAmountsVisible) return null;
  const label = (step: ActivityStep) =>
    step.kind === 'tool' && step.tool
      ? t(`activity.tools.${step.tool}`)
      : t(`activity.${step.kind}`);
  const latest = steps.at(-1);
  const title = pending ? (latest ? label(latest) : t('activity.thinking')) : t('activity.title');
  const Icon = pending ? LoaderCircle : Search;
  return (
    <div
      className={pending ? 'ml-11 text-sm text-text-secondary' : 'mb-2 text-xs text-text-secondary'}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
        className="inline-flex max-w-full items-center gap-1.5 rounded py-1 text-left hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent"
      >
        <Icon
          aria-hidden="true"
          className={`size-3.5 shrink-0 ${pending ? 'motion-safe:animate-spin' : ''}`}
        />
        <span aria-live={pending ? 'polite' : 'off'}>{title}</span>
        <ChevronDown
          aria-hidden="true"
          className={`size-3.5 shrink-0 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>
      {expanded && steps.length > 0 && (
        <ol aria-label={t('activity.title')} className="mt-1 space-y-2 pl-1">
          {steps.map((step, i) => {
            const StateIcon = step.status ? (statusIcons[step.status] ?? Check) : Check;
            return (
              <li key={i} className="flex items-start gap-2">
                <StateIcon aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                <div className="min-w-0 break-words">
                  <span>{label(step)}</span>
                  {step.status && (
                    <span className="ml-1">
                      ·{' '}
                      {step.tool === 'edit_transaction' &&
                      (step.status === 'running' ||
                        step.status === 'done' ||
                        step.status === 'reused')
                        ? t(`activity.editStatus.${step.status}`)
                        : t(`activity.status.${step.status}`)}
                    </span>
                  )}
                  {(step.subject || step.start) && (
                    <div>
                      {[
                        step.subject,
                        step.start &&
                          (step.end && step.end !== step.start
                            ? date(step.start) + ' – ' + date(step.end)
                            : date(step.start)),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                  {step.summary && <ChatMarkdown content={step.summary} />}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
