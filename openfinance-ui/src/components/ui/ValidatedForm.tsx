import type { ComponentPropsWithRef } from 'react';

/** Wait for the form resolver and the resulting error markup before focusing a custom or native control. */
export function ValidatedForm({ onSubmit, ...props }: ComponentPropsWithRef<'form'>) {
  return (
    <form
      {...props}
      onSubmit={async event => {
        const form = event.currentTarget;
        await onSubmit?.(event);
        requestAnimationFrame(() => {
          if (!form.isConnected) return;
          const first = form.querySelector<HTMLElement>(
            '[aria-invalid="true"]:not(:disabled):not([type="hidden"]):not([hidden])'
          );
          if (!first) return;
          for (
            let parent = first.parentElement;
            parent && parent !== form;
            parent = parent.parentElement
          ) {
            if (parent instanceof HTMLDetailsElement) parent.open = true;
          }
          if (first !== document.activeElement) first.focus();
        });
      }}
    />
  );
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm text-error">
      {message}
    </p>
  ) : null;
}
