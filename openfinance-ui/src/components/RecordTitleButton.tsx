import { wasSelectJustClosed } from '@/utils/selectClickGuard';
import { LinkedText } from '@/components/ui/LinkedText';
import type { ComponentPropsWithoutRef } from 'react';

type RecordTitleButtonProps = Pick<
  ComponentPropsWithoutRef<'span'>,
  'aria-label' | 'children' | 'className'
> & {
  onActivate: () => void;
};

/** Native buttons prevent dragging to select a record name in Chromium. */
export function RecordTitleButton({ onActivate, ...props }: RecordTitleButtonProps) {
  return (
    <span
      {...props}
      role="button"
      data-record-title=""
      aria-haspopup="dialog"
      tabIndex={0}
      onClick={event => {
        event.stopPropagation();
        if (wasSelectJustClosed()) return;
        event.currentTarget.focus({ preventScroll: true });
        onActivate();
      }}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (event.key === 'Enter' && !event.repeat) event.currentTarget.click();
        }
      }}
      onKeyUp={event => {
        if (event.key === ' ') {
          event.preventDefault();
          event.currentTarget.click();
        }
      }}
    />
  );
}

/** Links remain independent. A linked description can still open details from its action menu. */
export function LinkedRecordTitle({ text, onActivate }: { text: string; onActivate?: () => void }) {
  return (
    <LinkedText
      text={text}
      renderPlainText={
        onActivate
          ? label => (
              <RecordTitleButton
                onActivate={onActivate}
                className="block min-w-0 max-w-full truncate rounded-sm text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
              >
                {label}
              </RecordTitleButton>
            )
          : undefined
      }
    />
  );
}
