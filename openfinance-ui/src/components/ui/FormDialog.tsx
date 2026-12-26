import { useCallback, useMemo, useState, type ComponentProps } from 'react';
import { DraftContext, type Draft, useFormDraft, usePreventUnload } from '@/hooks/useFormDraft';
import { Button, type ButtonProps } from '@/components/ui/Button';
import { useTranslation } from 'react-i18next';
import { Dialog } from '@/components/ui/Dialog';

/** User dismissal is guarded; a successful save can still close the controlled dialog directly. */
export function FormDialog({
  onOpenChange,
  dirty = false,
  busy = false,
  ...props
}: ComponentProps<typeof Dialog> & Partial<Draft>) {
  const { t } = useTranslation('common');
  usePreventUnload(!!props.open && dirty);
  const [drafts] = useState(() => new Map<string, Draft>());
  const dismiss = useCallback(
    (action: () => void) => {
      const states = [...drafts.values()];
      if (busy || states.some(state => state.busy)) return;
      if ((dirty || states.some(state => state.dirty)) && !window.confirm(t('unsavedForm'))) return;
      action();
    },
    [busy, dirty, drafts, t]
  );
  const guard = useMemo(() => ({ drafts, dismiss }), [drafts, dismiss]);
  return (
    <DraftContext.Provider value={guard}>
      <Dialog
        {...props}
        onOpenChange={open => {
          if (open) onOpenChange?.(true);
          else dismiss(() => onOpenChange?.(false));
        }}
      />
    </DraftContext.Provider>
  );
}

/** For Cancel or Back actions that discard a draft managed by the dialog's parent. */
export function FormDismissButton({
  onDismiss,
  ...props
}: Omit<ButtonProps, 'type' | 'onClick'> & { onDismiss: () => void }) {
  const dismiss = useFormDraft(false, !!props.disabled, onDismiss);
  return <Button {...props} type="button" onClick={dismiss} />;
}
