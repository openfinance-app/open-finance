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
      tabIndex={0}
      onClick={event => {
        event.stopPropagation();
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
